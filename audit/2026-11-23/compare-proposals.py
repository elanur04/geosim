"""Compare the originally audited proposal with the user-designated current PDF."""
from pathlib import Path
import difflib
import hashlib
import json
import re
from pypdf import PdfReader

out = Path(__file__).resolve().parent
old = Path('C:/Users/ELANUR BEYCAN/Downloads/1919B012605626_ELANUR BEYCAN_arastirma_onerisi (8).pdf')
current = Path('C:/Users/ELANUR BEYCAN/Downloads/tübitak_rapor.pdf')
documents = []
for path in [old, current]:
    data = path.read_bytes()
    reader = PdfReader(path)
    pages = [p.extract_text() or '' for p in reader.pages]
    documents.append({'name': path.name, 'sha256': hashlib.sha256(data).hexdigest(),
                      'pages': pages, 'bytes': len(data)})

a, b = documents
text_a, text_b = '\n'.join(a['pages']), '\n'.join(b['pages'])
normalize = lambda s: re.sub(r'\s+', ' ', s).strip()
diff = list(difflib.unified_diff(text_a.splitlines(), text_b.splitlines(),
                               fromfile=a['name'], tofile=b['name'], lineterm=''))
result = {
    'original': {k: v for k, v in a.items() if k != 'pages'},
    'current': {k: v for k, v in b.items() if k != 'pages'},
    'original_page_count': len(a['pages']), 'current_page_count': len(b['pages']),
    'identical_pdf_bytes': a['sha256'] == b['sha256'],
    'identical_extracted_text': text_a == text_b,
    'identical_whitespace_normalized_text': normalize(text_a) == normalize(text_b),
    'changed_pages': [i+1 for i in range(max(len(a['pages']), len(b['pages'])))
                      if i >= len(a['pages']) or i >= len(b['pages']) or
                      normalize(a['pages'][i]) != normalize(b['pages'][i])],
    'diff_line_count': len(diff),
}
(out / 'tubitak-current-source.txt').write_text(
    '\n\n'.join(f'PAGE {i+1}\n{text}' for i, text in enumerate(b['pages'])), encoding='utf-8')
(out / 'tubitak-version-diff.txt').write_text('\n'.join(diff), encoding='utf-8')
(out / 'tubitak-version-comparison.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(result, ensure_ascii=False, indent=2))
if diff:
    print('\n'.join(diff[:260]))
