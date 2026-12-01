"""Typeset the four complete GeoSim audit documents as one navigable PDF."""
from pathlib import Path
import html
import json
import re
import textwrap

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate, Frame, PageTemplate, Paragraph, Spacer, PageBreak,
    Table, TableStyle, KeepTogether, XPreformatted, CondPageBreak,
)
from reportlab.platypus.tableofcontents import TableOfContents
from pypdf import PdfReader

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = ROOT / "output" / "pdf"
TMP = ROOT / "tmp" / "pdfs"
OUT.mkdir(parents=True, exist_ok=True)
TMP.mkdir(parents=True, exist_ok=True)
PDF = OUT / "GeoSim_Test_Raporu_ve_6_Haftalik_Plan_2026-11-23_v2.pdf"

FONTDIR = Path("C:/Windows/Fonts")
for name, filename in (("Arial", "arial.ttf"), ("Arial-Bold", "arialbd.ttf"),
                       ("Arial-Italic", "ariali.ttf"), ("Arial-BoldItalic", "arialbi.ttf"),
                       ("Consolas", "consola.ttf")):
    pdfmetrics.registerFont(TTFont(name, str(FONTDIR / filename)))
pdfmetrics.registerFontFamily("Arial", normal="Arial", bold="Arial-Bold",
                              italic="Arial-Italic", boldItalic="Arial-BoldItalic")

NAVY = colors.HexColor("#163044")
TEAL = colors.HexColor("#087E8B")
INK = colors.HexColor("#253747")
MUTED = colors.HexColor("#627382")
PALE = colors.HexColor("#F2F6F8")
LINE = colors.HexColor("#D8E1E7")
W, H = A4
MARGIN = 43
WIDTH = W - 2 * MARGIN

styles = {
    "body": ParagraphStyle("body", fontName="Arial", fontSize=9.6, leading=13.2,
                           textColor=INK, spaceAfter=5.5, splitLongWords=True,
                           allowWidows=0, allowOrphans=0),
    "h1": ParagraphStyle("h1", fontName="Arial-Bold", fontSize=22, leading=28,
                         textColor=NAVY, spaceBefore=3, spaceAfter=15, keepWithNext=True),
    "h2": ParagraphStyle("h2", fontName="Arial-Bold", fontSize=13.2, leading=18,
                         textColor=NAVY, spaceBefore=11, spaceAfter=7, keepWithNext=True),
    "h3": ParagraphStyle("h3", fontName="Arial-Bold", fontSize=11, leading=15.4,
                         textColor=TEAL, spaceBefore=11, spaceAfter=6, keepWithNext=True),
    "small": ParagraphStyle("small", fontName="Arial", fontSize=8.5, leading=12,
                            textColor=MUTED, spaceAfter=6),
    "kicker": ParagraphStyle("kicker", fontName="Arial-Bold", fontSize=10, leading=14,
                             textColor=TEAL, spaceAfter=10, keepWithNext=True),
    "table": ParagraphStyle("table", fontName="Arial", fontSize=8.4, leading=11.8,
                            textColor=INK, spaceAfter=0, splitLongWords=True),
    "th": ParagraphStyle("th", fontName="Arial-Bold", fontSize=8.4, leading=11.8,
                         textColor=colors.white, spaceAfter=0),
    "code": ParagraphStyle("code", fontName="Consolas", fontSize=7.8, leading=11,
                           textColor=INK, backColor=PALE, borderPadding=8,
                           spaceBefore=3, spaceAfter=10),
}
styles["bullet"] = ParagraphStyle("bullet", parent=styles["body"], leftIndent=13,
                                  firstLineIndent=0, bulletIndent=1, spaceAfter=4)

FILES = [
    ("README.md", "sec_report", "01", "Ana test raporu", "Test raporu"),
    ("hata-kaydi.md", "sec_findings", "02", "Ayrıntılı hata kaydı", "Hata kaydı"),
    ("test-matrisi.md", "sec_matrix", "03", "Test matrisi ve kabul adımları", "Test matrisi"),
    ("6-haftalik-yol-haritasi.md", "sec_plan", "04", "Altı haftalık yapılacaklar planı", "Yapılacaklar planı"),
    ("guncel-rapor-dogrulamasi.md", "sec_verification", "05", "Güncel kaynak ve tekrar kontrolü", "Güncel kaynak doğrulaması"),
]
LINKS = {name: key for name, key, *_ in FILES}

