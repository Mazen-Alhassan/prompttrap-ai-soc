'use strict';
/* Shared parts: live redrawing, portraits, glass frames, sound, the globe and the wanted poster. */
const app = { phone: false, ticks: [], el: h('div', { class: 'site' }) };
const onTick = (el, f) => { f(el); app.ticks.push([el, f]); return el; };
const live = (el, key, draw) => onTick(el, x => { const k = JSON.stringify(key()); if (x.k !== k) { x.k = k; fill(x, draw()); } });
const refresh = () => { const old = app.ticks; app.ticks = []; app.ticks = old.filter(([el, f]) => el.isConnected && (f(el), true)).concat(app.ticks); };
const $ = (cls, ...kids) => h('div', { class: cls }, kids);
const btn = (cls, text, onclick, more) => h('button', { type: 'button', class: cls, onclick, ...more }, text);

const dur = s => s < 60 ? Math.floor(s) + ' s' : s < 3600 ? Math.floor(s / 60) + ' min' : s < 86400 ? Math.floor(s / 3600) + ' h ' + Math.floor(s % 3600 / 60) + ' min' : Math.floor(s / 86400) + (s < 172800 ? ' day ' : ' days ') + Math.floor(s % 86400 / 3600) + ' h';
const spotOf = ip => db.places && db.places[ip] || ins && ins.places[ip] || null;
const placeOf = ip => (spotOf(ip) || [''])[0];
const land = ip => placeOf(ip).split(', ').pop(); // just the country
const plural = (n, one, many = one + 's') => num(n) + ' ' + (n === 1 ? one : many);

/* ---------- What the slower questions answered, see insight.py ---------- */
let ins = null, crews = new Map();
async function ask() {
  try {
    const x = await getJSON('/api/insight');
    ins = x; for (const [ip, p] of Object.entries(x.places)) db.places[ip] = db.places[ip] || p; crews = new Map(x.crews.flatMap(c => c.members.map(([ip]) => [ip, c])));
    for (const c of x.crews) for (const [ip, , place] of c.members) if (place && !db.places[ip]) db.places[ip] = [place];
  } catch { /* the page keeps the last answer */ }
}

/* ---------- Who is this? One IP's past, asked for once a minute at most ---------- */
const visitors = new Map();
function visitor(ip) {
  const v = visitors.get(ip);
  if ((!v || Date.now() - v.asked > 60e3) && !db.offline) {
    visitors.set(ip, { ...v, asked: Date.now() });
    getJSON('/api/visitor/' + encodeURIComponent(ip)).then(x => { visitors.set(ip, { ...x, asked: Date.now() }); if (visitors.size > 200) visitors.delete(visitors.keys().next().value); }, () => {});
  }
  return v && v.visits ? v : null;
}
const TOOLS = [[/^Telnet$/, 'Telnet bot'], [/paramiko/i, 'Python script'], [/^SSH-2\.0-Go\b/, 'Go program'], [/libssh2/i, 'libssh2 program'], [/libssh/i, 'libssh program'], [/PuTTY/i, 'PuTTY on Windows'], [/JSCH/i, 'Java program'], [/AsyncSSH/i, 'Python script'], [/ZGrab|nmap|masscan/i, 'Port scanner'], [/OpenSSH/i, 'Normal SSH client']];
const toolOf = c => { const t = TOOLS.find(([p]) => p.test(c)); return t ? t[1] : 'Unknown tool'; };
const nth = n => num(n) + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
function rhythm(s) { // how fast the commands follow each other
  const t = s.cmds.map(c => c[0]), gaps = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
  if (gaps.length < 2) return null;
  const m = gaps[gaps.length >> 1];
  return [m < 1 ? 'Under 1 s apart' : m < 100 ? m.toFixed(1) + ' s apart' : took(m) + ' apart', m < 2 ? 'Too fast for a person' : m < 5 ? 'Probably a script' : 'Could be a person'];
}

