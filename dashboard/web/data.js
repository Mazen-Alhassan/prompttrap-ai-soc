'use strict';
/* What the page knows. It starts from /api/state, then live events keep it current.
   All times are the laptop's clock in milliseconds. Offline, time stops at the last sync, so nothing can look newer. */
const db = { ready: false, offline: false, forced: false, why: 'laptop', skew: 0, lastSync: 0, lastId: 0, demo: false,
  sum: null, dev: {}, open: new Map(), views: new Map(), feed: [], inside: new Set(), inj: [], focus: null, until: 0, news: 0 };
const OFFLINE_AFTER = 60e3; // nothing heard for this long. The server says something every 10 s
const DROPPED_AFTER = 8e3; // the connection is known to be gone, so don't wait the whole minute
const STALE = 75e3; // devices report every 30 s

const serverNow = () => Date.now() + db.skew;
const now = () => db.offline ? db.lastSync : serverNow();
const ago = t => {
  const s = Math.max(0, (serverNow() - t) / 1000);
  return s < 5 ? 'just now' : s < 60 ? Math.floor(s) + ' s ago' : s < 7200 ? Math.floor(s / 60) + ' min ago' : s < 172800 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + ' days ago';
};

/* ---------- Connection ---------- */
let source = null, droppedAt = 0, retry = 0, loading = false;
const heard = () => { db.lastSync = serverNow(); droppedAt = 0; };
async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15e3) });
  if (!r.ok) throw Object.assign(new Error('answer ' + r.status), { status: r.status });
  return r.json();
}
async function connect() { // always starts from the whole state, so a long gap leaves nothing out
  if (loading || db.forced) return;
  loading = true; retry = Date.now() + 3e3;
  if (source) source.close();
  source = null;
  try {
    const s = await getJSON('/api/state');
    if (db.forced) return;
    load(s); listen(s.last_id);
  } catch (e) {
    db.why = e.status === 503 ? 'database' : 'laptop';
    droppedAt = droppedAt || Date.now();
    if (!db.ready) db.offline = true;
  } finally { loading = false; }
}
function listen(after) {
  const es = source = new EventSource('/api/events?after=' + after), on = (name, f) => es.addEventListener(name, e => { if (es === source) { heard(); f(JSON.parse(e.data)); } });
  on('hello', sync); on('beat', sync);
  on('event', e => { if (e.id > db.lastId) { db.lastId = e.id; apply(e); } });
  on('summary', s => { db.sum = s; Object.assign(db.places, s.places); hearScreen(s); db.news++; });
  on('reload', connect);
  // A short drop reconnects by itself and picks up after the last event it saw
  es.onerror = () => { if (es !== source) return; droppedAt = droppedAt || Date.now(); if (es.readyState === 2) source = null; };
}
const sync = x => { db.skew = x.now - Date.now(); };
function watchLink() { // called on every tick
  if (!db.ready && !db.offline) return;
  const lost = db.forced || (droppedAt && Date.now() - droppedAt > DROPPED_AFTER) || serverNow() - db.lastSync > OFFLINE_AFTER;
  if (lost && !db.offline) { db.offline = true; if (source) { source.close(); source = null; } }
  if (!source && !db.forced && Date.now() > retry) connect();
}
function cutLink(off) { // demo button: pretend the laptop is gone
  db.forced = off; db.why = 'laptop';
  if (off) { if (source) source.close(); source = null; } else retry = 0;
}
function load(s) {
  sync(s);
  Object.assign(db, { ready: true, offline: false, why: 'laptop', lastId: s.last_id, demo: s.demo, places: { ...s.summary.places }, sum: s.summary, dev: s.devices, feed: [], inside: new Set(),
    open: new Map(s.open.map(x => [x.id, { ...x, readAt: x.read_at }])), views: new Map(), inj: s.injections, focus: null });
  s.injections.forEach(keep); s.open.forEach(x => { if (x.loc) db.places[x.ip] = x.loc; });
  s.events.forEach(e => toFeed(e)); hearScreen(s.summary);
  heard(); db.news++;
}

