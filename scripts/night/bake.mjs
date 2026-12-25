// Optional art pipeline. Regular builds consume the checked-in WebPs. This
// isolated renderer reads only local shader sources, never a review or a URL.
import {readFile, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const read = name => readFile(new URL(name, import.meta.url), 'utf8');
const [engine, texture, glass, planet] = await Promise.all([
  read('../../src/night-engine.js'),read('texture.frag'),read('glass.frag'),read('../../src/night.frag')
]);
const art = name => new URL('../../src/art/night-' + name + '.webp', import.meta.url);
const browser = await chromium.launch({headless:true,args:['--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
try {
  const page = await browser.newPage();
  await page.addScriptTag({content:engine.replace('export async function','async function')});
  const pass = async (name, shader, width, height, quality, scale=1) => {
    const poster = name==='poster';
    const src = poster ? 'data:image/webp;base64,'+(await readFile(art('clouds'))).toString('base64') : null;
    const url = await page.evaluate(async ({shader,width,height,quality,src,scale})=>{
      const canvas = document.createElement('canvas');
      const output = document.createElement('canvas');
      output.width=width;output.height=height;
      const ctx = output.getContext('2d');
      if (!shader) {
        const buffer=ctx.createImageData(width,height);
        let state=428847;
        const random=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296);
        for(let i=0;i<buffer.data.length;i+=4) {
          const grey = random()>.49 ? 255 : 0;
          buffer.data.set([grey,grey,grey,Math.round(random()*3)],i);
        }
        ctx.putImageData(buffer,0,0);
      } else {
        let weather;
        if (src) {weather=new Image();weather.src=src;await weather.decode();}
        const {draw,dispose}=await createRenderer(canvas,shader,weather);
        draw(width*scale,height*scale);
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(canvas,0,0,width,height);
        dispose();
      }
      return output.toDataURL('image/webp',quality);
    },{shader,width,height,quality,src,scale});
    if (!url.startsWith('data:image/webp;')) throw new Error('No WebP encoder');
    const bytes = Buffer.from(url.split(',')[1],'base64');
    await writeFile(art(name), bytes);
    console.log(name,width,height,bytes.length);
  };
  const define = (shader, name) => shader.replace('precision highp float;', '#define '+name+'\nprecision highp float;');
  const only=process.argv.slice(2);
  const enabled=name=>!only.length || only.includes(name);
  if (enabled('clouds')) await pass('clouds',define(texture,'WEATHER'),2048,1024,.88);
  if (enabled('poster')) await pass('poster',planet,1800,1200,.94);
  if (enabled('field')) await pass('field',texture,2048,1280,.91);
  if (enabled('note')) await pass('note',glass,420,320,.96,2);
  if (enabled('mark')) await pass('mark',define(glass,'MARK'),152,152,.98,3);
  if (enabled('grain')) await pass('grain',null,120,120,.5);
} finally {
  await browser.close();
}
