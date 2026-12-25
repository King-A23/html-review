// The six covers share the same document controls. Exercise their actual
// compositions, including the space taken by a real saved-session notice.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const themes=['swiss','folio','atelier','proof','cut','mist'];
const url=new URL('../index.html',import.meta.url).href;
const browser=await chromium.launch({
  headless:true, executablePath:process.env.BROWSER_PATH || undefined,
  args:['--use-angle=swiftshader']
});
const failures=[];
const canvas='.print-art canvas';

async function open(options, deny=false) {
  const page=await browser.newPage({offline:true,viewport:{width:1152,height:768},...options});
  page.setDefaultTimeout(15000);
  page.on('pageerror',error=>failures.push(error.message));
  page.on('request',request=>{if(/^https?:/i.test(request.url())) failures.push(request.url());});
  await page.addInitScript(deny=>{
    if (window!==window.top) return;
    if (!localStorage.getItem('html-review.appearance')) localStorage.setItem('html-review.appearance','swiss');
    window.glAttempts=0; window.plateDraws=0;
    const context=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function (type,...opts) {
      if (type==='webgl2') {
        window.glAttempts++;
        if (deny) return null;
      }
      return context.call(this,type,...opts);
    };
    if (window.WebGL2RenderingContext) {
      const proto=WebGL2RenderingContext.prototype;
      for (const key of ['drawArraysInstanced','drawElements']) {
        const draw=proto[key];
        proto[key]=function (...args) {
          window.plateDraws++;
          return draw.apply(this,args);
        };
      }
    }
  },deny);
  await page.goto(url);
  await page.locator('#open-button:enabled').waitFor();
  return page;
}

// Exercise the same native change event as the settings radio group. The
// dialog, keyboard shortcuts and cross-tab sync are in appearance.browser.mjs.
async function choose(page,theme) {
  await page.locator('input[name=appearance][value='+theme+']').evaluate(el=>el.click());
  await page.waitForFunction(t=>document.documentElement.dataset.appearance===t,theme);
}
async function poster(page) {
  await page.locator(canvas).waitFor({state:'detached'});
  assert(await page.locator('.print-art').evaluate(async el=>{
    const url=getComputedStyle(el).backgroundImage.match(/url\("(data:image\/webp;base64,[^"]+)"\)/)?.[1];
    if (!url) return false;
    const img=new Image();
    img.src=url;
    await img.decode();
    return img.naturalWidth>=1000 && img.naturalHeight>=800;
  }),'the current print is a high resolution, embedded fallback');
}
async function fit(page,width,height) {
  await page.setViewportSize({width,height});
  for (const theme of themes) {
    await choose(page,theme);
    const issues=await page.evaluate(()=>{
      const box=s=>document.querySelector(s).getBoundingClientRect();
      const screen=s=>{const r=box(s);return r.width>0 && r.height>0 && r.left>=-1 && r.top>=-1 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1;};
      const issues=['#open-button','#example-button','.welcome-footer','.welcome h2'].filter(s=>!screen(s));
      const plate=box('.edition-view'), art=box('.print-mount');
      if (art.width<32 || art.left<plate.left-1 || art.right>plate.right+1 || art.top<plate.top-1 || art.bottom>plate.bottom+1) issues.push('cropped print');
      if (box('#open-button').right>=box('#example-button').left || box('#example-button').bottom>=box('.welcome-footer').top) issues.push('actions overlap');
      if (document.documentElement.scrollWidth>innerWidth+1) issues.push('horizontal overflow');
      if (!document.querySelector('#recovery-banner').hidden && !screen('#recover-session')) issues.push('recovery');
      return issues;
    });
    assert.deepEqual(issues,[],theme+' at '+width+'×'+height+' — '+issues.join(', '));
  }
}
async function comment(page,note) {
  await page.locator('#comment-input').fill(note);
  await page.locator('#save-button').click();
  await page.locator('.annotation-card').filter({hasText:note}).waitFor();
  assert.equal(await page.locator('#composer-toggle').getAttribute('aria-expanded'),'true');
}

