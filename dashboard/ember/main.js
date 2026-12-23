'use strict';
/* Puts the page together and keeps it moving. */
const hero = { el: null, ip: null, turn: [0, 0], want: [0, 0], fast: null };
const heardBy = apply;
apply = e => { heardBy(e); if (e.type === 'session_started' || e.type === 'login_tried' && e.worked) fly(e); if (e.type !== 'device_status') hear(e); };
onAlert = s => { if (isInj(s)) toast(s); };
function toast(s) {
  const el = h('button', { type: 'button', class: 'toast', onclick: () => { pick = s.id; refresh(); jump('lie')(); el.remove(); } }, h('i', { class: 'orb' }), h('span', null, h('b', null, 'Someone just lied to the AI'), h('span', null, bare(s.ip), '. See what it said')));
  document.body.append(el); setTimeout(() => el.remove(), 14e3);
}

/* The big portrait looks at your cursor, if this computer draws it fast enough */
addEventListener('pointermove', e => { if (hero.el && scrollY < innerHeight) { const r = hero.el.getBoundingClientRect(); hero.want = [Math.max(-.42, Math.min(.42, (r.left + r.width / 2 - e.clientX) / 1500)), Math.max(-.16, Math.min(.16, (e.clientY - r.top - r.height * .35) / 2600))]; } }, { passive: true });
function lookAround(T) {
  const { el, ip } = hero;
  if (!GL || still || !el || !el.near || !el.classList.contains('drawn') || hero.fast === false) return;
  const d = [hero.want[0] - hero.turn[0], hero.want[1] - hero.turn[1]];
  if (Math.hypot(...d) < .004 || T - (hero.at || 0) < .045) return;
  hero.at = T; hero.turn = [hero.turn[0] + d[0] * .22, hero.turn[1] + d[1] * .22];
  const began = performance.now(); drawFace(el, ip, el.width, el.height, { mode: 1, turn: hero.turn }); GL.wait();
  const ms = performance.now() - began; hero.slow = (hero.slow || 0) + (ms > 45 ? 1 : -1); if (hero.slow > 3) hero.fast = false;
}

function demoBox() {
  let is = { pot: true, ai: true };
  const press = async name => { try { is = await (await fetch('/demo/' + name, { method: 'POST', headers: { 'X-Demo': '1' } })).json(); } catch { /* the page says it's offline */ } };
  const list = h('div', { class: 'demo-list', hidden: true }), b = (t, f) => btn('', t, async () => { await f(); draw(); });
  const play = n => () => { db.focus = null; guest = null; if (scrollY > innerHeight) scrollTo({ top: 0, behavior: 'smooth' }); return press(n); };
  const draw = () => fill(list, h('b', null, 'Play an attack'), [['Malware', 'malware'], ['A lie, caught', 'caught'], ['A lie, missed', 'missed'], ['Stolen keys', 'steal'], ['Three at once', 'three'], ['Password flood', 'flood'], ['Nobody', 'quiet']].map(([t, n]) => b(t, play(n))),
    h('b', null, 'Break something'), b(db.forced ? 'Reconnect the laptop' : 'Unplug the laptop', () => cutLink(!db.forced)), b(is.ai ? 'Switch off the AI phone' : 'Switch on the AI phone', () => press('ai')), b(is.pot ? 'Take down the honeypot' : 'Bring back the honeypot', () => press('pot')));
  const open = btn('cell demo-open', 'Sample data', () => { list.hidden = !list.hidden; open.setAttribute('aria-expanded', String(!list.hidden)); draw(); }, { 'aria-expanded': 'false' });
  document.querySelector('.nav nav').before($('demo', open, list));
  addEventListener('pointerdown', e => { if (!e.target.closest('.demo')) list.hidden = true; });
}

function build() {
  app.el.append(Nav(), h('main', null, Hero(), Day(), Lie(), Settled(), Try(), Lineup(), World(), Odd(), Cases(), Machines(), Letter(), Questions()), Closing());
  document.body.append(app.el);
  const rise = new IntersectionObserver(list => list.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); rise.unobserve(e.target); } }), { threshold: .18 });
  document.querySelectorAll('.chapter').forEach(x => rise.observe(x));
}
let up = false, wasOff = false;
function tick() {
  watchLink();
  if (!db.ready && !db.offline) return;
  refocus();
  if (!up && db.ready) { up = true; build(); if (db.demo) demoBox(); }
  if (!up) { if (!document.querySelector('.boot')) document.body.append(h('p', { class: 'boot' }, noLink() + '. Trying again every few seconds.')); return; }
  const boot = document.querySelector('.boot'); if (boot) boot.remove();
  if (wasOff !== db.offline) { wasOff = db.offline; document.body.classList.toggle('offline', db.offline); }
  refresh();
  const s = db.focus, t = s && s.in && s.phase === 'open' ? 'Someone is inside' : db.offline ? 'Offline' : ''; document.title = (t ? t + ' | ' : '') + 'PromptTrap';
}
function frame(ms) {
  const T = ms / 1000; kick *= .965;
  if (up && !document.hidden) { burn(T); sketch(); turnGlobe(); lookAround(T); }
  requestAnimationFrame(frame);
}
Promise.all([connect(), ask()]).finally(() => { tick(); setInterval(tick, 200); setInterval(ask, 30e3); requestAnimationFrame(frame); });
