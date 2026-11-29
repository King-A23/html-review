"""Generate two small, independently editable review decks with python-pptx and Pillow."""
from io import BytesIO
from pathlib import Path
import sys
from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR
from pptx.util import Inches, Pt

destination = Path(sys.argv[1])
destination.mkdir(parents=True, exist_ok=True)
prs = Presentation()
prs.slide_width, prs.slide_height = Inches(12), Inches(6.75)

def text(slide, name, value, x, y, w, h, size=22):
    shape = slide.shapes.add_textbox(*map(Inches, (x, y, w, h)))
    shape.name = name
    shape.text = value
    shape.text_frame.paragraphs[0].font.size = Pt(size)
    return shape

def slide(title):
    item = prs.slides.add_slide(prs.slide_layouts[6])
    text(item, '页面标题', title, .5, .3, 11, .7, 32)
    return item

def image(color):
    canvas = Image.new('RGB', (180, 90), color)
    ImageDraw.Draw(canvas).ellipse((64,18,115,69), fill='white')
    buf = BytesIO()
    canvas.save(buf, 'PNG'); buf.seek(0)
    return buf

s = slide('项目审阅')
text(s, '封面说明', '季度预算与项目交付', .6, 1.8, 9, 1)
s = slide('资源计划')
table = s.shapes.add_table(3,3,Inches(.6),Inches(1.6), Inches(8), Inches(2.8)).table
table.cell(0,0).merge(table.cell(0,2))
for r,c,label in [(0,0,'资源计划'),(1,0,'区域'),(1,1,'第一季度'),(1,2,'第二季度'),(2,0,'华东'),(2,1,'120'),(2,2,'150')]:
    table.cell(r,c).text = label
s = slide('营收趋势')
dataset = CategoryChartData()
dataset.categories = ['第一季度','第二季度','第三季度']
dataset.add_series('华东',(120,150,180))
dataset.add_series('华南',(110,130,160))
chart = s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(1.3), Inches(9), Inches(4.6), dataset).chart
s = slide('方案示意')
pic = s.shapes.add_picture(image('#28746d'), Inches(1.2), Inches(2), Inches(3), Inches(1.5))
pic.rotation = 18
pic.crop_left = .1
g = s.shapes.add_group_shape()
sub = g.shapes.add_group_shape()
for index,label in enumerate(['提案','评估']):
    shape = sub.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(6+index*1.3), Inches(2+index*.3), Inches(1.8), Inches(.9))
    shape.text = label
g.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Inches(6.2), Inches(3.4), Inches(9), Inches(4))
s = slide('下一步计划')
text(s,'渠道计划','先进行渠道调研。',1,2,9,1)
s = slide('下一步计划')
anchor = text(s,'交付计划','先完成小范围试点。',1,1.6,9,3)
anchor.text_frame.add_paragraph().text = '再安排正式发布。'
prs.save(destination/'review.pptx')
inserted = slide('补充背景')
text(inserted,'背景','本页位于交付计划之前。',1,2,9,1)
ids = prs.slides._sldIdLst
ids.insert(5,ids[-1])
paragraph = anchor.text_frame.add_paragraph()
paragraph.text = '验收标准：连续三次测试通过。'
anchor.text_frame._txBody.insert(3,paragraph._p)
table.cell(2,2).text = '165'
dataset = CategoryChartData()
dataset.categories = ['第一季度','第二季度','第三季度']
dataset.add_series('华南',(110,130,160))
dataset.add_series('华东',(120,150,195))
chart.replace_data(dataset)
picture_slide = prs.slides[3]
new_picture = picture_slide.shapes.add_picture(image('#6750a4'), Inches(1.2), Inches(2), Inches(3), Inches(1.5))
pic._element.blipFill.blip.rEmbed = new_picture._element.blipFill.blip.rEmbed
new_picture._element.getparent().remove(new_picture._element)
prs.save(destination/'returned.pptx')
