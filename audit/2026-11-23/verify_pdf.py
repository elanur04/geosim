"""Check full report text, page bounds and render contact sheets for revision 2."""
from pathlib import Path
import re
import json
from PIL import Image, ImageDraw
import pdfplumber
from pypdf import PdfReader

here = Path(__file__).resolve().parent
root = here.parents[1]
tmp = root/'tmp/pdfs/revision2'
pdf = root/'output/pdf/GeoSim_Test_Raporu_ve_6_Haftalik_Plan_2026-11-23_v2.pdf'
names = ['README.md','hata-kaydi.md','test-matrisi.md','6-haftalik-yol-haritasi.md','guncel-rapor-dogrulamasi.md']
compact = lambda value: ''.join(c.lower() for c in value if c.isalnum())
reader = PdfReader(pdf)
body_text = []
headers = {'GEOSIM / PROJE DENETİMİ','Test raporu','Hata kaydı','Test matrisi',
           'Yapılacaklar planı','Güncel kaynak doğrulaması','İçindekiler'}
for n, page in enumerate(reader.pages, 1):
    lines = (page.extract_text() or '').splitlines()
    body_text.append('\n'.join(line for line in lines
                               if line.strip() not in headers and line.strip() != str(n)
                               and not line.startswith('23 Kasım 2026 | Revizyon 2 |')))
alltext = compact('\n'.join(body_text))
overflow, badchars, missing = [], [], []
with pdfplumber.open(pdf) as doc:
    for n, page in enumerate(doc.pages, 1):
        for c in page.chars:
            if 45 < c['top'] < page.height-40 and (c['x0'] < 40 or c['x1'] > page.width-40):
                overflow.append({'page': n, 'text': c['text'], 'x0': c['x0'], 'x1': c['x1']})
            if c['text'] in ['\ufffd','\u25a0','\x00']:
                badchars.append({'page': n, 'text': c['text']})
checked = 0
for name in names:
    for no, line in enumerate((here/name).read_text(encoding='utf-8').splitlines(), 1):
        if not line.strip() or line.startswith('# ') or line.startswith('```'):
            continue
        if line.startswith('|') and all(c in '|:- ' for c in line):
            continue
        def links(m):
            label, target = m.groups()
            return label if target in names or target.startswith('https://') else label+' ('+target+')'
        line = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', links, line)
        line = re.sub(r'^(?:#+\s+|-\s+(?:\[ \]\s*)?|\d+\.\s+)', '', line)
        for part in line.strip('|').split('|'):
            target = compact(part)
            if len(target) < 5:
                continue
            checked += 1
            if target not in alltext:
                missing.append({'file': name, 'line': no, 'text': part})

files = sorted(tmp.glob('page-*.png'))[:len(reader.pages)]
for start in range(0, len(files), 12):
    subset = files[start:start+12]
    sheet = Image.new('RGB', (900, ((len(subset)+2)//3)*450), '#dce3e8')
    drawer = ImageDraw.Draw(sheet)
    for i, path in enumerate(subset):
        im = Image.open(path).convert('RGB')
        im.thumbnail((282,410))
        x,y = (i%3)*300+9, (i//3)*450+23
        sheet.paste(im, (x,y))
        drawer.text((x,y-17), f'Page {start+i+1}', fill='#163044')
    sheet.save(tmp/f'contact-{start//12+1}.png')

result = {'pages': len(reader.pages), 'checked_text_fragments': checked,
          'missing_fragments': missing, 'text_overflow': overflow,
          'replacement_or_box_characters': badchars, 'rendered_pages': len(files)}
(here/'pdf-export-validation-v2.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(result, ensure_ascii=False, indent=2))
