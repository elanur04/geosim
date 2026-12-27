"""Trafik deneyinin istatistik analizi (araştırma önerisi, H2).

    python analyze_traffic.py ../output/deney-t2

run-experiment.mjs çıktısını (plan.json, runs.csv) okur; aynı klasöre analysis.json ve analysis.md yazar. sonuclar.html çift tıklanarak açılır.
 - Betimsel: kol x senaryo x yoğunluk ortalaması, standart sapma, %95 güven aralığı, tamamlanma oranı
 - H2: tohum rastgele etkili karma model; senaryo x yoğunluk etkileşimi (dengeli tasarımda kesin F testi; olabilirlik oranı da yazılır)
 - Artıklar normal değilse öneri gereği: tohum eşli S1-S0 ve S2-S0 farkları, Wilcoxon ve tek yönlü Page eğilim testi
 - Ana kol yalnız özgün OSM binalarıdır; harita kaynağı (hibrit) ve kat = 1 kolları: ana S0 ile eşli, keşifsel
Bonferroni ailesi: 2 karşılaştırma x 3 yoğunluk x 2 ölçü = 12; Page için 2 karşılaştırma x 2 ölçü = 4.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import optimize, stats

ALPHA = .05
DENSITIES = ['low', 'medium', 'high']
METRICS = {'meanTravelTimeS': 'Ortalama seyahat süresi (sn)', 'meanSpeedKmh': 'Ortalama hız (km/sa)'}
EXPECTED = {('main', 'S0'), ('main', 'S1'), ('main', 'S2'), ('hybrid', 'S0'), ('floors_one', 'S0')}


def load(directory):
    directory = Path(directory)
    saved = json.loads((directory / 'plan.json').read_text(encoding='utf-8'))
    frame = pd.read_csv(directory / 'runs.csv', encoding='utf-8-sig')
    if set(frame['configHash']) != {saved['plan_hash']}:
        raise ValueError('runs.csv ile plan.json aynı deneye ait değil.')
    return saved['plan'], saved['plan_hash'], frame


def check(frame, seeds):
    """Eksik, fazla ya da yinelenen koşu varsa analiz yapılmaz."""
    keys = list(zip(frame.arm, frame.scenario, frame.density, frame.seed))
    expected = {(a, s, d, seed) for a, s in EXPECTED for d in DENSITIES for seed in seeds}
    problems = []
    if len(keys) != len(set(keys)):
        problems.append('yinelenen koşu')
    if set(keys) - expected:
        problems.append(f'{len(set(keys) - expected)} beklenmeyen koşu')
    if expected - set(keys):
        problems.append(f'{len(expected - set(keys))} eksik koşu')
    if frame[list(METRICS)].isna().any().any():
        problems.append('ölçümü boş koşu (hiç yolculuk tamamlanmamış)')
    if problems:
        raise ValueError('Analiz yapılamaz: ' + ', '.join(problems))


def mean_ci(values):
    v = np.asarray(values, float)
    n, mean = len(v), float(v.mean())
    sd = float(v.std(ddof=1)) if n > 1 else float('nan')
    half = float(stats.t.ppf(.975, n - 1) * sd / math.sqrt(n)) if n > 1 else float('nan')
    return {'n': n, 'mean': mean, 'sd': sd, 'ci95': [mean - half, mean + half]}


def descriptives(frame):
    frame = frame.assign(completion=frame.completedTotal / (frame.arrivals - frame.unroutable),
                         unfinished=frame.inNetworkAtEnd + frame.backlogAtEnd)
    out = []
    for (arm, scenario, density), group in frame.groupby(['arm', 'scenario', 'density']):
        row = {'arm': arm, 'scenario': scenario, 'density': density, 'gridlock_runs': int(group.gridlock.astype(bool).sum()),
               'completion_rate': float(group.completion.mean()), 'unfinished_vehicles': float(group.unfinished.mean())}
        if 'meanUnfinishedInNetworkS' in group and group.meanUnfinishedInNetworkS.notna().any():
            row['unfinished_in_network_s'] = float(group.meanUnfinishedInNetworkS.mean())
        for metric in METRICS:
            row[metric] = mean_ci(group[metric])
        out.append(row)
    return out


def holds(p, family):
    adjusted = min(1., p * family)
    return {'p': float(p), 'p_bonferroni': float(adjusted), 'significant': bool(adjusted < ALPHA)}


def paired(frame, metric, a, b, density, family):
    """a ve b: (kol, senaryo). Aynı tohumla eşlenmiş a - b farkı."""
    def pick(cell):
        x = frame[(frame.arm == cell[0]) & (frame.scenario == cell[1]) & (frame.density == density)]
        return x.set_index('seed')[metric].sort_index()
    diff = (pick(a) - pick(b)).to_numpy()
    out = mean_ci(diff)
    sd = out['sd']
    out['relative'] = float(out['mean'] / pick(b).mean())
    out['cohen_dz'] = float(out['mean'] / sd) if sd > 0 else None
    out['shapiro_p'] = float(stats.shapiro(diff).pvalue) if len(diff) >= 3 and np.ptp(diff) > 0 else None
    # Tüm farklar sıfırsa test tanımsızdır: fark yok
    p = float(stats.wilcoxon(diff).pvalue) if np.any(diff != 0) else 1.
    out['wilcoxon'] = holds(p, family)
    return out, diff


def page(diffs, sign, family):
    """H2: etkinin büyüklüğü low < medium < high (tek yönlü). sign etkiyi beklenen yönde pozitif yapar."""
    table = sign * np.column_stack([diffs[d] for d in DENSITIES])
    result = stats.page_trend_test(table, predicted_ranks=[1, 2, 3])
    return {'L': float(result.statistic), 'method': result.method, **holds(result.pvalue, family)}


def design(data, interaction):
    """Sabit etkiler: kesişim, senaryo (S0 temel), yoğunluk (low temel), istenirse etkileşim."""
    s = [(f'senaryo[{k}]', (data.scenario == k).to_numpy(float)) for k in ('S1', 'S2')]
    d = [(f'yoğunluk[{k}]', (data.density == k).to_numpy(float)) for k in ('medium', 'high')]
    cols = [('kesişim', np.ones(len(data))), *s, *d]
    if interaction:
        cols += [(f'{n1}:{n2}', v1 * v2) for n1, v1 in s for n2, v2 in d]
    return [n for n, _ in cols], np.column_stack([v for _, v in cols])


def random_intercept(y, x, groups, reml=False):
    """y = Xb + u[tohum] + e. Varyans oranı theta = var(u)/var(e) üzerinden profil olabilirlik (tek boyutlu)."""
    n, k = x.shape
    index = [np.flatnonzero(groups == g) for g in np.unique(groups)]

    def solve(theta):
        # V = I + theta*J (grup içinde) -> dönüşümle sıradan en küçük kareler
        ys, xs, logdet = y.copy(), x.copy(), 0.
        for i in index:
            m = len(i)
            shrink = 1 - 1 / math.sqrt(1 + m * theta)
            ys[i] = y[i] - shrink * y[i].mean()
            xs[i] = x[i] - shrink * x[i].mean(axis=0)
            logdet += math.log(1 + m * theta)
        xtx = xs.T @ xs
        beta = np.linalg.solve(xtx, xs.T @ ys)
        rss = float(((ys - xs @ beta) ** 2).sum())
        dof = n - k if reml else n
        loglik = -.5 * (dof * math.log(2 * math.pi * rss / dof) + logdet + dof + (np.linalg.slogdet(xtx)[1] if reml else 0))
        return loglik, beta, rss / dof, xtx
    grid = np.linspace(-12, 12, 97)
    best = max(grid, key=lambda g: solve(math.exp(g))[0])
    found = optimize.minimize_scalar(lambda g: -solve(math.exp(g))[0], bounds=(best - .5, best + .5), method='bounded')
    theta = math.exp(found.x)
    if solve(0.)[0] >= solve(theta)[0]:
        theta = 0.  # tohumlar arası fark yok (sınır çözümü)
    loglik, beta, sigma2, xtx = solve(theta)
    resid = y - x @ beta
    for i in index:
        resid[i] -= len(i) * theta / (1 + len(i) * theta) * resid[i].mean()
    return {'loglik': loglik, 'beta': beta, 'sigma2': sigma2, 'theta': theta, 'cov': sigma2 * np.linalg.inv(xtx), 'resid': resid}


def mixed_model(frame, metric):
    data = frame[frame.arm == 'main'].reset_index(drop=True)
    y, groups = data[metric].to_numpy(float), data.seed.to_numpy()
    names, full_x = design(data, True)
    _, reduced_x = design(data, False)
    lr = max(0., 2 * (random_intercept(y, full_x, groups)['loglik'] - random_intercept(y, reduced_x, groups)['loglik']))
    model = random_intercept(y, full_x, groups, reml=True)
    # Dengeli tasarımda etkileşim tohum içidir: tohum ortalamaları çıkarılınca F testi kesindir
    within = lambda m: m - np.stack([m[groups == g].mean(axis=0) for g in groups])
    rss = []
    for x in (full_x, reduced_x):
        xw, yw = within(x)[:, 1:], within(y)
        rss.append(float(((yw - xw @ np.linalg.lstsq(xw, yw, rcond=None)[0]) ** 2).sum()))
    df2 = len(y) - len(np.unique(groups)) - (full_x.shape[1] - 1)
    f = (rss[1] - rss[0]) / 4 / (rss[0] / df2)
    half = stats.t.ppf(.975, df2) * np.sqrt(np.diag(model['cov']))
    shapiro = stats.shapiro(model['resid'])
    return {'f': float(f), 'df': [4, int(df2)], 'p': float(stats.f.sf(f, 4, df2)), 'lr_chi2': float(lr), 'lr_p': float(stats.chi2.sf(lr, 4)),
            'seed_variance': float(model['theta'] * model['sigma2']), 'residual_variance': float(model['sigma2']),
            'residual_shapiro_p': float(shapiro.pvalue), 'residuals_normal': bool(shapiro.pvalue >= ALPHA),
            'coefficients': {n: {'estimate': float(b), 'ci95': [float(b - h), float(b + h)]} for n, b, h in zip(names, model['beta'], half)}}


def analyze(frame, seeds):
    check(frame, seeds)
    out = {'alpha': ALPHA, 'bonferroni_family': {'wilcoxon': 12, 'page': 4, 'exploratory_arms': 12},
           'descriptives': descriptives(frame), 'metrics': {}, 'exploratory_arms': {}}
    for metric in METRICS:
        result = {'mixed_model': mixed_model(frame, metric), 'paired': {}, 'page': {}}
        # Kapatma süreyi uzatır / hızı düşürür; yeni yol tersini yapar (H2'de beklenen yön)
        slower = 1 if metric == 'meanTravelTimeS' else -1
        for scenario, sign in (('S1', slower), ('S2', -slower)):
            diffs = {}
            result['paired'][f'{scenario}-S0'] = {}
            for density in DENSITIES:
                r, diffs[density] = paired(frame, metric, ('main', scenario), ('main', 'S0'), density, 12)
                result['paired'][f'{scenario}-S0'][density] = r
            result['page'][f'{scenario}-S0'] = page(diffs, sign, 4)
        # Öneri: karma model artıkları normal değilse Wilcoxon + Page esas alınır
        result['decision_basis'] = 'mixed_model' if result['mixed_model']['residuals_normal'] else 'wilcoxon_page'
        out['metrics'][metric] = result
        out['exploratory_arms'][metric] = {arm: {d: paired(frame, metric, (arm, 'S0'), ('main', 'S0'), d, 12)[0] for d in DENSITIES}
                                           for arm in ('hybrid', 'floors_one')}
    worst = min(r['completion_rate'] for r in out['descriptives'])
    out['cautions'] = []
    if worst < .8:
        out['cautions'].append(f'En düşük tamamlanma oranı %{100 * worst:.0f}: ortalama süre yalnız biten yolculuklardan hesaplanır ve '
                               'tıkanıklıkta olduğundan kısa görünebilir; süre, tamamlanma oranıyla birlikte yorumlanmalı.')
    locked = sum(r['gridlock_runs'] for r in out['descriptives'])
    if locked:
        out['cautions'].append(f'{locked} koşuda kilitlenme var.')
    return out


NAMES = {'low': 'Düşük', 'medium': 'Orta', 'high': 'Yüksek', 'main': 'Ana (OSM)', 'hybrid': 'Hibrit (OSM + YZ)', 'floors_one': 'Kat = 1'}


def num(v, digits=2):
    return '—' if v is None or not math.isfinite(v) else f'{v:.{digits}f}'.replace('.', ',')


def pval(p):
    return '< 0,001' if p < .001 else num(p, 3)


def markdown(result, plan, plan_hash):
    pilot = plan['kind'] != 'final'
    lines = ['# Trafik deneyi analizi', '']
    if pilot:
        lines += ['> **DENEME VERİSİ: rapora girmez.**', '']
    lines += [f'Plan: `{plan_hash[:12]}` · {plan["runs"]} koşu · {len(plan["model"]["seeds"])} tohum', '']
    lines += [f'> Dikkat: {c}' for c in result['cautions']] + ['']
    lines += ['## Betimsel sonuçlar', '', '| Kol | Senaryo | Yoğunluk | Süre (sn) | %95 GA | Hız (km/sa) | Tamamlanma | Kilit |', '|---|---|---|---|---|---|---|---|']
    order = {k: i for i, k in enumerate(NAMES)}
    for r in sorted(result['descriptives'], key=lambda r: (order[r['arm']], r['scenario'], order[r['density']])):
        t, s = r['meanTravelTimeS'], r['meanSpeedKmh']
        lines.append(f'| {NAMES[r["arm"]]} | {r["scenario"]} | {NAMES[r["density"]]} | {num(t["mean"], 1)} | {num(t["ci95"][0], 1)} – {num(t["ci95"][1], 1)} '
                     f'| {num(s["mean"], 1)} | %{100 * r["completion_rate"]:.0f} | {r["gridlock_runs"]} |')
    for metric, title in METRICS.items():
        m = result['metrics'][metric]
        mm = m['mixed_model']
        lines += ['', f'## {title}', '',
                  f'Karma model, senaryo x yoğunluk etkileşimi: F({mm["df"][0]}, {mm["df"][1]}) = {num(mm["f"])}, p = {pval(mm["p"])} (olabilirlik oranı p = {pval(mm["lr_p"])}) · '
                  f'artık normalliği p = {pval(mm["residual_shapiro_p"])}',
                  f'Karar dayanağı (önerideki kural): **{"karma model" if m["decision_basis"] == "mixed_model" else "Wilcoxon + Page"}**', '',
                  '| Fark | Yoğunluk | Ortalama fark | %95 GA | Göreli | dz | Wilcoxon p | Bonferroni p |', '|---|---|---|---|---|---|---|---|']
        for contrast, cells in m['paired'].items():
            for d, r in cells.items():
                lines.append(f'| {contrast} | {NAMES[d]} | {num(r["mean"])} | {num(r["ci95"][0])} – {num(r["ci95"][1])} | %{num(100 * r["relative"], 1)} '
                             f'| {num(r["cohen_dz"])} | {pval(r["wilcoxon"]["p"])} | {pval(r["wilcoxon"]["p_bonferroni"])} |')
        lines += [''] + [f'Page eğilim ({c}, etki yoğunlukla büyür): L = {num(p["L"], 0)}, p = {pval(p["p"])}, Bonferroni p = {pval(p["p_bonferroni"])}'
                         for c, p in m['page'].items()]
        lines += ['', 'Keşifsel kollar (ana S0 ile eşli):', '', '| Kol | Yoğunluk | Ortalama fark | %95 GA | Bonferroni p |', '|---|---|---|---|---|']
        for arm, cells in result['exploratory_arms'][metric].items():
            for d, r in cells.items():
                lines.append(f'| {NAMES[arm]} | {NAMES[d]} | {num(r["mean"])} | {num(r["ci95"][0])} – {num(r["ci95"][1])} | {pval(r["wilcoxon"]["p_bonferroni"])} |')
    lines += ['', 'Model saha verisiyle kalibre edilmemiştir; sonuçlar yalnızca senaryolar arası göreli karşılaştırmadır.']
    return '\n'.join(lines) + '\n'


def plain_summary(result):
    """Teknik olmayan okur için cümleler; yalnız tablodaki sayılardan üretilir."""
    out = []
    for metric, what in (('meanTravelTimeS', 'seyahat süresi'), ('meanSpeedKmh', 'hız')):
        m = result['metrics'][metric]
        for contrast, name in (('S1-S0', 'Yol kapatma'), ('S2-S0', 'Yeni bağlantı')):
            cells = m['paired'][contrast]
            hits = [NAMES[d].lower() for d in DENSITIES if cells[d]['wilcoxon']['significant']]
            sizes = ', '.join(f'{NAMES[d].lower()} %{num(100 * cells[d]["relative"], 1)}' for d in DENSITIES)
            out.append(f'{name}, ortalama {what}: {sizes}. ' + (f'İstatistiksel olarak belirgin: {", ".join(hits)}.' if hits else 'Hiçbir yoğunlukta istatistiksel olarak belirgin değil.'))
    basis = {}
    for metric in METRICS:
        m = result['metrics'][metric]
        if m['decision_basis'] == 'mixed_model':
            basis[metric] = 'senaryo etkisi yoğunluğa göre değişiyor' if m['mixed_model']['p'] < ALPHA else 'senaryo etkisinin yoğunluğa göre değiştiği gösterilemedi'
        else:
            grows = [c for c, v in m['page'].items() if v['significant']]
            basis[metric] = f'etki yoğunlukla büyüyor ({", ".join(grows)})' if grows else 'etkinin yoğunlukla büyüdüğü gösterilemedi'
    out.append(f'H2 (süre): {basis["meanTravelTimeS"]}. H2 (hız): {basis["meanSpeedKmh"]}. Etkinin büyüme yönü için Page testine ve fark tablosuna bakın; '
               'yalnız "değişiyor" sonucu, yoğunlukla büyüdüğü anlamına gelmez.')
    return out


def html_report(result, plan, plan_hash):
    """analysis.md'nin çift tıklanınca açılan hali (dış bağlantı yok)."""
    from html import escape
    body, table = [], []

    def flush():
        if table:
            rows = [[escape(c.strip()) for c in row.strip().strip('|').split('|')] for row in table if not set(row) <= set('|- ')]
            head, *rest = rows
            body.append('<div class="t"><table><tr>' + ''.join(f'<th>{c}</th>' for c in head) + '</tr>'
                        + ''.join('<tr>' + ''.join(f'<td>{c}</td>' for c in r) + '</tr>' for r in rest) + '</table></div>')
            table.clear()
    for line in markdown(result, plan, plan_hash).splitlines():
        if line.startswith('|'):
            table.append(line)
            continue
        flush()
        text = escape(line).replace('**', '').replace('`', '')
        if line.startswith('## '):
            body.append(f'<h2>{text[3:]}</h2>')
        elif line.startswith('# '):
            body.append(f'<h1>{text[2:]}</h1>')
            body.append('<section><h2>Kısaca</h2><ul>' + ''.join(f'<li>{escape(s)}</li>' for s in plain_summary(result)) + '</ul>'
                        '<p class="k">S0: mevcut yollar · S1: bir yol kapalı · S2: yeni bağlantı yolu. Artı süre = yolculuk uzadı. '
                        'Tamamlanma: süre bitmeden hedefine ulaşan araçların oranı.</p></section>')
        elif line.startswith('> '):
            body.append(f'<p class="w">{text[5:]}</p>')
        elif line:
            body.append(f'<p>{text}</p>')
    flush()
    style = ('body{font:16px/1.5 system-ui,sans-serif;max-width:960px;margin:0 auto;padding:24px 16px;color:#16232b;background:#fff}'
             'table{border-collapse:collapse;width:100%;font-size:14px;font-variant-numeric:tabular-nums}th,td{padding:6px 10px;border-bottom:1px solid #d5dee2;text-align:left;white-space:nowrap}'
             'th{background:#eef3f5}.t{overflow-x:auto}.w{background:#fff1d6;border:1px solid #d9a441;padding:10px 14px;border-radius:6px}.k{color:#4b5d66}'
             '@media(prefers-color-scheme:dark){body{background:#11191e;color:#e3ecef}th{background:#1d2a31}th,td{border-color:#2d3c44}.w{background:#3a2d12}.k{color:#a9bac2}}')
    return f'<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Trafik deneyi sonuçları</title><style>{style}</style><body>{"".join(body)}</body></html>'


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    plan, plan_hash, frame = load(args.directory)
    result = {'plan_hash': plan_hash, 'kind': plan['kind'], **analyze(frame, plan['model']['seeds'])}
    (args.directory / 'analysis.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    (args.directory / 'analysis.md').write_text(markdown(result, plan, plan_hash), encoding='utf-8')
    (args.directory / 'sonuclar.html').write_text(html_report(result, plan, plan_hash), encoding='utf-8')
    print(f'Sonuc sayfasi: {(args.directory / "sonuclar.html").resolve()}')


if __name__ == '__main__':
    try:
        main()
    except ValueError as error:
        sys.exit(str(error))