try {
  const page=await open({reducedMotion:'reduce'});
  for (const theme of themes) {
    await choose(page,theme);
    await poster(page);
  }
  const sizes=[[1380,850],[900,720],[761,620],[1024,501],[820,1180],[390,844],[320,568],[844,390],[568,320]];
  for (const [w,h] of sizes) await fit(page,w,h);
  await page.setViewportSize({width:1280,height:800});
  await page.locator('#file-input').setInputFiles({
    name:'审阅稿'.repeat(38)+'.html',mimeType:'text/html',buffer:Buffer.from('<meta charset=utf-8><p>批注测试。</p>')
  });
  await page.locator('#preview-frame[aria-busy=false]').waitFor();
  for (const theme of themes) {
    await choose(page,theme);
    assert(await page.locator('.empty-list-icon').isVisible(),theme+' empty illustration');
    assert(await page.locator('#comment-input').isVisible());
  }
  await comment(page,'第一条意见');
  await comment(page,'第二条意见');
  await page.locator('#composer-toggle').click();
  assert(await page.locator('#comment-input').isHidden());
  assert.equal(await page.evaluate(()=>localStorage.getItem('html-review.composer-collapsed')),'true');
  await page.locator('#autosave-state[data-phase=saved]').waitFor();
  assert.equal(await page.evaluate(()=>window.glAttempts),0,'reduced motion avoids creating a GL context');
  await page.evaluate(()=>sessionStorage.clear());
  await page.reload();
  await page.locator('#recover-session:enabled').waitFor();
  for (const [w,h] of sizes) await fit(page,w,h);
  await page.setViewportSize({width:1280,height:800});
  await page.locator('#recover-session').click();
  await page.locator('#preview-frame[aria-busy=false]').waitFor();
  await page.locator('.annotation-card').nth(1).waitFor();
  assert.equal(await page.locator('#composer-toggle').getAttribute('aria-expanded'),'false');
  assert(await page.locator('#comment-input').isHidden());
  await page.locator('#composer-toggle').click();
  await comment(page,'恢复后继续批注');
  await page.locator('#comment-input').fill('未提交的第四条意见');
  await page.locator('#composer-toggle').click();
  await page.locator('#autosave-state[data-phase=saved]').waitFor();
  // Reproduce a missing file-origin preference, then a newer explicit choice
  // made while the recovery notice was visible. Both use the same local draft.
  // Seed the new document before startup. A write in the outgoing file://
  // renderer may still be pending when Chromium reloads it in a new process.
  await page.addInitScript(()=>{
    if (window!==window.top) return;
    sessionStorage.clear();
    localStorage.removeItem('html-review.composer-collapsed');
  });
  for (const expanded of [false,true]) {
    await page.reload();
    await page.locator('#recover-session:enabled').waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('html-review.composer-collapsed')),null);
    if (expanded) await page.evaluate(()=>localStorage.setItem('html-review.composer-collapsed','false'));
    await page.locator('#recover-session').click();
    await page.locator('#preview-frame[aria-busy=false]').waitFor();
    await page.locator('.annotation-card').nth(2).waitFor();
    assert.equal(await page.locator('#composer-toggle').getAttribute('aria-expanded'),String(expanded));
    assert.equal(await page.locator('#comment-input').isVisible(),expanded);
    assert.equal(await page.locator('#comment-input').inputValue(),'未提交的第四条意见');
  }
  await page.close();

  const live=await open({deviceScaleFactor:2});
  for (const theme of ['swiss','proof']) {
    await choose(live,theme);
    await live.locator(canvas).waitFor();
    const size=await live.locator(canvas).evaluate(c=>[c.width,c.height,c.clientWidth]);
    assert(size[0]===size[1] && size[0]>size[2] && size[0]<=Math.min(1320,2*size[2]));
    const initial=await live.evaluate(()=>window.plateDraws);
    await live.mouse.move(864,192);
    await live.waitForFunction(({initial,width})=>{
      const el=document.querySelector('.edition-view');
      return window.plateDraws>=initial+2 && el.style.getPropertyValue('--pan-x')==='0.5000' &&
        el.style.getPropertyValue('--pan-y')==='0.5000' && document.querySelector('.print-art canvas')?.width===width;
    },{initial,width:size[0]});
    const idle=await live.evaluate(()=>window.plateDraws);
    await live.evaluate(async()=>{for (let i=0;i<5;i++) await new Promise(requestAnimationFrame);});
    assert.equal(await live.evaluate(()=>window.plateDraws),idle,'no frames when the pointer has settled');
    await live.locator(canvas).evaluate(c=>c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
    await poster(live);
  }
  await choose(live,'folio');
  await live.mouse.move(100,100);
  await live.waitForFunction(()=>parseFloat(document.querySelector('.edition-view').style.getPropertyValue('--pan-x'))<-.1);
  await live.emulateMedia({reducedMotion:'reduce'});
  await live.waitForFunction(()=>!document.querySelector('.edition-view').style.getPropertyValue('--pan-x'));
  await choose(live,'swiss');
  await live.emulateMedia({reducedMotion:'no-preference'});
  await live.locator(canvas).waitFor();
  await live.locator('#example-button').click();
  await live.locator('#preview-frame[aria-busy=false]').waitFor();
  assert.equal(await live.locator(canvas).count(),0);
  await live.close();

  const denied=await open({},true);
  for (const [i,theme] of ['swiss','proof'].entries()) {
    await choose(denied,theme);
    await denied.waitForFunction(i=>window.glAttempts>i,i);
    await poster(denied);
  }
  await denied.close();
  const touch=await open({isMobile:true,hasTouch:true,viewport:{width:390,height:844}});
  await fit(touch,390,844);
  await fit(touch,568,320);
  assert.equal(await touch.evaluate(()=>window.glAttempts),0);
  await touch.close();
  assert.deepEqual(failures,[]);
  console.log('PASS six offline covers, recovery layouts, continuous and collapsed editing, WebGL and static prints');
} finally {
  await browser.close();
}
