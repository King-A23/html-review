#version 300 es
precision highp float;
precision highp sampler2D;
uniform vec2 uViewport;
uniform vec2 uView;
uniform sampler2D uWeather;
uniform sampler2D uRings;
out vec4 result;
const float PI = 3.14159265359;
const vec3 pearl = vec3(.97,1.,.985);
const vec3 violet = vec3(.46,.39,.95);
float sat(float x) {return clamp(x,0.,1.);}
float sq(float x) {return x*x;}
float bell(float x) {return exp(-x*x);}
float grain(vec2 p) {
  // Interleaved gradient noise in screen space avoids a crawling film grain.
  return fract(52.982 * fract(dot(p,vec2(.06711056,.00583715))))-.5;
}
vec4 over(vec4 front,vec4 back) {
  // Straight alpha for canvas compositing and offline WebP encoding.
  float a = back.a*(1.-front.a);
  return vec4((front.rgb*front.a+back.rgb*a)/max(.00001,a+front.a),front.a+a);
}
const float ringScale=1.16;
float bandIndex(float r){return (r-1.)*ringScale+1.;}
vec3 rings(float radius,float footprint) {
  float r=bandIndex(radius);
  float lod = log2(max(1.,footprint*ringScale*1862.));
  vec3 t = textureLod(uRings,vec2((r-1.)/1.1,.5),lod).rgb;
  return t*smoothstep(1.06,1.16,r)*(1.-smoothstep(2.035,2.09,r));
}

// Orthographic long lens. Local X is the apparent major axis of the ring,
// Y is the spin axis, Z points to the observer in the equatorial plane.
vec3 orbitNormal, meridian, spin, light;
float px;
vec3 atmosphere(vec2 p,float dist) {
  vec2 direction = p / max(dist,.001);
  float backlight = sat(dot(direction,light.xy));
  float edge = max(0.,dist-1.);
  float halo = exp(-edge*7.)*.13 + exp(-edge*24.)*.17 + exp(-edge*126.)*.52;
  vec3 scatter = mix(vec3(.27,.38,1.),vec3(.36,.85,.96),backlight);
  vec3 c = scatter * (halo * (.14+backlight*backlight*.73));
  c += pearl*(exp(-edge*186.)*pow(backlight,22.)*.57);
  c += vec3(.35,.26,.9)*(.16*exp(-edge*19.)*pow(sat(dot(direction,vec2(.83,-.55))),6.));
  return c;
}

