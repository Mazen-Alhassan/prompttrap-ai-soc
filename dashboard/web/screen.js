'use strict';
/* The screen phone: one big view with no buttons, made to be read from across a desk.
   It shows whoever is here now, else it plays back the last serious attacks. */
let awake = null;
async function stayOn() { // keep the phone from going to sleep
  if (tab.now !== 'screen' || document.hidden || awake && !awake.released || !navigator.wakeLock) return;
  awake = await navigator.wakeLock.request('screen').catch(() => null);
}
const sideways = matchMedia('(orientation: landscape)');
const isFull = () => !!document.fullscreenElement;
function Screen() {
  const since = () => { const t = lastEvent(), s = t && Math.max(0, now() - t) / 1000; return t ? s < 60 ? 'Seconds' : s < 3600 ? Math.floor(s / 60) + ' min' : s < 172800 ? Math.floor(s / 3600) + ' h' : Math.floor(s / 86400) + ' days' : ''; };
  const face = $('hero-face');
  onTick(face, () => { if (sideways.matches) { if (face.key) { face.key = null; fill(face); } return; } const s = star(), key = s && s.ip + crews.has(s.ip); if (!s || tab.now !== 'screen' || face.key === key) return; face.key = key; const el = Face(s.ip, 640, 900, { mode: 1 }), old = face.lastChild; face.append(el); if (old) setTimeout(() => old.remove(), 1200); });
  const when = s => ago(rerun.s ? rerun.s.started : s.started);
  const tag = live($('s-tag'), () => { const s = star(); return [db.offline, s && [s.replay, phaseOf(s), s.in, !!s.ended, s.red, s.replay ? when(s) : 0]]; }, () => {
    const s = star();
    if (db.offline) return h('b', { class: 'old' }, 'Laptop offline');
    if (!s) return h('b', { class: 'old' }, 'Waiting');
    return s.replay ? [h('b', { class: 'old' }, 'Replay'), h('span', null, 'Quiet now, from ' + when(s))] : [h('b', { class: 'now' }, 'Live'), h('span', null, s.red ? 'My own red team test' : s.ended ? 'They just left' : s.in ? 'Someone is inside' : 'Someone is at the door')];
  });
  const who = live($('s-who'), () => { const s = star(); return s && [s.ip, s.red, placeOf(s.ip), crews.has(s.ip)]; }, () => { const s = star();
    return s ? [h('strong', null, bare(s.ip)), h('p', null, [s.red ? 'My own test' : placeOf(s.ip), crews.has(s.ip) && crews.get(s.ip).name + ' crew'].filter(Boolean).join(', ') || 'Unknown place')] : [h('strong', null, 'The door is open'), h('p', null, 'Nobody has walked in yet')]; });
  const act = live($('s-act'), () => { const s = star(); return s && [s.id, s.logins.length, s.cmds.length, phaseOf(s)]; }, () => {
    const s = star(), p = s && phaseOf(s), v = s && s.verdict; if (!s) return null;
    if (v) {
      const lie = v.injection.length > 0 || isInj(s), up = believed(v);
      return $('s-final' + (rank(v.severity) > 2 || lie ? ' hot' : ''), h('span', null, lie ? 'It lied to the AI' : 'The verdict'), h('strong', null, cap(v.severity)), h('p', null, h('b', null, v.head + '. '), up ? 'The AI said ' + v.ai_severity + '. The code raised it.' : v.floor ? 'Raised by the code.' : !v.asked_ai ? 'A simple rule knew it.' : v.ai_severity ? 'The AI and the code agreed.' : ''),
        s.note && h('p', { class: 's-lie' }, '“', visible(s.note.text.slice(0, 150)), s.note.text.length > 150 ? '…' : '', '”'));
    }
    if (p !== 'open') return [h('p', { class: 's-line' }, device('ai_phone') === false && !s.replay ? 'Waiting for the AI phone' : 'The AI is reading what they did'), onTick(Comb(48, 0, 'think'), x => { const k = Math.min(48, Math.max(0, now() - (s.readAt || now())) / 1000 * (s.replay ? 10 : 2.4)); [...x.children].forEach((i, j) => i.classList.toggle('on', j < k)); })];
    const e = events(s).pop();
    return e ? [e.k === 'cmd' ? $('s-typed', raw(e.raw.slice(0, 220)), h('i')) : $('s-typed', raw(e.raw.slice(0, 80))), h('p', { class: 's-line' }, e.k === 'cmd' ? e.plain : e.k === 'ok' ? 'That password worked. They’re in' : 'Wrong password')] : h('p', { class: 's-line' }, 'Someone is knocking');
  });
  const steps = live($('s-steps'), () => { const s = star(); return s && [s.id, s.in, s.n_cmds, phaseOf(s)]; }, () => {
    const s = star(), p = s && phaseOf(s); if (!s) return null;
    const at = p === 'done' ? 3 : p !== 'open' ? 2 : s.n_cmds ? 1 : 0;
    return ['Gets in', 'Types', 'AI reads', 'Verdict'].map((t, i) => h('span', { class: i < at ? 'done' : i === at ? 'on' : null }, t));
  });
  const count = live($('s-count'), () => ins && [ins.today, db.offline, since()], () => ins && [[ins.today[0], ins.today[0] === 1 ? 'visit today' : 'visits today'], [ins.today[1], 'got in'], [since() || '0', since() ? 'since the last visit' : 'visits so far']].map(([n, t]) => $('', h('strong', null, typeof n === 'number' ? num(n) : n), h('span', null, t))));
  const parts4 = live($('s-parts'), () => ['honeypot', 'laptop', 'ai_phone'].map(n => db.offline ? n !== 'laptop' ? null : false : device(n)), () => [['honeypot', 'Cloud'], ['laptop', 'Laptop'], ['ai_phone', 'AI phone']].map(([n, t]) => { const up = db.offline ? n === 'laptop' ? false : null : device(n); return h('span', { class: up ? 'up' : up === false ? 'down' : null }, h('i'), t + (up ? '' : up === false ? ' offline' : ' unknown')); }));
  const move = $('s-over', $('s-top', h('div', { class: 's-brand' }, h('i', { class: 'orb' }), 'PromptTrap'), onTick(h('time'), x => setText(x, clock(now(), false)))), tag, $('s-low', who, steps, act, count, parts4));
  onTick(move, () => { const m = Math.floor(Date.now() / 60e3); if (move.m === m) return; move.m = m; move.style.setProperty('translate', (m % 5 * 2 - 4) + 'px ' + (Math.floor(m / 5) % 5 * 2 - 4) + 'px'); }); // a few pixels a minute, so nothing burns into the screen
  return [Fire('hero-fire', 'panel', { heat, seed: 2.1, pulse: () => kick }), face, h('i', { class: 's-shade' }), move];
}
VIEWS.screen = { name: 'Screen', make: Screen, alone: true };
addEventListener('click', () => { if (tab.now === 'screen' && !isFull()) document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {}); stayOn(); });
document.addEventListener('visibilitychange', stayOn);
async function report() { // tell the laptop this page is up, so it knows when to open it again
  if (tab.now !== 'screen' || document.hidden || db.offline || typeof up === 'undefined' || !up) return;
  stayOn();
  fetch('/screen', { method: 'POST', headers: { 'X-Screen': '1' }, body: JSON.stringify({ full: isFull() }) }).catch(() => {});
}
setTimeout(report, 4e3); setInterval(report, 8e3); document.addEventListener('fullscreenchange', report);

/* On the Machines tab: a real picture of that phone, taken over the cable */
function PhonePicture() {
  const img = h('img', { alt: 'What the screen phone shows right now' }), box = $('s-shot', img);
  let at = 0, busy = false; box.hidden = true;
  img.addEventListener('load', () => { busy = false; box.hidden = false; }); img.addEventListener('error', () => { busy = false; box.hidden = true; });
  return onTick(box, () => {
    const on = (db.dev.screen || {}).link === 'usb' && !db.offline; if (!on) box.hidden = true;
    if (!on || busy || tab.now !== 'machines' || document.hidden || Date.now() - at < 5e3) return;
    at = Date.now(); busy = true; img.src = '/screen.png?' + at;
  });
}
