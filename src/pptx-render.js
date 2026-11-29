import {buildPresentation,parseZip,renderSlide,resolvePptxPart,parsePptxChild,RECOMMENDED_ZIP_LIMITS} from '@aiden0z/pptx-renderer';

const MAX_SLIDES = 1000;
const XML_RELATIONS = [
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships'
];
const names = {
  shape:'形状',textbox:'文本框',picture:'图片',group:'组合',connector:'连接线',
  table:'表格',chart:'图表',smartart:'SmartArt',media:'媒体',embedded:'嵌入对象',unknown:'对象'
};
const clean = value => String(value ?? '').replace(/\s+/gu,' ').trim();
const textBody = value => value?.paragraphs.map(p=>p.runs.map(run=>run.text).join('')).join('\n') || '';
const byLocalName = (node,name) => Array.from(node?.getElementsByTagNameNS('*',name) || []);
const xml = value => new DOMParser().parseFromString(value,'application/xml');
const presentationMedia = new WeakMap();
let generation = 0;

function fingerprint(parts) {
  // Two independent 32-bit accumulators keep evidence compact and deterministic.
  let a=2166136261,b=0x9e3779b9;
  const text=JSON.stringify(parts);
  for(let i=0;i<text.length;i++){
    a=Math.imul(a^text.charCodeAt(i),16777619);
    b=Math.imul(b^text.charCodeAt(i),2246822519);
  }
  return [a,b].map(value=>(value>>>0).toString(16).padStart(8,'0')).join('');
}
function typeOf(node) {
  if(node.source.localName==='cxnSp')return 'connector';
  if(node.nodeType==='group' && (node.source.localName==='graphicFrame' || node.diagramLayoutId))return 'smartart';
  if(node.isAudio || node.isVideo)return 'media';
  if(node.source.localName==='graphicFrame' && ['picture','unknown'].includes(node.nodeType))return 'embedded';
  if(node.nodeType==='shape' && node.textBody)return 'textbox';
  return node.nodeType;
}
function nativeProperties(node) {
  const info=node.source.allChildren().find(item=>item.localName.startsWith('nv'));
  return info?.child('cNvPr');
}
function mediaFingerprint(node,context) {
  const rel=context.slide.rels.get(node.blipEmbed);
  if(!rel || rel.targetMode?.toLowerCase()==='external')return '';
  const path=resolvePptxPart((context.partPath || context.slide.slidePath).replace(/[^/]+$/,''),rel.target);
  return presentationMedia.get(context.presentation)?.get(path) || '';
}
function describe(node,origin='slide',context) {
  const shapeId=String(node.id || nativeProperties(node)?.attr('id') || '');
  const type=typeOf(node);
  const text=textBody(node.textBody);
  const props=nativeProperties(node);
  const media=context && node.blipEmbed ? mediaFingerprint(node,context) : '';
  const creationId=byLocalName(props?.element,'creationId')[0]?.getAttribute('id');
  return {
    id:origin+':'+shapeId,shapeId,type,name:node.name || names[type] || names.unknown,
    text,creationId,origin,
    fingerprint:fingerprint([type,node.presetGeometry,node.source.localName,text,media,node.crop,node.rotation,node.flipH,node.flipV,node.size.w,node.size.h])
  };
}
function childObject(object,parent) {
  if(!parent)return object;
  object.id=parent.id+'/'+object.shapeId;
  object.parentId=parent.id;
  object.path=[...(parent.path || [parent.shapeId]),object.shapeId];
  if(parent.type==='smartart'){
    object.type='smartart-node';
    object.sub={type:'smartart-node',id:object.shapeId,label:object.text || object.name};
  }
  return object;
}

function modelObjects(nodes,context,parent,depth=0) {
  if(depth>=40)return [];
  const objects=[];
  for(const node of nodes){
    if(node.hidden)continue;
    const object=childObject(describe(node,'slide',context),parent);
    objects.push(object);
    if(node.nodeType==='table')eachCell(node,object,cell=>objects.push(cell));
    if(node.nodeType==='group'){
      const children=node.children.map(source=>parsePptxChild(source,{
        rels:context.slide.rels,partPath:context.slide.slidePath,diagramDrawings:context.presentation.diagramDrawings
      })).filter(Boolean);
      objects.push(...modelObjects(children,context,object,depth+1));
    }
  }
  return objects;
}
function sharedVisualFingerprint(files,presentation,document) {
  // Region annotations may follow a slide only when its entire static scene
  // is unchanged. Shared visual dependencies can affect inherited drawing.
  const fields=['slideLayouts','slideLayoutRels','slideMasters','slideMasterRels','themes','themeOverrides',
    'charts','chartRels','chartStyles','chartColors','diagramDrawings'];
  const parts=fields.flatMap(name=>Array.from(files[name] || [],([path,contents])=>[path,fingerprint(contents)]));
  parts.push(...(presentationMedia.get(presentation) || []));
  parts.sort(([a],[b])=>a.localeCompare(b,'en'));
  return fingerprint([
    presentation.width,presentation.height,presentation.firstSlideNum,files.tableStyles,
    byLocalName(document,'defaultTextStyle')[0]?.outerHTML,parts
  ]);
}