/* ---------- Portraits. Members of one crew wear the same mask, because they run the same script ---------- */
const queue = [];
function Face(ip, w, hh, { mode = 0, cls = '', turn = [0, 0] } = {}) {
  const el = h('canvas', { class: 'face ' + cls, role: 'img', 'aria-label': 'Made-up portrait for ' + ip, width: w, height: hh });
  Object.assign(el, { near: false, job: { ip, w, hh, mode, turn } });
  seen.observe(el); queue.push(el);
  return el;
}
const faces = new Map(); // finished drawings, so the same face is only drawn once
function sketch() { // one portrait per frame, only those near the screen
  const i = queue.findIndex(el => el.isConnected && el.near);
  if (i < 0) { for (let k = queue.length - 1; k >= 0; k--) if (!queue[k].isConnected && queue[k].was) queue.splice(k, 1); else if (queue[k].isConnected) queue[k].was = true; return; }
  const el = queue.splice(i, 1)[0], j = el.job, key = [j.ip, j.w, j.hh, j.mode, crews.has(j.ip)].join();
  if (faces.has(key)) { el.getContext('2d').drawImage(faces.get(key), 0, 0); }
  else {
    drawFace(el, j.ip, j.w, j.hh, j);
    const copy = document.createElement('canvas'); copy.width = j.w; copy.height = j.hh; copy.getContext('2d').drawImage(el, 0, 0);
    faces.set(key, copy); if (faces.size > 60) faces.delete(faces.keys().next().value);
  }
  el.classList.add('drawn');
}

/* ---------- Small pieces ---------- */
const Say = t => t === 'Analyzing' ? 'The AI is reading what they did' : t;
const Eyebrow = text => h('span', { class: 'eyebrow' }, h('i', { class: 'orb' }), h('span', null, text));
const Panel = (cls, title, side, ...body) => h('section', { class: 'panel ' + cls }, title && h('header', { class: 'head' }, h('h2', null, title), side), body);
const Arrow = (text, onclick) => h('button', { type: 'button', class: 'link', onclick }, text, h('span', { 'aria-hidden': 'true' }, ' →'));
const Glass = (cls, card, foot) => $('glass ' + cls, $('card', card), foot && $('foot', foot));
const Sev = sev => h('span', { class: 'sev ' + sevClass(sev) }, glyph(sev), cap(sev));
function Comb(n, on, cls = '') { // a row of ticks, lit one after another
  return h('div', { class: 'comb ' + cls, 'aria-hidden': 'true' }, Array.from({ length: n }, (_, i) => { const k = typeof on === 'function' ? on(i) : i < on ? 'on' : ''; return h('i', { class: k || null, vars: { '--i': i } }); }));
}

