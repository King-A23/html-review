#version 300 es
precision highp float;
uniform vec2 uViewport;
out vec4 result;
const float PI = 3.14159265359;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
  p3 += dot(p3,p3.yzx + 33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float noise(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
}
const mat2 turn = mat2(.8,.6,-.6,.8);
float turbulent(vec2 p) {
  float a=.5, s=0.;
  for(int i=0;i<7;i++) {
    s+=(noise(p)-.5)*a;
    p=turn*p*2.047+7.39;
    a*=.565;
  }
  return s;
}
mat2 rotate(float angle) {
  float s=sin(angle), c=cos(angle);
  return mat2(c,s,-s,c);
}
vec2 swirl(vec2 p, vec2 center, vec2 size, float amount) {
  vec2 v=(p-center)/size;
  float a=amount*exp(-dot(v,v));
  return center+size*(rotate(a)*v);
}

vec3 clouds(vec2 p) {
  // A frozen snapshot of zonal jets advected past a field of vortices.
  p.x *= 2.;
  vec2 v=p;
  v += vec2(.022,.006)*turbulent(v*9.);
  v.x += .04*sin(v.y*22.)+.012*sin(v.y*69.);
  v = swirl(v,vec2(1.19,.58),vec2(.056,.025),4.45);
  v = swirl(v,vec2(.92,.64),vec2(.10,.047),-4.9);
  v = swirl(v,vec2(.82,.54),vec2(.11,.034),4.6);
  v = swirl(v,vec2(1.01,.732),vec2(.099,.035),4.2);
  v = swirl(v,vec2(1.23,.23),vec2(.12,.026),5.4);
  for (int i=0;i<45;i++){
    vec2 key=vec2(float(i),9.);
    vec2 center=vec2(.49+hash(key)*1.04,.06+.88*hash(key+5.));
    vec2 size=vec2(.021,.009)*(1.+1.55*hash(key+2.));
    v = swirl(v,center,size,(hash(key+4.)*2.-1.)*6.);
  }
  vec2 field=vec2(turbulent(v*17.),turbulent(v*20.+13.));
  v += field*vec2(.021,.009);
  float folded=turbulent(v*vec2(22.,54.)+field*3.);
  v += vec2(.006,.004)*folded;
  float undulation = turbulent(v*vec2(3.,32.));
  float billows = turbulent(v*vec2(37.,134.));
  float ribbon = turbulent(vec2(4.*v.x,v.y*150.+billows*.3));
  float high = turbulent(v*vec2(53.,540.));
  float y=v.y+.0027*billows;
  float density=.5+.104*sin(y*45.)+.091*sin(y*101.+1.2)+.043*sin(y*363.);
  density += .46*undulation+.22*billows+.41*ribbon+.14*high;
  density += .12*cos(64.*folded+9.*y)*smoothstep(.25,.6,abs(field.x));
  density+=.14*exp(-pow(abs(y-.59)*75.,2.));
  vec3 col = vec3(density+.32*folded-.05,density,density-.4*field.x);
  return clamp(col,0.,1.);
}

vec3 stars(vec2 uv, float stepSize, float probability, float size) {
  vec2 q=uv/stepSize;
  vec2 id=floor(q);
  float f=hash(id+100.);
  if(f>probability) return vec3(0.);
  vec2 d=(fract(q)-.5-.8*(vec2(hash(id+6.),hash(id+2.))-.5))*stepSize;
  float power = pow(hash(id+31.),3.);
  float r=length(d)/(size*(.55+power*.77));
  vec3 tint=mix(vec3(.43,.66,1.),vec3(1.,.97,.86),hash(id+64.));
  float glow = exp(-r*r*1.4)+.087*exp(-r*.34);
  if(size>1.3) {
    glow+=.23*power*exp(-.35*(abs(d.x*4.)+abs(d.y*.66)));
    glow+=.28*power*exp(-.35*(abs(d.x*.57)+abs(d.y*5.)));
  }
  return tint*glow*(.4+power*.9);
}
vec3 space(vec2 p) {
  vec2 q = (p-vec2(.75,.48))*vec2(1.6,1.);
  vec2 v = rotate(-.44)*q;
  vec2 b = vec2(turbulent(v*3.),turbulent(v*4.-310.));
  float clouds = turbulent(v*vec2(3.,7.)+b*1.82);
  float dust = turbulent(v*vec2(6.,21.)+b*2.7+clouds*1.07);
  float iris = exp(-length(q)*2.);
  float stream = exp(-pow(abs(v.y+.132+b.x*.18)*3.5,2.));
  float gas = smoothstep(-.39,.36,clouds+.44*dust);
  float edge = smoothstep(.04,.79,p.x);
  vec3 col = mix(vec3(.05,.18,.35),vec3(.31,.22,.52),(1.-smoothstep(-.24,.04,v.y)));
  col *= iris*(.42+.58*stream)*(.19+.88*gas);
  col += vec3(.11,.15,.29)*stream*(.06+.4*gas)*max(.1,.45+dust);
  col += vec3(.06,.24,.27)*exp(-length(q-vec2(-.29,.19))*5.)*(.32+.78*gas);
  vec3 starscape = stars(gl_FragCoord.xy,19.,.26,.69)*.75
    + stars(gl_FragCoord.xy,52.,.31,1.25)
    + stars(gl_FragCoord.xy,196.,.32,2.15);
  starscape+=vec3(.3,.44,.75)*pow(hash(gl_FragCoord.xy),145.)*stream*(.3+.5*gas);
  return col*edge+starscape*(.13+.87*edge);
}
void main() {
  vec2 uv=gl_FragCoord.xy/uViewport;
#ifdef WEATHER
  result=vec4(clouds(uv),1.);
#else
  result=vec4(space(uv),1.);
#endif
}
