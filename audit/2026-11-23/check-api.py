"""Read-only live probes plus one ordinary analysis; no user workspace mutations."""
import json
import pathlib
import time
import requests

out = pathlib.Path(__file__).resolve().parent
base = 'http://localhost:8000'
checks = []
def check(name, method, path, body=None):
    started = time.perf_counter()
    r = requests.request(method, base + path, json=body, timeout=120)
    elapsed = time.perf_counter() - started
    try: data = r.json()
    except ValueError: data = None
    row = {'name': name, 'status': r.status_code, 'seconds': round(elapsed, 3)}
    if path == '/analyze' and r.ok:
        (out / ('analysis-fast.json' if body.get('include_ai') is False else 'analysis-hybrid.json')).write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
        m = data.get('meta', {})
        row.update(features=len(data.get('features', [])), meta={k:m.get(k) for k in ['analysis_run_id','model_provider','tiles','failed_tiles','osm_layer_source','osm_input_complete','roboflow_error','timings','cache_hit']})
    elif not r.ok:
        row['detail'] = data
    checks.append(row)
    print(json.dumps(row, ensure_ascii=False), flush=True)
    return data

check('model status', 'GET', '/model-status')
check('missing region', 'GET', '/api/regions/qa-nonexistent-20261123')
check('invalid revision', 'GET', '/api/regions/bartin?revision=0')
check('invalid archive id', 'GET', '/api/analysis-runs/not-a-valid-run')
check('invalid analyze latitude', 'POST', '/analyze', {'latitude': 89, 'longitude': 28.95, 'zoom': 17, 'include_ai': False})
check('invalid analyze provider', 'POST', '/analyze', {'latitude': 41, 'longitude': 28.95, 'zoom': 17, 'model_provider': 'not-a-provider', 'include_ai': False})
params = {'latitude':41.0295,'longitude':28.9485,'zoom':17,'confidence':.4,'model_provider':'roboflow','processing_profile':'conservative'}
check('Balat fast analysis', 'POST', '/analyze', {**params,'include_ai':False})
check('Balat hybrid analysis', 'POST', '/analyze', {**params,'include_ai':True})
check('Balat hybrid repeat/cache', 'POST', '/analyze', {**params,'include_ai':True})
(out / 'api-checks.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2), encoding='utf-8')