def norm(text):
    return text.replace("\u2011", "-").replace("\u2013", "-").replace("\u2014", "-").replace("\u00a0", " ")

TOKEN = re.compile(r"(`[^`]+`|\[[^\]]+\]\([^\)]+\)|\*\*[^*]+\*\*)")
def inline(text):
    parts = []
    for token in TOKEN.split(norm(text)):
        if token.startswith("`") and token.endswith("`"):
            parts.append('<font name="Consolas" size="8">' + html.escape(token[1:-1]) + '</font>')
        elif token.startswith("**") and token.endswith("**"):
            parts.append('<b>' + inline(token[2:-2]) + '</b>')
        elif re.fullmatch(r"\[[^\]]+\]\([^\)]+\)", token):
            match = re.fullmatch(r"\[([^\]]+)\]\(([^\)]+)\)", token)
            label, target = match.groups()
            if target in LINKS:
                parts.append(f'<link href="#{LINKS[target]}" color="#087E8B">{inline(label)}</link>')
            elif target.startswith("https://"):
                parts.append(f'<link href="{html.escape(target, quote=True)}" color="#087E8B">{inline(label)}</link>')
            else:
                parts.append(inline(label) + ' <font color="#627382">(' + html.escape(target) + ')</font>')
        else:
            parts.append(html.escape(token))
    return ''.join(parts)

def para(text, style="body", **kwargs):
    return Paragraph(inline(text), styles[style], **kwargs)

def widths(headers):
    if len(headers) == 2:
        return [WIDTH * .30, WIDTH * .70]
    if len(headers) == 3:
        if headers[0] == "Kontrol":
            return [WIDTH * .27, WIDTH * .30, WIDTH * .43]
        return [WIDTH * .34, WIDTH * .32, WIDTH * .34]
    if headers[0] == "Kimlik":
        return [WIDTH * x for x in (.10, .09, .50, .31)]
    if headers[0] == "Ekran":
        return [WIDTH * x for x in (.15, .22, .29, .34)]
    if headers[0] == "İş grubu":
        return [WIDTH * x for x in (.35, .19, .16, .30)]
    return [WIDTH / len(headers)] * len(headers)

def table(lines):
    rows = [[cell.strip() for cell in line.strip().strip('|').split('|')] for line in lines]
    rows = [row for row in rows if not all(re.fullmatch(r":?-+:?", c.replace(' ', '')) for c in row)]
    data = [[para(c, "th" if r == 0 else "table") for c in row] for r, row in enumerate(rows)]
    t = Table(data, colWidths=widths(rows[0]), repeatRows=1, hAlign="LEFT", spaceBefore=4,
              spaceAfter=11, splitByRow=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), NAVY),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, PALE]),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ("LINEBELOW", (0, 0), (-1, 0), .5, NAVY),
        ("LINEBELOW", (0, 1), (-1, -1), .35, LINE),
    ]))
    return t

class AuditDoc(BaseDocTemplate):
    def __init__(self, filename):
        super().__init__(str(filename), pagesize=A4, leftMargin=MARGIN, rightMargin=MARGIN,
                         topMargin=52, bottomMargin=46, title="GeoSim - Test Raporu ve 6 Haftalık Plan",
                         author="GeoSim Proje Denetimi", subject="23 Kasım 2026 - Test, hata kaydı ve teslim planı")
        self.section_label = "İçindekiler"
        self.section_pages = {}
        frame = Frame(MARGIN, 46, WIDTH, H - 98, leftPadding=0, bottomPadding=0,
                      rightPadding=0, topPadding=0, id="normal")
        self.addPageTemplates(PageTemplate(id="all", frames=[frame], onPageEnd=self.decorate))

    def beforeDocument(self):
        self.section_label = "İçindekiler"
        self.section_pages = {}

    def afterFlowable(self, flowable):
        if not hasattr(flowable, "bookmark"):
            return
        key = flowable.bookmark
        level = getattr(flowable, "outline_level", 0)
        text = flowable.getPlainText()
        self.canv.bookmarkPage(key)
        self.canv.addOutlineEntry(text, key, level=level, closed=level > 0)
        if getattr(flowable, "section_name", None):
            self.section_label = flowable.section_name
            self.section_pages[key] = self.page
            self.notify('TOCEntry', (0, text, self.page, key))

    def decorate(self, canvas, doc):
        canvas.saveState()
        if doc.page > 1:
            canvas.setStrokeColor(LINE)
            canvas.setLineWidth(.5)
            canvas.line(MARGIN, H - 32, W - MARGIN, H - 32)
            canvas.setFont("Arial-Bold", 8)
            canvas.setFillColor(NAVY)
            canvas.drawString(MARGIN, H - 24, "GEOSIM / PROJE DENETİMİ")
            canvas.setFont("Arial", 8)
            canvas.setFillColor(MUTED)
            canvas.drawRightString(W - MARGIN, H - 24, self.section_label)
        canvas.setFont("Arial", 7.5)
        canvas.setFillColor(MUTED)
        canvas.drawString(MARGIN, 25, "23 Kasım 2026 | Revizyon 2 | Çalışma kopyası incelemesi")
        canvas.drawRightString(W - MARGIN, 25, str(doc.page))
        canvas.restoreState()

