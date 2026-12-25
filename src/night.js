import {createRenderer} from './night-engine.js';
import fragment from './night.frag';
import weatherURL from './art/night-clouds.webp';

// Decoration is independent of boot, document import and settings. The CSS
// poster is always available, including during context loss or shader startup.
const root = document.documentElement;
const welcome = document.getElementById('welcome');
const orbit = welcome.querySelector('.night-orbit');
const sky = welcome.querySelector('.night-sky');
const motion = matchMedia('(prefers-reduced-motion: no-preference) and (any-pointer: fine)');
const colors = matchMedia('(forced-colors: active)');
let current;
let pageHidden = false;

function eligible() {
  return root.dataset.appearance === 'night' && !welcome.hidden && !document.hidden &&
    !pageHidden && motion.matches && !colors.matches;
}

function interactiveScene() {
  const controller = new AbortController();
  const {signal} = controller;
  const canvas = document.createElement('canvas');
  canvas.dataset.uiTransient = '';
  canvas.setAttribute('aria-hidden','true');
  let device, raf=0, resize, last=0, slowFrames=0;
  let width=0, height=0, quality=1;
  const position=[0,0], velocity=[0,0], target=[0,0];

  function draw(time) {
    raf=0;
    if (!device || signal.aborted || !width || !height) return;
    const elapsed = last ? time-last : 1000/60;
    if (elapsed < 15) {wake(); return;}
    last=time;
    // Limit motion to 60 Hz and reduce fill cost after a sustained frame miss.
    if (elapsed>24) slowFrames++; else slowFrames=Math.max(0,slowFrames-1);
    if (slowFrames>=4) {
      quality=Math.max(.46,quality*.78);
      slowFrames=0;
    }
    let step=Math.min(elapsed,48)/1000;
    while (step>0) {
      const dt=Math.min(step,1/120);
      for (let i=0;i<2;i++) {
        velocity[i]+=((target[i]-position[i])*141-19.5*velocity[i])*dt;
        position[i]+=velocity[i]*dt;
      }
      step-=dt;
    }
    const moving=position.some((value,i)=>Math.abs(target[i]-value)>.0006 || Math.abs(velocity[i])>.006);
    if (!moving) {
      position.splice(0,2,...target); velocity.fill(0); last=0;
    }
    // Keep the idle frame sharp on high-DPI displays. Reallocate only when the
    // budget changes, not on every pointer event.
    const ratio=Math.min(window.devicePixelRatio||1,2,Math.sqrt(2200000/(width*height))) * (moving ? quality : 1);
    device.draw(Math.max(1,Math.round(width*ratio)),Math.max(1,Math.round(height*ratio)),...position);
    sky.style.transform='translate3d('+(-position[0]*6)+'px,'+(position[1]*6)+'px,0)';
    if (!canvas.isConnected) orbit.append(canvas);
    if (moving) wake();
  }
  function wake() {
    if (!raf && device && !signal.aborted) raf=requestAnimationFrame(draw);
  }
  function point(x,y) {
    target[0]=x;target[1]=y;
    wake();
  }
  function measure() {
    width=orbit.clientWidth;height=orbit.clientHeight;
    wake();
  }
  function dispose() {
    if (signal.aborted) return;
    controller.abort();
    clearTimeout(start);
    cancelAnimationFrame(raf);
    resize?.disconnect();
    canvas.remove();
    sky.style.removeProperty('transform');
    device?.dispose();
    device=null;
  }
  async function init() {
    if (!eligible() || signal.aborted) return;
    try {
      const texture=new Image();
      texture.src=weatherURL;
      await texture.decode();
      if (signal.aborted) return;
      canvas.addEventListener('webglcontextlost',dispose,{signal});
      const renderer=await createRenderer(canvas,fragment,texture,signal);
      if (signal.aborted) {renderer.dispose();return;}
      device=renderer;
      resize=new ResizeObserver(measure);
      resize.observe(orbit);
      window.addEventListener('resize',measure,{passive:true,signal});
      measure();
    } catch (_) {
      // A browser may deny accelerated contexts. The native document picker,
      // keys, contrast and illustration are identical without a canvas.
      dispose();
    }
  }
  window.addEventListener('pointermove',event=>{
    if (event.pointerType==='touch' || event.target.closest?.('dialog')) return;
    point(Math.min(1,Math.max(-1,2*event.clientX/innerWidth-1)),
          Math.min(1,Math.max(-1,1-2*event.clientY/innerHeight)));
  },{passive:true,signal});
  window.addEventListener('pointerout',event=>{if (!event.relatedTarget) point(0,0);},{passive:true,signal});
  window.addEventListener('blur',()=>point(0,0),{signal});
  // Avoid allocating a context when a saved review opens immediately.
  const start=setTimeout(init,260);
  return dispose;
}

function syncScene() {
  if (!eligible()) {current?.();current=null;}
  else if (!current) current=interactiveScene();
}
const changes = new MutationObserver(syncScene);
changes.observe(root,{attributes:true,attributeFilter:['data-appearance']});
changes.observe(welcome,{attributes:true,attributeFilter:['hidden']});
motion.addEventListener('change',syncScene);
colors.addEventListener('change',syncScene);
document.addEventListener('visibilitychange',syncScene);
window.addEventListener('pagehide',()=>{pageHidden=true;syncScene();});
window.addEventListener('pageshow',()=>{pageHidden=false;syncScene();});
syncScene();
