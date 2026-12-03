# -*- coding: utf-8 -*-
"""Generate M0 DOCX/XLSX/PPTX samples without external services."""
import os
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Inches, Pt
from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.formatting.rule import ColorScaleRule
from pptx import Presentation
from pptx.util import Inches as PInches, Pt as PPt
from pptx.dml.color import RGBColor

HERE = Path(__file__).resolve().parent
SAMPLES = HERE / "samples"
SAMPLES.mkdir(parents=True, exist_ok=True)


def make_image(path: Path):
    img = Image.new("RGB", (720, 300), (238, 242, 248))
    draw = ImageDraw.Draw(img)
    draw.rectangle([20, 20, 700, 280], outline=(70, 110, 180), width=4)
    font = None
    for candidate in (r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simsun.ttc"):
        try:
            font = ImageFont.truetype(candidate, 56)
            break
        except Exception:
            pass
    text = "M0 测试图片"
    if font:
        draw.text((60, 110), text, fill=(30, 60, 120), font=font)
    else:
        draw.text((60, 120), "M0 Test Image", fill=(30, 60, 120))
    img.save(path)


def set_cn_font(run, name="微软雅黑", size=None):
    run.font.name = name
    run._element.rPr.rFonts.set(qn("w:eastAsia"), name)
    if size:
        run.font.size = Pt(size)


def make_docx(path: Path, image: Path):
    doc = Document()
    section = doc.sections[0]
    section.top_margin = Inches(1)
    section.bottom_margin = Inches(1)

    header = section.header.paragraphs[0]
    header.text = "M0 页眉：ONLYOFFICE Personal Opener"
    header.alignment = WD_ALIGN_PARAGRAPH.CENTER
    set_cn_font(header.runs[0], size=9)

    footer = section.footer.paragraphs[0]
    footer.text = "M0 页脚：本地测试文档"
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    set_cn_font(footer.runs[0], size=9)

    title = doc.add_heading("", level=0)
    run = title.add_run("M0 中文测试文档")
    set_cn_font(run, size=26)
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r = p.add_run("用于验证 docx 打开、编辑、保存与恢复副本")
    set_cn_font(r, size=11)

    doc.add_paragraph()
    p = doc.add_paragraph()
    r = p.add_run("一、段落与字体")
    set_cn_font(r, size=16)
    r.bold = True

    p = doc.add_paragraph()
    r = p.add_run("这是一段中文正文，包含标点、数字 123456 和 English words。")
    set_cn_font(r, size=12)

    p = doc.add_paragraph()
    r = p.add_run("第二段用于测试编辑：请在这里插入“M0编辑测试”。")
    set_cn_font(r, size=12)

    p = doc.add_paragraph()
    r = p.add_run("二、表格")
    set_cn_font(r, size=16)
    r.bold = True

    table = doc.add_table(rows=4, cols=3)
    table.style = "Table Grid"
    values = [
        ["项目", "数量", "金额"],
        ["A 产品", "10", "1,200.00"],
        ["B 产品", "20", "3,400.00"],
        ["合计", "30", "4,600.00"],
    ]
    for i, row in enumerate(values):
        for j, value in enumerate(row):
            cell = table.cell(i, j)
            cell.text = ""
            r = cell.paragraphs[0].add_run(value)
            set_cn_font(r, size=11)
            if i == 0:
                r.bold = True
            cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER

    p = doc.add_paragraph()
    r = p.add_run("三、图片")
    set_cn_font(r, size=16)
    r.bold = True
    doc.add_picture(str(image), width=Inches(4.6))

    doc.add_page_break()
    p = doc.add_paragraph()
    r = p.add_run("四、第二页")
    set_cn_font(r, size=16)
    r.bold = True

    for i in range(1, 8):
        p = doc.add_paragraph()
        r = p.add_run(f"第 {i} 段：中文排版、行距、分页与保存回写的回归内容。")
        set_cn_font(r, size=12)

    doc.save(path)


def make_xlsx(path: Path):
    wb = Workbook()
    ws = wb.active
    ws.title = "销售数据"

    ws["A1"] = "M0 Excel 测试"
    ws["A1"].font = ws["A1"].font.copy(bold=True, size=16)
    headers = ["产品", "数量", "单价", "金额"]
    for col, value in enumerate(headers, 1):
        cell = ws.cell(row=2, column=col, value=value)
        cell.font = cell.font.copy(bold=True)

    rows = [
        ("A 产品", 10, 120),
        ("B 产品", 20, 170),
        ("C 产品", 30, 90),
        ("D 产品", 15, 210),
    ]
    for i, (name, qty, price) in enumerate(rows, start=3):
        ws.cell(row=i, column=1, value=name)
        ws.cell(row=i, column=2, value=qty)
        ws.cell(row=i, column=3, value=price)
        ws.cell(row=i, column=4, value=f"=B{i}*C{i}")

    ws["A8"] = "合计"
    ws["B8"] = "=SUM(B3:B6)"
    ws["D8"] = "=SUM(D3:D6)"
    ws["A8"].font = ws["A8"].font.copy(bold=True)
    ws["B8"].font = ws["B8"].font.copy(bold=True)
    ws["D8"].font = ws["D8"].font.copy(bold=True)

    ws.column_dimensions["A"].width = 16
    ws.column_dimensions["B"].width = 12
    ws.column_dimensions["C"].width = 12
    ws.column_dimensions["D"].width = 16
    ws.freeze_panes = "A3"
    ws.auto_filter.ref = "A2:D8"

    ws.conditional_formatting.add(
        "D3:D8",
        ColorScaleRule(start_type="min", start_color="F8696B",
                       mid_type="percentile", mid_value=50, mid_color="FFEB84",
                       end_type="max", end_color="63BE7B")
    )

    chart = BarChart()
    chart.type = "col"
    chart.title = "销售金额"
    chart.y_axis.title = "金额"
    chart.x_axis.title = "产品"
    data = Reference(ws, min_col=4, min_row=2, max_row=6)
    cats = Reference(ws, min_col=1, min_row=3, max_row=6)
    chart.add_data(data, titles_from_data=True)
    chart.set_categories(cats)
    chart.height = 8
    chart.width = 16
    ws.add_chart(chart, "F2")

    ws2 = wb.create_sheet("说明")
    ws2["A1"] = "M0 用于验证 xlsx 打开、编辑、保存与恢复副本"
    ws2.column_dimensions["A"].width = 60

    wb.save(path)


def make_pptx(path: Path, image: Path):
    prs = Presentation()
    prs.slide_width = PInches(13.333)
    prs.slide_height = PInches(7.5)

    # Title slide
    slide = prs.slides.add_slide(prs.slide_layouts[0])
    slide.shapes.title.text = "M0 中文演示文稿"
    slide.shapes.title.text_frame.paragraphs[0].font.size = PPt(40)
    slide.shapes.title.text_frame.paragraphs[0].font.name = "微软雅黑"
    slide.placeholders[1].text = "ONLYOFFICE Personal Opener · 本地测试"
    slide.placeholders[1].text_frame.paragraphs[0].font.size = PPt(20)
    slide.placeholders[1].text_frame.paragraphs[0].font.name = "微软雅黑"

    # Content slide
    slide = prs.slides.add_slide(prs.slide_layouts[1])
    slide.shapes.title.text = "测试要点"
    slide.shapes.title.text_frame.paragraphs[0].font.name = "微软雅黑"
    body = slide.placeholders[1].text_frame
    body.text = "打开与渲染"
    for text in ["中文与主题", "表格与图片", "保存与恢复"]:
        p = body.add_paragraph()
        p.text = text
        p.font.size = PPt(20)
        p.font.name = "微软雅黑"

    # Table + image slide
    slide = prs.slides.add_slide(prs.slide_layouts[5])
    slide.shapes.title.text = "表格与图片"
    slide.shapes.title.text_frame.paragraphs[0].font.name = "微软雅黑"

    rows, cols = 3, 3
    left, top, width, height = PInches(0.8), PInches(1.8), PInches(6.2), PInches(1.6)
    table_shape = slide.shapes.add_table(rows, cols, left, top, width, height)
    table = table_shape.table
    values = [["项目", "数量", "金额"], ["A", "10", "1200"], ["B", "20", "3400"]]
    for i in range(rows):
        for j in range(cols):
            table.cell(i, j).text = values[i][j]

    slide.shapes.add_picture(str(image), PInches(7.2), PInches(1.8), width=PInches(5.2))

    notes = slide.notes_slide.notes_text_frame
    notes.text = "M0 备注：验证 pptx 保存后备注、表格、图片仍在。"

    prs.save(path)


def main():
    image = SAMPLES / "m0-image.png"
    if not image.exists():
        make_image(image)

    make_docx(SAMPLES / "docx-basic.docx", image)
    make_xlsx(SAMPLES / "xlsx-basic.xlsx")
    make_pptx(SAMPLES / "pptx-basic.pptx", image)

    for path in sorted(SAMPLES.glob("*")):
        print(f"{path.name}: {path.stat().st_size} bytes")


if __name__ == "__main__":
    main()
