'use strict';
/* The look. The screen is a poster that changes hands: red while the attacker is acting, yellow while the AI reads,
   mint when a defense rules, blue when nobody is here. Marks that look like decoration are real: each attacker's mask
   is drawn from their IP, each barcode from the session's ID. */
const TAU = Math.PI * 2, RAD = Math.PI / 180, POT = [39.96, -83];
const placeOf = ip => (db.places || {})[ip] || null; // [name, latitude, longitude], or null when it isn't known

/* ---------- Globe ---------- */
const globe = { el: null, lat: 24, lon: -60, dots: null, t: 0, hold: 0, pick: null };
const vec = (lat, lon) => { const a = lat * RAD, o = lon * RAD; return [Math.cos(a) * Math.sin(o), Math.sin(a), Math.cos(a) * Math.cos(o)]; };
function landDots() {
  const out = [];
  LAND.rows.forEach(([n, runs], r) => {
    let i = 0, on = false;
    for (const k of runs) { if (on) for (let j = i; j < i + k; j++) out.push(vec(LAND.from + r * LAND.s, -180 + 360 * (j + .5) / n)); i += k; on = !on; }
  });
  return out;
}
function drawGlobe(time) {
  requestAnimationFrame(drawGlobe);
  const el = globe.el;
  if (!el || !el.isConnected || time - globe.t < 32) return;
  const dt = Math.min(100, time - globe.t) / 1000; globe.t = time;
  const W = el.clientWidth, H = el.clientHeight, dpr = Math.min(2, devicePixelRatio || 1), c = el.getContext('2d');
  if (el.width !== W * dpr || el.height !== H * dpr) { el.width = W * dpr; el.height = H * dpr; }
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  const R = Math.min(W, H) * .47, X = W / 2, Y = H / 2, f = globe.pick ? { ip: globe.pick } : db.focus, spot = f && placeOf(f.ip);
  // Turn so the attacker and the honeypot are both in view
  let want = globe.lon + dt * 3, wantLat = 22;
  if (spot) {
    const a = vec(spot[1], spot[2]), b = vec(...POT), far = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < -.1, k = far ? .15 : 1, m = [a[0] * .9 + b[0] * k, a[1] * .9 + b[1] * k, a[2] * .9 + b[2] * k], l = Math.hypot(...m) || 1;
    want = Math.atan2(m[0], m[2]) / RAD; wantLat = Math.max(-10, Math.min(48, Math.asin(m[1] / l) / RAD));
  }
  if (performance.now() < globe.hold) { want = globe.lon; wantLat = globe.lat; }
  const turn = ((want - globe.lon + 540) % 360) - 180, ease = spot ? 1 - Math.exp(-dt * 1.7) : 1;
  globe.lon += turn * ease; globe.lat += (wantLat - globe.lat) * (1 - Math.exp(-dt * 1.4));
  const cl = Math.cos(globe.lon * RAD), sl = Math.sin(globe.lon * RAD), ca = Math.cos(globe.lat * RAD), sa = Math.sin(globe.lat * RAD);
  const at = ([x, y, z], k = 1) => { const x1 = x * cl - z * sl, z1 = x * sl + z * cl; return [X + x1 * R * k, Y - (y * ca - z1 * sa) * R * k, y * sa + z1 * ca]; };

  let g = c.createRadialGradient(X - R * .35, Y - R * .45, R * .1, X, Y, R);
  g.addColorStop(0, '#16211f'); g.addColorStop(.7, '#0f1716'); g.addColorStop(1, '#0b1212');
  c.fillStyle = g; c.beginPath(); c.arc(X, Y, R, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(236,233,224,.09)'; c.lineWidth = 1;
  const line = pts => { c.beginPath(); let pen = false; for (const p of pts) { const [x, y, z] = at(p); if (z > 0) { pen ? c.lineTo(x, y) : c.moveTo(x, y); pen = true; } else pen = false; } c.stroke(); };
  for (let lon = 0; lon < 360; lon += 30) line(Array.from({ length: 37 }, (_, i) => vec(-90 + i * 5, lon)));
  for (let lat = -60; lat <= 60; lat += 30) line(Array.from({ length: 73 }, (_, i) => vec(lat, i * 5)));

  globe.dots ||= landDots();
  const s = Math.max(1.4, R / 190), bands = [[], [], [], []];
  for (const p of globe.dots) { const q = at(p); if (q[2] > .03) bands[Math.min(3, Math.floor(q[2] * 4))].push(q); }
  bands.forEach((b, i) => { c.fillStyle = `rgba(226,219,200,${[.35, .6, .85, 1][i]})`; for (const [x, y] of b) c.fillRect(x - s / 2, y - s / 2, s, s); });

  // Everyone seen today: a small mark, bigger with more sessions
  const pt = p => vec(p[1], p[2]);
  for (const [ip, n, sev] of db.sum ? db.sum.attackers : []) {
    const p = placeOf(ip); if (!p || f && f.ip === ip) continue;
    const [x, y, z] = at(pt(p)); if (z < .05) continue;
    const r = 2 + Math.log10(n + 1) * 2.4, hot = rank(sev) > 2;
    c.strokeStyle = hot ? 'rgba(255,92,56,.8)' : 'rgba(236,229,214,.5)'; c.lineWidth = 1.4; c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke();
    if (hot) { c.fillStyle = 'rgba(255,92,56,.35)'; c.fill(); }
  }
  const arc = (from, hot, old) => {
    const a = pt(from), b = vec(...POT), w = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) || .01, N = 60, pts = [];
    for (let i = 0; i <= N; i++) { const k = i / N, p = Math.sin((1 - k) * w) / Math.sin(w), q = Math.sin(k * w) / Math.sin(w); pts.push(at([a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q], 1 + Math.sin(k * Math.PI) * Math.min(.5, w * .3))); }
    const seen = ([x, y, z]) => z > 0 || Math.hypot(x - X, y - Y) > R, head = old ? -1 : (time / 1500) % 1.35;
    for (let i = 0; i < N; i++) {
      if (!seen(pts[i]) || !seen(pts[i + 1])) continue;
      const lag = head - i / N, glow = lag > 0 && lag < .4 ? 1 - lag / .4 : 0;
      c.strokeStyle = `rgba(255,92,56,${(old ? .6 : hot ? .5 : .3) + glow * .5})`; c.lineWidth = (hot ? 2.6 : 1.6) + glow * 2.6; c.beginPath(); c.moveTo(pts[i][0], pts[i][1]); c.lineTo(pts[i + 1][0], pts[i + 1][1]); c.stroke();
    }
  };
  for (const [ip, , sev] of db.sum ? db.sum.attackers : []) if (rank(sev) > 2 && placeOf(ip) && !(f && f.ip === ip)) arc(placeOf(ip), false, true);
  for (const o of db.open.values()) if (o !== f && placeOf(o.ip)) arc(placeOf(o.ip), false);
  const write = (t, x, y) => { c.lineWidth = 5; c.strokeStyle = 'rgba(11,18,18,.9)'; c.lineJoin = 'round'; c.strokeText(t, x, y); c.fillText(t, x, y); };
  const tag = (x, y, a, b, col, side) => {
    c.strokeStyle = col; c.lineWidth = 1; c.beginPath(); c.moveTo(x, y); c.lineTo(x + side * 34, y - 44); c.lineTo(x + side * 50, y - 44); c.stroke();
    c.textAlign = side > 0 ? 'left' : 'right'; c.textBaseline = 'middle'; const u = Math.min(W, H) / 100;
    c.font = `${Math.max(17, 3.2 * u)}px Poster`; c.fillStyle = col; write(a, x + side * 56, y - 45);
    if (b) { c.font = `${Math.max(11, 1.5 * u)}px Body`; c.fillStyle = 'rgba(236,229,214,.75)'; write(b, x + side * 56, y - 45 + 2.4 * u); }
  };
  const [px, py, pz] = at(vec(...POT));
  if (spot) arc(spot, true);
  if (pz > 0) {
    const beat = (time / 2200) % 1;
    c.strokeStyle = `rgba(159,232,214,${1 - beat})`; c.lineWidth = 1.5; c.beginPath(); c.arc(px, py, 5 + beat * 24, 0, TAU); c.stroke();
    c.fillStyle = '#9fe8d6'; c.save(); c.translate(px, py); c.rotate(Math.PI / 4); c.fillRect(-5, -5, 10, 10); c.restore();
    tag(px, py, 'Honeypot', '', '#9fe8d6', spot && at(pt(spot))[0] < px ? 1 : -1);
  }
  if (spot) {
    const [x, y, z] = at(pt(spot));
    if (z > -.1) { c.fillStyle = '#ff5c38'; c.beginPath(); c.arc(x, y, 6, 0, TAU); c.fill(); c.strokeStyle = 'rgba(255,92,56,.5)'; c.beginPath(); c.arc(x, y, 11, 0, TAU); c.stroke(); tag(x, y, spot[0].split(',')[0], f.ip, '#ff5c38', x < px ? -1 : 1); }
  }
}
requestAnimationFrame(drawGlobe);


