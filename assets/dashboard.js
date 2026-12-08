import { API_BASE } from './config.js';
import { deriveAuthToken, unwrapPrivateKey, open } from './crypto-core.mjs';

// Everything sensitive lives in these two variables and nowhere else: no
// localStorage, no sessionStorage, no cookies. Reload or lock = gone.
let token = null;
let privateKey = null;
let data = null;
const names = new Map(); // code -> {name, email}

const $ = (id) => document.getElementById(id);
const SVGNS = 'http://www.w3.org/2000/svg';

const CATEGORY = {
  just_exercise: 'Just exercising',
  rehab_outpatient: 'In cardiac rehab',
  rehab_maintenance: 'Finished rehab',
};
const AGE = { under_40: 'Under 40', '40_49': '40–49', '50_59': '50–59', '60_69': '60–69', '70_plus': '70+' };

// ---------- DOM helpers (textContent only: every value here is data) ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) n.append(k instanceof Node ? k : String(k));
  return n;
}
function svg(tag, attrs = {}) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}
const fmt = (v, d = 1) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(d));
const signed = (v, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(d)}`);
const fmtDate = (s) => (s ? new Date(`${s.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—');
const median = (xs) => {
  const v = xs.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

// ---------- API ----------
async function api(method, path, payload) {
  const headers = { Authorization: `Bearer ${token}` };
  if (payload !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(API_BASE + path, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
  if (res.status === 401) { lock('Signed out. Please unlock again.'); throw new Error('unauthorized'); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

// ---------- sign in / lock ----------
$('loginform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('loginerr');
  err.classList.add('hidden');
  const pass = $('pass').value;
  const btn = $('loginbtn');
  btn.disabled = true;
  btn.textContent = 'Unlocking…';
  try {
    token = await deriveAuthToken(pass);
    const res = await fetch(`${API_BASE}/v1/admin/login`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 429) throw new Error('Too many attempts. Wait 15 minutes and try again.');
    if (!res.ok) throw new Error('That passphrase is not right.');
    const body = await res.json();
    if (!body.wrapped_private_key) throw new Error('The server has no decryption key configured.');
    privateKey = await unwrapPrivateKey(pass, body.wrapped_private_key);
    $('pass').value = '';
    $('login').classList.add('hidden');
    for (const id of ['app', 'lock', 'refresh']) $(id).classList.remove('hidden');
    armIdle();
    await load();
  } catch (ex) {
    token = null;
    privateKey = null;
    err.textContent = ex.message || 'Could not sign in.';
    err.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unlock';
  }
});

function lock(msg) {
  token = null;
  privateKey = null;
  data = null;
  names.clear();
  for (const id of ['tiles', 'c-weekly', 'c-sessions', 'c-exercise', 't-exercise', 't-category', 't-people', 't-audit', 'detail']) $(id).replaceChildren();
  for (const id of ['app', 'lock', 'refresh', 'detail']) $(id).classList.add('hidden');
  $('login').classList.remove('hidden');
  if (msg) { $('loginerr').textContent = msg; $('loginerr').classList.remove('hidden'); }
}
$('lock').addEventListener('click', () => lock());
$('refresh').addEventListener('click', () => load());

let idleTimer;
function armIdle() {
  clearTimeout(idleTimer);
  if (token) idleTimer = setTimeout(() => lock('Locked after 15 minutes without activity.'), 15 * 60 * 1000);
}
for (const ev of ['pointerdown', 'keydown', 'scroll']) addEventListener(ev, armIdle, { passive: true });

// ---------- load + render ----------
async function load() {
  $('app').style.opacity = '0.5';
  try {
    data = await api('GET', '/v1/admin/overview');
    await Promise.all(data.participants.map(async (p) => {
      if (names.has(p.code)) return;
      try { names.set(p.code, await open(privateKey, p.identity_ct)); } catch { names.set(p.code, { name: '(cannot decrypt)', email: '' }); }
    }));
    render();
    if ($('auditbox').open) loadAudit();
  } finally {
    $('app').style.opacity = '';
  }
}
$('goalform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const n = parseInt($('goal').value, 10);
  if (!(n >= 1 && n <= 1000)) return;
  $('goalbtn').disabled = true;
  try {
    const r = await api('POST', '/v1/admin/settings', { target_sessions: n });
    $('goalnote').textContent = `Saved: ${r.target_sessions} sessions. Participants' apps pick it up the next time they open the app.`;
    await load();
  } catch (ex) {
    $('goalnote').textContent = `Could not save: ${ex.message}`;
  } finally {
    $('goalbtn').disabled = false;
  }
});
$('auditbox').addEventListener('toggle', () => { if ($('auditbox').open) loadAudit(); });

function render() {
  const t = data.totals;
  const tile = (label, value, sub, hero) => el('div', { class: `tile${hero ? ' hero' : ''}` },
    el('div', { class: 'label' }, label), el('div', { class: 'value' }, value), sub ? el('div', { class: 'sub' }, sub) : null);
  $('tiles').replaceChildren(
    tile('Median METs change', signed(t.median_mets_change), `${t.improved} of ${t.people_with_change} people improved`, true),
    tile('Connected', `${t.connected}`, `${t.registered} signed up · ${t.withdrawn} left`),
    tile('Active in last 14 days', `${t.active_14d}`, 'logged at least one workout'),
    tile('Workouts logged', t.sessions.toLocaleString(), `${Math.round(t.minutes / 60).toLocaleString()} hours in total`),
    tile('Reached the goal', `${t.reached_target ?? 0}`, `of ${t.connected} connected · goal ${t.target_sessions} sessions`),
  );
  if (document.activeElement !== $('goal')) $('goal').value = t.target_sessions;

  lineChart($('c-weekly'), data.cohort_weekly.map((w) => ({ x: w.week, y: w.median_mets, n: w.people })), {
    yLabel: 'METs', tip: (d) => [`${fmt(d.y)} METs`, `Week of ${fmtDate(d.x)} · ${d.n} ${d.n === 1 ? 'person' : 'people'}`],
  });
  columnChart($('c-sessions'), data.sessions_weekly.map((w) => ({ x: w.week, y: w.sessions })), {
    tip: (d) => [`${d.y} workouts`, `Week of ${fmtDate(d.x)}`],
  });
  const ex = data.exercises.filter((e) => e.avg_mets != null).sort((a, b) => b.avg_mets - a.avg_mets);
  barChart($('c-exercise'), ex.map((e) => ({ label: e.name, y: e.avg_mets, e })), {
    tip: (d) => [`${fmt(d.y)} METs average`, `${d.e.name} · ${d.e.kind} · ${d.e.n} times by ${d.e.people} ${d.e.people === 1 ? 'person' : 'people'}`],
  });
  $('t-exercise').replaceChildren(table(
    ['Exercise', 'Type', { t: 'Times', num: 1 }, { t: 'People', num: 1 }, { t: 'Avg METs', num: 1 }, { t: 'Peak METs', num: 1 }, { t: 'Minutes', num: 1 }, { t: 'Reps', num: 1 }],
    data.exercises.map((e) => [e.name, e.kind, e.n, e.people, fmt(e.avg_mets), fmt(e.max_mets), Math.round(e.minutes || 0), e.reps || 0]),
  ));

  const rows = Object.entries(CATEGORY).map(([key, label]) => {
    const ps = data.participants.filter((p) => p.category === key);
    const ch = ps.map((p) => p.mets_change).filter((x) => x != null);
    return [label, ps.length, ps.filter((p) => p.status === 'connected').length, ps.reduce((a, p) => a + p.sessions, 0),
      fmt(median(ps.map((p) => p.early_mets))), fmt(median(ps.map((p) => p.late_mets))), changeCell(median(ch)), `${ch.filter((x) => x > 0.05).length} of ${ch.length}`];
  });
  $('t-category').replaceChildren(table(
    ['Group', { t: 'Signed up', num: 1 }, { t: 'Connected', num: 1 }, { t: 'Workouts', num: 1 }, { t: 'Early METs', num: 1 }, { t: 'Recent METs', num: 1 }, { t: 'Change', num: 1 }, { t: 'Improved', num: 1 }],
    rows,
  ));

  const people = [...data.participants].sort((a, b) => (b.last_session || '').localeCompare(a.last_session || ''));
  $('t-people').replaceChildren(table(
    ['Name', 'Group', 'Age', 'Status', { t: 'Workouts', num: 1 }, { t: 'Weeks', num: 1 }, { t: 'Early METs', num: 1 }, { t: 'Recent METs', num: 1 }, { t: 'Change', num: 1 }, { t: 'Activity METs', num: 1 }, { t: 'In zone', num: 1 }, { t: 'BP before → after', num: 1 }, { t: 'Food score', num: 1 }, { t: 'Meds taken', num: 1 }, 'Last workout'],
    people.map((p) => [
      el('div', {}, el('div', {}, names.get(p.code)?.name || ''), el('div', { class: 'small muted' }, names.get(p.code)?.email || '')),
      CATEGORY[p.category] || p.category, AGE[p.age_band] || '—',
      el('span', { class: `pill ${p.status}` }, p.status),
      `${p.sessions} / ${p.target_sessions ?? t.target_sessions}`, p.active_weeks, fmt(p.early_mets), fmt(p.late_mets), changeCell(p.mets_change),
      p.baseline_dasi_mets != null ? `${fmt(p.baseline_dasi_mets)} → ${fmt(p.latest_dasi_mets)}` : '—',
      p.avg_in_zone_pct != null ? `${Math.round(p.avg_in_zone_pct)}%` : '—',
      p.avg_pre_sys != null || p.avg_post_sys != null ? `${bp(p.avg_pre_sys, p.avg_pre_dia)} → ${bp(p.avg_post_sys, p.avg_post_dia)}` : '—',
      p.avg_food_score != null ? fmt(p.avg_food_score, 0) : '—',
      p.med_adherence_pct != null ? `${p.med_adherence_pct}%` : '—',
      p.last_session ? `${fmtDate(p.last_session)} (${p.days_since_last}d)` : '—',
    ]),
    (i) => showDetail(people[i]),
  ));
}

function bp(s, d) {
  return s != null && d != null ? `${Math.round(s)}/${Math.round(d)}` : '—';
}

function changeCell(v) {
  if (v == null) return '—';
  return el('span', { class: v > 0.05 ? 'up' : v < -0.05 ? 'down' : '' }, `${v > 0.05 ? '▲ ' : v < -0.05 ? '▼ ' : ''}${signed(v)}`);
}

function table(head, rows, onRow) {
  const h = head.map((c) => (typeof c === 'string' ? { t: c } : c));
  if (!rows.length) return el('p', { class: 'empty' }, 'Nothing yet.');
  return el('table', {},
    el('thead', {}, el('tr', {}, h.map((c) => el('th', { class: c.num ? 'num' : null, scope: 'col' }, c.t)))),
    el('tbody', {}, rows.map((r, i) => el('tr', onRow ? { class: 'clickable', tabindex: '0', onclick: () => onRow(i), onkeydown: (e) => { if (e.key === 'Enter') onRow(i); } } : {},
      r.map((v, j) => el('td', { class: h[j]?.num ? 'num' : null }, v))))));
}

async function showDetail(p) {
  const box = $('detail');
  const who = names.get(p.code) || {};
  box.classList.remove('hidden');
  box.replaceChildren(el('p', { class: 'muted' }, 'Loading…'));
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const d = await api('GET', `/v1/admin/participants/${p.code}`);
  const exBySession = new Map();
  for (const e of d.exercises) {
    if (!exBySession.has(e.session_id)) exBySession.set(e.session_id, []);
    exBySession.get(e.session_id).push(e);
  }
  const del = el('button', { class: 'ghost small', type: 'button', onclick: async () => {
    if (!confirm(`Delete ${who.name || 'this participant'} and all of their study data? This cannot be undone.`)) return;
    await api('DELETE', `/v1/admin/participants/${p.code}`);
    names.delete(p.code);
    box.classList.add('hidden');
    await load();
  } }, 'Delete participant');
  const chartBox = el('div', { class: 'chart' });
  box.replaceChildren(
    el('div', { class: 'toolbar' }, el('h3', {}, who.name || p.code), el('div', { class: 'spacer' }), del,
      el('button', { class: 'ghost small', type: 'button', onclick: () => box.classList.add('hidden') }, 'Close')),
    el('p', { class: 'small muted' }, `${who.email || ''} · code ${p.code} · ${CATEGORY[p.category] || p.category} · signed up ${fmtDate(p.registered_at)}`),
    el('h3', { class: 'mt' }, 'Session METs over time'), chartBox,
    el('h3', { class: 'mt' }, 'Workouts'),
    el('div', { class: 'tablewrap' }, table(
      ['#', 'Date', { t: 'Minutes', num: 1 }, { t: 'METs', num: 1 }, { t: 'Avg / max HR', num: 1 }, { t: 'In zone', num: 1 }, { t: 'BP before', num: 1 }, { t: 'BP after', num: 1 }, { t: 'Effort (RPE)', num: 1 }, 'Symptoms', 'Notes', { t: 'Reps', num: 1 }, 'Exercises'],
      [...d.sessions].reverse().map((s) => [s.session_number ?? '', fmtDate(s.session_date), fmt(s.minutes, 0), fmt(s.session_mets),
        s.avg_hr != null ? `${fmt(s.avg_hr, 0)} / ${fmt(s.max_hr, 0)}` : '—',
        s.in_zone_pct != null ? `${Math.round(s.in_zone_pct)}%` : '—',
        bp(s.pre_sys, s.pre_dia), bp(s.post_sys, s.post_dia), s.post_rpe ?? '—',
        [s.pre_symptoms && `before: ${s.pre_symptoms}`, s.post_symptoms && `after: ${s.post_symptoms}`].filter(Boolean).join(' · ') || '—',
        [s.ended_early === 1 && 'ended early', s.watch_used === 1 && 'watch', s.part_of_day].filter(Boolean).join(', ') || '—',
        s.total_reps ?? '—',
        (exBySession.get(s.id) || []).map((e) => `${e.name}${e.level ? ` (${e.level})` : ''}${e.mets ? ` ${fmt(e.mets)} METs` : ''}${e.reps ? ` ×${e.reps}` : ''}${e.weight_kg ? ` @${fmt(e.weight_kg, 0)} kg` : ''}${e.avg_hr ? ` ♥${fmt(e.avg_hr, 0)}` : ''}`).join(', ') || '—']),
    )),
    el('h3', { class: 'mt' }, 'Day by day'),
    el('div', { class: 'tablewrap' }, table(
      ['Day', { t: 'Meals', num: 1 }, { t: 'Food score', num: 1 }, { t: 'Calories', num: 1 }, { t: 'Sodium mg', num: 1 }, { t: 'Meds taken', num: 1 }, { t: 'Weight kg', num: 1 }, { t: 'Resting BP', num: 1 }, { t: 'Resting HR', num: 1 }, { t: 'Workouts', num: 1 }],
      [...(d.daily || [])].reverse().map((x) => [fmtDate(x.day), x.meals ?? '—', fmt(x.food_score, 0), fmt(x.calories, 0), fmt(x.sodium_mg, 0),
        x.meds_due ? `${x.meds_taken ?? 0} of ${x.meds_due}` : '—', fmt(x.weight_kg, 1), bp(x.rest_sys, x.rest_dia), x.rest_hr ?? '—',
        `${x.sessions_done ?? 0}${x.scheduled_day === 1 ? ' (training day)' : ''}`]),
    )),
  );
  lineChart(chartBox, d.sessions.filter((s) => s.session_mets != null).map((s) => ({ x: s.session_date, y: s.session_mets })), {
    tip: (q) => [`${fmt(q.y)} METs`, fmtDate(q.x)],
  });
}

async function loadAudit() {
  const a = await api('GET', '/v1/admin/audit');
  $('t-audit').replaceChildren(table(['When', 'Action', 'Detail', 'From (hashed)'],
    a.entries.map((e) => [new Date(e.at).toLocaleString(), e.action.replace(/_/g, ' '), e.detail || '', e.ip_hash?.slice(0, 8) || ''])));
}

// ---------- CSV ----------
$('export').addEventListener('click', async () => {
  const withNames = $('withnames').checked;
  const x = await api('GET', '/v1/admin/export');
  const pRows = x.participants.map((p) => {
    const { identity_ct, ...rest } = p;
    return withNames ? { name: names.get(p.code)?.name || '', email: names.get(p.code)?.email || '', ...rest } : rest;
  });
  const stamp = new Date().toISOString().slice(0, 10);
  download(`participants-${stamp}.csv`, csv(pRows));
  download(`sessions-${stamp}.csv`, csv(x.sessions));
  download(`exercises-${stamp}.csv`, csv(x.exercises));
  if (x.daily_logs?.length) download(`daily-${stamp}.csv`, csv(x.daily_logs));
});
function csv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = (v) => {
    if (v == null) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`; // no formula injection in Excel
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
}
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- charts (one series each: one hue, no legend; tooltip + table carry values) ----------
const tip = $('tip');
function showTip(evt, lines) {
  tip.replaceChildren(el('strong', {}, lines[0]), ...lines.slice(1).map((l) => el('div', { class: 'muted' }, l)));
  tip.classList.remove('hidden');
  const r = tip.getBoundingClientRect();
  let x = evt.clientX + 14;
  if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - 14;
  tip.style.left = `${x + scrollX}px`;
  tip.style.top = `${evt.clientY + scrollY - r.height - 10}px`;
}
const hideTip = () => tip.classList.add('hidden');

function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}
function frame(host, h) {
  host.replaceChildren();
  const w = Math.max(320, host.clientWidth || 520);
  const s = svg('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img' });
  host.append(s);
  return { s, w };
}
function yAxis(s, w, m, h, max, lo = 0) {
  const g = svg('g', { class: 'grid' });
  for (let i = 0; i <= 4; i++) {
    const v = lo + ((max - lo) * i) / 4;
    const y = h - m.b - ((h - m.t - m.b) * i) / 4;
    g.append(svg('line', { x1: m.l, x2: w - m.r, y1: y, y2: y }));
    const t = svg('text', { x: m.l - 8, y: y + 4, 'text-anchor': 'end' });
    t.textContent = Number.isInteger(v) ? v : v.toFixed(1);
    g.append(t);
  }
  s.append(g);
}

function lineChart(host, pts, { tip: tipFor }) {
  if (pts.length === 0) { host.replaceChildren(el('p', { class: 'empty' }, 'No workouts yet.')); return; }
  const h = 240, m = { t: 16, r: 56, b: 28, l: 40 };
  const { s, w } = frame(host, h);
  const ys = pts.map((p) => p.y);
  const lo = Math.max(0, Math.floor(Math.min(...ys) - 1));
  const max = Math.ceil(Math.max(...ys) + 0.5);
  yAxis(s, w, m, h, max, lo);
  const X = (i) => m.l + (pts.length === 1 ? (w - m.l - m.r) / 2 : ((w - m.l - m.r) * i) / (pts.length - 1));
  const Y = (v) => h - m.b - ((h - m.t - m.b) * (v - lo)) / (max - lo);
  const step = Math.ceil(pts.length / 6);
  pts.forEach((p, i) => {
    if (i % step && i !== pts.length - 1) return;
    const t = svg('text', { x: X(i), y: h - 8, 'text-anchor': 'middle' });
    t.textContent = fmtDate(p.x);
    s.append(t);
  });
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i)},${Y(p.y)}`).join('');
  if (pts.length > 1) s.append(svg('path', { class: 'area', d: `${d}L${X(pts.length - 1)},${h - m.b}L${X(0)},${h - m.b}Z` }));
  s.append(svg('path', { class: 'line', d }));
  const last = pts[pts.length - 1];
  s.append(svg('circle', { class: 'dot', cx: X(pts.length - 1), cy: Y(last.y), r: 5 }));
  const lab = svg('text', { class: 'endlabel', x: X(pts.length - 1) + 10, y: Y(last.y) + 4 });
  lab.textContent = fmt(last.y);
  s.append(lab);
  // crosshair: snaps to the nearest week, so nobody has to aim at a 2px line
  const cross = svg('line', { class: 'cross', y1: m.t, y2: h - m.b, visibility: 'hidden' });
  const hot = svg('circle', { class: 'dot', r: 5, visibility: 'hidden' });
  s.append(cross, hot);
  const hit = svg('rect', { x: m.l, y: 0, width: w - m.l - m.r, height: h, fill: 'transparent' });
  s.append(hit);
  hit.addEventListener('pointermove', (e) => {
    const box = s.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * w;
    let i = pts.length === 1 ? 0 : Math.round(((px - m.l) / (w - m.l - m.r)) * (pts.length - 1));
    i = Math.max(0, Math.min(pts.length - 1, i));
    cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.setAttribute('visibility', 'visible');
    hot.setAttribute('cx', X(i)); hot.setAttribute('cy', Y(pts[i].y)); hot.setAttribute('visibility', 'visible');
    showTip(e, tipFor(pts[i]));
  });
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); hot.setAttribute('visibility', 'hidden'); hideTip(); });
}