def markdown(filename, key, number, title, short):
    lines = (HERE / filename).read_text(encoding="utf-8").splitlines()
    result = [para(f"BÖLÜM {number}", "kicker")]
    heading = para(title, "h1")
    heading.bookmark = key
    heading.section_name = short
    heading.outline_level = 0
    result.append(heading)
    idx = 0
    subidx = 0
    first_title = True
    while idx < len(lines):
        line = lines[idx].strip()
        if not line:
            idx += 1
            continue
        if line.startswith("# ") and first_title:
            first_title = False
            idx += 1
            continue
        if line.startswith("```"):
            idx += 1
            code = []
            while idx < len(lines) and not lines[idx].startswith("```"):
                code.append(norm(lines[idx]))
                idx += 1
            wrapped = '\n'.join('\n'.join(textwrap.wrap(line, width=98,
                                  replace_whitespace=False, drop_whitespace=False,
                                  subsequent_indent='  ')) for line in code)
            result.append(XPreformatted(html.escape(wrapped), styles["code"]))
            idx += 1
            continue
        if line.startswith('|'):
            table_lines = []
            while idx < len(lines) and lines[idx].strip().startswith('|'):
                table_lines.append(lines[idx])
                idx += 1
            result.append(table(table_lines))
            continue
        h = re.match(r"^(#{2,3})\s+(.+)", line)
        if h:
            subidx += 1
            p = para(h[2], "h2" if len(h[1]) == 2 else "h3")
            following = next((value.strip() for value in lines[idx+1:] if value.strip()), '')
            if following.startswith('|'):
                p.keepWithNext = False
                result.append(CondPageBreak(105))
            p.bookmark = f"{key}_{subidx}"
            p.outline_level = len(h[1]) - 1
            result.append(p)
            idx += 1
            continue
        bullet = re.match(r"^(-|\d+\.)\s+(.+)", line)
        if bullet:
            text = bullet[2]
            marker = "-" if bullet[1] == "-" else bullet[1]
            if text.startswith("[ ] "):
                marker, text = "[ ]", text[4:]
            result.append(para(text, "bullet", bulletText=marker))
            idx += 1
            continue
        text = [line]
        idx += 1
        while idx < len(lines) and lines[idx].strip() and not re.match(r"^(#|\||```|- |\d+\. )", lines[idx].strip()):
            text.append(lines[idx].strip())
            idx += 1
        result.append(para(' '.join(text)))
    if filename == 'hata-kaydi.md':
        grouped = []
        block = []
        for item in result:
            is_heading = isinstance(item, Paragraph) and getattr(item, 'outline_level', None) == 1
            if is_heading and block:
                grouped.append(KeepTogether(block))
                block = []
            if is_heading and item.getPlainText().startswith('QA-'):
                block = [item]
            elif block:
                block.append(item)
            else:
                grouped.append(item)
        if block:
            grouped.append(KeepTogether(block))
        result = grouped
    return result

