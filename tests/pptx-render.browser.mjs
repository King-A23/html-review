import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import JSZip from 'jszip';
import {openAnnotationData} from './backup-ui.mjs';

const presentation='http://schemas.openxmlformats.org/presentationml/2006/main';
const drawing='http://schemas.openxmlformats.org/drawingml/2006/main';
const diagrams='http://schemas.openxmlformats.org/drawingml/2006/diagram';
const diagramDrawing='http://schemas.microsoft.com/office/drawing/2008/diagram';
const slidePath='ppt/slides/slide1.xml';
const relationships='ppt/slides/_rels/slide1.xml.rels';
const officeRelationships='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const readDeck=name=>readFile(new URL('../examples/presentations/'+name,import.meta.url));

function frame(id,name,x,uri,content) {
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${name}"/>
    <p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${x}" y="2857500"/>
    <a:ext cx="3600000" cy="1160000"/></p:xfrm><a:graphic><a:graphicData uri="${uri}">
    ${content}</a:graphicData></a:graphic></p:graphicFrame>`;
}

function cachedNode(id,label,x) {
  return `<dsp:sp><dsp:nvSpPr><dsp:cNvPr id="${id}" name="${label}"/><dsp:cNvSpPr/><dsp:nvPr/></dsp:nvSpPr>
    <dsp:spPr><a:xfrm><a:off x="${x}" y="100000"/><a:ext cx="1200000" cy="600000"/></a:xfrm>
    <a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="447755"/></a:solidFill></dsp:spPr>
    <dsp:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${label}</a:t></a:r></a:p></dsp:txBody></dsp:sp>`;
}

async function addStaticElements(bytes) {
  const zip=await JSZip.loadAsync(bytes);
  const slide=await zip.file(slidePath).async('string');
  zip.file(slidePath,slide.replace('</p:spTree>',[
    frame(990,'流程图',550000,diagrams,`<dgm:relIds xmlns:dgm="${diagrams}"/>`),
    frame(991,'嵌入对象示例',4500000,presentation+'/ole','<p:oleObj progId="Unrenderable"/>'),
    '</p:spTree>'
  ].join('')).replace('</a:r>',`</a:r><a:r><a:rPr><a:hlinkClick r:id="rId1001"/></a:rPr><a:t>参考链接</a:t></a:r>`));
  const rels=await zip.file(relationships).async('string');
  zip.file(relationships,rels.replace('</Relationships>',`<Relationship Id="rId1000"
    Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing"
    Target="../diagrams/drawing1.xml"/><Relationship Id="rId1001" Type="${officeRelationships}/hyperlink"
    Target="https://example.com/reference" TargetMode="External"/></Relationships>`));
  zip.file('ppt/diagrams/drawing1.xml',`<dsp:drawing xmlns:dsp="${diagramDrawing}" xmlns:a="${drawing}">
    <dsp:spTree>${cachedNode(2,'规划',0)}${cachedNode(3,'交付',1450000)}</dsp:spTree></dsp:drawing>`);
  const slideFourRels='ppt/slides/_rels/slide4.xml.rels';
  const pictureRels=await zip.file(slideFourRels).async('string');
  zip.file(slideFourRels,pictureRels.replace('../media/image1.png','../media/offline.svg'));
  zip.file('ppt/media/offline.svg',
    '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="100"><rect width="150" height="100" fill="navy"/>'+
    '<image href="https://example.com/logo.png" width="30" height="30"/></svg>');
  return zip.generateAsync({type:'base64'});
}

const browser=await chromium.launch({headless:true});
try {
  const page=await browser.newPage();
  const network=[];
  page.on('request',request=>{if(/^https?:/i.test(request.url()))network.push(request.url());});
  await page.goto(new URL('../index.html',import.meta.url).href);
  const original=await readDeck('review.pptx');
  const base64=await addStaticElements(original);
  const cases=await page.evaluate(async source=>{
    const host=document.createElement('div');
    document.body.appendChild(host);
    const deck=await window.HRPptxRender.prepare({source:{base64:source}});
    try {
      const slide=await deck.render(0,host);
      if(!slide.element.querySelector('[data-hr-pptx-object="slide:990/2"]'))throw Error('SmartArt hit region missing');
      if(slide.element.querySelector('a[href]'))throw Error('Preview contains a live document hyperlink');
      if(!slide.element.textContent.includes('参考链接'))throw Error('Hyperlink text was removed from preview');
      const shapes=deck.slides[0].objects.map(({id,type,text})=>({id,type,text}));
      const placeholder=slide.element.querySelector('[data-hr-pptx-object="slide:991"]')?.textContent;
      slide.dispose();
      const chart=await deck.render(2,host);
      const points=deck.slides[2].objects.filter(object=>object.sub?.type==='chart-point').map(object=>object.sub);
      chart.dispose();
      const pictures=await deck.render(3,host);
      const picture=deck.slides[3].objects.find(object=>object.type==='picture');
      pictures.dispose();
      return {shapes,placeholder,points,image:Boolean(picture?.thumbnail)};
    } finally { deck.dispose();host.remove(); }
  },base64);
  assert(cases.shapes.some(shape=>shape.type==='smartart-node' && shape.text==='规划'));
  assert(cases.shapes.some(shape=>shape.type==='smartart-node' && shape.text==='交付'));
  assert.equal(cases.placeholder,'嵌入对象示例');
  assert(cases.points.some(point=>point.label==='华东 · 第三季度' && point.value==='180'));
  assert(cases.image,'Picture preview is available for comparison');
  await page.locator('#file-input').setInputFiles({
    name:'smartart.pptx',
    mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    buffer:Buffer.from(base64,'base64')
  });
  const node=page.locator('.pptx-surface [data-hr-pptx-object="slide:990/2"]');
  await node.getByText('规划',{exact:true}).waitFor();
  await page.locator('[data-mode=element]').click();
  await node.getByText('规划',{exact:true}).click();
  await page.locator('#target-text').filter({hasText:'规划'}).waitFor();
  await page.locator('#comment-input').fill('核对 SmartArt 规划节点');
  await page.locator('#save-button').click();
  await openAnnotationData(page);
  const annotation=JSON.parse(await page.locator('#data-preview').textContent()).annotations[0];
  assert.equal(annotation.target.pptx.sub.type,'smartart-node');
  assert.equal(annotation.target.pptx.sub.label,'规划');
  assert.deepEqual(network,[]);
  console.log('PASS PPTX cached SmartArt child, embedded-object placeholder, chart point labels, image comparison preview and offline asset handling');
} finally {
  await browser.close();
}