// rounded data-end, square at the baseline
function barPath(x, y, bw, bh, horizontal) {
  const r = Math.min(4, bh / 2, bw / 2);
  if (horizontal) return `M${x},${y}h${bw - r}a${r},${r} 0 0 1 ${r},${r}v${bh - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${-(bw - r)}Z`;
  return `M${x},${y + bh}v${-(bh - r)}a${r},${r} 0 0 1 ${r},${-r}h${bw - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${bh - r}Z`;
}

function columnChart(host, pts, { tip: tipFor }) {
  if (!pts.length) { host.replaceChildren(el('p', { class: 'empty' }, 'No workouts yet.')); return; }
  const h = 240, m = { t: 16, r: 12, b: 28, l: 40 };
  const { s, w } = frame(host, h);
  const max = niceMax(Math.max(...pts.map((p) => p.y)));
  yAxis(s, w, m, h, max);
  const slot = (w - m.l - m.r) / pts.length;
  const bw = Math.min(24, slot - 2);
  const step = Math.ceil(pts.length / 6);
  pts.forEach((p, i) => {
    const x = m.l + slot * i + (slot - bw) / 2;
    const bh = ((h - m.t - m.b) * p.y) / max;
    const bar = svg('path', { class: 'bar', d: barPath(x, h - m.b - bh, bw, Math.max(bh, 0.01), false), tabindex: '0' });
    const hit = svg('rect', { x: m.l + slot * i, y: m.t, width: slot, height: h - m.t - m.b, fill: 'transparent' });
    const on = (e) => { bar.classList.add('on'); showTip(e, tipFor(p)); };
    const off = () => { bar.classList.remove('on'); hideTip(); };
    hit.addEventListener('pointermove', on); hit.addEventListener('pointerleave', off);
    s.append(bar, hit);
    if (i % step === 0 || i === pts.length - 1) {
      const t = svg('text', { x: m.l + slot * i + slot / 2, y: h - 8, 'text-anchor': 'middle' });
      t.textContent = fmtDate(p.x);
      s.append(t);
    }
  });
  s.append(svg('line', { x1: m.l, x2: w - m.r, y1: h - m.b, y2: h - m.b, stroke: 'var(--axis)' }));
}

