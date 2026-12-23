'use strict';
/* Attacker portraits. Each one is a small 3D figure, modeled and pencil-hatched in a shader.
   The figure, its build and its gear are picked from the attacker's IP, so the same IP always gets the same face. */
const FIGURE = `
precision highp float;
uniform vec2 R; uniform vec2 turn; uniform float kind, mode, seed, T, px; uniform vec4 a, b;
float sm(float x,float y,float k){float h=max(k-abs(x-y),0.)/k;return min(x,y)-h*h*k*.25;}
float cut(float x,float y,float k){return -sm(-x,y,k);}
mat2 rot(float t){float c=cos(t),s=sin(t);return mat2(c,-s,s,c);}
float box(vec3 p,vec3 s,float r){vec3 q=abs(p)-s+r;return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r;}
float ell(vec3 p,vec3 r){float k=length(p/r);return k*(k-1.)/length(p/(r*r));}
float cy(vec3 p,float r,float h,float e){vec2 d=vec2(length(p.xz)-r+e,abs(p.y)-h+e);return min(max(d.x,d.y),0.)+length(max(d,0.))-e;}
float cz(vec3 p,float r,float h,float e){return cy(p.xzy,r,h,e);}
float cx(vec3 p,float r,float h,float e){return cy(p.yxz,r,h,e);}
float tz(vec3 p,float r,float e){return length(vec2(length(p.xy)-r,p.z))-e;}
float ty(vec3 p,float r,float e){return length(vec2(length(p.xz)-r,p.y))-e;}
float cap(vec3 p,vec3 s,vec3 e,float r1,float r2){vec3 d=e-s;float h=clamp(dot(p-s,d)/dot(d,d),0.,1.);return length(p-s-d*h)-mix(r1,r2,h);}
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
vec2 un(vec2 x,vec2 y){return x.x<y.x?x:y;}
vec2 sun(vec2 x,vec2 y,float k){float d=sm(x.x,y.x,k);return vec2(d,x.x<y.x?x.y:y.y);}
// Materials: 0 cloth, 1 pale mask, 2 black glass, 3 metal, 4 bright mark
vec2 head(vec3 p){
  vec3 q=vec3(abs(p.x),p.yz); vec2 d; float e;
  if(kind<.5){ // faceless mask in a hood
    e=ell(p-vec3(0,.02,.06),vec3(.35,.48,.36));
    vec3 s=q-vec3(.145,.09+.03*a.x,.38); s.xy*=rot(-.35+.7*a.y); e=cut(e,box(s,vec3(.085,.017+.02*a.z,.2),.01),.02);
    if(a.w>.5) e=cut(e,box(p-vec3(0,-.24,.4),vec3(.008,.13,.2),.004),.02); else for(int i=0;i<3;i++) e=cut(e,box(q-vec3(.05,-.2-.06*float(i),.4),vec3(.03,.008,.2),.004),.015);
    d=vec2(e,1.);
  } else if(kind<1.5){ // gas mask
    d=vec2(ell(p-vec3(0,.05,0),vec3(.41,.5,.43)),0.);
    d=sun(d,vec2(ell(p-vec3(0,-.05,.13),vec3(.33,.4,.36)),1.),.03);
    vec3 l=q-vec3(.17,.1,.45); l.xz*=rot(.32); d=sun(d,vec2(cz(l+vec3(0,0,.06),.145,.07,.02),1.),.02); d=un(d,vec2(tz(l-vec3(0,0,.02),.125,.026),3.)); d=un(d,vec2(cz(l-vec3(0,0,.005),.118,.02,.01),2.));
    d=sun(d,vec2(cz(p-vec3(0,-.2,.5),.105,.09,.02),3.),.03); d=un(d,vec2(cz(p-vec3(0,-.2,.6),.085,.02,.01),2.));
    if(a.x>.5){vec3 c=q-vec3(.27,-.26,.36);c.xz*=rot(.9);d=un(d,vec2(cz(c,.12,.075,.02),3.));} else {vec3 c=p-vec3(a.y>.5?.25:-.25,-.27,.38);c.xz*=rot(a.y>.5?.8:-.8);d=un(d,vec2(cz(c,.14,.1,.02),3.));}
    d=un(d,vec2(max(abs(p.y-.2-p.z*.1)-.028,abs(ell(p-vec3(0,.05,0),vec3(.425,.515,.445)))-.012),3.));
  } else if(kind<2.5){ // welder
    d=vec2(ell(p-vec3(0,.08,-.08),vec3(.4,.46,.42)),0.);
    e=max(abs(sm(ell(p-vec3(0,.04,.0),vec3(.47,.56,.5)),box(p-vec3(0,-.25,.16),vec3(.36,.3,.32),.16),.1))-.02,-(p.z-.05)); e=max(e,-(p.y+.55)); d=un(d,vec2(e*.9,1.));
    d=un(d,vec2(box(p-vec3(0,.1,.495),vec3(.25,.12+.05*a.x,.03),.01),2.));
    d=un(d,vec2(cx(q-vec3(.45,.1,0.),.08,.03,.01),3.));
    e=box(p-vec3(0,.1,.49),vec3(.3,.165+.05*a.x,.055),.03); d=un(d,vec2(max(e,-box(p-vec3(0,.1,.5),vec3(.245,.115+.05*a.x,.2),.01)),3.));
  } else if(kind<3.5){ // diver
    d=vec2(length(p-vec3(0,.03,0))-.52,1.);
    d=un(d,vec2(tz(p-vec3(0,.04,.44),.27,.055),3.)); d=un(d,vec2(cz(p-vec3(0,.04,.42),.26,.04,.01),2.));
    float an=atan(p.y-.04,p.x),k=floor(an/.7854+.5)*.7854; d=un(d,vec2(length(p-vec3(.27*cos(k),.04+.27*sin(k),.5))-.03,3.));
    d=un(d,vec2(tz((q-vec3(.47,.06,.12)).zyx,.13,.04),3.)); d=un(d,vec2(cx(q-vec3(.47,.06,.12),.12,.02,.01),2.));
    if(a.x>.4) for(int i=0;i<2;i++) d=un(d,vec2(box(p-vec3(-.09+.18*float(i),.04,.47),vec3(.012,.25,.012),.01),3.));
    d=un(d,vec2(cy(p-vec3(0,.56,-.03),.07,.07,.02),3.)); d=un(d,vec2(ty(p-vec3(0,-.47,0),.42,.05),3.));
  } else if(kind<4.5){ // monitor
    e=box(p-vec3(0,.03,0),vec3(.49,.41+.05*a.x,.36),.07); e=cut(e,box(p-vec3(0,.06,.42),vec3(.39,.29,.12),.05),.02); d=vec2(e,1.);
    d=un(d,vec2(box(p-vec3(0,.06,.3),vec3(.4,.3,.02),.03),2.));
    if(a.y<.34){vec3 m=q-vec3(.15,.09,.33);d=un(d,vec2(box(m,vec3(.05,.075,.012),.01),4.));d=un(d,vec2(box(p-vec3(0,-.1,.33),vec3(.15,.016,.012),.01),4.));}
    else if(a.y<.67){vec3 m=p-vec3(-.17,.08,.33);m.y=abs(m.y);m.xy*=rot(.7);d=un(d,vec2(box(m-vec3(-.02,.07,0),vec3(.09,.02,.012),.01),4.));d=un(d,vec2(box(p-vec3(.08,-.04,.33),vec3(.11,.02,.012),.01),4.));}
    else {float w=.09*sin(p.x*16.);d=un(d,vec2(max(abs(p.y-.06-w)-.018,box(p-vec3(0,.06,.33),vec3(.3,.2,.012),.01))*.6,4.));}
    d=un(d,vec2(cap(q,vec3(.12,.42,-.05),vec3(.3,.78+.1*a.z,-.1),.014,.01),3.)); d=un(d,vec2(length(q-vec3(.3,.78+.1*a.z,-.1))-.035,3.));
    for(int i=0;i<3;i++) d=un(d,vec2(length(p-vec3(.24+.07*float(i),-.33-.05*a.x,.36))-.02,3.));
  } else if(kind<5.5){ // plague doctor
    d=vec2(ell(p-vec3(0,.04,0),vec3(.37,.46,.4)),1.);
    e=cap(p,vec3(0,-.02,.25),vec3(0,-.2,.72),.2,.1); e=sm(e,cap(p,vec3(0,-.2,.72),vec3(0,-.42-.1*a.x,.98),.1,.02),.08); d=sun(d,vec2(e,1.),.12);
    vec3 l=q-vec3(.18,.13,.36); l.xz*=rot(.45); d=un(d,vec2(tz(l,.095,.025),3.)); d=un(d,vec2(cz(l,.09,.02,.01),2.));
    d=un(d,vec2(max(abs(abs(p.x)-.0)-.006,abs(e)-.012),3.));
    vec3 k=p-vec3(0,.42,-.04); k.yz*=rot(-.1); k.y+=.09*dot(k.x,k.x); d=un(d,vec2(cy(k,.76,.022,.02),0.)); d=un(d,vec2(cy(k-vec3(0,.17,0),.36-.09*k.y,.2,.05),0.)); d=un(d,vec2(cy(k-vec3(0,.07,0),.375,.045,.01),3.));
  } else if(kind<6.5){ // bucket helm
    e=cy(p-vec3(0,.02,0),.43-.05*p.y,.5,.04); e=cut(e,box(p-vec3(0,.12,.45),vec3(.3,.022+.012*a.x,.3),.01),.01);
    for(int i=0;i<3;i++) for(int j=0;j<2;j++) e=cut(e,cz(q-vec3(.12+.09*float(i),-.14-.12*float(j),.4),.018,.3,.004),.008); d=vec2(e,3.);
    d=un(d,vec2(box(p-vec3(0,-.02,.43),vec3(.035,.48,.03),.01),1.)); d=un(d,vec2(box(p-vec3(0,.12,.42),vec3(.34,.07,.03),.01),1.)); d.x=max(d.x,-box(p-vec3(0,.12,.45),vec3(.27,.018+.012*a.x,.4),.005));
    if(a.y>.5){d=un(d,vec2(cap(q,vec3(.38,.38,0),vec3(.68,.58,.02),.085,.05),1.));d=un(d,vec2(cap(q,vec3(.68,.58,.02),vec3(.62,.92,.05),.05,.008),1.));}
    d=un(d,vec2(cy(p-vec3(0,-.46,0),.47,.045,.02),1.));
  } else { // visor helmet
    d=vec2(ell(p-vec3(0,.06,-.02),vec3(.47,.53,.52)),1.); d=sun(d,vec2(box(p-vec3(0,-.24,.24),vec3(.27,.13,.2),.1),1.),.12);
    e=ell(p-vec3(0,.07,.0),vec3(.455,.5,.535)); e=max(e,box(p-vec3(0,.1,.4),vec3(.42,.17+.05*a.x,.5),.12)); d=un(d,vec2(e,2.));
    d=un(d,vec2(cx(q-vec3(.47,.06,0.),.11,.03,.02),3.)); if(a.y>.5) d=un(d,vec2(box(p-vec3(0,.52,-.1),vec3(.03,.1,.36),.02),0.));
    for(int i=0;i<3;i++) d.x=cut(d.x,box(q-vec3(.07,-.24-.05*float(i),.5),vec3(.05,.01,.2),.004),.01);
    if(a.z>.5) d=un(d,vec2(cap(p,vec3(.47,-.02,.05),vec3(.2,-.3,.55),.014,.014),3.));
  }
  return d;
}
vec2 scene(vec3 p){
  vec3 q=p-vec3(0,.3,0); q.xz*=rot(turn.x); q.yz*=rot(turn.y); q.xy*=rot((b.w-.5)*.16);
  vec2 d=head(q);
  float w=.9+.24*b.x, fold=.012*sin(p.x*15.+p.y*6.+seed)+.008*sin(p.y*23.-p.x*9.);
  float body=sm(ell(p-vec3(0,-1.32,-.1),vec3(w,.72,.46)),cy(p-vec3(0,-.45,-.05),.2,.35,.05),.25)-fold;
  d=un(d,vec2(body*.85,0.));
  bool hood=kind<.5||(kind<1.5&&b.y>.45)||(kind>4.5&&kind<5.5);
  if(hood){
    vec3 h=q-vec3(0,.06,-.12); float o=ell(h,vec3(.56,.66,.6)); o=sm(o,ell(q-vec3(0,-.52,-.12),vec3(.66,.36,.52)),.3); o=sm(o,length(q-vec3(0,.6,-.42))-.12,.4);
    float in_=ell(q-vec3(0,-.02,.3),vec3(.4+.03*b.z,.56,.62)); o=max(o-fold*.8,-in_); d=un(d,vec2(o*.8,0.));
  } else if(b.y<.4){ // high collar
    vec3 c=p-vec3(0,-.42,-.02); float o=abs(length(c.xz*vec2(1.,1.1))-(.45+.32*c.y))-.03; o=max(o,abs(c.y+.05)-.13-.04*sin(atan(c.z,c.x)*3.+seed)); o=max(o,-(box(c-vec3(0,0,.5),vec3(.1+.25*(c.y+.2),.4,.4),.02))); d=un(d,vec2(o*.7,0.));
  } else d=un(d,vec2(length(vec2(length((p-vec3(0,-.5,.0)).xz)-.36,(p.y+.5)*.8+.03*sin(atan(p.z,p.x)*5.+seed)))-.11-fold,0.)); // scarf
  if(b.z>.62){ // straps
    d=un(d,vec2(max(abs(abs(p.x)-.42-.1*p.y)-.055,abs(body)-.03),3.));
  }
  if(b.z<.3){ vec3 c=vec3(abs(p.x)-.62,p.y+.83,p.z-.22); d=un(d,vec2(box(c,vec3(.16,.07,.1),.03),3.)); } // shoulder plates
  return d;
}
vec3 norm(vec3 p){vec2 e=vec2(.0022,0);return normalize(vec3(scene(p+e.xyy).x-scene(p-e.xyy).x,scene(p+e.yxy).x-scene(p-e.yxy).x,scene(p+e.yyx).x-scene(p-e.yyx).x));}
// Pencil strokes: lines that bend with the form, breaking up like graphite on paper
float strokes(vec2 uv,vec3 n,float dir,float gap,float dark){
  vec2 d=vec2(cos(dir),sin(dir)),s=vec2(-d.y,d.x); float along=dot(uv,s);
  float v=dot(uv,d)/gap+dot(n.xy,d)*3.2+(noise(uv*3.+dir)-.5)*.9; float id=floor(v),f=abs(fract(v)-.5);
  float press=.75+.5*noise(vec2(along*9.,id*7.3+dir)); float w=clamp(dark*press,0.,1.)*.5, aa=min(.4,px/gap*.9);
  return smoothstep(w+aa,w-aa,f)*step(.02,dark)*(.72+.45*noise(uv*95.+id));
}
void main(){
  vec2 uv=(gl_FragCoord.xy-.5*R)/R.y; vec3 ro=vec3(0,-.02,5.2),rd=normalize(vec3(uv*.5+vec2(0,-.004),-1.));
  float t=3.6,near=9.; vec2 h; bool hit=false;
  for(int i=0;i<110;i++){h=scene(ro+rd*t);near=min(near,h.x/t);if(h.x<.0012+t*.0001){hit=true;break;}t+=h.x*.8;if(t>7.4)break;}
  float edge=smoothstep(px*.5,px*.1,near)*step(near,9.)*(.7+.5*noise(uv*40.));
  vec2 q=uv+.0022*vec2(noise(uv*55.),noise(uv*55.+9.)); float fade=smoothstep(-.5,-.24,uv.y+.09*noise(uv*vec2(34.,7.)+seed)-.05);
  vec3 col=vec3(0); float al=0.;
  if(hit){
    vec3 p=ro+rd*t,n=norm(p); vec3 L=normalize(vec3(-.62,.72,.66)); float dif=max(dot(n,L),0.),sky=.5+.5*n.y;
    float sh=1.,s=.05; for(int i=0;i<14;i++){float d=scene(p+n*.01+L*s).x;sh=min(sh,7.*d/s);s+=clamp(d,.03,.16);if(sh<.02)break;} sh=clamp(sh,0.,1.);
    float ao=1.; for(int i=1;i<5;i++){float k=.055*float(i);ao-=(k-scene(p+n*k).x)*1.15/float(i);} ao=clamp(ao,0.,1.);
    float alb=h.y<.5?.52:h.y<1.5?1.:h.y<2.5?.1:h.y<3.5?.72:1.3;
    float sp=pow(max(dot(reflect(-L,n),-rd),0.),h.y>1.5&&h.y<2.5?26.:14.),rim=pow(1.-max(dot(n,-rd),0.),2.6);
    float tone=(.17*sky+.95*dif*(.18+.82*sh))*ao*alb+(h.y>1.5&&h.y<3.5?.75:.12)*sp*sh; if(h.y>3.5) tone=1.2;
    float line=smoothstep(.3,.12,dot(n,-rd)); float g=px*(px>.004?3.1:5.2);
    if(mode<.5){ // orange pencil on paper
      float d1=clamp(1.02-tone*1.18,0.,1.),d2=clamp(.62-tone*1.05,0.,1.),d3=clamp(.3-tone*.95,0.,1.);
      float k=strokes(q,n,.86,g,d1); k=max(k,strokes(q,n,2.25,g*1.08,d2*1.25)*.95); k=max(k,strokes(q,n,.12,g*.8,d3*2.2)*.95);
      k=max(k,smoothstep(.17,.03,tone)*.82); k=max(k,line*.85*(.6+.6*noise(uv*60.))); k*=.86+.28*noise(uv*R.y*.55);
      vec3 ink=mix(vec3(.93,.33,.09),vec3(.56,.11,.05),smoothstep(.55,.04,tone)); vec3 paper=mix(vec3(.985,.93,.88),vec3(1.),smoothstep(.45,.95,tone));
      col=mix(paper,ink,clamp(k,0.,1.)); al=clamp(max(fade,k*step(.35,fade+.25*noise(uv*90.))*fade*1.6),0.,1.);
    } else { // scratched out of the dark, lit by the fire behind
      float l1=clamp(tone*1.05-.1,0.,1.),l2=clamp(tone-.55,0.,1.); float k=strokes(q,n,.86,g,l1*.95); k=max(k,strokes(q,n,2.25,g*1.1,l2*1.5));
      float fire=rim*(.55+.45*n.x)*1.3+rim*.35; vec3 ink=mix(vec3(.78,.2,.06),vec3(1.,.86,.62),smoothstep(.15,.95,tone));
      col=mix(mix(vec3(.13,.02,.05),vec3(.25,.035,.06),sky*ao),ink,clamp(k*(.86+.28*noise(uv*R.y*.55)),0.,1.)); col+=vec3(1.,.5,.12)*fire*.85*(.7+.5*strokes(q,n,2.25,g,.7)); 
      if(h.y>1.5&&h.y<2.5) col+=vec3(1.,.42,.08)*(sp*.9+.12*rim); if(h.y>3.5) col=vec3(1.,.82,.36); al=smoothstep(-.5,-.36,uv.y);
    }
  } else if(mode<.5){ col=vec3(.62,.14,.05); al=edge*.95*fade; } else { col=vec3(1.,.62,.2); al=edge*.5; }
  gl_FragColor=vec4(col*al,al);
}`;
const KINDS = 8;
function seedOf(text) { // the same text always gives the same numbers
  let x = 2166136261; for (const ch of text) x = Math.imul(x ^ ch.codePointAt(0), 16777619);
  return () => { x = x + 0x6D2B79F5 | 0; let t = Math.imul(x ^ x >>> 15, 1 | x); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const looks = new Map();
const crewKeyOf = ip => typeof crews !== 'undefined' && crews.has(ip) ? crews.get(ip).key : ''; // set in parts.js
function lookOf(ip) {
  const crew = crewKeyOf(ip), was = looks.get(ip);
  if (was && was.crew !== crew) looks.delete(ip);
  if (!looks.has(ip)) { const r = seedOf('face ' + ip); r(); const c = crew ? seedOf('crew ' + crew) : r; if (crew) c(); // one crew, one mask
    looks.set(ip, { crew, kind: Math.floor(c() * KINDS), a: [c(), c(), c(), c()], b: [r(), r(), r(), r()], seed: r() * 40, yaw: (r() < .5 ? -1 : 1) * (.22 + r() * .3) }); }
  return looks.get(ip);
}
