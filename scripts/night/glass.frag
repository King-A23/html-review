#version 300 es
// Studio stills for the identity and annotation empty state. Ray-marched
// bevels, a turned aluminium stylus, engraved strips and reflective glass.
precision highp float;
uniform vec2 uViewport;
out vec4 result;

mat2 rotate(float angle) {
  float c=cos(angle), s=sin(angle);
  return mat2(c,s,-s,c);
}
vec3 local(vec3 p) {
#ifdef MARK
  p.xy=rotate(.19)*p.xy;
  p.xz=rotate(.54)*p.xz;
  p.yz=rotate(-.34)*p.yz;
#else
  p.xy=rotate(-.185)*p.xy;
  p.xz=rotate(.39)*p.xz;
  p.yz=rotate(-.31)*p.yz;
  p.x+=.15;
#endif
  return p;
}
float plate(vec3 p,vec2 size,float edge,float thick) {
  vec2 q=abs(p.xy)-size+edge;
  float d=length(max(q,0.))+min(max(q.x,q.y),0.)-edge;
  vec2 e=vec2(d,abs(p.z)-thick)+.029;
  return length(max(e,0.))+min(max(e.x,e.y),0.)-.029;
}
vec2 closer(vec2 a,vec2 b){return a.x<b.x ? a:b;}
vec2 stylus(vec3 p) {
  p-=vec3(.06,-.82,.295);
  p.xy=rotate(.505)*p.xy;
  float t=p.y;
  float w=.123;
  float r=length(p.xz);
  if(t<.38)w=.015+.108*clamp(t/.38,0.,1.);
  float d=length(vec2(r,t-clamp(t,.025,1.774)))-w;
  float id=t<.12?6.:(t<.353?5.:4.);
  if(t>.352 && t<.385 || t>1.49 && t<1.52)id=7.;
  if(t>1.585)id=3.;
  if(t>1.573 && t<1.594)d+=.008;
  return vec2(d,id);
}
vec2 scene(vec3 p) {
  vec3 q=local(p);
#ifdef MARK
  vec2 s=vec2(plate(q-vec3(.084,-.075,-.4),vec2(.79,.83),.19,.078),1.);
  s=closer(s,vec2(plate(q-vec3(.0,0.,0.),vec2(.79,.83),.19,.08),2.));
  vec3 face=q-vec3(-.084,.075,.4);
  s=closer(s,vec2(plate(face,vec2(.79,.83),.19,.11),3.));
#else
  vec2 s=vec2(plate(q-vec3(-.124,.018,-.385),vec2(.78,.94),.15,.067),1.);
  s=closer(s,vec2(plate(q-vec3(-.067,.01,-.2),vec2(.78,.94),.15,.055),2.));
  vec3 face=q;
  s=closer(s,vec2(plate(face,vec2(.78,.94),.15,.075),3.));
  s=closer(s,stylus(q));
#endif
  return s;
}
vec3 normal(vec3 p){
  vec2 e=vec2(.001,0.);
  return normalize(vec3(
    scene(p+e.xyy).x-scene(p-e.xyy).x,
    scene(p+e.yxy).x-scene(p-e.yxy).x,
    scene(p+e.yyx).x-scene(p-e.yyx).x));
}
float softShadow(vec3 p,vec3 l) {
  float visibility=1.,t=.009;
  for (int i=0;i<21;i++) {
    float h=scene(p+l*t).x;
    visibility=min(visibility,9.*h/t);
    t+=clamp(h,.009,.12);
    if(h<.0001 || t>1.5)break;
  }
  return clamp(visibility,0.,1.);
}
float ao(vec3 p, vec3 n) {
  float occ=0.,s=.95;
  for(int i=1;i<=5;i++){
    float h=.075*float(i);
    occ+=max(0.,(h-scene(p+n*h).x))*s;
    s*=.65;
  }
  return 1.-clamp(occ*2.,0.,.86);
}
float strip(float x,float width){return exp(-pow(abs(x)/width,2.));}
vec3 radiance(vec3 r) {
  vec3 c=vec3(.04,.064,.125);
  float u=atan(r.x,r.z);
  c+=vec3(.8,.98,1.)*strip(u+.96,.18);
  c+=vec3(.52,.64,1.)*strip(u-1.3,.43);
  c+=vec3(.22,.13,.76)*strip(r.y+.75,.27);
  c+=vec3(.62,.85,1.)*strip(r.y-.78,.14);
  c+=vec3(.70,.97,1.)*strip(dot(r,normalize(vec3(.4,.8,.32)))-.44,.075);
  return c;
}
float engraving(vec2 p) {
#ifdef MARK
  vec2 a=vec2(-.46,.355);
  const float ht=.088;
#else
  vec2 a=vec2(-.52,.49);
  const float ht=.045;
#endif
  float d=99.;
  for(int i=0;i<3;i++) {
    vec2 q=p-a;
    q.x-=clamp(q.x,0.,.91-.19*float(i));
    d=min(d,length(q));
    a.y-=.317;
  }
  return d-ht;
}
vec3 shade(vec3 p,vec3 eye,float m){
  vec3 q=local(p);
  vec3 n=normal(p);
  vec3 l=normalize(vec3(-.62,.86,.67));
  float occ=ao(p,n);
  float lit=softShadow(p+n*.004,l)*max(0.,dot(n,l));
  vec3 r=reflect(-eye,n);
  float fresnel=pow(1.-max(0.,dot(n,eye)),3.);
  vec3 env=radiance(r);
  vec3 c;
  if(m<3.5){
    vec3 low=m<1.5?vec3(.19,.21,.52):vec3(.18,.37,.74);
    vec3 high=m<1.5?vec3(.66,.44,.82):vec3(.41,.77,.94);
    if(m>2.5){
#ifdef MARK
      low=vec3(.12,.83,.84);high=vec3(.8,1.,.91);
      q.xy-=vec2(-.084,.075);
#else
      low=vec3(.16,.28,.56);high=vec3(.38,.94,.83);
#endif
    }
    c=mix(low,high,clamp(.5+.25*q.y-.25*q.x,0.,1.));
    c*=.48+.43*lit+.22*max(0.,n.y);
#ifdef MARK
    if(m>2.5) c*=1.35;
#endif
    c+=env*(.16+fresnel*.65);
    c+=fresnel*vec3(.34,.69,.8);
    c+=vec3(.16,.19,.24)*smoothstep(.52,.55,q.y-q.x*.35)*max(0.,n.z);
    c+=vec3(.2,.65,.85)*strip(q.x+q.y*.45+.52,.15)*.14;
    if(m>2.5 && q.z>.05) {
      float d=engraving(q.xy);
#ifdef MARK
      c=mix(c,vec3(.02,.13,.23),1.-smoothstep(-.007,.008,d));
#else
      c=mix(c,vec3(.76,.99,1.)*(.72+.3*lit),1.-smoothstep(-.004,.004,d));
#endif
      c+=strip(d-.004,.007)*.15;
    }
  }else {
    vec3 tint=m<4.5 ? vec3(.61,.82,.96) : m<5.5 ? vec3(.79,.82,.94) : m<6.5 ? vec3(.27,.4,.5) : vec3(.035,.12,.21);
    c=tint*(env*.86+(.15+.35*lit));
    c+=vec3(.26,.69,.91)*fresnel*.54;
    c+=vec3(.44,.32,.55)*pow(max(dot(r,vec3(.23,-.72,.65)),0.),3.);
  }
  return c*occ;
}
void main() {
  vec2 coord=(gl_FragCoord.xy-uViewport*.5)/uViewport.y;
#ifdef MARK
  vec3 ro=vec3(coord*2.58,6.);
  vec3 rd=vec3(0.,0.,-1.);
#else
  vec3 ro=vec3(.0,.0,6.);
  vec3 rd=normalize(vec3(coord*2.62,-6.));
#endif
  float t=4.2;
  result=vec4(0.);
  for (int i=0;i<92;i++) {
    vec3 p=ro+rd*t;
    vec2 hit=scene(p);
    if(hit.x<.0008) {
      result=vec4(shade(p,-rd,hit.y),1.);
      break;
    }
    t+=hit.x*.85;
    if(t>8.)break;
  }
}
