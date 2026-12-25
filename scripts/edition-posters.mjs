// Authoring tool only. Build and releases use the checked-in transparent prints.
import {chromium} from 'playwright';
import {build} from 'esbuild';
import {writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const modulePath = fileURLToPath(new URL('../src/edition-geometry.js', import.meta.url));
const js = await build({entryPoints:[modulePath], bundle:true, write:false, format:'iife', globalName:'Plates'});
const browser = await chromium.launch({headless:true,args:['--use-angle=swiftshader']});
try {
  const page = await browser.newPage({offline:true});
  await page.addScriptTag({content:js.outputFiles[0].text});
  // Small prints get their own line spacing. Supersample both sizes so
  // a full engraving does not become a field of dots in a 90px specimen.
  for (const [theme,name,size] of [
    ['swiss','swiss-fan',1320], ['proof','proof-knot',1320],
    ['swiss','swiss-mini',288], ['proof','proof-mini',288]
  ]) {
    const data = await page.evaluate(async ({theme,size})=>{
      const canvas = document.createElement('canvas');
      const renderer = await Plates.createPlate(canvas,theme);
      renderer.draw(size,0,0,size/2);
      const encoded = canvas.toDataURL('image/webp',.9);
      renderer.dispose();
      return encoded;
    },{theme,size});
    if (!data.startsWith('data:image/webp;base64,')) throw new Error('WebP encoding unavailable');
    const bytes=Buffer.from(data.split(',')[1],'base64');
    await writeFile(new URL('../src/art/'+name+'.webp',import.meta.url),bytes);
    console.log('Rendered',name,bytes.length,'bytes');
  }
} finally { await browser.close(); }