function barChart(host, pts, { tip: tipFor }) {
  if (!pts.length) { host.replaceChildren(el('p', { class: 'empty' }, 'No exercise data yet.')); return; }
  const row = 34, m = { t: 6, r: 52, b: 6, l: 150 };
  const h = m.t + m.b + row * pts.length;
  const { s, w } = frame(host, h);
  const max = niceMax(Math.max(...pts.map((p) => p.y)));
  pts.forEach((p, i) => {
    const y = m.t + row * i + (row - 20) / 2;
    const bw = ((w - m.l - m.r) * p.y) / max;
    const name = svg('text', { x: m.l - 10, y: y + 14, 'text-anchor': 'end' });
    name.textContent = p.label.length > 22 ? `${p.label.slice(0, 21)}…` : p.label;
    const bar = svg('path', { class: 'bar', d: barPath(m.l, y, Math.max(bw, 0.01), 20, true) });
    const val = svg('text', { class: 'endlabel', x: m.l + bw + 8, y: y + 14 });
    val.textContent = fmt(p.y);
    const hit = svg('rect', { x: 0, y: m.t + row * i, width: w, height: row, fill: 'transparent' });
    hit.addEventListener('pointermove', (e) => { bar.classList.add('on'); showTip(e, tipFor(p)); });
    hit.addEventListener('pointerleave', () => { bar.classList.remove('on'); hideTip(); });
    s.append(name, bar, val, hit);
  });
  s.append(svg('line', { x1: m.l, x2: m.l, y1: m.t, y2: h - m.b, stroke: 'var(--axis)' }));
}

addEventListener('resize', () => { if (data) render(); });
