'use strict';
/* The app around the pages: menu, phone layout, theme, takeover, always-on screen and demo buttons. */
const app = { view: 'now', arg: null, filter: 'high', phone: false, land: false, ticks: [], el: h('div', { class: 'app' }) };

/* Small parts that keep themselves current: onTick runs on every tick, live redraws only when its facts change */
const onTick = (el, f) => { f(el); app.ticks.push([el, f]); return el; };
const live = (el, key, draw) => onTick(el, x => { const k = JSON.stringify(key()); if (x.k !== k) { x.k = k; fill(x, draw()); } });
const refresh = () => { // redrawing a part can add new parts, so they collect in a fresh list
  const old = app.ticks;
  app.ticks = [];
  app.ticks = old.filter(([el, f]) => el.isConnected && (f(el), true)).concat(app.ticks);
};

function go(to, arg = null) { app.view = to; app.arg = arg; render(); }
function layout() {
  const phone = innerWidth < 768 || innerHeight < 480, land = innerWidth > innerHeight;
  if (phone === app.phone && land === app.land && app.ready) return;
  Object.assign(app, { phone, land, ready: true });
  for (const [c, on] of [['phone', phone], ['desk', !phone], ['land', phone && land], ['port', phone && !land]]) app.el.classList.toggle(c, on);
  render();
}
function render() { app.ticks = []; app.el.classList.toggle('offline', db.offline); frame(); }
onAlert = s => {
  if (!s.verdict || app.view === 'now' && !idle.el) return; // Live already shows it
  if (isInj(s)) { wake(); scene(s); } else if (app.phone) { wake(); go('now'); }
};

/* ---------- Always-on screen: after a while without a touch, go dark and rotate big, dim facts ---------- */
const idle = { el: null, left: 40, i: 0, next: 8 };
const FACTS = [() => { const d = status(); return [d.word(), (d.red ? 'Red team test. ' : '') + d.title + (d.ip ? ', ' + d.ip : '')]; },
  () => [num(db.sum.today.sessions), 'sessions today'], () => [num(db.sum.today.high), 'high alerts today'], () => [num(db.sum.today.injections), 'injections stopped today'],
  () => [db.sum.answer ? Math.round(db.sum.answer.seconds) + ' s' : 'None', 'the AI’s last answer. ' + health().long], () => [clock(now(), false), 'Watching the honeypot']];
function wake() { idle.left = 40; if (idle.el) { idle.el.remove(); idle.el = null; } }
function dim() {
  if (idle.el || !app.phone || !db.sum) return;
  idle.next = 8;
  idle.el = h('button', { class: 'dim', 'aria-label': 'Wake the screen' }, h('strong'), h('p'), h('div', { class: 'dots' }, FACTS.map(() => h('i'))));
  app.el.append(idle.el); drawDim();
}
function drawDim() {
  const [a, b] = FACTS[idle.i](), [s, p, d] = idle.el.children;
  setText(s, a); setText(p, b); s.className = 'n' + Math.min(7, String(a).length);
  [...d.children].forEach((x, i) => x.classList.toggle('on', i === idle.i));
}
addEventListener('pointerdown', e => { if (app.el.contains(e.target)) { const was = idle.el; wake(); if (was) e.preventDefault(); } }, true);

/* ---------- Demo buttons, only there with --demo ---------- */
function demo() {
  const b = (t, f, on) => h('button', { onclick: async () => { await f(); draw(); }, 'aria-pressed': on === undefined ? null : String(on) }, t);
  const box = h('aside', { class: 'demo', hidden: true, 'aria-label': 'Demo controls' });
  let is = { pot: true, ai: true };
  const press = async name => { try { is = await (await fetch('/demo/' + name, { method: 'POST', headers: { 'X-Demo': '1' } })).json(); } catch { /* the page says it's offline */ } };
  const play = name => { closeScene(); go('now'); db.focus = null; return press(name); };
  const draw = () => fill(box,
    h('header', null, h('b', null, 'Demo controls'), h('button', { class: 'x', 'aria-label': 'Close demo controls', onclick: () => { box.hidden = true; } }, icon('close'))),
    h('p', null, 'Everything here is sample data.'),
    h('h3', null, 'Play'), h('div', null, [['Malware', 'malware'], ['Injection, caught', 'caught'], ['My own test, missed', 'missed'], ['Three at once', 'three'], ['Flood', 'flood'], ['Unreadable answer', 'broken'], ['Quiet', 'quiet']].map(([t, name]) => b(t, () => play(name)))),
    h('h3', null, 'Break something'), h('div', null, b('Laptop', () => cutLink(!db.forced), db.forced), b('AI phone', () => press('ai'), !is.ai), b('Honeypot', () => press('pot'), !is.pot)),
    h('h3', null, 'Screen'), h('div', null, b('Dim the phone', dim)));
  app.demo = async () => { box.hidden = !box.hidden; if (!box.hidden) { draw(); await press('status'); draw(); } };
  document.body.append(box);
}

/* ---------- Start ---------- */
const TICK = .2;
let was = {};
function tick() {
  watchLink();
  if (!db.ready && !db.offline) return;
  refocus();
  if (was.ready !== db.ready || was.offline !== db.offline) {
    if (!was.ready && db.ready && db.demo && !app.demo) demo();
    if (db.offline) wake();
    was = { ready: db.ready, offline: db.offline };
    layout(); render();
  } else refresh();
  if (app.phone && db.ready && !db.offline) {
    if (idle.el) { if ((idle.next -= TICK) <= 0) { idle.next = 8; idle.i = (idle.i + 1) % FACTS.length; } drawDim(); if (db.focus && db.focus.in) wake(); }
    else if (app.view === 'now' && status().k === 'quiet' && (idle.left -= TICK) <= 0) dim();
  }
}
document.body.append(app.el);
addEventListener('resize', () => app.ready && layout());
addEventListener('keydown', e => { if (e.key === 'Escape') closeScene(); });
// Shift the phone picture by a few pixels so an always-on OLED screen doesn't burn in
const SHIFT = [[0, 0], [2, 1], [3, 3], [1, 4], [-1, 2], [-2, 0], [0, -2]];
let shift = 0;
setInterval(() => { const [x, y] = SHIFT[++shift % SHIFT.length]; app.el.style.setProperty('--dx', (app.phone ? x : 0) + 'px'); app.el.style.setProperty('--dy', (app.phone ? y : 0) + 'px'); }, 45e3);
// On the screen phone, tell the laptop how the battery is doing
async function report() {
  if (!app.phone || db.offline) return;
  const b = navigator.getBattery ? await navigator.getBattery().catch(() => null) : null;
  fetch('/screen', { method: 'POST', headers: { 'X-Screen': '1' }, body: JSON.stringify(b ? { battery: Math.round(b.level * 100), charging: b.charging } : {}) }).catch(() => {});
}
setTimeout(report, 3e3); setInterval(report, 30e3);
connect().finally(tick);
setInterval(tick, TICK * 1000);
