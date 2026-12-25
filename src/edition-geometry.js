/* Small procedural print plates. The same camera and shader make the baked
   cover, its settings thumbnail and the interactive, depth-tested version. */
const sheets = 84;
const lengthSteps = 384, ringSteps = 80;

const vertex = `#version 300 es
precision highp float;
uniform vec2 uLook;
out vec3 normal;
out vec3 point;
out vec2 uv;
out vec3 lightLocal;
flat out float leaf;

mat2 turn(float a) {float c=cos(a),s=sin(a); return mat2(c,s,-s,c);}
vec3 camera(vec3 p) {
#ifdef KNOT
  p.xy=turn(0.83)*p.xy;
  p.yz=turn(.39+.20*uLook.y)*p.yz;
  p.xz=turn(-.14+.24*uLook.x)*p.xz;
#else
  p.yz=turn(-.73+.25*uLook.y)*p.yz;
  p.xz=turn(.19+.25*uLook.x)*p.xz;
  p.xy=turn(.49+.08*uLook.x)*p.xy;
#endif
  return p;
}
const float TAU=6.28318530718;
#ifdef KNOT
// A closed (2,3) trefoil with a continuous orthonormal frame. Use the
// tangent's XY projection rather than Frenet normals at inflections.
vec3 path(float t) {
  return vec3(sin(t)+2.*sin(2.*t), cos(t)-2.*cos(2.*t), -sin(3.*t));
}
void main() {
  uv=vec2(gl_VertexID / ${ringSteps+1},gl_VertexID % ${ringSteps+1})/vec2(${lengthSteps}.,${ringSteps}.);
  float t=TAU*uv.x, phi=TAU*uv.y+.28*sin(3.*t);
  vec3 tangent=normalize(vec3(cos(t)+4.*cos(2.*t),-sin(t)+4.*sin(2.*t),-3.*cos(3.*t)));
  vec3 n=normalize(vec3(-tangent.y,tangent.x,0.));
  vec3 outside=cos(phi)*n+sin(phi)*cross(tangent,n);
  normal=camera(outside);
  point=camera(path(t)+(.614+.072*cos(3.*t))*outside);
  lightLocal=vec3(0.); leaf=0.;
  gl_Position=vec4((point.xy+vec2(-.08,-.18))*.253,-point.z*.20,1.-point.z*.041);
}
#else
// Each instance is a separate, solid sheet. A half-turn around the spine
// closes the form seamlessly; the rim is a real surface with its own normals.
const vec2 quad[6]=vec2[6](vec2(-1,-1),vec2(1,-1),vec2(1,1),vec2(1,1),vec2(-1,1),vec2(-1,-1));
void main() {
  leaf=float(gl_InstanceID)/${sheets}.;
  float a=TAU*leaf;
  float twist=.5*a+.45+.14*sin(2.*a)+.07*uLook.x;
  vec3 radial=vec3(cos(a),sin(a),0.);
  vec3 spine=vec3(-sin(a),cos(a),0.);
  vec3 axis=vec3(0.,0.,1.);
  vec3 u=camera(radial*cos(twist)+axis*sin(twist));
  vec3 v=camera(-radial*sin(twist)+axis*cos(twist));
  vec3 w=camera(spine);
  mat3 basis=mat3(u,v,w);
  int face=gl_VertexID/6;
  vec2 xy=quad[gl_VertexID%6];
  float side=face%2==0?1.:-1.;
  vec3 p=face<2?vec3(xy,side):(face<4?vec3(side,xy):vec3(xy.x,side,xy.y));
  normal=side*(face<2?w:(face<4?u:v));
  point=camera(radial*1.16)+basis*(p*vec3(.72,.485,.009));
  vec3 key=normalize(vec3(-.62,.84,.61));
  lightLocal=key*basis;
  uv=p.xy;
  gl_Position=vec4(point.xy*.475,-point.z*.26,1.-point.z*.068);
}
#endif
`;

