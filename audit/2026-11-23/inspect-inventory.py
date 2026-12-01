import collections
import hashlib
import json
import pathlib
import sqlite3

out = pathlib.Path(__file__).resolve().parent
project = out.parent.parent
archive = project / 'backend/data/analysis_runs'
manifests = []
for path in archive.glob('*/manifest.json'):
    try:
        manifests.append(json.loads(path.read_text(encoding='utf-8')))
    except (ValueError, OSError):
        pass
references = []
dbpath = project / 'backend/data/references.sqlite3'
if dbpath.exists():
    with sqlite3.connect(dbpath.as_uri() + '?mode=ro', uri=True) as db:
        rows = db.execute('SELECT r.payload FROM reference_versions r WHERE revision=(SELECT MAX(revision) FROM reference_versions WHERE run_id=r.run_id)').fetchall()
    for row in rows:
        item = json.loads(row[0])
        meta = item['collection'].get('meta', {})
        references.append({'run': item['analysis_run_id'], 'revision': item['revision'], 'buildings': len(item['collection']['features']),
                           'role': meta.get('dataset_role'), 'complete': meta.get('reference_complete'),
                           'reviewed_at': meta.get('reviewed_at'), 'review_fraction': meta.get('second_reviewer_fraction')})
checks = []
for m in sorted(manifests, key=lambda m: m['id'], reverse=True)[:3]:
    for name, artifact in m['artifacts'].items():
        path = archive / m['id'] / name
        checks.append({'run': m['id'], 'artifact': name, 'valid': path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == artifact['sha256']})
result = {'archive_count': len(manifests), 'status_counts': dict(collections.Counter(m['status'] for m in manifests)),
          'provider_counts': dict(collections.Counter(m.get('model_provider', 'unknown') for m in manifests)),
          'reference_count': len(references), 'references': references, 'latest_three_integrity': checks}
(out / 'inventory.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps({**result, 'latest_three_integrity': {'checked': len(checks), 'failed': sum(not c['valid'] for c in checks)}}, ensure_ascii=False, indent=2))