/* ---------- Charts. One measure each, and pointing at a mark says what it is ---------- */
const pointer = h('div', { class: 'pointer', hidden: true });
addEventListener('pointermove', e => {
  const el = e.target.closest && e.target.closest('[data-tip]');
  pointer.hidden = !el; if (!el) return;
  setText(pointer, el.dataset.tip);
  const w = pointer.offsetWidth, x = Math.max(8, Math.min(innerWidth - w - 8, e.clientX - w / 2)), y = e.clientY - pointer.offsetHeight - 14;
  pointer.style.transform = `translate(${x}px, ${y < 8 ? e.clientY + 20 : y}px)`;
}, { passive: true });
function Hours(values, name) { // 24 thin bars, one an hour
  const top = Math.max(1, ...values), at = i => new Date(ins.from + i * 3600e3);
  return h('div', { class: 'hours' }, values.map((v, i) => h('i', { class: v ? 'on' : null, vars: { '--v': v / top }, 'data-tip': plural(v, ...name) + ', ' + clock(at(i), false) + ' to ' + clock(at(i + 1), false) })));
}
function Bars(rows) { // [label, number, tip, onclick]
  const top = Math.max(1, ...rows.map(r => r[1]));
  return h('ol', { class: 'bars' }, rows.map(([label, n, tip, onclick]) => h('li', { 'data-tip': tip || null, class: onclick ? 'go' : null, onclick }, h('span', { class: 'name' }, label), h('span', { class: 'n' }, num(n)), h('i', { vars: { '--v': n / top } }))));
}
function Line(name, values, { unit = '%', lo = 0, hi = 100 } = {}) { // one reading over the last day
  const known = values.filter(v => v != null), show = v => v == null ? 'No reading' : (unit === '%' ? Math.round(v) : v.toFixed(1)) + unit;
  if (!known.length) return $('line none', h('b', null, name), h('span', null, 'No readings yet'));
  lo = Math.min(lo, ...known); hi = unit === '%' ? Math.min(100, Math.max(20, ...known.map(v => v * 1.15))) : Math.max(hi, ...known);
  const y = v => 97 - (v - lo) / (hi - lo || 1) * 92; let d = '', area = '', open = null;
  values.forEach((v, i) => {
    const last = i === values.length - 1;
    if (v != null) { d += (open == null ? 'M' : 'L') + (i + .5) * 10 + ' ' + y(v).toFixed(1); if (open == null) { open = i; area += 'M' + (i + .5) * 10 + ' 100'; } area += 'L' + (i + .5) * 10 + ' ' + y(v).toFixed(1); }
    if (open != null && (v == null || last)) { area += 'L' + ((v == null ? i - 1 : i) + .5) * 10 + ' 100Z'; if (v == null) open = null; }
  });
  const mean = known.reduce((a, b) => a + b, 0) / known.length, read = h('b', null, show(mean)), when = h('span', null, 'on average'), cross = h('i', { class: 'cross' });
  const plot = h('div', { class: 'plot', role: 'img', 'aria-label': name + ' over the last day. Average ' + show(mean) + ', lowest ' + show(Math.min(...known)) + ', highest ' + show(Math.max(...known)) },
    h('svg', { viewBox: '0 0 ' + values.length * 10 + ' 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, h('path', { class: 'area', d: area }), h('path', { class: 'stroke', d })), cross);
  plot.addEventListener('pointermove', e => { const r = plot.getBoundingClientRect(), i = Math.max(0, Math.min(values.length - 1, Math.floor((e.clientX - r.left) / r.width * values.length))); setText(read, show(values[i])); setText(when, 'at ' + clock(ins.from + i * ins.bin, false)); cross.style.left = (i + .5) / values.length * 100 + '%'; plot.classList.add('on'); });
  plot.addEventListener('pointerleave', () => { setText(read, show(mean)); setText(when, 'on average'); plot.classList.remove('on'); });
  return $('line', $('read', h('span', null, name + ', 24 h'), read, when), plot, $('range', h('span', null, 'Low ' + show(Math.min(...known))), h('span', null, 'High ' + show(Math.max(...known)))));
}

/* ---------- Every attack so far: the slow count, brought up to date by the live one ---------- */
let caseKey = '', caseList = [];
function allCases() {
  const key = (ins ? ins.at : 0) + '.' + db.news; if (key === caseKey) return caseList;
  const id = r => [r.ip, r.red, r.sev, r.head].join('|'), all = new Map((ins ? ins.cases : []).map(r => [id(r), r]));
  for (const r of db.sum ? db.sum.alerts : []) { const c = all.get(id(r)); if (!c || r.at > c.at) all.set(id(r), { ...r, n: Math.max(r.n, c ? c.n : 0) }); }
  caseKey = key; return caseList = [...all.values()].sort((a, b) => b.at - a.at);
}

/* ---------- Replays: while nobody is here, the newest break-ins play again, labeled as replays ---------- */
const rerun = { i: -1, s: null, act: null, from: 0 };
const events = s => [...s.logins.map(([t, u, p, ok]) => ({ t, k: ok ? 'ok' : 'fail', raw: u + ' / ' + p })), ...s.cmds.map(([t, c, plain, more]) => ({ t, k: 'cmd', raw: c, plain, more }))].sort((a, b) => a.t - b.t);
const worthy = () => { // the last day's break-ins first, then the newest serious ones, then anything else that typed
  const all = allCases().filter(c => c.cmds), day = c => now() - c.at < 864e5, order = c => day(c) ? 2 : rank(c.sev) > 2 ? 1 : 0;
  return all.map(c => [c, order(c)]).sort((a, b) => b[1] - a[1] || b[0].at - a[0].at).slice(0, 5).map(x => x[0]);
};
function nextRerun() { rerun.i++; rerun.s = rerun.act = null; }
function replay() {
  const list = worthy(); if (!list.length) return null;
  const T = performance.now() / 1000;
  if (rerun.i < 0) rerun.i = 0;
  if (!rerun.s) { // load the next one, keep the last picture up until it's here
    const s = view(list[rerun.i % list.length].id); if (!s) return rerun.act;
    if (s.missing || !s.verdict) { rerun.i++; return rerun.act; }
    let at = 1.2, was = null; const ev = events(s), fast = Math.max(1, ev.length / 22); // long ones play faster
    rerun.beats = ev.map(e => { at += was == null ? 0 : Math.max(.7, Math.min(2.6, e.t - was)) / fast; was = e.t; return at; });
    Object.assign(rerun, { s, from: T, end: at + 1.6, k: '' });
  }
  const s = rerun.s, t = T - rerun.from, n = rerun.beats.filter(b => b <= t).length, read = s.verdict.asked_ai ? 5 : 0;
  const phase = t < rerun.end ? 'open' : t < rerun.end + read ? 'analyzing' : 'done';
  if (t > rerun.end + read + 15) { nextRerun(); return replay() || s; }
  const k = n + phase; if (k === rerun.k) return rerun.act;
  rerun.k = k;
  const ev = events(s).slice(0, n), logins = s.logins.slice(0, ev.filter(e => e.k !== 'cmd').length), cmds = s.cmds.slice(0, ev.filter(e => e.k === 'cmd').length);
  return rerun.act = { ...s, replay: true, logins, cmds, wrong: logins.filter(l => !l[3]).length, n_cmds: phase === 'open' ? cmds.length : s.n_cmds, in: logins.some(l => l[3]), verdict: phase === 'done' ? s.verdict : null, phase, readAt: now(), ended: phase === 'open' ? null : s.ended };
}

/* ---------- Heat: how busy the honeypot is right now, from 0 to 1 ---------- */
let kick = 0;
let lapse = null; // set while the day is being played back
function heat() {
  if (lapse != null) return lapse;
  if (!db.ready || db.offline || device('honeypot') === false) return .06;
  const s = db.focus, inside = [...db.open.values()].filter(x => x.in && x.phase === 'open').length;
  const recent = Object.values(db.sum ? db.sum.minutes : {}).slice(-5).reduce((a, b) => a + b, 0) / 5;
  const base = .3 + Math.min(.2, recent * .06);
  if (s && s.verdict && rank(s.verdict.severity) > 2) return .92;
  if (!s && rerun.act) return rerun.act.verdict ? rank(rerun.act.verdict.severity) > 2 ? .75 : .5 : .55;
  return Math.min(1, inside ? .66 + .12 * inside : floodRow() ? .8 : s ? .52 : base);
}

/* ---------- Sound: every password guess is a knock on the door ---------- */
const sound = { on: false, ctx: null };
function toggleSound() {
  sound.on = !sound.on;
  if (sound.on) { sound.ctx = sound.ctx || new AudioContext(); sound.ctx.resume(); knock(0, 1); knock(.16, .8); }
}
function thump(at, freq, len, gain, type = 'sine', to = freq * .45) {
  const c = sound.ctx, o = c.createOscillator(), g = c.createGain(), t = c.currentTime + at;
  o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + .004); g.gain.exponentialRampToValueAtTime(.0008, t + len);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + len + .02);
}
const knock = (at, k = 1) => { const f = 150 + Math.random() * 40; thump(at, f, .13, .4 * k); thump(at, f * 3.1, .045, .16 * k, 'triangle'); };
function hear(e) {
  kick = Math.min(1.4, kick + ({ login_tried: e.worked ? .8 : .12, command_typed: .55, verdict: rank(e.sev) > 2 ? 1 : .3 }[e.type] || 0));
  if (!sound.on) return;
  if (e.type === 'login_tried' && !e.worked) { knock(0, .5); knock(.13, .4); }
  if (e.type === 'login_tried' && e.worked) { thump(0, 95, .7, .16, 'sawtooth', 210); knock(.62, 1); } // the door creaks open
  if (e.type === 'command_typed') for (let i = 0; i < 5; i++) thump(i * .055 + Math.random() * .02, 1500 + Math.random() * 900, .02, .05, 'square', 700);
  if (e.type === 'verdict' && rank(e.sev) > 2) [196, 294, 392].forEach((f, i) => thump(i * .07, f, 1.3, .13, 'triangle', f * .995));
}

/* ---------- The globe: land as paper dots, attackers as flames ---------- */
const TRAP = [40, -83]; // Ohio, where the cloud server is
const DOTS = (() => {
  const out = [];
  LAND.rows.forEach(([n, runs], i) => {
    const lat = LAND.from + i * LAND.s; let k = 0;
    runs.forEach((len, j) => { if (j % 2) for (let m = 0; m < len; m++) out.push([lat, -180 + (k + m) * 360 / n]); k += len; });
  });
  const f = Math.PI / 180;
  return out.map(([a, b]) => [Math.cos(a * f) * Math.sin(b * f), Math.sin(a * f), Math.cos(a * f) * Math.cos(b * f)]);
})();
const onBall = (lat, lon) => { const f = Math.PI / 180; return [Math.cos(lat * f) * Math.sin(lon * f), Math.sin(lat * f), Math.cos(lat * f) * Math.cos(lon * f)]; };
function sunAt(t) { // the point on Earth where the sun is straight overhead
  const d = new Date(t), hours = d.getUTCHours() + d.getUTCMinutes() / 60, day = (t - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5;
  return onBall(-23.44 * Math.cos(2 * Math.PI * (day + 10) / 365.25), (12 - hours) * 15);
}
const globe = { spin: 1.1, tilt: .38, v: .0016, drag: null, moved: 0, hover: null, marks: [], arcs: [] };
function Globe() {
  const el = h('canvas', { class: 'globe', role: 'img', 'aria-label': 'Globe with the places attacks came from in the last day. Drag to turn it.' });
  el.near = false; seen.observe(el);
  const aim = e => { // the flame or line under the pointer, within a few pixels
    const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = null, near = 11;
    for (const m of globe.marks) { const dx = m.b[0] - m.a[0], dy = m.b[1] - m.a[1], t = Math.max(0, Math.min(1, ((x - m.a[0]) * dx + (y - m.a[1]) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(x - m.a[0] - t * dx, y - m.a[1] - t * dy); if (d < near) { near = d; best = m; } }
    globe.hover = best && best.name; el.style.cursor = best ? 'pointer' : '';
    if (best) el.dataset.tip = best.name + (best.n ? ', ' + plural(best.n, 'visit') + ' in the last day' : ', connecting now') + '. Click to see them'; else delete el.dataset.tip;
  };
  el.addEventListener('pointerdown', e => { globe.drag = [e.clientX, e.clientY]; globe.moved = 0; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', e => { if (!globe.drag) return aim(e); globe.moved += Math.hypot(e.clientX - globe.drag[0], e.clientY - globe.drag[1]); globe.v = (e.clientX - globe.drag[0]) * .004; globe.spin += globe.v; globe.tilt = Math.max(-.6, Math.min(1.1, globe.tilt + (e.clientY - globe.drag[1]) * .003)); globe.drag = [e.clientX, e.clientY]; });
  el.addEventListener('pointerleave', () => { globe.hover = null; delete el.dataset.tip; });
  el.addEventListener('pointerup', e => { const click = globe.drag && globe.moved < 5; globe.drag = null; if (click) { aim(e); if (globe.hover) from(globe.hover); } }); el.addEventListener('pointercancel', () => { globe.drag = null; });
  globe.el = el; return el;
}
function turnGlobe(force) {
  const el = globe.el;
  if (!el || !el.isConnected || !el.near && !force) return;
  const box = el.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1), W = Math.round(box.width * k), H = Math.round(box.height * k);
  if (!W || !H) return;
  if (el.width !== W || el.height !== H) { el.width = W; el.height = H; }
  if (globe.hover) globe.v = 0; // hold still while something is pointed at
  if (!globe.drag && !still && !globe.hover) { globe.v += (.0016 - globe.v) * .03; globe.spin += globe.v; }
  const c = el.getContext('2d'), R = Math.min(W * .43, H * .43), X = W / 2, Y = H / 2, cs = Math.cos(globe.spin), sn = Math.sin(globe.spin), ct = Math.cos(globe.tilt), st = Math.sin(globe.tilt);
  const put = ([x, y, z], r = 1) => { const a = x * cs + z * sn, b = z * cs - x * sn; return [X + a * R * r, Y - (y * ct - b * st) * R * r, y * st + b * ct]; };
  c.clearRect(0, 0, W, H);
  const glow = c.createRadialGradient(X, Y, R * .96, X, Y, R * 1.12); glow.addColorStop(0, 'rgba(255,190,90,.42)'); glow.addColorStop(1, 'rgba(255,120,40,0)');
  c.fillStyle = glow; c.beginPath(); c.arc(X, Y, R * 1.12, 0, 7); c.fill();
  const body = c.createRadialGradient(X - R * .38, Y - R * .45, R * .1, X, Y, R); body.addColorStop(0, '#5e1420'); body.addColorStop(.6, '#370615'); body.addColorStop(1, '#22030c');
  c.fillStyle = body; c.beginPath(); c.arc(X, Y, R, 0, 7); c.fill();
  const s = Math.max(1, R * .0052), sun = sunAt(now()); // the night side is really where it's night now
  for (const d of DOTS) { const [x, y, z] = put(d); if (z < .02) continue; const day = Math.max(0, Math.min(1, (d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2]) * 4 + .5)); c.globalAlpha = (.2 + .75 * z) * (.3 + .7 * day); c.fillStyle = '#f3d9c8'; c.fillRect(x - s / 2, y - s / 2, s, s); }
  c.globalAlpha = 1; c.lineCap = 'round';
  const most = ins ? Math.max(1, ...ins.dots.map(d => d[3])) : 1;
  globe.marks = []; const seg = (a, b, more) => globe.marks.push({ a: [a[0] / k, a[1] / k], b: [b[0] / k, b[1] / k], ...more });
  for (const [name, lat, lon, n, rk] of ins ? ins.dots : []) { // taller flame, more visits
    const p = onBall(lat, lon), a = put(p), tall = 1.03 + .24 * Math.sqrt(n / most), b = put(p, tall);
    if (a[2] < -.05) continue;
    const g = c.createLinearGradient(a[0], a[1], b[0], b[1]); g.addColorStop(0, rk > 2 ? '#fc6522' : '#e8460f'); g.addColorStop(1, rk > 2 ? '#fff2cf' : '#febc22');
    if (a[2] > .02) seg(a, b, { name, n }); const on = name === globe.hover;
    c.strokeStyle = on ? '#fff' : g; c.lineWidth = R * (on ? .024 : .013); c.globalAlpha = on ? 1 : Math.min(1, .3 + a[2] * 1.4); c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
  }
  const T = performance.now() / 1000;
  globe.arcs = globe.arcs.filter(a => T - a.t < 3.4);
  const B = onBall(...TRAP);
  for (const a of globe.arcs) {
    const A = a.p, u = (T - a.t) / 1.5, head = Math.min(1, u), tail = Math.max(0, Math.min(1, u - .75)); let prev = null;
    for (let i = 0; i <= 40; i++) {
      const m = tail + (head - tail) * i / 40, v = A.map((x, j) => x * (1 - m) + B[j] * m), L = Math.hypot(...v), q = put(v.map(x => x / L), 1 + .34 * Math.sin(Math.PI * m));
      if (prev && (q[2] > -.1 || Math.hypot(q[0] - X, q[1] - Y) > R)) { if (i % 5 === 0) seg(prev, q, { name: a.name }); c.globalAlpha = .25 + .75 * i / 40; c.strokeStyle = a.hot ? '#fff2cf' : '#febc22'; c.lineWidth = R * .008; c.beginPath(); c.moveTo(prev[0], prev[1]); c.lineTo(q[0], q[1]); c.stroke(); }
      prev = q;
    }
  }
  const t = put(B, 1.005);
  if (t[2] > 0) { c.globalAlpha = 1; c.fillStyle = '#fff'; c.beginPath(); c.arc(t[0], t[1], R * .017, 0, 7); c.fill(); c.strokeStyle = '#fff'; c.lineWidth = R * .005; const w = (T * .6) % 1; c.globalAlpha = 1 - w; c.beginPath(); c.arc(t[0], t[1], R * (.02 + .07 * w), 0, 7); c.stroke(); }
  c.globalAlpha = 1;
}
const fly = e => { const p = spotOf(e.ip); if (p && p.length > 2) globe.arcs.push({ name: p[0], p: onBall(p[1], p[2]), t: performance.now() / 1000, hot: e.type === 'login_tried' && e.worked }); };

/* ---------- Wanted poster: a picture to keep or share. The IP is half hidden ---------- */
const hideIp = ip => ip.split('.').length === 4 ? ip.split('.').slice(0, 2).join('.') + '.x.x' : 'hidden';
function wrap(c, text, width) {
  const out = []; let row = '';
  for (const w of text.split(' ')) { if (row && c.measureText(row + ' ' + w).width > width) { out.push(row); row = w; } else row = row ? row + ' ' + w : w; }
  return [...out, row];
}
async function savePoster(s) {
  const T = '700 68px Jakarta', M = '500 28px "DM Sans"', S = '700 30px Jakarta';
  await Promise.all([T, M, S].map(f => document.fonts.load(f)));
  const W = 1080, H = 1350, el = document.createElement('canvas'), c = el.getContext('2d'), part = document.createElement('canvas'), r = seedOf(s.id);
  el.width = W; el.height = H; c.fillStyle = '#fbf3ed'; c.fillRect(0, 0, W, H);
  const text = s.verdict ? s.verdict.head : 'Broke in';
  c.font = T; c.letterSpacing = '-2.4px'; c.fillStyle = '#370615';
  const rows = wrap(c, text, W - 96).slice(0, 3), base = 1136, tall = base - rows.length * 72 - 66; // the picture takes whatever the words leave
  rows.forEach((row, i) => c.fillText(row, 48, base - (rows.length - 1 - i) * 72));
  if (GL) {
    GL.draw(FIRE, W - 96, tall, { T: 14 + r() * 40, heat: .8, pulse: 0, look: 0, seed: r() * 5, zoom: 1.5 }); GL.copy(part, W - 96, tall); c.drawImage(part, 48, 48);
  }
  drawFace(part, s.ip, 860, tall, { mode: 1 }); c.drawImage(part, 110, 48);
  c.letterSpacing = '0px'; c.font = M; c.fillStyle = '#5e3540';
  c.fillText([hideIp(s.ip), placeOf(s.ip), new Date(s.started).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })].filter(Boolean).join('    '), 48, base + 52, W - 96);
  c.strokeStyle = '#e3d7d4'; c.lineWidth = 2; c.beginPath(); c.moveTo(48, 1236); c.lineTo(W - 48, 1236); c.stroke();
  c.fillStyle = '#370615'; c.font = S; c.fillText('PromptTrap', 48, 1294);
  c.textAlign = 'right'; c.fillStyle = '#e8460f'; c.font = M; c.fillText(s.verdict && s.verdict.severity ? cap(s.verdict.severity) + ' severity' : '', W - 48, 1294);
  if (db.demo || s.red) { c.fillStyle = '#7c5a61'; c.textAlign = 'center'; c.fillText(db.demo ? 'Sample data' : 'My own test', W / 2, 1294); }
  el.toBlob(b => { const url = URL.createObjectURL(b), a = h('a', { href: url, download: 'prompttrap-' + s.id + '.png' }); a.click(); setTimeout(() => URL.revokeObjectURL(url), 5e3); }, 'image/png');
}
