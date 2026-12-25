import {createPlate} from './edition-geometry.js';

// The plate and the jacket have separate lighting. None of this state is
// required for opening a document, keyboard navigation, or a saved review.
const root=document.documentElement;
const welcome=document.getElementById('welcome');
const cover=welcome.querySelector('.edition-view');
const print=cover.querySelector('.print-art');
const settings=document.getElementById('settings-dialog');
const motion=matchMedia('(prefers-reduced-motion: no-preference) and (any-pointer: fine) and (forced-colors: none)');
let hidden=false;
let active=null;

function mount(theme) {
  const controller=new AbortController();
  const {signal}=controller;
  const passive={passive:true,signal};
  const axis=()=>({pos:0,speed:0,goal:0});
  const x=axis(), y=axis();
  let frame=0, last=0, slow=0, pixelScale=1;
  let canvas, renderer, resize, delay, extent=0;

  function paint(time) {
    frame=0;
    const elapsed=last?time-last:1000/60;
    if (elapsed<1000/60-.5) return request();
    last=time;
    // Semi-implicit spring integration with a fixed maximum substep. Sleep
    // after arriving; a static tab has neither a timer nor an animation loop.
    let span=Math.min(50,elapsed)/1000;
    while (span>0) {
      const dt=Math.min(span,1/120);
      for (const a of [x,y]) {
        a.speed+=((a.goal-a.pos)*136-a.speed*19)*dt;
        a.pos+=a.speed*dt;
      }
      span-=dt;
    }
    const moving=[x,y].some(a=>Math.abs(a.goal-a.pos)>.0008 || Math.abs(a.speed)>.009);
    if (!moving) {
      for (const a of [x,y]) {a.pos=a.goal;a.speed=0;}
      last=0;
    }
    if (renderer && extent) {
      slow=elapsed>25?slow+1:Math.max(0,slow-1);
      if (slow>=4) {pixelScale=Math.max(.54,pixelScale*.81);slow=0;}
      const size=Math.min(1320,extent*Math.min(2,window.devicePixelRatio||1));
      renderer.draw(Math.max(1,Math.round(size*(moving?pixelScale:1))),x.pos,y.pos,extent);
      if (!canvas.isConnected) print.append(canvas);
    }
    cover.style.setProperty('--pan-x',x.pos.toFixed(4));
    cover.style.setProperty('--pan-y',y.pos.toFixed(4));
    if (moving) request();
  }
  function request() {
    if (!frame && !signal.aborted) frame=requestAnimationFrame(paint);
  }
  function point(a,b) {
    if (x.goal===a && y.goal===b) return;
    x.goal=a; y.goal=b;
    request();
  }
  function measure() {
    extent=print.clientWidth;
    request();
  }
  function release() {
    if (signal.aborted) return;
    controller.abort();
    clearTimeout(delay);
    cancelAnimationFrame(frame);
    resize?.disconnect();
    canvas?.remove();
    renderer?.dispose();
    cover.style.removeProperty('--pan-x');
    cover.style.removeProperty('--pan-y');
  }
  async function start() {
    if (signal.aborted) return;
    canvas=document.createElement('canvas');
    canvas.dataset.uiTransient='';
    canvas.addEventListener('webglcontextlost',release,{signal});
    try {
      const plate=await createPlate(canvas,theme,signal);
      if (signal.aborted) {plate.dispose();return;}
      renderer=plate;
      resize=new ResizeObserver(measure);
      resize.observe(print);
      window.addEventListener('resize',measure,passive);
      measure();
    } catch {
      // The serverless, baked image is already visible under the canvas.
      release();
    }
  }
  window.addEventListener('pointermove',e=>{
    if (e.pointerType==='touch' || e.target.closest?.('dialog')) return;
    const clamp=v=>Math.max(-1,Math.min(1,v));
    point(clamp(e.clientX*2/innerWidth-1),clamp(1-e.clientY*2/innerHeight));
  },passive);
  window.addEventListener('pointerout',e=>{if (!e.relatedTarget) point(0,0);},passive);
  window.addEventListener('blur',()=>point(0,0),passive);
  if (theme==='swiss'||theme==='proof') delay=setTimeout(start,230);
  return {theme,release};
}
function sync() {
  const theme=root.dataset.appearance;
  const visible=theme && theme!=='night' && !welcome.hidden && !hidden && !document.hidden && !settings.open && motion.matches;
  if (active && (!visible || active.theme!==theme)) {active.release();active=null;}
  if (!active && visible) active=mount(theme);
}
const mutations=new MutationObserver(sync);
mutations.observe(root,{attributes:true,attributeFilter:['data-appearance']});
mutations.observe(welcome,{attributes:true,attributeFilter:['hidden']});
mutations.observe(settings,{attributes:true,attributeFilter:['open']});
motion.addEventListener('change',sync);
document.addEventListener('visibilitychange',sync);
window.addEventListener('pagehide',()=>{hidden=true;sync();});
window.addEventListener('pageshow',()=>{hidden=false;sync();});
sync();
