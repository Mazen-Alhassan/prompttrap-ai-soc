'use strict';
/* The fire. Folded ribbons of light, drawn by a shader. It isn't decoration: its heat comes from what the honeypot is seeing.
   A plain panel takes one heat value. The day band takes 96 of them, one for every quarter hour. */
const FIRE = `
precision highp float;
uniform vec2 R; uniform float T, heat, pulse, look, seed, zoom; uniform sampler2D day; uniform vec2 mouse;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
vec3 ramp(float t){ // wine, ember, red, orange, gold, near white
  t=clamp(t,0.,1.); vec3 c=mix(vec3(.16,.015,.05),vec3(.36,.04,.06),smoothstep(0.,.2,t));
  c=mix(c,vec3(.72,.13,.05),smoothstep(.18,.4,t)); c=mix(c,vec3(.975,.36,.08),smoothstep(.38,.62,t));
  c=mix(c,vec3(1.,.735,.14),smoothstep(.6,.84,t)); return mix(c,vec3(1.,.93,.68),smoothstep(.86,1.,t));
}
void main(){
  vec2 uv=gl_FragCoord.xy/R, p=(gl_FragCoord.xy-.5*R)/min(R.x,R.y)*zoom; float h=heat, grain=hash(gl_FragCoord.xy+floor(T*12.)*7.)-.5;
  if(look>.5&&look<1.5) h=texture2D(day,vec2(uv.x,.5)).r;
  float t=T*.05; p+=seed;
  // Big slow bends, then concentric ribbons through them
  vec2 q=p+.32*vec2(sin(p.y*1.7+t*1.3+seed),sin(p.x*1.3-t+seed*2.)); q+=.16*vec2(sin(q.y*3.1-t*2.),cos(q.x*2.7+t*1.7));
  vec2 c=(look<.5?vec2(-1.55,-1.1):look<1.5?vec2(-9.5,-6.):vec2(-3.4,1.5))+seed+.1*vec2(sin(t),cos(t*1.2)); float r=length((q-c)*vec2(.86,1.)), an=atan(q.y-c.y,q.x-c.x);
  float k=r*(look>.5&&look<1.5?1.9:1.75)+.35*sin(an*2.4+t)-t*.9-pulse*.12, id=floor(k), f=fract(k);
  float fold=pow(1.-f,1.55), rim=smoothstep(0.,.055,f)*smoothstep(1.,.93,f); // bright at one edge, falling into the dark fold
  float under=.42*pow(f,7.); // light spilling in from the ribbon behind
  float tone=fold*(.72+.22*sin(id*2.4+seed))+under; tone*=.93+.12*sin(r*9.+an*5.);
  tone=mix(tone*.8,tone*1.0+.2,h)+.16*(h-.4); tone+=pulse*.16*exp(-6.*abs(uv.y-.4)); tone=mix(tone*.55,tone,mix(.6,1.,rim));
  tone+=.05*(noise(p*2.2+t)-.5);
  if(look<.5){ // two hairlines of light crossing the panel
    vec2 d=normalize(vec2(1.,.46)); float s=dot(p-seed,vec2(-d.y,d.x)); float g=.5+.5*sin(dot(p,d)*2.-T*.6);
    tone+=(smoothstep(.0035,.0,abs(s-.22-.05*sin(t)))+smoothstep(.0025,.0,abs(s+.34)))*g*.38*(.5+h);
  }
  vec3 col=ramp(tone);
  if(look>1.5){ // wine on wine, for the ending
    float e=.5+.5*sin(id*2.1); col=vec3(.2157,.0235,.0824)+(vec3(1.,.78,.66)*(.02+.05*fold*e)+vec3(.5,.1,.04)*.1*fold*h)*smoothstep(1.02,.55,uv.y); grain*.6;
  }
  col+=grain*(look>1.5?.028:.115)*(.35+dot(col,vec3(.4))); 
  gl_FragColor=vec4(clamp(col,0.,1.),1.);
}`;
const fires = [], LOOKS = { panel: 0, day: 1, dark: 2 };
const seen = new IntersectionObserver(list => list.forEach(e => { e.target.near = e.isIntersecting; }), { rootMargin: '80px' });
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
function Fire(cls, look, { heat = () => .5, seed = 0, zoom = 1.6, day = null, pulse = () => 0 } = {}) {
  const el = h('canvas', { class: 'fire ' + cls, 'aria-hidden': 'true' });
  Object.assign(el, { near: false, heat, now: heat() }); seen.observe(el);
  fires.push({ el, look, seed, zoom, day, pulse, last: 0 });
  return el;
}
let touched = 0; // the fire moves slowly anyway, so it's drawn less often while nobody is at the laptop
addEventListener('pointermove', () => { touched = performance.now(); }, { passive: true });
let slow = 1; // drawn less often if this computer can't keep up
function burn(T, force) {
  if (!GL) return;
  let cost = 0;
  for (const f of fires) {
    const { el } = f;
    if (!el.isConnected || !el.near && !force || !force && T - f.last < slow / (performance.now() - touched < 30e3 ? 24 : 14)) continue;
    const box = el.getBoundingClientRect(), k = Math.min(devicePixelRatio || 1, 1.25) * (box.width * box.height > 5e5 ? .75 : 1), w = Math.round(box.width * k), hh = Math.round(box.height * k);
    if (!w || !hh) continue;
    if (still && f.last && !force) continue;
    f.last = T; el.now += (el.heat() - el.now) * .05;
    const began = performance.now();
    GL.draw(FIRE, w, hh, { T: still ? 20 : T, heat: el.now, pulse: f.pulse(), look: LOOKS[f.look], seed: f.seed, zoom: f.zoom, mouse: [0, 0] }, f.day && f.day());
    GL.copy(el, w, hh); cost += performance.now() - began;
  }
  if (cost > 24) slow = Math.min(6, slow * 1.15); else if (slow > 1 && cost && cost < 8) slow = Math.max(1, slow * .98);
}
