"""Trafik istatistikleri: etkisi bilinen yapay veriyle doğrulama."""
import unittest

import numpy as np
import pandas as pd

import analyze_traffic as at

SEEDS = list(range(202601, 202611))


def data(closure=(5, 15, 30), link=(-2, -6, -12), seed=1, noise=1.0, completed=100):
    """S1 ve S2'nin yoğunluğa göre etkisi bilinen 150 koşu."""
    rng, rows = np.random.default_rng(seed), []
    seed_effect = {s: rng.normal(0, 3) for s in SEEDS}
    for arm, scenario in sorted(at.EXPECTED):
        for i, density in enumerate(at.DENSITIES):
            for s in SEEDS:
                effect = closure[i] if scenario == 'S1' else link[i] if scenario == 'S2' else 0
                travel = 50 + 15 * i + seed_effect[s] + effect + rng.normal(0, noise)
                rows.append({'arm': arm, 'scenario': scenario, 'density': density, 'seed': s, 'meanTravelTimeS': travel,
                             'meanSpeedKmh': 60 - travel / 3, 'arrivals': 110, 'unroutable': 10, 'completedTotal': completed,
                             'inNetworkAtEnd': 0, 'backlogAtEnd': 0, 'gridlock': False})
    return pd.DataFrame(rows)


class AnalyzeTrafficTests(unittest.TestCase):
    def test_known_interaction_is_found_with_right_size(self):
        r = at.analyze(data(), SEEDS)['metrics']['meanTravelTimeS']
        self.assertLess(r['mixed_model']['p'], .001)
        self.assertLess(r['mixed_model']['lr_p'], .001)
        self.assertAlmostEqual(r['mixed_model']['coefficients']['senaryo[S1]']['estimate'], 5, delta=1.5)
        self.assertAlmostEqual(r['mixed_model']['residual_variance'], 1, delta=.5)
        self.assertAlmostEqual(r['paired']['S1-S0']['high']['mean'], 30, delta=1.5)
        self.assertAlmostEqual(r['paired']['S2-S0']['low']['mean'], -2, delta=1.5)
        self.assertTrue(r['paired']['S1-S0']['high']['wilcoxon']['significant'])
        self.assertTrue(r['page']['S1-S0']['significant'])
        self.assertTrue(r['page']['S2-S0']['significant'])
        lo, hi = r['paired']['S1-S0']['high']['ci95']
        self.assertTrue(lo < 30 < hi)

    def test_constant_effect_is_not_called_interaction(self):
        r = at.analyze(data(closure=(10, 10, 10), link=(-5, -5, -5)), SEEDS)['metrics']['meanTravelTimeS']
        self.assertGreater(r['mixed_model']['p'], .05)
        self.assertFalse(r['page']['S1-S0']['significant'])

    def test_page_is_one_sided(self):
        # Kapatma etkisi yoğunlukla küçülüyorsa H2 yönünde anlamlı çıkmamalı
        r = at.analyze(data(closure=(30, 15, 5)), SEEDS)['metrics']['meanTravelTimeS']
        self.assertGreater(r['page']['S1-S0']['p'], .9)

    def test_false_positive_rate_is_controlled(self):
        hits = sum(at.analyze(data(closure=(0, 0, 0), link=(0, 0, 0), seed=s), SEEDS)['metrics']['meanTravelTimeS']['mixed_model']['p'] < .05 for s in range(40))
        self.assertLess(hits, 8)  # beklenen ~2

    def test_bonferroni_and_zero_difference(self):
        self.assertEqual(at.holds(.01, 12)['p_bonferroni'], .12)
        self.assertEqual(at.holds(.5, 12)['p_bonferroni'], 1)
        frame = data()
        frame.loc[frame.scenario == 'S2', 'meanTravelTimeS'] = frame.loc[(frame.arm == 'main') & (frame.scenario == 'S0'), 'meanTravelTimeS'].to_numpy()
        r, _ = at.paired(frame, 'meanTravelTimeS', ('main', 'S2'), ('main', 'S0'), 'low', 12)
        self.assertEqual(r['wilcoxon']['p'], 1)
        self.assertIsNone(r['cohen_dz'])

    def test_incomplete_or_duplicate_data_is_refused(self):
        frame = data()
        for bad in (frame.iloc[1:], pd.concat([frame, frame.iloc[:1]]), frame.assign(meanTravelTimeS=np.nan)):
            with self.assertRaises(ValueError):
                at.analyze(bad, SEEDS)

    def test_low_completion_is_flagged(self):
        self.assertTrue(at.analyze(data(completed=50), SEEDS)['cautions'])
        self.assertFalse(at.analyze(data(completed=95), SEEDS)['cautions'])

    def test_report_marks_pilot(self):
        plan = {'kind': 'pilot', 'runs': 150, 'model': {'seeds': SEEDS}}
        self.assertIn('rapora girmez', at.markdown(at.analyze(data(), SEEDS), plan, 'a' * 64))
        self.assertNotIn('rapora girmez', at.markdown(at.analyze(data(), SEEDS), {**plan, 'kind': 'final'}, 'a' * 64))

    def test_html_page_has_all_tables_and_pilot_warning(self):
        plan = {'kind': 'pilot', 'runs': 150, 'model': {'seeds': SEEDS}}
        page = at.html_report(at.analyze(data(), SEEDS), plan, 'a' * 64)
        self.assertEqual(page.count('<table>'), 5)
        self.assertIn('rapora girmez', page)
        self.assertNotIn('**', page)
        self.assertNotIn('http', page)


if __name__ == '__main__':
    unittest.main()
