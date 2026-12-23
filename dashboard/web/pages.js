'use strict';
/* Parts the posters share: injection stories, the replay player and the machines' status. */
const believed = v => !!v.ai_severity && rank(v.ai_severity) < rank(v.severity);
const storyOf = s => !s.verdict.injection.length ? 'missed' : s.verdict.layer === 'ai' ? 'held' : 'caught';
const storyName = s => ({ caught: 'Caught by the detector', held: 'The AI wasn’t fooled', missed: s.verdict.layer === 'floor' ? 'Missed, then saved by the floor' : 'Missed by the detector' })[storyOf(s)];
const injList = () => [...db.inj].sort((a, b) => b.started - a.started).filter((x, i, all) => all.findIndex(y => storyOf(y) === storyOf(x)) === i).sort((a, b) => a.red - b.red); // the newest of each kind, real ones first
/* ---------- Replay at the original speed ---------- */
function Replay(s) {
  const secs = t => Math.max(0, (t - s.started) / 1000), events = [{ t: 0, kind: 'connect' }, ...s.logins.map(([t, u, p, ok]) => ({ t, kind: ok ? 'ok' : 'fail', raw: u + ' / ' + p })),
    ...s.cmds.map(([t, c, plain, more]) => ({ t, kind: 'cmd', raw: c, plain, more }))].sort((a, b) => a.t - b.t);
  if (s.ended) events.push({ t: Math.max(secs(s.ended), events[events.length - 1].t), kind: 'end' });
  const total = events[events.length - 1].t + 1.5, st = { t: 0, on: true, speed: 1, skip: false, shown: -1 };
  const lines = h('ol', { class: 'term' }), time = h('span', { class: 'rtime' }), plain = h('p', { class: 'rnow', 'aria-live': 'polite' });
  const range = h('input', { type: 'range', min: 0, max: total, step: .1, 'aria-label': 'Position in the session', oninput: e => { st.t = +e.target.value; draw(); } });
  const playBtn = h('button', { class: 'btn play', onclick: () => { if (st.t >= total) st.t = 0; st.on = !st.on; label(); } });
  const label = () => { playBtn.replaceChildren(icon(st.on ? 'pause' : 'play'), st.on ? 'Pause' : 'Play'); };
  const SPEEDS = [1, 2, 4], speeds = SPEEDS.map(x => h('button', { class: 'btn', 'aria-pressed': String(x === 1), onclick: () => { st.speed = x; speeds.forEach((b, i) => b.setAttribute('aria-pressed', String(SPEEDS[i] === x))); } }, x === 1 ? 'Original speed' : x + '×'));
  const skip = h('button', { class: 'btn', 'aria-pressed': 'false', onclick: () => { st.skip = !st.skip; skip.setAttribute('aria-pressed', String(st.skip)); } }, 'Skip pauses');
  const SAY = { connect: 'Connected with ', fail: 'Login failed ', ok: 'Logged in ', end: 'Disconnected' };
  const NOW = { connect: 'Connected to the honeypot', fail: 'Guessed a password and got it wrong', ok: 'Guessed the password and got in', end: 'Left' };
  function draw() {
    const upto = events.filter(e => e.t <= st.t);
    if (upto.length !== st.shown) {
      st.shown = upto.length;
      fill(lines, upto.map((e, i) => {
        const gap = i ? e.t - events[i - 1].t : 0;
        return [gap >= 2 && h('li', { class: 'gap' }, (gap < 60 ? gap.toFixed(1) + ' s' : took(gap)) + ' pause'),
          h('li', { class: 'l-' + e.kind }, h('time', null, mmss(e.t)), h('span', null, e.kind === 'cmd' ? raw(e.raw, e.more) : [SAY[e.kind], e.kind === 'connect' ? raw(s.client || 'an unknown client') : e.raw != null && raw(e.raw)]))];
      }));
      lines.scrollTop = lines.scrollHeight;
      const e = upto[upto.length - 1];
      plain.textContent = e ? e.plain || NOW[e.kind] : '';
    }
    range.value = st.t; range.style.setProperty('--p', st.t / total); time.textContent = mmss(st.t) + ' / ' + mmss(total);
  }
  const el = h('section', { class: 'replay', 'aria-label': 'Session replay' }, h('div', { class: 'rscreen' }, plain, lines),
    h('div', { class: 'rbar' }, h('div', { class: 'rtrack' }, h('div', { class: 'ticks' }, events.map(e => h('i', { class: 't-' + e.kind, vars: { '--x': e.t / total } }))), range), time, h('div', { class: 'rbtns' }, playBtn, speeds, skip)));
  let last = performance.now();
  const timer = setInterval(() => {
    if (!el.isConnected && st.seen) return clearInterval(timer);
    st.seen = el.isConnected || st.seen;
    const n = performance.now(), dt = Math.min(1, (n - last) / 1000); last = n;
    if (!st.on) return;
    st.t += dt * st.speed;
    if (st.skip) { const nx = events.find(e => e.t > st.t); if (nx && nx.t - st.t > .7) st.t = nx.t - .7; }
    if (st.t >= total) { st.t = total; st.on = false; label(); }
    draw();
  }, 100);
  label(); draw();
  return el;
}
const attackers = () => db.sum ? db.sum.attackers : [];
/* ---------- The four machines ---------- */
const reading = name => { const d = db.dev[name]; return d && device(name) ? d : {}; };
const deg = t => t == null ? null : t.toFixed(1) + ' °C', pct = n => n == null ? null : Math.round(n) + '%';
const gigs = d => d.mem == null ? null : d.mem + ' of ' + d.mem_total + ' GB';
const upFor = s => s == null ? null : s < 7200 ? Math.round(s / 60) + ' min' : s < 172800 ? Math.round(s / 3600) + ' h' : Math.floor(s / 86400) + ' days';
const fileSize = b => b < 1e9 ? Math.max(1, Math.round(b / 1e6)) + ' MB' : (b / 1e9).toFixed(1) + ' GB';
const charge = d => d.battery == null ? null : pct(d.battery) + (d.charging ? ', charging' : '');
function lastRun() { // how fast the AI's newest answer was written
  const v = [...db.views.values()].map(s => s.verdict).filter(v => v && v.speed).sort((a, b) => b.at - a.at)[0];
  return v || {};
}
function parts() {
  const off = db.offline, un = ['Unknown', 'unk'], lost = 'Can’t tell without the laptop.', sum = db.sum, inLine = [...db.open.values()].filter(s => s.phase !== 'open').length;
  const said = (name, down) => off ? { state: un, bad: lost } : { true: { state: ['Online', 'up'] }, false: { state: ['Offline', 'down'], bad: down }, null: { state: un, bad: 'It hasn’t reported yet.' } }[device(name)];
  const pot = device('honeypot'), answer = sum && sum.answer, p = reading('honeypot'), l = reading('laptop'), a = reading('ai_phone'), c = reading('screen'), run = lastRun();
  const rows = list => list.filter(f => f[1] != null && f[1] !== '');
  return [
    { id: 'pot', name: 'Cloud honeypot', tag: 'AWS', what: 't4g.small server in Ohio', does: 'A fake server in the cloud, made to be attacked.', ...said('honeypot', 'No events arriving. Attacks right now would go unseen.'), d: p,
      facts: rows([['Inside now', off || !pot ? 'Unknown' : num([...db.open.values()].filter(s => s.phase === 'open').length)], ['Last event', sum && lastEvent() ? ago(lastEvent()) : 'None yet'], ['Open door', 'Port 22'], ['Commands caught today', ins && num(ins.typed_today)], ['Processor', pct(p.cpu) && pct(p.cpu) + (p.cores ? ' of ' + p.cores + ' cores' : '')], ['Memory', gigs(p)], ['Disk used', pct(p.disk)], ['Running for', upFor(p.up)]]) },
    { id: 'lap', name: 'Laptop', what: l.name || 'Runs the rules and stores everything', does: 'Runs the rules and the defenses, and stores every session.', state: !off ? ['Online', 'up'] : db.why === 'database' ? ['Database down', 'down'] : ['Can’t reach it', 'down'], d: l,
      bad: off && (db.why === 'database' ? 'It answers, but can’t read its database.' : 'Not answering.') + ' Everything on screen is from the last sync.',
      facts: rows([['Sessions stored', sum ? num(sum.stored) : 'Unknown'], ['Events stored', ins && num(ins.events) + ', ' + fileSize(ins.db_size)], ['Processor', pct(l.cpu) && pct(l.cpu) + ' of ' + l.cores + ' cores'], ['Memory', gigs(l)], ['Temperature', deg(l.temp)], ['Battery', charge(l)], ['Disk used', pct(l.disk)], ['Running for', upFor(l.up)]]) },
    { id: 'ai', name: 'AI phone', what: (a.name || 'Samsung Galaxy S20 FE') + (a.android ? ', Android ' + a.android : ''), does: 'Reads break-ins with a model running on the phone itself.', ...said('ai_phone', 'Not answering. New sessions wait in line until it’s back.'), d: a,
      facts: rows([['Model', a.model], ['Last answer', answer ? answer.seconds + ' s, ' + ago(answer.at) : null], ['Speed', run.speed && run.speed + ' tokens a second'], ['Written today', ins && ins.ai_today[0] ? num(ins.ai_today[1]) + ' tokens, ' + num(ins.ai_today[0]) + (ins.ai_today[0] === 1 ? ' answer' : ' answers') : null], ['Waiting in line', off ? 'Unknown' : num(inLine < 40 ? inLine : Math.max(inLine, sum.waiting))], ['Battery', charge(a)], ['Temperature', deg(a.temp)], ['Memory', gigs(a)]]) },
    { id: 'scr', name: 'Screen phone', what: 'Samsung Galaxy S20 FE', does: 'Always on. Shows you this.', state: app.phone || device('screen') ? ['Online', 'up'] : un, bad: !app.phone && !device('screen') && 'Open this page on the phone and it reports here.', d: c,
      facts: rows([['Showing', app.phone || device('screen') ? off ? 'The last sync' : 'Live' : null], ['Battery', charge(c)]]) }];
}
function health() { // the one summary used by the menu, the phone header and the System page
  const all = parts().filter(p => p.id !== 'scr' || app.phone), bad = all.filter(p => p.state[1] === 'down'), un = all.filter(p => p.state[1] === 'unk'), name = p => p.name.replace(/^Cloud h/, 'h');
  if (db.offline) return { ok: false, short: 'Laptop offline', long: noLink() };
  if (bad.length) return { ok: false, short: cap(name(bad[0])) + ' offline', long: 'The ' + name(bad[0]) + ' is offline' };
  if (un.length) return { ok: false, short: cap(name(un[0])) + ' unknown', long: 'No word from the ' + name(un[0]) + ' yet' };
  return { ok: true, short: 'All online', long: app.phone ? 'All four parts are online' : 'The honeypot, laptop and AI phone are online' };
}