vec3 surface(vec3 n) {
  float latitude = dot(n,orbitNormal);
  float longitude = atan(dot(n,meridian),dot(n,spin));
  vec2 uv = vec2(.53 + longitude/(2.*PI) + .026*uView.x, .5 - asin(clamp(latitude,-1.,1.))/PI);
  float lod = max(0.,log2(px*310./max(.09,n.z))-.35);
  vec3 map = textureLod(uWeather,uv,lod).rgb;
  float density = smoothstep(.08,.96,map.g);
  float striation = map.r-map.b;
  // Layers of mineral-blue and opal clouds. Their phase functions differ:
  // the silver high clouds pick up a much sharper light than the deep ocean.
  vec3 albedo = mix(vec3(.05,.17,.30), vec3(.28,.59,.79),smoothstep(.07,.66,density));
  albedo = mix(albedo,vec3(.91,.97,1.),smoothstep(.58,.97,density)*.95);
  albedo += vec3(-.23,.48,.44)*striation;
  albedo += vec3(.145,-.026,.08)*(.5-.5*cos(latitude*22.+2.+map.g*3.));
  // High thin cloud filaments sit in front of the deeper, slower swirls.
  float jet = latitude*418. + 10.*density + 1.7*sin(longitude*8.+latitude*33.);
  float streak = sin(jet)*.026 + cos(.36*jet)*.023;
  albedo += vec3(streak)*smoothstep(.06,.6,n.z);
  float nl = dot(light,n);
  float rim = 1.-sat(n.z);
  float fresnel = pow(rim,3.);
  // Integrate the twilight zone instead of clipping the day/night terminator.
  float diffuse = pow(sat((nl+.27)/1.27),.84)*smoothstep(-.32,.044,nl);
  // The planet and its belt can shadow one another. Trace a second ray
  // toward the sun to find the penumbra on the lit cloud deck.
  float t = -latitude/dot(orbitNormal,light);
  vec3 hit = n+t*light;
  float shade = t>0. ? rings(length(hit),px*2.2+.012*t).r : 0.;
  diffuse *= 1.-shade*.87;
  float sky = sat(.38+.45*n.y-.32*n.x);
  float kick = sat(dot(n,normalize(vec3(.8,-.43,-.25))));
  float east = pow(sat(dot(n,normalize(vec3(.58,.7,-.13)))),3.);
  vec3 c = albedo*(vec3(1.02,1.07,1.06)*diffuse + vec3(.105,.14,.215)*sky + vec3(.046,.057,.101));
  c += vec3(.076,.14,.185)*smoothstep(-.13,.33,nl)*exp(-abs(nl-.15)*4.);
  // Cool studio fill from behind and a violet bounce from the lower right.
  c += (vec3(.022,.024,.084)+albedo*vec3(.1,.09,.33))*pow(kick,1.63);
  c += violet * (.16*east + .38*fresnel*kick*kick);
  c += mix(vec3(.12,.28,.6),vec3(.49,.95,1.),sat(nl+.18))*fresnel*(.29+.49*sat(nl));
  c += vec3(.12,.51,.5)*pow(sat(nl),2.)*pow(rim,1.91);
  c += vec3(.38,.81,.91) * (pow(sat(dot(n,normalize(light+vec3(0,0,1)))),13.)*.22*map.r);
  // Indirect light into the equator from the ice.
  c += vec3(.10,.18,.25)*bell((latitude+.065)*6.)*(.4+.6*density)*(1.-diffuse);
  // Near the limb the optical path through the atmosphere is longer.
  c += vec3(.02,.026,.059);
  c *= 1.-.43*shade*smoothstep(-.47,.06,nl);
  c += vec3(.62,.48,.4)*pow(sat(nl),4.)*pow(rim,2.)*.52;
  return c;
}

vec4 belt(vec3 h, float r) {
  float grad = max(1.,abs(h.z)/max(.001,r*orbitNormal.z));
  vec3 ice = rings(r,px*grad);
  float towards = dot(light,h);
  float shadow = smoothstep(.923,1.077,length(h-min(0.,towards)*light));
  float ao = smoothstep(.92,1.5,r);
  float front = sat(.55+h.z*.38);
  float reflection = bell((dot(h,meridian)/r+.74)*5.4);
  float iceFlash = bell((dot(h,meridian)/r+.48)*7.) * front;
  float depth = ice.r;
  float ridge = ice.g;
  float index=bandIndex(r);
  float frosted = .75+.25*ice.b;
  // Anisotropic reflection stretches across the near arc. Fine concentric
  // grooves remain resolved even when the ring is almost edge-on.
  vec3 color = mix(vec3(.4,.48,.77),vec3(.68,.82,.99),front);
  color = mix(color,vec3(.49,.9,.9),reflection*.85);
  color *= (.39+ridge*.91) * (.62 + .38*shadow) * (.69+.31*ao);
  color += vec3(.49,.44,.29) * (reflection*.62 + iceFlash*.58) * shadow * ridge;
  color += vec3(.21,.14,.17)*smoothstep(1.48,1.86,index)*shadow;
  color *= mix(vec3(.4,.44,.61),vec3(1.),shadow);
  float glint = bell((index-1.648)*94.) + .62*bell((index-1.896)*155.);
  color += vec3(.46,.61,.67)*glint*front*shadow;
  // Long slivers of pearl along the lit edge, a cool, occluded far side.
  color += vec3(.27,.25,.19)*bell((dot(h,meridian)/r+.32)*8.)*shadow*front;
  color += vec3(.26,.16,.055)*reflection*ridge;
  color *= .71+.29*front;
  float opacity = sat(depth*(.94+front*.22) * frosted + .04*ridge);
  float diffuse = .091*bell((index-1.5)*3.) + .067*bell((index-1.81)*10.);
  float bloom = diffuse * (.42+shadow*.58);
  opacity += (1.-opacity)*bloom;
  // Anchor ice flecks to equatorial coordinates, not screen pixels.
  float spark = grain(floor(vec2(dot(h,meridian),dot(h,spin))*360.));
  color += vec3(.17,.22,.26)*(.32*spark + .73*pow(spark+.5,22.)*front);
  opacity*=smoothstep(1.07,1.14,index)*(1.-smoothstep(2.04,2.09,index));
  return vec4(color,opacity);
}