/* ---------- Sessions ---------- */
const isInj = s => !!(s && s.note && s.verdict);
const keep = s => { if (s.loc) db.places[s.ip] = s.loc; db.views.delete(s.id); db.views.set(s.id, s); if (db.views.size > 200) db.views.delete(db.views.keys().next().value); };
const asked = new Set();
function view(id) { // one finished session, fetched when it's first opened. null while it's on its way
  const s = db.open.get(id) || db.views.get(id);
  if (s) return s;
  if (!asked.has(id) && !db.offline) {
    asked.add(id);
    getJSON('/api/session/' + encodeURIComponent(id)).then(keep, () => keep({ id, missing: true })).finally(() => { asked.delete(id); db.news++; });
  }
  return null;
}
const blank = e => ({ id: e.sid, ip: e.ip, red: e.red, client: e.telnet ? 'Telnet' : '', started: e.at, ended: null, in: false, logins: [], wrong: 0, cmds: [], n_cmds: 0, note: null, verdict: null, phase: 'open', readAt: null });

const hearScreen = s => { if (s.screen && s.screen.link) db.dev.screen = { ...s.screen, online: s.screen.link === 'usb', past: [] }; };
function apply(e) { // one live event
  if (e.type === 'device_status') { const was = db.dev[e.device]; db.dev[e.device] = { ...e, past: [...(was ? was.past : []), [e.cpu ?? null, e.temp ?? null]].slice(-40) }; return; }
  if (e.loc) db.places[e.ip] = e.loc;
  let s = db.open.get(e.sid);
  if (!s && ['session_started', 'login_tried', 'command_typed'].includes(e.type) && !db.views.has(e.sid)) db.open.set(e.sid, s = blank(e));
  const t = s && Math.max(0, (e.at - s.started) / 1000);
  if (e.type === 'login_tried' && s) { s.logins.push([t, e.user, e.password, e.worked]); s.in = s.in || e.worked; s.wrong += !e.worked; }
  if (e.type === 'command_typed' && s) { s.cmds.push([t, e.text, e.plain, 0]); s.n_cmds++; }
  if (e.type === 'session_ended' && s) { s.ended = e.at; s.phase = 'queued'; }
  if (e.type === 'analyzing' && s) { s.phase = e.state === 'reading' ? 'analyzing' : 'queued'; s.readAt = e.at; }
  if (e.type === 'verdict' && e.session) {
    const v = e.session;
    db.open.delete(v.id); keep(v);
    Object.assign(e, { red: v.red, sev: v.verdict && v.verdict.severity, inj: isInj(v), in: v.in, ended: v.ended });
    if (isInj(v)) db.inj = [v, ...db.inj.filter(x => x.id !== v.id)].slice(0, 12);
    finished(v);
  }
  if (e.type === 'alert' && db.views.has(e.sid) && serverNow() - e.at < 120e3 && !isOld(db.views.get(e.sid))) onAlert(db.views.get(e.sid));
  toFeed(e);
}
let onAlert = () => {}; // set by app.js

/* ---------- The one session on the main card ---------- */
const phaseOf = s => s.verdict ? 'done' : s.phase;
const isOld = s => !!s.ended && now() - s.ended > 6e5; // it ended while the laptop was asleep, so it's not live anymore
const backlog = () => db.offline ? 0 : [...db.open.values()].filter(isOld).length;
const worth = s => isOld(s) ? 0 : s.in ? (s.phase === 'open' ? 3 : 2) : floodRow() && floodRow().ip === s.ip ? 0 : s.phase === 'open' ? 1 : 0;
function finished(v) {
  if (isOld(v)) return;
  const serious = rank(v.verdict && v.verdict.severity) > 2, mine = db.focus && db.focus.id === v.id;
  if (serious || mine || (v.in && !db.focus)) { db.focus = v; db.until = serverNow() + (isInj(v) ? 28e3 : serious ? 15e3 : v.in ? 9e3 : 6e3); }
}
function refocus() { // called on every tick
  if (db.offline) return;
  const f = db.focus;
  if (f && phaseOf(f) === 'done' ? now() > db.until : f && !db.open.has(f.id)) db.focus = null;
  if (db.focus && (phaseOf(db.focus) === 'done' || worth(db.focus) > 1)) return;
  const best = [...db.open.values()].reduce((a, b) => worth(b) > (a ? worth(a) : 0) ? b : a, null);
  if (best && (!db.focus || worth(best) > worth(db.focus))) db.focus = best;
  else if (db.focus && !worth(db.focus)) db.focus = null;
}