function slideRecords(files,presentation) {
  const doc=xml(files.presentation),rels=xml(files.presentationRels);
  const ids=new Map(byLocalName(rels,'Relationship').filter(node=>node.getAttribute('TargetMode')?.toLowerCase()!=='external')
    .map(node=>[node.getAttribute('Id'),new URL(node.getAttribute('Target'),'https://pptx.invalid/ppt/presentation.xml').pathname.slice(1)]));
  const declared=new Map(byLocalName(doc,'sldId').map(node=>{
    const relation=XML_RELATIONS.map(uri=>node.getAttributeNS(uri,'id')).find(Boolean);
    return [ids.get(relation),node.getAttribute('id')];
  }));
  const shared=sharedVisualFingerprint(files,presentation,doc);
  return presentation.slides.map((slide,index)=>{
    const visible=slide.nodes.filter(node=>!node.hidden);
    const top=modelObjects(visible,{slide,presentation});
    const titleNode=visible.find(node=>['title','ctrTitle'].includes(node.placeholder?.type));
    const title=clean(textBody(titleNode?.textBody) || top.find(item=>item.text)?.text).slice(0,150) || `第 ${index+1} 页`;
    const visual=fingerprint([shared,files.slides.get(slide.slidePath),Array.from(slide.rels),index]);
    return {id:declared.get(slide.slidePath) || slide.slidePath,part:slide.slidePath,index:index+1,title,
      width:presentation.width,height:presentation.height,hidden:Boolean(slide.hidden),objects:top,
      fingerprint:'visual1:'+visual};
  });
}
function remember(element,object,objects) {
  element.dataset.hrPptxObject=object.id;
  element.dataset.hrPptxType=object.type;
  objects.push(object);
}
function eachCell(node,parent,callback) {
  node.rows.forEach((row,rowIndex)=>{
    let visualColumn=0;
    row.cells.forEach((cell,columnIndex)=>{
      if(cell.hMerge || cell.vMerge)return;
      const row=rowIndex+1,column=columnIndex+1,text=textBody(cell.textBody);
      callback({id:`${parent.id}:cell:${row}:${column}`,shapeId:parent.shapeId,parentId:parent.id,
        type:'cell',name:`第 ${row} 行第 ${column} 列`,text,sub:{type:'cell',row,column},
        fingerprint:fingerprint([text,cell.rowSpan,cell.gridSpan])},rowIndex,visualColumn++);
    });
  });
}
function attachTable(view,node,parent,objects) {
  const rows=view.querySelector('tbody')?.rows;
  eachCell(node,parent,(object,row,column)=>{
    const cell=rows?.[row]?.cells[column];
    if(cell)remember(cell,object,objects);
  });
}

