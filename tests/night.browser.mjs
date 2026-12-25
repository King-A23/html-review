// Exercise the real renderer in an isolated, offline browser. Count GPU draws
// from the test harness so production doesn't need a debug API or frame timer.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const url = new URL('../index.html', import.meta.url).href;
const browser = await chromium.launch({
  headless:true, executablePath:process.env.BROWSER_PATH || undefined,
  args:['--use-angle=swiftshader']
});
const errors = [];
const requests = [];
const canvas = '.night-orbit canvas';
async function open(options={}, disableGL=false) {
  const page = await browser.newPage({offline:true,viewport:{width:1440,height:900},...options});
  page.setDefaultTimeout(12000);
  page.on('pageerror', e=>errors.push(e.message));
  page.on('request', req=>{if (/^https?:/.test(req.url())) requests.push(req.url());});
  await page.addInitScript(disabled=>{
    window.draws=0;
    window.attempts=0;
    const getContext=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args) {
      if (type==='webgl2') {
        window.attempts++;
        if (disabled) return null;
      }
      return getContext.call(this,type,...args);
    };
    const proto=WebGL2RenderingContext.prototype;
    const draw=proto.drawArrays;
    proto.drawArrays=function(...args) {
      window.draws++;
      return draw.apply(this,args);
    };
  },disableGL);
  await page.goto(url);
  await page.locator('#open-button:enabled').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-appearance'),'night');
  return page;
}

async function poster(page) {
  await page.locator(canvas).waitFor({state:'detached'});
  assert(await page.locator('.night-orbit').evaluate(async orbit=>{
    const style=getComputedStyle(orbit,'::before');
    if(style.visibility==='hidden'||!style.backgroundImage.startsWith('url("data:image/webp')) return false;
    const img=new Image();
    img.src=style.backgroundImage.slice(5,-2);
    await img.decode();
    return img.naturalWidth>=1500 && img.naturalHeight>=1000;
  }), 'self-contained, decodable high resolution poster');
}
async function read(page) {
  await page.locator('#example-button').click();
  await page.locator('#preview-frame[aria-busy=false]').waitFor();
  await page.locator(canvas).waitFor({state:'detached'});
  assert.equal(await page.locator('.night-sky').evaluate(el=>el.style.transform),'');
  assert(await page.frameLocator('#preview-frame').locator('body').isVisible());
}

try {
  const page=await open({deviceScaleFactor:2});
  const scene=page.locator(canvas);
  await scene.waitFor();
  const size=await scene.evaluate(c=>[c.width,c.height,c.clientWidth]);
  assert(size[0]>size[2] && size[0]<=size[2]*2 && size[0]*size[1]<=2202000,'high DPR is bounded by the GPU pixel budget');
  const draws=()=>page.evaluate(()=>window.draws);
  const baseline=await draws();
  assert(baseline>0);
  const pointer={x:1360,y:85};
  await page.mouse.move(pointer.x,pointer.y);
  await page.waitForFunction(n=>window.draws>=n+3,baseline);
  // A long software-rendered frame is not evidence of rest. Wait for both
  // parallax axes to reach the pointer and the sharp, full-size frame to return.
  await page.waitForFunction(({pointer,size})=>{
    const c=document.querySelector('.night-orbit canvas');
    const sky=new DOMMatrix(document.querySelector('.night-sky').style.transform);
    const dx=6*(1-2*pointer.x/innerWidth),dy=6*(1-2*pointer.y/innerHeight);
    return c?.width===size[0] && c.height===size[1] &&
      Math.abs(sky.m41-dx)<.00001 && Math.abs(sky.m42-dy)<.00001;
  },{pointer,size});
  const resting=await draws();
  await page.evaluate(async()=>{
    const start=performance.now();
    for (let frames=0;frames<4 || performance.now()-start<320;frames++) await new Promise(requestAnimationFrame);
  });
  assert.equal(await draws(),resting,'rendering suspends after settling');
  await page.emulateMedia({reducedMotion:'reduce'});
  await poster(page);
  await page.locator('#open-button').hover();
  assert.equal(await page.locator('#open-button').evaluate(b=>b.getAnimations({subtree:true}).length),0);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await scene.waitFor();
  await page.locator('#settings-button').click();
  await page.locator('[name=appearance][value=swiss]').check();
  await scene.waitFor({state:'detached'});
  await page.locator('[name=appearance][value=night]').check();
  await page.keyboard.press('Escape');
  await scene.waitFor();
  await scene.evaluate(c=>c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await poster(page);
  await read(page);
  await page.close();

  const denied=await open({},true);
  await denied.waitForFunction(()=>window.attempts>0);
  await poster(denied);
  await read(denied);
  await denied.close();

  const mobile=await open({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  await poster(mobile);
  assert(await mobile.locator('.touch-hint').isVisible());
  assert(await mobile.locator('.open-shortcut').isHidden());
  for(const [width,height] of [[320,540],[320,640],[390,680],[568,320],[700,440],[844,390],[768,1024],[390,844]]) {
    await mobile.setViewportSize({width,height});
    const rect=sel=>mobile.locator(sel).boundingBox();
    const [openBtn,example,footer]=await Promise.all(['#open-button','#example-button','.welcome-footer'].map(rect));
    assert(openBtn.x>=0 && openBtn.x+openBtn.width<example.x && example.x+example.width<=width);
    assert(example.y+example.height<footer.y && footer.y+footer.height<=height+1,'touch actions and footer at '+width);
    const [planet,label]=await Promise.all([rect('.night-orbit'),rect('.welcome-formats')]);
    assert(Math.abs(planet.width/planet.height-1.5)<.01,'the camera keeps its native aspect ratio');
    // The planet and moons occupy the central 62% of the transparent frame.
    if(width<height) assert(label.y-(planet.y+planet.height*.81)>16,'portrait text clears the moons at '+width+'x'+height);
  }
  await read(mobile);
  assert.equal(await mobile.evaluate(()=>window.attempts),0,'touch-only devices do not request a GPU context');
  await mobile.locator('#mobile-write').tap();
  await mobile.locator('#comment-input').waitFor();
  assert(await mobile.locator('#editor-title').isHidden());
  await mobile.locator('[data-intent=discussion]').tap();
  assert.equal(await mobile.locator('#sheet-title').innerText(),'发起讨论');
  await mobile.locator('#comment-input').fill('能举个例子吗？');
  await mobile.locator('#save-button').tap();
  await mobile.locator('#mobile-annotations').tap();
  await mobile.locator('.annotation-card').filter({hasText:'能举个例子吗？'}).waitFor();
  await mobile.setViewportSize({width:320,height:640});
  const next=await mobile.locator('#annotation-next').boundingBox();
  const close=await mobile.locator('#mobile-panel-close').boundingBox();
  assert(next.x+next.width<=close.x && close.x+close.width<=320,'close button clears navigation on narrow phones');
  await mobile.locator('#mobile-panel-close').tap();
  await mobile.locator('#review-sidebar').waitFor({state:'hidden'});
  await mobile.close();
  assert.deepEqual(requests,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS offline WebGL, DPR budget, idle, reduced motion, theme changes, context loss, unavailable GPU, touch layouts and mobile discussion');
} finally {
  await browser.close();
}