/* ---------- Live feed: repeated events from one IP share a row with a count ---------- */
let rowKey = 0;
const FEED_MAX = 80, SAME = 60e3;
function toFeed(e) {
  const add = x => { db.feed.unshift({ n: 1, first: e.at, at: e.at, key: ++rowKey, sid: e.sid, ip: e.ip, red: e.red, ...x }); db.feed.length = Math.min(db.feed.length, FEED_MAX); };
  const same = kind => db.feed.find(x => x.kind === kind && x.ip === e.ip && Math.abs(e.at - x.at) < SAME);
  if (e.type === 'session_started') {
    const r = same('connect');
    if (r) { r.n++; r.at = Math.max(r.at, e.at); r.sids.add(e.sid); } else add({ kind: 'connect', telnet: e.telnet, sids: new Set([e.sid]) });
  }
  if (e.type === 'login_tried') {
    const c = db.feed.find(x => x.kind === 'connect' && x.sids.has(e.sid)); // the login says more than "Connected"
    if (c) { c.sids.delete(e.sid); if (--c.n < 1) db.feed.splice(db.feed.indexOf(c), 1); }
    const text = e.user + ' / ' + e.password, r = !e.worked && same('fail');
    if (e.worked) { db.inside.add(e.sid); add({ kind: 'ok', raw: text }); }
    else if (r) {
      r.n++; r.at = Math.max(r.at, e.at); r.raw = text; r.sid = e.sid;
      if (r.tries.has(text) || r.tries.size < 500) r.tries.set(text, (r.tries.get(text) || 0) + 1);
    } else add({ kind: 'fail', raw: text, tries: new Map([[text, 1]]) });
  }
  if (e.type === 'command_typed') add({ kind: 'cmd', raw: e.text });
  if (e.type === 'session_ended' && db.inside.has(e.sid)) add({ kind: 'end' });
  // A guesser's routine verdict would only repeat the row above it
  if (e.type === 'verdict' && (e.in || e.inj || rank(e.sev) > 1)) add({ kind: 'verdict', sev: e.sev, inj: e.inj, late: e.ended && e.at - e.ended > 6e5 ? e.ended : 0 });
}
const isFlood = r => r.kind === 'fail' && r.n >= 10 && r.n / Math.max(1, (r.at - r.first) / 1000) > .2;
const busy = r => isFlood(r) && !db.offline && now() - r.at < 5e3 ? 1 : 0; // a flood in progress stays on top
const feedNow = () => [...db.feed].sort((a, b) => busy(b) - busy(a) || b.at - a.at || b.key - a.key);
const floodRow = () => db.feed.find(r => isFlood(r) && now() - r.at < 10e3);

/* ---------- Devices ---------- */
function device(name) { // true, false, or null when it has never reported
  const d = db.dev[name];
  return d ? d.online && now() - d.at < STALE : null;
}

/* ---------- One status ----------
   describe() turns a session into words. status() says what is happening overall.
   The live card, the top bar, the dimmed screen and the phone header all read from here, so they can't disagree. */