function chartBounds(graphic) {
  if(!graphic)return null;
  const rect=graphic.getBoundingRect().clone();
  const matrix=graphic.getComputedTransform();
  if(matrix)rect.applyTransform(matrix);
  if(![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite))return null;
  const width=Math.max(5,rect.width),height=Math.max(5,rect.height);
  return {left:rect.x+(rect.width-width)/2,top:rect.y+(rect.height-height)/2,width,height};
}
function chartHit(dom,bounds,mode) {
  const hit=document.createElement('span');
  hit.style.cssText='position:absolute;z-index:1;pointer-events:none;';
  for(const [key,number] of Object.entries(bounds))hit.style[key]=number+'px';
  if(mode==='point')hit.dataset.hrPptxChartHit='';
  dom.append(hit);
  return hit;
}
function seriesBounds(points) {
  if(!points.length)return null;
  const left=Math.min(...points.map(p=>p.left)),top=Math.min(...points.map(p=>p.top));
  const right=Math.max(...points.map(p=>p.left+p.width)),bottom=Math.max(...points.map(p=>p.top+p.height));
  return {left,top,width:right-left,height:bottom-top};
}
function attachChart(view,chart,parent,objects) {
  const dom=chart.getDom();
  if(!view.contains(dom))return;
  dom.style.position='relative';
  const options=chart.getOption();
  for(const [seriesIndex,series] of chart.getModel().getSeries().entries()){
    const data=series.getData(),seriesName=clean(series.name) || `系列 ${seriesIndex+1}`;
    const seriesId=`${parent.id}:series:${seriesIndex+1}`;
    const seriesObject={id:seriesId,objectId:parent.id,sourceName:parent.name,shapeId:parent.shapeId,parentId:parent.id,
      type:'chart-series',name:seriesName,text:seriesName,
      sub:{type:'chart-series',series:seriesIndex+1,id:fingerprint([seriesName]),label:seriesName},fingerprint:fingerprint([seriesName])};
    const axis=options.xAxis?.[series.get('xAxisIndex') || 0];
    const categories=(axis?.type==='category'?axis:options.yAxis?.[series.get('yAxisIndex') || 0])?.data;
    const points=[];
    for(let index=0;index<data.count() && index<10000;index++){
      const bounds=chartBounds(data.getItemGraphicEl(index));
      if(!bounds)continue;
      const point=data.getRawIndex(index)+1;
      const category=categories?.[point-1];
      const label=clean(data.getName(index) || (typeof category==='object'?category.value:category)) || `数据点 ${point}`;
      const raw=series.getRawValue(index);
      const value=Array.isArray(raw)?raw.join(' · '):clean(raw);
      points.push(bounds);
      const pointName=`${seriesName} · ${label}`;
      remember(chartHit(dom,bounds,'point'),{id:`${seriesId}:point:${point}`,objectId:parent.id,sourceName:parent.name,
        shapeId:parent.shapeId,parentId:seriesId,type:'chart-point',name:pointName,text:value,
        sub:{type:'chart-point',series:seriesIndex+1,point,id:fingerprint([seriesName,label]),label:pointName,value},
        fingerprint:fingerprint([seriesName,label,value])},objects);
    }
    const bounds=seriesBounds(points);
    if(bounds)remember(chartHit(dom,bounds),seriesObject,objects);
  }
}
async function imagePreview(view,object,crop) {
  const source=view.querySelector('img, svg image');
  const url=source?.getAttribute('src') || source?.getAttribute('href') || source?.getAttribute('xlink:href');
  if(!url || !/^(blob:|data:image\/)/i.test(url))return;
  try {
    const image=new Image();
    image.src=url;
    await image.decode();
    const left=(crop?.left || 0)*image.width,top=(crop?.top || 0)*image.height;
    const width=image.width-left-(crop?.right || 0)*image.width;
    const height=image.height-top-(crop?.bottom || 0)*image.height;
    if(width<=0 || height<=0)return;
    const ratio=Math.min(1,120/Math.max(width,height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(width*ratio));
    canvas.height=Math.max(1,Math.round(height*ratio));
    canvas.getContext('2d').drawImage(image,left,top,width,height,0,0,canvas.width,canvas.height);
    const preview=canvas.toDataURL('image/png');
    if(preview.length<=51200)object.thumbnail=preview;
  } catch { /* The source evidence remains available for unsupported image encodings. */ }
}
function blockNavigation(root) {
  for(const link of root.querySelectorAll('a,[role=link]')){
    link.removeAttribute('href');
    link.removeAttribute('target');
    link.removeAttribute('tabindex');
    link.removeAttribute('role');
  }
  for(const element of root.querySelectorAll('audio,video')){
    element.removeAttribute('controls');
    element.removeAttribute('autoplay');
    element.preload='none';
    element.style.pointerEvents='none';
  }
}

function filterExternalRelationships(files) {
  const serializer=new XMLSerializer();
  const strip=value=>{
    if(!/external/i.test(value))return value;
    const doc=xml(value);
    const records=byLocalName(doc,'Relationship').filter(node=>node.getAttribute('TargetMode')?.trim().toLowerCase()==='external');
    if(!records.length)return value;
    for(const node of records)node.remove();
    return serializer.serializeToString(doc);
  };
  files.presentationRels=strip(files.presentationRels);
  for(const name of ['slideRels','slideLayoutRels','slideMasterRels','chartRels']){
    for(const [part,value] of files[name] || [])files[name].set(part,strip(value));
  }
}

function sanitizeSvg(bytes) {
  const doc=xml(new TextDecoder().decode(bytes));
  if(doc.documentElement.localName!=='svg')return null;
  for(const element of doc.querySelectorAll('*')){
    if(['script','foreignobject','object','embed','iframe'].includes(element.localName.toLowerCase())){
      element.remove();
      continue;
    }
    if(element.localName==='style' && /@import|url\s*\(/i.test(element.textContent))element.remove();
    for(const attr of Array.from(element.attributes)){
      const key=attr.localName.toLowerCase(),value=attr.value.trim();
      if(key.startsWith('on') ||
         (['href','src'].includes(key) && !value.startsWith('#') && !/^data:image\/(png|jpeg|gif|webp);base64,/i.test(value)) ||
         (/url\s*\(/i.test(value) && !/^url\(\s*['"]?#[\w.-]+['"]?\s*\)$/i.test(value)))element.removeAttributeNode(attr);
    }
  }
  return new TextEncoder().encode(new XMLSerializer().serializeToString(doc.documentElement));
}

async function secureAssets(files) {
  filterExternalRelationships(files);
  const hashes=new Map();
  await Promise.all(Array.from([...files.media,...(files.fonts || [])],async ([path,bytes])=>{
    hashes.set(path,await window.HRCore.sha256(bytes));
    if(!/\.svg$/i.test(path))return;
    const safe=sanitizeSvg(bytes);
    if(safe)files.media.set(path,safe);
    else files.media.delete(path);
  }));
  return hashes;
}

async function prepare(data) {
  const token=++generation;
  const bytes=window.HRCore.base64ToBytes(data.source.base64);
  let files;
  try {files=await parseZip(bytes.buffer,RECOMMENDED_ZIP_LIMITS);}
  catch(error) {throw new Error('无法打开 PPTX：文件损坏、受保护或超出解压限制。'+(error?.message?' '+error.message:''));}
  if(token!==generation)throw new Error('已取消 PPTX 读取。');
  if(!files.contentTypes || !files.presentation || !files.presentationRels)throw new Error('文件缺少 PPTX 演示文稿结构。');
  const slideIds=byLocalName(xml(files.presentation),'sldId');
  if(slideIds.length>MAX_SLIDES)throw new Error(`PPTX 最多支持 ${MAX_SLIDES} 页。`);
  const hashes=await secureAssets(files);
  if(token!==generation)throw new Error('已取消 PPTX 读取。');
  const presentation=buildPresentation(files);
  presentationMedia.set(presentation,hashes);
  if(!presentation.slides.length || presentation.width<=0 || presentation.height<=0 ||
    ![presentation.width,presentation.height].every(value=>Number.isFinite(value) && value<=16384)) {
    throw new Error('PPTX 缺少可预览的幻灯片，或页面尺寸超出支持范围。');
  }
  const slides=slideRecords(files,presentation);
  const handles=new Set();
  let disposed=false;
  async function render(index,container) {
    if(disposed || !slides[index])throw new Error('无法打开此幻灯片。');
    const mapped=new Map(),chartInstances=new Set();
    const slide=presentation.slides[index];
    const handle=renderSlide(presentation,slide,{
      externalMedia:'block',chartInstances,
      onReviewNode(element,node,context){mapped.set(element,{node,context});}
    });
    const {element}=handle;
    const dispose=()=>{
      handle.dispose();
      handles.delete(dispose);
      element.remove();
    };
    handles.add(dispose);
    try {
      element.dataset.hrPptxSlide=slides[index].id;
      const objects=[],seen=new Set(),chartViews=[],pictures=[];
      // Group children render before their wrapper. DOM order establishes the
      // parent path without creating an independent geometry model.
      for(const view of element.querySelectorAll('*')){
        const match=mapped.get(view);
        if(!match)continue;
        const {node,context}=match;
        const parentView=view.parentElement?.closest('[data-hr-pptx-object]');
        const parentId=parentView?.dataset.hrPptxObject;
        const parent=parentId && objects.find(object=>object.id===parentId);
        const scope=context.nodeOrigin && context.nodeOrigin!=='slide' ? context.nodeOrigin+':'+(context.partPath || '').split('/').at(-1) : 'slide';
        const object=childObject(describe(node,scope,context),parent);
        if(seen.has(object.id))continue;
        seen.add(object.id);
        remember(view,object,objects);
        if(node.nodeType==='table')attachTable(view,node,object,objects);
        if(node.nodeType==='chart'){
          chartViews.push([view,object]);
          if(node.rotation || node.flipV || node.flipH)view.style.transform=`rotate(${node.rotation}deg) scale(${node.flipH?-1:1},${node.flipV?-1:1})`;
        }
        if(node.nodeType==='picture')pictures.push([view,object,node.crop]);
        if(node.nodeType==='unknown'){
          view.style.cssText+=';border:1px dashed #a1a099;background:#f4f3ee;color:#504e43;display:grid;place-items:center;overflow:hidden;font:14px system-ui';
          view.textContent=object.name;
        }
      }
      blockNavigation(element);
      container.append(element);
      await handle.ready;
      if(disposed || !handles.has(dispose))throw new Error('已切换幻灯片。');
      for(const [view,object] of chartViews){
        const chart=Array.from(chartInstances).find(item=>view.contains(item.getDom()));
        if(chart)attachChart(view,chart,object,objects);
      }
      await Promise.all(pictures.map(([view,object,crop])=>imagePreview(view,object,crop)));
      slides[index].objects=objects;
      return {element,dispose};
    }catch(error){dispose();throw error;}
  }
  return {slides,render,dispose(){disposed=true;for(const dispose of handles)dispose();}};
}
window.HRPptxRender=Object.freeze({prepare,cancel(){generation++;}});
