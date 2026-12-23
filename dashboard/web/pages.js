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
/* ---------- System: four parts in a row, and what passes between them ---------- */
function parts() {
  const off = db.offline, un = ['Unknown', 'unk'], lost = 'Can’t tell without the laptop.', sum = db.sum, inLine = [...db.open.values()].filter(s => s.phase !== 'open').length;
  const said = (name, down) => off ? { state: un, bad: lost } : { true: { state: ['Online', 'up'] }, false: { state: ['Offline', 'down'], bad: down }, null: { state: un, bad: 'It hasn’t reported yet.' } }[device(name)];
  const pot = device('honeypot'), aiDev = db.dev.ai_phone, answer = sum && sum.answer;
  return [
    { id: 'pot', name: 'Cloud honeypot', does: 'Pretends to be a weak server and records what attackers type.', ...said('honeypot', 'No events arriving. Attacks right now would go unseen.'),
      facts: [['Connected now', off || !pot ? 'Unknown' : num([...db.open.values()].filter(s => s.phase === 'open').length)], ['Last event', sum && lastEvent() ? ago(lastEvent()) : 'None yet'], ['Sessions today', sum ? num(sum.today.sessions) : 'Unknown']], out: 'Logs' },
    { id: 'lap', name: 'Laptop', does: 'Runs the server, the rules and the defenses, and stores every session.', state: !off ? ['Online', 'up'] : db.why === 'database' ? ['Database down', 'down'] : ['Can’t reach it', 'down'],
      bad: off && (db.why === 'database' ? 'It answers, but can’t read its database.' : 'Not answering.') + ' Everything on screen is from the last sync.',
      facts: [['Server', off && db.why !== 'database' ? 'No answer' : 'Running'], ['Database', !off ? 'Healthy' : db.why === 'database' ? 'Can’t be read' : 'No answer'], ['Stored', sum ? num(sum.stored) + ' sessions' : 'Unknown']], out: 'Sessions' },
    { id: 'ai', name: 'AI phone', does: 'Runs the AI model that reads each session and suggests a verdict.', ...said('ai_phone', 'Not answering. New sessions wait in line until it’s back.'),
      facts: [['Model', (aiDev && aiDev.model) || NOREC], ['Last answer', answer ? answer.seconds + ' s, ' + ago(answer.at) : NOREC], ['In line', off ? 'Unknown' : num(inLine < 40 ? inLine : Math.max(inLine, sum.waiting))], ['Battery', NOREC], ['Temperature', NOREC]], out: 'Verdicts' },
    { id: 'scr', name: 'Screen phone', does: 'Always on. Shows this dashboard and does nothing else.', state: app.phone ? ['Online', 'up'] : un, bad: !app.phone && 'It doesn’t report to the laptop yet.',
      facts: [['Showing', !app.phone ? 'Unknown' : off ? 'Last sync' : 'Live'], ['Battery', NOREC]] }];
}
function health() { // the one summary used by the menu, the phone header and the System page
  const all = parts().filter(p => p.id !== 'scr' || app.phone), bad = all.filter(p => p.state[1] === 'down'), un = all.filter(p => p.state[1] === 'unk'), name = p => p.name.replace(/^Cloud h/, 'h');
  if (db.offline) return { ok: false, short: 'Laptop offline', long: noLink() };
  if (bad.length) return { ok: false, short: cap(name(bad[0])) + ' offline', long: 'The ' + name(bad[0]) + ' is offline' };
  if (un.length) return { ok: false, short: cap(name(un[0])) + ' unknown', long: 'No word from the ' + name(un[0]) + ' yet' };
  return { ok: true, short: 'All online', long: app.phone ? 'All four parts are online' : 'The honeypot, laptop and AI phone are online' };
}