const fragment = `#version 300 es
precision highp float;
in vec3 normal;
in vec3 point;
in vec2 uv;
in vec3 lightLocal;
flat in float leaf;
out vec4 color;
uniform float uDensity;
uniform bool uSmall;

float film(vec2 xy) {
  return fract(52.982*fract(dot(xy,vec2(.06711056,.00583715))))-.5;
}
#ifdef KNOT
// One-pixel major and minor rulings, fading before their Nyquist limit.
float ruling(float x, float weight) {
  float d=max(fwidth(x),.00001);
  float f=abs(fract(x+.5)-.5);
  float w=weight*uDensity;
  // Pixel coverage of a subpixel stripe. Its apparent weight stays
  // constant under DPR changes and the adaptive resolution while dragging.
  float coverage=clamp(.5+w-f/d,0.,1.)-clamp(.5-w-f/d,0.,1.);
  return coverage*(1.-smoothstep(.35,.88,d));
}
#endif
void main(){
  vec3 N=normalize(normal);
  vec3 V=normalize(vec3(0.,0.,16.)-point);
  vec3 key=normalize(vec3(-.62,.84,.61));
  float light=clamp(dot(N,key),0.,1.);
  float rim=pow(1.-min(1.,abs(dot(N,V))),3.);
  float grain=film(gl_FragCoord.xy);
#ifdef KNOT
  float contour=ruling(uv.y*(uSmall?12.:32.),.33);
  float station=ruling(uv.x*(uSmall?42.:120.),.38);
  float major=max(ruling(uv.y*(uSmall?4.:8.),.63),ruling(uv.x*(uSmall?14.:24.),.63));
  float strength=.76+.19*light+point.z*.064;
  vec3 substrate=mix(vec3(.015,.079,.268),vec3(.11,.48,.87),.25+.57*light+.135*point.z);
  vec3 ink=mix(vec3(.40,.77,1.),vec3(.98,1.,1.),clamp(.55*light+.6*major+.073*point.z,0.,1.));
  float marks=max(max(.82*contour,station),major);
  vec3 paint=mix(substrate,ink,marks*strength);
  paint=mix(paint,vec3(.79,.96,1.),.88*rim);
  paint+=.09*pow(max(0.,dot(N,normalize(key+V))),18.);
  color=vec4(paint+.034*grain,1.);
#else
  vec2 edge=1.-abs(uv);
  float lip=1.-smoothstep(.0005,.006,min(edge.x,edge.y));
  // Trace the key onto the adjacent leaf. The light is an area, so the
  // penumbra broadens as the key approaches grazing incidence.
  vec2 ray=lightLocal.xy*vec2(.103,.15)/max(.075,abs(lightLocal.z));
  vec2 hit=abs(uv+ray);
  float occlusion=1.-smoothstep(.91,1.13,max(hit.x,hit.y));
  float ambient=smoothstep(.03,.91,max(abs(uv.x),abs(uv.y)));
  float exposure=.19+.28*ambient+.48*light*(1.-occlusion*.80)+.11*N.y+.07*point.z;
  // A soft bounce from the lower edge illuminates the cut fibre without
  // clipping the face of adjacent leaves in the key light.
  float bounce=pow(max(dot(N,normalize(vec3(.14,-.5,.88))),0.),3.);
  exposure+=.13*bounce*ambient-.04*occlusion;
  vec3 paper=mix(vec3(.34,.026,.016),vec3(.955,.171,.044),smoothstep(.13,.63,exposure));
  paper=mix(paper,vec3(.99,.36,.145),smoothstep(.72,1.13,exposure)*.85);
  float carbon=step(.425,leaf)*step(leaf,.58);
  paper=mix(paper,vec3(.038,.042,.047)+.185*exposure*exposure,carbon);
  float sheen=pow(max(dot(N,normalize(V+key)),0.),14.);
  vec3 finish=vec3(1.,.83,.64)*(.143*sheen*(1.-occlusion)+rim*.047+.105*lip*(.5+light));
  color=vec4(paper+finish+.058*grain,1.);
#endif
}`;

// One draw call per frame. No geometry allocations on pointer movement.
export async function createPlate(canvas, theme, signal) {
  const knot = theme === 'proof';
  const gl = canvas.getContext('webgl2', {
    alpha:true, depth:true, antialias:true, powerPreference:'low-power'
  });
  if (!gl) throw new Error('WebGL 2 unavailable');
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const program = gl.createProgram();
  let indexBuffer;
  function dispose() {
    if (indexBuffer) gl.deleteBuffer(indexBuffer);
    gl.deleteProgram(program);
    if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  try {
    for (const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader,knot ? source.replace('#version 300 es','#version 300 es\n#define KNOT') : source);
      gl.compileShader(shader);
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    while (parallel && !gl.getProgramParameter(program,parallel.COMPLETION_STATUS_KHR)) {
      if (signal?.aborted || gl.isContextLost()) throw new Error('Interrupted plate');
      await new Promise(resolve=>setTimeout(resolve,16));
    }
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {
      throw new Error(gl.getAttachedShaders(program).map(s=>gl.getShaderInfoLog(s)).join(' ')+gl.getProgramInfoLog(program));
    }
    if (knot) {
      const triangles = new Uint16Array(lengthSteps*ringSteps*6);
      let i=0;
      for (let u=0;u<lengthSteps;u++) for (let v=0;v<ringSteps;v++) {
        const a = u*(ringSteps+1)+v, b = a+ringSteps+1;
        triangles[i++]=a; triangles[i++]=b; triangles[i++]=a+1;
        triangles[i++]=a+1; triangles[i++]=b; triangles[i++]=b+1;
      }
      indexBuffer=gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,triangles,gl.STATIC_DRAW);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(program);
    const look=gl.getUniformLocation(program,'uLook');
    const density=gl.getUniformLocation(program,'uDensity');
    const small=gl.getUniformLocation(program,'uSmall');
    return {
      draw(size,x=0,y=0,logicalSize=size) {
        if (canvas.width!==size || canvas.height!==size) {
          canvas.width=canvas.height=size;
          gl.viewport(0,0,size,size);
        }
        gl.uniform2f(look,x,y);
        if (knot) {
          gl.uniform1f(density,Math.min(2,size/Math.max(1,logicalSize)));
          gl.uniform1i(small,logicalSize<240);
        }
        gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
        if (knot) gl.drawElements(gl.TRIANGLES,lengthSteps*ringSteps*6,gl.UNSIGNED_SHORT,0);
        else gl.drawArraysInstanced(gl.TRIANGLES,0,36,sheets);
      },
      dispose
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