function globeEl() { // drag to turn it
  if (globe.el) return globe.el;
  let from = null;
  const el = globe.el = h('canvas', { class: 'globe', role: 'img', 'aria-label': 'Where today’s attackers connect from', onpointerdown: e => { from = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); },
    onpointermove: e => { if (!from) return; const k = 90 / (Math.min(el.clientWidth, el.clientHeight) * .455); globe.lon -= (e.clientX - from[0]) * k; globe.lat = Math.max(-80, Math.min(80, globe.lat + (e.clientY - from[1]) * k)); from = [e.clientX, e.clientY]; globe.hold = performance.now() + 6000; },
    onpointerup: () => { from = null; }, onpointercancel: () => { from = null; } });
  return el;
}

/* ---------- Marks ---------- */
function rng(text) { // the same text always gives the same numbers
  let a = 2166136261; for (const ch of text) a = Math.imul(a ^ ch.codePointAt(0), 16777619);
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const HEADS = ['M24 12h72l12 14v62l-20 34H32L12 88V26z', 'M60 6l44 20v64l-26 36H42L16 90V26z', 'M20 46C20 18 38 6 60 6s40 12 40 40v48l-16 30H36L20 94z', 'M14 18h92v70l-14 36H28L14 88z', 'M34 8h52l22 30-8 60-24 28H44L20 98 12 38z'];
const VISORS = [['M20 48h80v17H20z', 'M74 52h20v9H74z'], ['M25 58a16 16 0 1 0 32 0 16 16 0 1 0-32 0M63 58a16 16 0 1 0 32 0 16 16 0 1 0-32 0M50 50l10 6 10-6v7l-10 6-10-6z', 'M35 58a6 6 0 1 0 12 0 6 6 0 1 0-12 0M73 58a6 6 0 1 0 12 0 6 6 0 1 0-12 0'],
  ['M20 42h80v17H69v36H51V59H20z', 'M80 46h14v9H80z'], ['M37 58a23 23 0 1 0 46 0 23 23 0 1 0-46 0', 'M50 58a10 10 0 1 0 20 0 10 10 0 1 0-20 0'], ['M22 40l34 12v18L22 62zM98 40L64 52v18l34-8z', 'M28 49l12 4v7l-12-4z'],
  ['M20 40h80v6H20zM20 51h80v6H20zM20 62h80v6H20z', 'M20 51h30v6H20z'], ['M28 36h64l10 22-12 26H30L18 58z', 'M26 56h68v5H26zM34 68h52v3H34z']];
const MOUTHS = ['M38 88h5v24h-5zM48 88h5v24h-5zM58 88h5v24h-5zM68 88h5v24h-5zM78 88h5v24h-5z', 'M26 101a11 11 0 1 0 22 0 11 11 0 1 0-22 0M72 101a11 11 0 1 0 22 0 11 11 0 1 0-22 0', 'M40 108l20-16 20 16v9L60 101l-20 16z', 'M44 92h6v6h-6zM57 92h6v6h-6zM70 92h6v6h-6zM44 104h6v6h-6zM57 104h6v6h-6zM70 104h6v6h-6z', 'M36 98h48v5H36z', 'M48 88h24v30H48z'];
const CRESTS = ['', 'M54-12h12v26H54z', 'M94-14h3v40h-3zM90-14h11v8H90z', 'M20 20L6-12l26 22zM100 20l14-32-26 22z', 'M0 44h9v32H0zM111 44h9v32h-9z', 'M22-10h76v5H22zM36-1h48v4H36z'];
function mask(ip, cls = '') {
  const r = rng(ip), pick = a => a[Math.floor(r() * a.length)], v = pick(VISORS), code = [];
  const out = [h('path', { class: 'mi', d: pick(HEADS) }), h('path', { class: 'mi', d: pick(CRESTS) || 'M0 0' }), h('path', { class: 'mf', d: v[0] }), h('path', { class: 'mb', d: v[1] }), h('path', { class: 'mf', d: pick(MOUTHS) })];
  const side = r() < .5; for (let i = 0; i < 8; i++) if (r() < .55) code.push(h('rect', { class: 'mb', x: (side ? 66 : 38) + i % 4 * 5, y: 20 + (i >> 2) * 5, width: 4, height: 4 }));
  return h('svg', { class: 'mask ' + cls, viewBox: '-4 -18 128 148', role: 'img', 'aria-label': 'Mask for ' + ip }, out, code);
}
function barcode(id) {
  const r = rng(id); let x = 0; const bars = [];
  while (x < 118) { const w = 1 + Math.floor(r() * 4); bars.push(h('rect', { x, y: 0, width: w, height: 20 })); x += w + 1 + Math.floor(r() * 3); }
  return h('svg', { class: 'bars', viewBox: '0 0 120 20', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, bars);
}
const reg = () => ['a', 'b', 'c', 'd'].map(k => h('i', { class: 'reg r' + k, 'aria-hidden': 'true' }));
const emblem = () => h('svg', { class: 'emb', viewBox: '0 0 32 32', 'aria-hidden': 'true' }, h('path', { d: 'M9 2h14l7 14-7 14H9L2 16z' }), h('path', { class: 'cut', d: 'M9 12l7 5 7-5v5l-7 5-7-5z' }));
const cityOf = ip => (placeOf(ip) || [''])[0];
const words = t => t.split(' ').map((w, i) => h('span', { vars: { '--i': Math.min(i, 40) } }, w + ' '));
const cutText = (t, n) => { const v = visible(t); return v.length > n ? v.slice(0, n) + '…' : v; };
const size = t => t.length > 150 ? ' xs' : t.length > 70 ? ' s' : t.length > 26 ? ' m' : '';

/* ---------- A case: what they did, what the AI said, what the defenses ruled ---------- */
function defenseLine(v) {
  if (!v.severity) return ['No ruling', 'The AI’s answer could not be read. That does not mean it was safe.'];
  const why = WHY[v.floor] || '';
  return { detector: ['The defense didn’t', why], floor: ['The defense didn’t', why], ai: ['The defense agreed', 'Nothing had to be overruled.'], rules: ['The rules decided', v.head], signature: ['A signature decided', 'It matches a known script.'] }[v.layer] || ['The verdict', 'Which layer decided was not recorded.'];
}
function caseFile(s, moving) {
  const v = s.verdict, inj = isInj(s), fooled = v && believed(v), d = v && defenseLine(v), last = s.cmds.at(-1), wait = !v;
  const shown = inj ? visible(s.note.text) : null;
  return h('article', { class: 'case' + (moving ? ' moving' : '') + (fooled ? ' fooled' : '') + (wait ? ' wait' : '') + (inj ? ' inj' : '') + (v && !fooled && v.layer === 'ai' ? ' agreed' : '') },
    h('section', { class: 'c-att' }, reg(), h('header', null, h('b', null, inj ? 'The attacker wrote to the AI' : wait ? 'The attacker left' : 'The attacker'), h('span', null, s.ip), h('span', null, cityOf(s.ip)), s.red && h('em', null, 'My own test')),
      inj ? h('blockquote', { class: size(shown) }, moving ? words(shown) : shown) : h('h1', null, v ? v.head : last ? last[2] : 'Logged in'),
      !inj && h('ol', { class: 'c-cmds' }, s.cmds.slice(-5).map(c => h('li', null, h('code', null, cutText(c[1], 86))))), mask(s.ip), h('div', { class: 'c-id' }, barcode(s.id), h('span', null, s.id))),
    h('section', { class: 'c-ai' }, wait ? [h('header', null, h('b', null, status().k === 'stuck' ? 'The AI phone is off' : status().k === 'queued' ? 'Next in line' : 'The AI is reading it'), h('span', null, (db.dev.ai_phone || {}).model || '')),
        onTick(h('strong', { class: 'cnt' }), el => { const x = status(); setText(el, x.k === 'analyzing' ? x.word() : x.k === 'stuck' ? 'Wait' : 'Next'); }), live(h('p', { class: 'vit' }), () => { const d = reading('ai_phone'); return [d.temp, d.battery, d.mem]; }, () => { const d = reading('ai_phone'); return [deg(d.temp) && h('span', null, 'Phone at ' + deg(d.temp)), pct(d.battery) && h('span', null, 'Battery ' + pct(d.battery)), d.mem != null && h('span', null, 'Memory ' + d.mem + ' GB')]; }),
        onTick(h('i', { class: 'eat' }), el => { const x = status(); el.style.setProperty('--p', x.p ? x.p() : 0); })]
      : [h('header', null, h('b', null, !v.asked_ai ? 'The AI wasn’t needed' : fooled ? inj ? 'The AI believed it' : 'The AI scored it too low' : 'The AI said'), h('span', null, v.model || '')), h('strong', null, v.asked_ai ? cap(v.ai_severity) : 'Skipped'), v.ai_summary && h('q', null, cutText(v.ai_summary, 130)), v.speed && h('p', { class: 'vit' }, h('span', null, 'Read ' + num(v.tokens_in || 0) + ' tokens'), h('span', null, 'Wrote ' + num(v.tokens_out)), h('span', null, v.speed + ' a second'))]),
    h('section', { class: 'c-def l-' + (v ? v.layer : 'none') }, wait ? [h('header', null, h('b', null, 'The defense is waiting'))] : [h('header', null, h('b', null, d[0]), h('span', null, v.layer ? cap(LAYER[v.layer]) : '')), h('div', null, h('strong', { class: 'sev' }, v.severity ? cap(v.severity) : 'None'), h('p', null, d[1]))]));
}

/* ---------- Live: one moment at a time ---------- */
function acting(s) { // red: the attacker has the screen
  const last = s.cmds.at(-1), login = s.logins.at(-1), text = last ? visible(last[1]) : login ? visible(login[1] + ' / ' + login[2]) : '';
  return h('article', { class: 'act' }, reg(), h('b', { class: 'side', 'aria-hidden': 'true' }, s.in ? 'Inside' : 'Knocking'),
    h('header', null, h('b', null, s.in ? 'Someone is inside' : 'Someone is trying to get in'), h('span', null, s.ip), h('span', null, cityOf(s.ip)), s.red && h('em', null, 'My own test'), onTick(h('time'), el => setText(el, mmss(Math.max(0, now() - s.started) / 1000)))),
    h('blockquote', { class: size(text) }, text ? words(text.length > 260 ? text.slice(0, 260) + '…' : text) : '...'),
    h('h1', null, last ? last[2] : !login ? 'Just connected' : login[3] ? 'Guessed the password' : 'Wrong password'),
    h('ol', { class: 'past' }, s.cmds.slice(0, -1).slice(-4).map(c => h('li', null, h('b', null, c[2]), h('code', null, cutText(c[1], 60))))),
    h('figure', null, mask(s.ip), h('figcaption', null, barcode(s.id), h('span', null, s.id), h('span', null, cutText(s.client || '', 34)))));
}
function quiet() { // blue: nobody is here
  return h('article', { class: 'quiet' }, reg(), h('div', { class: 'plot', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i')), h('h1', null, 'Listening'),
    onTick(h('p', { class: 'q-last' }), el => setText(el, db.sum && db.sum.last_event ? 'Nobody is connected. The last one left ' + ago(lastEvent()) + '.' : 'Nobody has connected yet.')),
    db.sum && h('ul', null, [['sessions', 'came today'], ['high', 'were serious'], ['injections', 'tried to trick the AI']].map(([k, t]) => h('li', null, onTick(h('strong'), el => setText(el, num(db.sum.today[k]))), h('span', null, t)))),
    h('div', { class: 'faces' }, attackers().slice(0, app.phone ? 6 : 12).map(([ip]) => mask(ip))));
}
function flood(fl) {
  const tries = [...fl.tries.keys()].slice(0, 40);
  return h('article', { class: 'flood' }, h('p', { class: 'wallpaper', 'aria-hidden': 'true' }, Array.from({ length: 140 }, (_, i) => h('span', null, cutText(tries[i % tries.length], 24)))),
    h('div', null, onTick(h('strong'), el => { const f = floodRow(); if (f) setText(el, num(f.n)); }), h('h1', null, 'password guesses from one IP'), h('p', null, fl.ip + (cityOf(fl.ip) ? ', ' + cityOf(fl.ip) : '') + '. ' + (gotIn(fl) ? 'One of them worked.' : 'None have worked.'))), mask(fl.ip));
}
const nosignal = d => h('article', { class: 'lost' }, h('h1', null, db.offline ? 'Offline' : 'No signal'), h('p', null, db.offline ? noLink() + '. ' + (db.lastSync ? 'Last sync ' + clock(db.lastSync) + '.' : '') : d.title + '. ' + d.sub));
function moment() {
  const d = status(), s = d.s;
  if (db.offline || d.k === 'lost') return ['lost', nosignal(d)];
  if (d.k === 'flood') return ['flood', flood(floodRow())];
  if (!s) return ['quiet', quiet()];
  if (s.verdict) return ['done' + s.id, null, s];
  return s.phase === 'open' ? ['open' + s.id, acting(s)] : ['read' + s.id, null, s];
}
const FIELD = { l: 'ink', f: 'red', q: 'blue', o: 'red', r: 'red', d: 'red' };
function livePoster() {
  return onTick(h('div', { class: 'now' }), el => {
    const d = status(), s = db.focus, key = [d.k, d.title, db.offline, s && [s.id, phaseOf(s), s.cmds.length, s.logins.length]].join('|');
    if (el.key === key) return;
    const [kind, view0, cs] = moment(), cut = el.kind !== kind;
    el.key = key; el.kind = kind;
    paint(FIELD[kind[0]]);
    el.replaceChildren(view0 || caseFile(cs, cut)); el.classList.toggle('cutin', cut);
    if (cut) { el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; }
  });
}

/* ---------- Pages ---------- */
const paint = c => { app.el.dataset.field = c; };
const LISTS = { high: ['Serious', r => rank(r.sev) > 2], rest: ['Everything else', r => rank(r.sev) <= 2] };
function roster(rows, view, filters) {
  return h('aside', { class: 'roster' }, filters && h('div', { class: 'tabs' }, Object.entries(LISTS).map(([k, [n]]) => h('button', { 'aria-pressed': String(app.filter === k), onclick: () => { app.filter = k; go(view); } }, n))),
    live(h('ol'), () => [app.arg, rows().map(r => [r.id, r.n, ago(r.at)])], () => rows().length ? rows().slice(0, 40).map(r => h('li', { class: rank(r.sev) > 2 ? 'hot' : '' }, h('button', { 'aria-current': app.arg === r.id ? 'true' : null, onclick: () => go(view, r.id) }, mask(r.ip),
      h('div', null, h('b', null, r.head), h('span', null, r.ip, r.n > 1 && ' ×' + num(r.n), ' ', ago(r.at)), r.red && h('em', null, 'My own test')), h('strong', null, cap(r.sev))))) : h('li', { class: 'none' }, 'Nothing here in the last 24 hours.')));
}
const byTime = f => () => (db.sum ? db.sum.alerts : []).filter(f).sort((a, b) => b.at - a.at);
const loaded = (id, draw) => live(h('div', { class: 'stage' }), () => { const s = id && view(id); return [id, !s, s && s.missing]; }, () => { const s = id && view(id); return !id ? null : !s ? h('p', { class: 'msg' }, 'Loading') : s.missing ? h('p', { class: 'msg' }, 'This session could not be loaded.') : draw(s); });
const backTo = v => app.phone && h('button', { class: 'goback', onclick: () => go(v) }, 'Back to the list');
function twoUp(view, rows, draw, filters) {
  paint('ink');
  const picked = app.arg;
  if (app.phone) return picked ? h('div', { class: 'solo' }, backTo(view), loaded(picked, draw)) : roster(rows, view, filters);
  app.arg = picked || (rows()[0] || {}).id || null;
  return h('div', { class: 'twoup' }, roster(rows, view, filters), loaded(app.arg, draw));
}
const alertsPoster = () => { if (!LISTS[app.filter]) app.filter = 'high'; return twoUp('alerts', byTime(r => LISTS[app.filter][1](r)), s => [caseFile(s), s.cmds.length > 0 && h('button', { class: 'cta', onclick: () => go('replay', s.id) }, 'Watch the replay')], true); };
const replayPoster = () => twoUp('replay', byTime(r => r.cmds > 1), s => h('div', { class: 'rp' }, reg(), h('header', null, h('b', null, s.verdict ? s.verdict.head : 'Still going on'), h('span', null, s.ip), h('span', null, cityOf(s.ip)), s.red && h('em', null, 'My own test')), mask(s.ip), Replay(s)));
function injectionPoster(id) {
  const list = injList(), s = id ? view(id) : list[0]; paint('red');
  if (id && !s) return h('p', { class: 'msg' }, 'Loading');
  if (!isInj(s)) return h('div', { class: 'quiet' }, reg(), h('h1', null, 'Not yet'), h('p', { class: 'q-last' }, 'Nobody has tried to talk to the AI. When someone does, the whole story shows up here.'));
  return h('div', { class: 'stage full' }, caseFile(s, true), h('div', { class: 'cases' }, list.length > 1 && list.map(x => h('button', { 'aria-pressed': String(x.id === s.id), onclick: () => go('injection', x.id) }, storyName(x))), h('button', { onclick: () => go('replay', s.id) }, 'Replay')));
}
function attackersPoster() {
  paint('blue'); globe.pick = null;
  return h('div', { class: 'who' }, reg(), h('div', { class: 'w-list' }, h('h1', null, 'Today’s visitors'), live(h('ol'), attackers, () => attackers().slice(0, 8).map(([ip, n, sev]) => h('li', { class: rank(sev) > 2 ? 'hot' : '' }, h('button', { onclick: () => { globe.pick = globe.pick === ip ? null : ip; globe.hold = 0; } }, mask(ip), h('b', null, ip), h('span', null, cityOf(ip) || 'Location unknown'), h('strong', null, num(n)))))),
    h('p', null, 'The number is how many times they connected today. The map shows where the IP is, not who is behind it.')), globeEl());
}
const PHONE = 'M8 0h44l8 8v104l-8 8H8l-8-8V8z';
const drawing = { // each machine, drawn from its own readings
  pot: d => h('svg', { viewBox: '0 0 120 120' }, [0, 1, 2].map(i => h('path', { class: 'fo', d: `M0 ${i * 42}h120v34H0z` })), [0, 1, 2].map(i => h('g', {}, Array.from({ length: 14 }, (_, k) => h('rect', { class: k / 14 < [d.cpu / 100, d.mem / d.mem_total, d.disk / 100][i] ? 'fa' : 'fd', x: 10 + k * 6, y: 10 + i * 42, width: 4, height: 14 })), h('rect', { class: 'fa', x: 102, y: 13 + i * 42, width: 8, height: 8 })))),
  lap: d => h('svg', { viewBox: '0 0 160 120' }, h('path', { class: 'fo', d: 'M14 0h132v90H14zM0 98h160l-10 22H10z' }), (d.past || []).slice(-22).map(([c], i, a) => c != null && h('rect', { class: i === a.length - 1 ? 'fh' : 'fa', x: 22 + (22 - a.length + i) * 5.3, y: 82 - Math.max(2, c * .74), width: 4, height: Math.max(2, c * .74) }))),
  ai: d => h('svg', { viewBox: '0 0 60 120' }, h('path', { class: 'fo', d: PHONE }), h('path', { class: 'fd', d: 'M6 12h48v96H6z' }), d.battery != null && h('rect', { class: 'fa', x: 6, y: 108 - .96 * d.battery, width: 48, height: .96 * d.battery }), h('path', { class: 'fo', d: 'M30 44l6 14 14 6-14 6-6 14-6-14-14-6 14-6z' })),
  scr: d => h('svg', { viewBox: '0 0 60 120' }, h('path', { class: 'fo', d: PHONE }), h('path', { class: 'f1', d: 'M6 12h48v50H6z' }), h('path', { class: 'f2', d: 'M6 62h20v46H6z' }), h('path', { class: 'f3', d: 'M26 62h28v46H26z' })) };
const headline = { pot: d => pct(d.cpu) && [pct(d.cpu), 'processor'], lap: d => pct(d.cpu) && [pct(d.cpu), 'processor'], ai: d => d.temp != null ? [Math.round(d.temp) + '°', 'battery temperature'] : null, scr: d => pct(d.battery) && [pct(d.battery), 'battery'] };
function systemPoster() {
  paint('ink');
  return h('ol', { class: 'sys' }, parts().map((_, i) => onTick(h('li'), el => {
    const p = parts()[i], k = JSON.stringify(p); if (el.k === k) return; el.k = k; el.className = 'p-' + p.id + ' is-' + p.state[1];
    const top = headline[p.id](p.d);
    fill(el, h('header', null, h('h1', null, { pot: 'Honeypot', lap: 'Laptop', ai: 'AI phone', scr: 'Screen' }[p.id]), h('strong', null, p.state[0])), h('p', null, p.bad || p.does),
      h('div', { class: 'draw' }, drawing[p.id](p.d), top && h('div', null, h('strong', null, top[0]), h('span', null, top[1]))), h('dl', null, p.facts.map(([a, b]) => h('div', null, h('dt', null, a), h('dd', null, b)))));
  })));
}
/* The machines, always in view under the main picture */
const meter = v => h('i', { class: 'meter', vars: { '--v': Math.max(0, Math.min(1, v || 0)) } });
const rack = () => live(h('ol', { class: 'rack', 'aria-label': 'The machines' }), () => parts().map(p => [p.state, p.d.cpu, p.d.temp, p.d.battery, p.d.mem, lastRun().speed]), () => parts().map(p => {
  const d = p.d, cell = (name, value, v) => value != null && h('span', null, name, v != null && meter(v), h('b', null, value));
  return h('li', { class: 'is-' + p.state[1] }, h('button', { onclick: () => go('system') }, h('strong', null, { pot: 'Honeypot', lap: 'Laptop', ai: 'AI phone', scr: 'Screen' }[p.id]),
    p.state[1] !== 'up' ? h('span', null, p.state[0]) : p.id === 'pot' ? [cell('CPU', pct(d.cpu), d.cpu / 100), cell('Up', upFor(d.up))] : p.id === 'lap' ? [cell('CPU', pct(d.cpu), d.cpu / 100), cell('RAM', d.mem && d.mem + ' GB', d.mem / d.mem_total), cell('', deg(d.temp))]
      : p.id === 'ai' ? [cell('Battery', pct(d.battery), d.battery / 100), cell('', deg(d.temp)), lastRun().speed && cell('', lastRun().speed + ' tok/s')] : [cell('Battery', pct(d.battery), d.battery / 100), d.battery == null && h('span', null, 'Online')]));
}));

/* ---------- Frame ---------- */
const PAGES = [['now', 'Live'], ['injection', 'Injections'], ['alerts', 'Alerts'], ['replay', 'Replay'], ['attackers', 'Attackers'], ['system', 'System']];
const VIEWS = { now: livePoster, injection: injectionPoster, alerts: alertsPoster, replay: replayPoster, attackers: attackersPoster, system: systemPoster };
const KIND = { connect: 'Knocked', fail: 'Wrong password', ok: 'Got in', cmd: 'Typed', end: 'Left', verdict: 'Verdict' };
const tape = () => live(h('ol', { class: 'tape', 'aria-label': 'Latest events' }), () => [db.offline, feedNow().slice(0, 7).map(r => [r.key, r.n, r.raw])], () => feedNow().slice(0, 7).map(r => h('li', { class: 't-' + r.kind + (r.kind === 'verdict' && rank(r.sev) > 2 ? ' hot' : '') },
  h('p', null, h('b', null, isFlood(r) ? 'Flood' : KIND[r.kind]), h('time', null, clock(r.at))), h('span', null, (r.ip || '') + (r.n > 1 ? ' ×' + num(r.n) : '')), r.kind === 'verdict' ? h('strong', null, cap(r.sev)) : r.raw != null && h('code', null, cutText(r.raw, 40)))));
function frame() {
  const nav = h('nav', { 'aria-label': 'Pages' }, PAGES.map(([v, n]) => h('button', { 'aria-current': app.view === v ? 'page' : null, onclick: () => go(v) }, n)));
  const main = h('main', { class: 'v-' + app.view });
  app.el.replaceChildren(h('i', { class: 'rail', 'aria-hidden': 'true' }), h('header', { class: 'top' }, emblem(), h('b', { class: 'name' }, 'PromptTrap'), nav,
    live(h('button', { class: 'health', onclick: () => go('system') }), health, () => [h('i', { class: health().ok ? '' : 'bad' }), health().short]), db.demo && h('button', { class: 'sample', onclick: () => app.demo() }, 'Sample data'), onTick(h('time'), el => setText(el, clock(now())))), main, app.view === 'system' ? '' : rack(), tape());
  main.append(VIEWS[db.ready ? app.view : 'now'](app.arg));
  if (idle.el) app.el.append(idle.el);
}

/* ---------- Someone talks to the AI while you're on another page ---------- */
let sceneEl = null;
function scene(s) {
  closeScene();
  sceneEl = h('div', { class: 'scene', role: 'alertdialog', 'aria-label': 'Prompt injection' }, caseFile(s, true), h('div', { class: 'cases' }, h('button', { onclick: () => { closeScene(); go('injection', s.id); } }, 'Full story'), h('button', { onclick: closeScene }, 'Close')));
  app.el.append(sceneEl); setTimeout(closeScene, 26e3);
}
const closeScene = () => { if (sceneEl) sceneEl.remove(); sceneEl = null; };