vec4 satellite(vec2 p,vec2 center,float radius) {
  vec2 q = (p-center)/radius;
  float r = length(q);
  if(r>1.22) return vec4(0.);
  vec3 n = vec3(q,sqrt(sat(1.-r*r)));
  // Craters on the moons are shaded in their local tangent plane.
  float grit=0.;
  for(int i=0;i<3;i++) {
    vec2 st=q*(i==0 ? 3. : i==1 ? 9. : 20.)+radius*97.;
    vec2 id=floor(st);
    vec2 dv=fract(st)-.5-vec2(grain(id),grain(id+2.))*.47;
    float dent=length(dv)-.165-grain(id+9.)*.17;
    grit+=bell(dent*16.)*dot(dv,light.xy)*.54;
  }
  vec3 rough = textureLod(uWeather,.8+q*.167,1.).rgb;
  float nl = sat(dot(light,n)*1.11+.06);
  float rim = 1.-n.z;
  vec3 c = vec3(.038,.062,.13);
  c += vec3(.77,.89,.97)*pow(nl,.72)*(.64+rough.r*.47+grit);
  c += vec3(.33,.38,.62)*sq(rim)*(.44+.56*nl);
  float edge = (r-1.)*radius/px;
  return vec4(c,1.-smoothstep(-.65,.65,edge));
}

void main() {
  px = 4.94/uViewport.x;
  vec2 p = (gl_FragCoord.xy-.5*uViewport)*px - vec2(.041,.035)*uView;
  float radius = length(p);
  if (radius>2.12) {result=vec4(0.);return;}
  float tilt=.424+.042*uView.x;
  float opening=.281+.095*uView.y;
  meridian = vec3(cos(tilt),sin(tilt),0.);
  orbitNormal = vec3(-sin(tilt)*cos(opening),cos(tilt)*cos(opening),sin(opening));
  spin = cross(meridian,orbitNormal);
  light = normalize(vec3(-.94+.05*uView.x,.286+.061*uView.y,-.12));
  vec3 h=vec3(p,-dot(p,orbitNormal.xy)/orbitNormal.z);
  float r=length(h);
  float z=sqrt(sat(1.-radius*radius));
  vec4 mass=vec4(0.),ice=vec4(0.);
  if (radius<1.+px) {
    vec3 c=surface(vec3(p,z));
    mass=vec4(c,1.-smoothstep(-.63,.63,(radius-1.)/px));
  }
  if(bandIndex(r)>1.06 && bandIndex(r)<2.09) ice=belt(h,r);
  vec4 layer = h.z>z ? over(ice,mass) : over(mass,ice);
  vec3 air=atmosphere(p,radius)*smoothstep(.992,1.004,radius);
  // Fold a thin fringe into the solid body instead of making a hard cut
  // between additive atmospheric scattering and the opaque surface.
  vec2 flare=p-normalize(light.xy)*1.001;
  air+=vec3(.89,1.,.98)*(.4*exp(-length(flare)*17.)+.26*exp(-length(flare*vec2(1.,30.))*4.2));
  air+=vec3(.61,.95,.98)*.61*exp(-length(flare)*75.);
  float energy = max(max(air.r,air.g),air.b);
  float a = layer.a + (1.-layer.a)*sat(energy);
  vec3 c = (air+layer.rgb*layer.a) / max(.00001,a);
  layer = vec4(c,a);
  layer = over(satellite(p,vec2(-1.39,.74)-.085*uView,.057),layer);
  layer = over(satellite(p,vec2(1.16,-.88)+.138*uView,.105),layer);
  // Soft shoulder on the brightest ice and a subpixel dither in shadow.
  vec3 top=max(layer.rgb-.77,0.);
  layer.rgb = min(layer.rgb,vec3(.77))+.23*(1.-exp(-top*4.348));
  layer.rgb += .017*grain(gl_FragCoord.xy);
  result=layer;
}
