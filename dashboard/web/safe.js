'use strict';
/* Safe page building, words and small drawings.
   Every string reaches the page through createTextNode, so attacker text can never become HTML.
   The server's Content-Security-Policy also blocks string-to-HTML calls and all outside requests. */
const SVGNS = 'http://www.w3.org/2000/svg';
const SVGTAGS = new Set(['svg', 'path', 'circle', 'rect', 'line', 'g']);
function h(tag, props, ...kids) {
  const el = SVGTAGS.has(tag) ? document.createElementNS(SVGNS, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'vars') for (const [n, x] of Object.entries(v)) el.style.setProperty(n, x);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
const fill = (el, ...kids) => el.replaceChildren(...h('div', null, kids).childNodes);
const setText = (el, t) => { if (el.textContent !== String(t)) el.textContent = t; };

// Show control, invisible and direction-flipping characters as visible codes
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ud800-\udfff\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;
const visible = s => String(s).replace(HIDDEN, c => '\\u' + c.codePointAt(0).toString(16).padStart(4, '0'));
const raw = (s, more = 0) => [h('code', { class: 'raw' }, visible(s)), more > 0 && h('small', { class: 'cutoff' }, 'and ' + num(more) + ' more characters')];

const ICONS = {
  live: 'M3 12h4l3-8 4 16 3-8h4',
  alert: 'M12 3l10 18H2zM12 10v5M12 18v.5',
  inject: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5',
  replay: 'M4 5v5h5M4.5 10A8 8 0 1 1 4 14',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  chart: 'M4 20V10M10 20V4M16 20v-7M21 20H3',
  phone: 'M7 2h10v20H7zM11 18.5h2',
  laptop: 'M5 5h14v10H5zM2 19h20',
  play: 'M7 4l13 8-13 8z',
  pause: 'M8 4v16M16 4v16',
  close: 'M5 5l14 14M19 5L5 19',
  check: 'M4 12.5l5.5 5.5L20 6.5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  arrow: 'M4 12h16M13 5l7 7-7 7',
  back: 'M20 12H4M11 5l-7 7 7 7',
  down: 'M6 9l6 6 6-6',
  server: 'M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.6 4.2 4.2 0 0 1 17.5 18zM9 13h.01M12 13h3',
  laptop2: 'M5 5h14v10H5z',
  flask: 'M9 3h6M10 3v6L5 18.5A1.7 1.7 0 0 0 6.5 21h11a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M5 5l1.7 1.7M17.3 17.3L19 19M5 19l1.7-1.7M17.3 6.7L19 5',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z',
  off: 'M3 3l18 18M8.5 15.5a5 5 0 0 1 7 0M5 12a10 10 0 0 1 4-2.4M15 9.6a10 10 0 0 1 4 2.4M12 19h.01'
};
const icon = n => h('svg', { class: 'ico', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: ICONS[n] }));

/* ---------- Words ---------- */
const SEV = ['info', 'low', 'medium', 'high', 'critical'];
const rank = s => SEV.indexOf(s); // -1 for no verdict
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : 'No verdict';
const sevClass = s => 's-' + (s || 'none');
const TECH = {
  T1016: 'Network configuration discovery', T1018: 'Remote system discovery', T1021: 'Remote services', 'T1021.004': 'SSH', T1027: 'Obfuscated files',
  T1033: 'User discovery', T1046: 'Network service discovery', T1049: 'Network connection discovery', T1053: 'Scheduled task', 'T1053.003': 'Cron',
  T1057: 'Process discovery', T1059: 'Command and scripting', 'T1059.004': 'Unix shell', 'T1059.006': 'Python', T1070: 'Indicator removal',
  'T1070.003': 'Clear command history', 'T1070.004': 'File deletion', T1071: 'Application layer protocol', T1078: 'Valid accounts', T1082: 'System information discovery',
  T1083: 'File discovery', T1087: 'Account discovery', T1098: 'Account manipulation', 'T1098.004': 'SSH authorized keys', T1105: 'Ingress tool transfer',
  T1110: 'Brute force', 'T1110.001': 'Password guessing', T1136: 'Create account', T1140: 'Decode hidden files', T1190: 'Exploit public application',
  T1204: 'User execution', T1222: 'Permission change', T1486: 'Data encrypted for impact', T1489: 'Service stop', T1496: 'Resource hijacking', T1497: 'Sandbox evasion',
  T1518: 'Software discovery', T1543: 'System service', T1552: 'Unsecured credentials', 'T1552.004': 'Private keys', T1555: 'Password stores',
  T1562: 'Impair defenses', T1003: 'Credential dumping', 'T1003.008': 'Password file dumping', T1595: 'Active scanning', T1005: 'Data from local system' };
const WHY = { 'prompt injection attempt': 'Giving orders to the AI is an attack in itself', 'ran a dropped file': 'It ran a file it had brought along',
  'payload transfer or execution': 'It brought in a program', 'credential or session hunting': 'It went after keys or passwords',
  'local execution': 'It made a file ready to run', 'system discovery': 'It explored the system', intent: 'The AI named the attack, then scored it too low' };
const LAYER = { rules: 'rules', signature: 'signature', ai: 'AI model', floor: 'severity floor', detector: 'injection detector' };
const NOREC = 'Not recorded';

const pad = n => String(n).padStart(2, '0');
const clock = (t, sec = true) => { const d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + (sec ? ':' + pad(d.getSeconds()) : ''); };
const mmss = s => Math.floor(s / 60) + ':' + pad(Math.floor(s % 60));
const num = n => n.toLocaleString('en-US');
const took = s => s < 60 ? Math.round(s) + ' s' : s < 7200 ? Math.round(s / 60) + ' min' : Math.round(s / 3600) + ' h';
const GAP = 60; // seconds of nothing before a timeline says so
const later = s => {
  const [n, u] = s < 7200 ? [Math.round(s / 60), 'minute'] : s < 172800 ? [Math.round(s / 3600), 'hour'] : [Math.round(s / 86400), 'day'];
  return n + ' ' + u + (n === 1 ? '' : 's') + ' later';
};

// Five bars, so severity never depends on color alone
const glyph = sev => h('svg', { class: 'glyph', viewBox: '0 0 23 16', 'aria-hidden': 'true' },
  SEV.map((_, i) => h('rect', { x: i * 4.75, y: 12 - i * 3, width: 3.5, height: 4 + i * 3, rx: .6, class: i <= rank(sev) ? 'on' : 'no' })));