function describe(s) {
  const o = { s, red: s.red, ip: s.ip, place: s.place || '' }, v = s.verdict, last = s.cmds[s.cmds.length - 1];
  if (v) return { ...o, k: 'done', sev: v.severity, none: !v.severity, pill: cap(v.severity), word: () => v.severity ? cap(v.severity) : 'None', title: v.head, short: v.head, sub: whoDecided(v) };
  const secs = () => Math.max(0, now() - s.started) / 1000;
  if (s.phase === 'open') return { ...o, k: 'open', pill: 'Live now', word: () => mmss(secs()), label: 'connected for', title: s.in ? 'Someone is logged in and typing' : 'Someone is trying to get in',
    sub: 'Commands show up here within seconds.', short: last ? last[2] : s.in ? 'Logged in' : 'Trying to get in' };
  if (device('ai_phone') === false && s.in) return { ...o, k: 'stuck', pill: 'Waiting', word: () => 'Wait', title: 'Waiting for the AI phone',
    sub: 'It is offline. Rules and signatures still work, but this session needs the AI.', short: 'Waiting for the AI phone' };
  if (s.phase === 'queued') return { ...o, k: 'queued', pill: 'In line', word: () => 'Next', title: 'In line for a verdict', sub: 'Sessions are checked one at a time.', short: 'In line for a verdict' };
  const think = () => Math.max(0, now() - (s.readAt || now())) / 1000;
  return { ...o, k: 'analyzing', pill: 'Analyzing', word: () => Math.floor(think()) + ' s', title: 'Analyzing', sub: 'The AI is reading what they did. This takes about 20 seconds.',
    short: 'The AI is reading this session', p: () => Math.min(1, think() / 20) };
}
function whoDecided(v) {
  if (!v.severity) return 'The AI’s answer could not be read. That does not mean it was safe.';
  if (!v.layer) return 'Which layer decided was not recorded.';
  return 'Decided by the ' + LAYER[v.layer] + (v.layer !== 'ai' && v.ai_severity ? '. The AI said ' + v.ai_severity + '.' : '.');
}
function status() {
  const f = db.focus, pot = device('honeypot'), fl = floodRow();
  if (!db.ready) return { k: 'lost', pill: 'Starting', word: () => '…', title: db.offline ? noLink() : 'Connecting', short: 'Connecting', sub: 'Nothing has loaded yet.' };
  if (db.offline) {
    if (f && f.verdict) return describe(f);
    return f ? { ...describe(f), k: 'lost', word: () => '?', label: null, p: null, title: f.phase === 'open' ? 'Was connected when we lost contact' : 'Was waiting for a verdict when we lost contact', sub: 'This is the last thing we know.' }
      : { k: 'lost', word: () => '?', title: 'Nobody was connected', sub: 'That was at the last sync. We can’t see what is happening now.' };
  }
  if (pot === false) return { k: 'lost', pill: 'No signal', word: () => '?', title: 'The honeypot stopped answering', short: 'The honeypot stopped answering', sub: 'This is not a quiet spell. Attacks could be happening unseen.' };
  if (f) return { ...describe(f), more: others(f).length };
  if (fl) return { k: 'flood', ip: fl.ip, place: '', pill: 'Flood', word: () => num(fl.n), label: 'password guesses', title: 'One IP is guessing nonstop', sub: gotIn(fl) ? 'One guess has worked.' : 'No login has worked yet, so nobody is inside.', short: 'One IP is guessing passwords nonstop' };
  if (pot === null) return { k: 'lost', pill: 'No signal', word: () => '?', title: 'No word from the honeypot yet', short: 'No word from the honeypot yet', sub: 'It may be off, or the live pipeline isn’t running.' };
  return { k: 'quiet', pill: 'Quiet', word: () => 'Quiet', title: 'Nobody is connected', short: backlog() ? 'Catching up on ' + plural(backlog(), 'visit') : 'Nobody is connected', live: () => 'The honeypot is on and listening.' + (db.sum.last_event ? ' Last visitor ' + ago(lastEvent()) + '.' : '') };
}
const noLink = () => db.why === 'database' ? 'The laptop answers, but its database doesn’t' : 'Can’t reach the laptop';
const others = f => [...db.open.values()].filter(s => s.in && s !== f);
const gotIn = r => db.feed.some(x => x.kind === 'ok' && x.ip === r.ip && x.at >= r.first);
const lastEvent = () => Math.max(db.sum.last_event || 0, db.feed.length ? Math.max(...db.feed.filter(r => r.kind !== 'verdict').map(r => r.at), 0) : 0);