story = [Spacer(1, 45), para("GEOSIM / 23 KASIM 2026 / REVİZYON 2", "kicker")]
cover_style = ParagraphStyle("cover", parent=styles["h1"], fontSize=31, leading=39, spaceAfter=20)
story.append(Paragraph("Test raporu ve<br/>6 haftalık teslim planı", cover_style))
story.append(para("TÜBİTAK araştırma önerisiyle karşılaştırmalı<br/>yerel uygulama denetimi".replace("<br/>", " ")))
story.append(Spacer(1, 20))
cards = [[para("26", "h1"), para("9", "h1"), para("2", "h1")],
         [para("İlk denetimdeki bulgu", "small"), para("Tekrarında üretilmeyen", "small"), para("Tekrarında süren", "small")]]
card = Table(cards, colWidths=[WIDTH / 3] * 3)
card.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), PALE),
                         ("LEFTPADDING", (0, 0), (-1, -1), 15),
                         ("TOPPADDING", (0, 0), (-1, 0), 15),
                         ("BOTTOMPADDING", (0, 1), (-1, 1), 12),
                         ("VALIGN", (0, 0), (-1, -1), "TOP")]))
story += [card, Spacer(1, 24)]
story.append(para("11 bulgu kısmi tekrar kontrolünden geçti. Kalan 15 bulgu bu turda yeniden denetlenmedi; sayılar tam tarayıcı kabulü veya güncel toplam açık hata sayısı değildir.", "small"))
story.append(para("Değerlendirme", "h2"))
story.append(para("Çalışan bir prototip mevcut. Bilimsel sonuçları kesinleştirmeden önce veri doğruluğu, referans üretimi ve deney akışındaki eksikler kapatılmalı."))
story.append(para("Kapsam sınırı", "h2"))
story.append(para("Kod, API ve otomatik kontroller yapıldı. Gerçek tarayıcı kabul testi erişim engeli nedeniyle tamamlanmadı; açık adımlar test matrisinde işaretli."))
story.append(Spacer(1, 16))
story.append(para("Planlama dönemi: 23 Kasım 2026 - 3 Ocak 2027. Bu aralık, belirtilen altı haftanın planlama karşılığıdır; resmî teslim tarihi kabul edilmez.", "small"))
story.append(PageBreak())
story.append(para("İçindekiler", "h1"))
toc = TableOfContents()
toc.levelStyles = [ParagraphStyle("toc", fontName="Arial-Bold", fontSize=11.3, leading=17,
                                 textColor=NAVY, spaceBefore=15, leftIndent=0,
                                 firstLineIndent=0)]
story += [toc, Spacer(1, 26), para("Bu dosyanın kapsamı", "h2"),
          para("Dört raporun güncel öneriyle açıklığa kavuşturulmuş metinleri ve kaynak doğrulama eki birleştirildi: ana rapor, hata kaydı, test matrisi, altı haftalık plan ve tekrar kontrolü. İlk rapor ayrı dosyada korunur. İçindekiler ve PDF yer imleri bölümlere geçiş sağlar."),
          para("Hata kaydındaki her madde; öncelik, kanıt düzeyi, kaynak, tekrar adımları, gözlenen sonuç, düzeltme önerisi ve kapanış ölçütü içerir. Yol haritasında görev listesi, süre varsayımları ve haftalık kabul koşulları bulunur."),
          para("Teknik kanıtların konumu", "h2"),
          para("JSON sonuçları, tekrar üretim betikleri ve kaynak dosya özeti proje içindeki audit/2026-11-23 klasöründedir. Metin içinde bu dosyaların adları korunmuştur. Bu PDF raporları içerir; çalıştırılabilir teknik kanıtlar ilgili klasörde bulunur.", "small")]
for source in FILES:
    story.append(PageBreak())
    story.extend(markdown(*source))

doc = AuditDoc(PDF)
doc.multiBuild(story)
reader = PdfReader(PDF)
text = '\n'.join(page.extract_text() or '' for page in reader.pages)
expected = ["QA-01", "QA-27", "QA-05", "14 gün", "150", "225", "Hafta 6", "TÜBİTAK", "Simülasyon"]
missing = [item for item in expected if item not in text]
assert not missing, missing
assert len(reader.pages) > 15
assert all(len(page.extract_text() or '') > 80 for page in reader.pages)
summary = {"pdf": str(PDF), "pages": len(reader.pages), "bytes": PDF.stat().st_size,
           "sections": doc.section_pages, "missing_checks": missing}
(TMP / "pdf-validation.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
(TMP / "extracted.txt").write_text(text, encoding="utf-8")
print(json.dumps(summary, ensure_ascii=False, indent=2))
