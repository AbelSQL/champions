'use strict';
/* Staff portal: one page, sections chosen by the signed-in user's permissions. */

/* ------------------------------------------------------------------ utils */

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'html') throw new Error('no raw html');
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { location.replace('login.html'); throw new Error('Signed out'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

const money = (n) => '$' + Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Replaces an element's content, skipping empty (null/false) parts. */
const fill = (node, ...children) => node.replaceChildren(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const monthStart = () => today().slice(0, 8) + '01';
const niceDate = (s) => {
  if (!s) return '';
  const d = new Date(s + 'T12:00:00');
  const opts = { weekday: 'short', month: 'short', day: 'numeric' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
};

function toast(msg, kind = 'ok') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast ' + kind;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
}

function formData(form) {
  const out = {};
  for (const elx of form.elements) {
    if (!elx.name) continue;
    if (elx.type === 'radio') { if (elx.checked) out[elx.name] = elx.value; continue; }
    if (elx.type === 'checkbox') {
      if (elx.dataset.group) { (out[elx.dataset.group] ||= []); if (elx.checked) out[elx.dataset.group].push(elx.value); }
      else out[elx.name] = elx.checked;
    } else out[elx.name] = elx.value;
  }
  return out;
}

/** Runs an async action from a form, shows its error inline, disables the button meanwhile. */
function submitter(form, action) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('.form-error');
    if (err) err.textContent = '';
    const btn = form.querySelector('button[type=submit]');
    if (btn) btn.disabled = true;
    try { await action(formData(form)); }
    catch (ex) { if (err) err.textContent = ex.message; else toast(ex.message, 'error'); }
    finally { if (btn) btn.disabled = false; }
  });
  return form;
}

const field = (label, input, hint) => el('label', {}, label, input, hint ? el('span', { class: 'hint' }, hint) : null);
const input = (attrs) => el('input', attrs);
const select = (name, options, value) => el('select', { name },
  options.map((o) => el('option', { value: o, selected: o === value }, o[0].toUpperCase() + o.slice(1))));
const card = (title, ...children) => el('section', { class: 'card' }, title ? el('h2', {}, title) : null, ...children);
const empty = (msg) => el('p', { class: 'muted empty' }, msg);

function modal(title, body) {
  const close = () => wrap.remove();
  const wrap = el('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(); } },
    el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      el('div', { class: 'modal-head' }, el('h2', {}, title), el('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, '✕')),
      body));
  document.body.append(wrap);
  wrap.querySelector('input, select, textarea')?.focus();
  return close;
}

function rangePicker(state, onChange) {
  const from = input({ type: 'date', value: state.from, max: today() });
  const to = input({ type: 'date', value: state.to, max: today() });
  const apply = () => { state.from = from.value; state.to = to.value; onChange(); };
  const preset = (label, f) => el('button', { class: 'chip', type: 'button', onclick: () => {
    const [a, b] = f(); from.value = a; to.value = b; apply();
  } }, label);
  from.addEventListener('change', apply);
  to.addEventListener('change', apply);
  return el('div', { class: 'filters' },
    el('label', { class: 'inline' }, 'From', from), el('label', { class: 'inline' }, 'To', to),
    preset('This week', () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [ymd(d), today()]; }),
    preset('This month', () => [monthStart(), today()]),
    preset('Last month', () => { const d = new Date(); const a = new Date(d.getFullYear(), d.getMonth() - 1, 1); const b = new Date(d.getFullYear(), d.getMonth(), 0); return [ymd(a), ymd(b)]; }),
    preset('Last 30 days', () => { const d = new Date(); d.setDate(d.getDate() - 29); return [ymd(d), today()]; }));
}

/* ------------------------------------------------------------------ state */

const S = { me: null, meta: null };
const can = (p) => S.me?.permissions.includes(p);
const isOwner = () => S.me?.role === 'owner';

const SECTIONS = [
  { id: 'dashboard', label: 'Dashboard', icon: '📊', show: () => can('view_reports'), render: renderDashboard },
  { id: 'tips', label: 'My tips', icon: '💵', show: () => can('log_tips'), render: renderMyTips },
  { id: 'expenses', label: 'My spendings', icon: '🧾', show: () => can('log_expenses'), render: renderMyExpenses },
  { id: 'shortages', label: 'Shortages', icon: '⚠️', show: () => can('report_shortages') || can('handle_shortages'), render: renderShortages },
  { id: 'approvals', label: 'Approve spendings', icon: '✅', show: () => can('approve_expenses'), render: renderApprovals },
  { id: 'staff', label: 'Staff & permissions', icon: '👥', show: () => can('manage_staff'), render: renderStaff },
  { id: 'licenses', label: 'Licenses', icon: '📜', show: () => can('manage_licenses'), render: renderLicenses },
  { id: 'website', label: 'Website', icon: '🌐', show: () => can('edit_website'), render: renderWebsite },
  { id: 'notifications', label: 'Notifications', icon: '🔔', show: () => true, render: renderNotifications },
  { id: 'account', label: 'My account', icon: '👤', show: () => true, render: renderAccount },
];

/* ------------------------------------------------------------------- boot */

async function boot() {
  try {
    [S.me, S.meta] = await Promise.all([api('/me'), api('/meta')]);
  } catch { return; }
  api('/site').then((s) => { if (s.business_name) { document.getElementById('biz').textContent = s.business_name; document.title = `${s.business_name} · Staff portal`; } }).catch(() => {});
  document.getElementById('who').textContent = `${S.me.name}${isOwner() ? ' (Owner)' : S.me.position ? ' · ' + S.me.position : ''}`;
  document.getElementById('logout').onclick = async () => { await api('/auth/logout', { method: 'POST' }); location.replace('login.html'); };
  document.getElementById('menu-toggle').onclick = () => document.body.classList.toggle('nav-open');
  setupBell();
  buildSidebar();
  window.addEventListener('hashchange', route);
  route();
  if (S.me.must_change_password) forcePasswordChange();
}

function buildSidebar() {
  const nav = document.getElementById('sidebar');
  nav.replaceChildren(...SECTIONS.filter((s) => s.show()).map((s) =>
    el('a', { href: '#' + s.id, 'data-id': s.id }, el('span', { 'aria-hidden': 'true' }, s.icon), ' ', s.label)));
}

function route() {
  const visible = SECTIONS.filter((s) => s.show());
  const id = location.hash.slice(1);
  const section = visible.find((s) => s.id === id) || visible[0];
  if (section.id !== id) { history.replaceState(null, '', '#' + section.id); }
  document.querySelectorAll('#sidebar a').forEach((a) => a.classList.toggle('active', a.dataset.id === section.id));
  document.body.classList.remove('nav-open');
  const view = document.getElementById('view');
  // Each visit renders into its own container; a slow earlier visit that
  // finishes late must not replace the page the user has moved on to.
  const token = ++route.token;
  const page = el('div');
  if (view.dataset.section !== section.id) fill(view, el('p', { class: 'muted' }, 'Loading…'));
  view.dataset.section = section.id;
  Promise.resolve(section.render(page))
    .catch((e) => fill(page, el('p', { class: 'form-error' }, e.message)))
    .then(() => { if (token === route.token) view.replaceChildren(page); });
}
route.token = 0;
const rerender = () => route();

/* ---------------------------------------------------------- notifications */

async function refreshBell() {
  try {
    const { unread } = await api('/notifications');
    const b = document.getElementById('bell-count');
    b.hidden = !unread;
    b.textContent = unread > 9 ? '9+' : unread;
  } catch { /* ignore */ }
}

function setupBell() {
  const bell = document.getElementById('bell');
  const menu = document.getElementById('bell-menu');
  bell.onclick = async (e) => {
    e.stopPropagation();
    if (!menu.hidden) { menu.hidden = true; bell.setAttribute('aria-expanded', 'false'); return; }
    const { items } = await api('/notifications');
    menu.replaceChildren(
      el('div', { class: 'dropdown-head' }, el('strong', {}, 'Notifications'), el('a', { href: '#notifications' }, 'See all')),
      ...(items.length ? items.slice(0, 6).map(notificationItem) : [empty('Nothing yet.')]));
    menu.hidden = false;
    bell.setAttribute('aria-expanded', 'true');
    if (items.some((n) => !n.read_at)) { await api('/notifications/read-all', { method: 'POST' }); refreshBell(); }
  };
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) menu.hidden = true; });
  refreshBell();
  setInterval(refreshBell, 30_000);
}

function notificationItem(n) {
  return el('a', { class: 'notif' + (n.read_at ? '' : ' unread'), href: n.link || '#notifications' },
    el('strong', {}, n.title), n.body ? el('span', { class: 'pre small' }, n.body) : null,
    el('span', { class: 'muted small' }, new Date(n.created_at.replace(' ', 'T') + 'Z').toLocaleString()));
}

async function renderNotifications(view) {
  const { items } = await api('/notifications');
  fill(view, el('h1', {}, 'Notifications'),
    card(null, items.length ? el('div', { class: 'notif-list' }, items.map(notificationItem)) : empty('No notifications yet.')));
  if (items.some((n) => !n.read_at)) { await api('/notifications/read-all', { method: 'POST' }); refreshBell(); }
}

/* -------------------------------------------------------------- dashboard */

const dashState = { from: monthStart(), to: today() };

async function renderDashboard(view) {
  const q = `?from=${dashState.from}&to=${dashState.to}`;
  const d = await api('/dashboard' + q);
  const totalTips = d.tips.cash + d.tips.card;
  const spent = d.expenses.approved.total + d.expenses.pending.total;

  const kpi = (label, value, sub) => el('div', { class: 'kpi' }, el('span', { class: 'kpi-label' }, label), el('span', { class: 'kpi-value' }, value), sub ? el('span', { class: 'kpi-sub' }, sub) : null);

  const shortageAlerts = (d.shortages_open || []).map((s) => el('div', { class: 'alert ' + (s.level === 'out' ? 'critical' : 'warning') },
    el('span', { 'aria-hidden': 'true' }, s.level === 'out' ? '⛔' : '⚠️'), ' ',
    el('strong', {}, s.level === 'out' ? 'Out of stock: ' : 'Running low: '),
    `${s.item}${s.quantity ? ' (' + s.quantity + ')' : ''} — reported by ${s.user_name}, ${when(s.created_at)} `,
    can('handle_shortages') ? el('a', { href: '#shortages' }, 'Open shortages') : null));

  const alerts = d.licenses_attention.map((l) => el('div', { class: 'alert ' + (l.status === 'expired' ? 'critical' : 'warning') },
    el('span', { 'aria-hidden': 'true' }, l.status === 'expired' ? '⛔' : '⚠️'), ' ',
    el('strong', {}, l.status === 'expired' ? 'Expired: ' : 'Expiring soon: '),
    `${l.name} — ${l.status === 'expired' ? `expired ${-l.days_left} day(s) ago` : l.days_left === 0 ? 'expires today' : `${l.days_left} day(s) left`} (${niceDate(l.expires_on)}) `,
    can('manage_licenses') ? el('a', { href: '#licenses' }, 'Open licenses') : null));

  const staffRows = d.by_staff.map((s) => {
    const total = s.cash_tips + s.card_tips;
    return el('tr', {},
      el('td', {}, s.name, s.position ? el('span', { class: 'muted small block' }, s.position) : null),
      el('td', { class: 'num' }, s.shifts), el('td', { class: 'num' }, s.hours ? s.hours.toFixed(1) : '—'),
      el('td', { class: 'num' }, money(s.cash_tips)), el('td', { class: 'num' }, money(s.card_tips)),
      el('td', { class: 'num strong' }, money(total)),
      el('td', { class: 'num' }, s.hours ? money(total / s.hours) : '—'),
      el('td', { class: 'num' }, money(s.spendings), s.pending_spendings ? el('span', { class: 'pill pending', title: 'Waiting for approval' }, `${s.pending_spendings} pending`) : null));
  });

  fill(view, 
    el('div', { class: 'page-head' }, el('h1', {}, 'Dashboard'),
      el('div', { class: 'actions' },
        el('a', { class: 'btn btn-ghost btn-small', href: '/api/reports/tips.csv' + q }, '⬇ Tips CSV'),
        el('a', { class: 'btn btn-ghost btn-small', href: '/api/reports/expenses.csv' + q }, '⬇ Spendings CSV'))),
    rangePicker(dashState, rerender),
    alerts.length || shortageAlerts.length ? el('div', { class: 'alerts' }, shortageAlerts, alerts) : null,
    el('div', { class: 'kpis' },
      kpi('Total tips', money(totalTips), `${d.tips.shifts} shift(s) logged`),
      kpi('Cash tips', money(d.tips.cash)),
      kpi('Card tips', money(d.tips.card)),
      kpi('Staff spendings', money(spent), `${money(d.expenses.approved.total)} approved`),
      kpi('Waiting for approval', d.expenses.pending.count, money(d.expenses.pending.total))),
    card('Tips per day', tipsChart(d.daily, d.from, d.to)),
    card('By employee', d.by_staff.length ? el('div', { class: 'table-wrap' }, el('table', {},
      el('thead', {}, el('tr', {}, ['Employee', 'Shifts', 'Hours', 'Cash tips', 'Card tips', 'Total tips', 'Tips / hour', 'Spendings'].map((h, i) => el('th', { class: i ? 'num' : '' }, h)))),
      el('tbody', {}, staffRows))) : empty('No staff yet.')),
    el('div', { class: 'grid-2' },
      card('Latest tips', await entriesTable('tips', q)),
      card('Latest spendings', await entriesTable('expenses', q))));
}

async function entriesTable(kind, q) {
  const rows = (await api(`/${kind}${q}&user_id=all`)).slice(0, 12);
  if (!rows.length) return empty('Nothing in this period.');
  return el('div', { class: 'table-wrap' }, el('table', { class: 'compact' },
    el('tbody', {}, rows.map((r) => kind === 'tips'
      ? el('tr', {}, el('td', {}, niceDate(r.work_date)), el('td', {}, r.user_name), el('td', {}, r.shift), el('td', { class: 'num' }, money(r.cash_tips + r.card_tips)))
      : el('tr', {}, el('td', {}, niceDate(r.spent_on)), el('td', {}, r.user_name), el('td', {}, r.category), el('td', { class: 'num' }, money(r.amount), ' ', statusPill(r.status)))))));
}

/** Single-series column chart of total tips per day, with hover tooltip and a table view. */
function tipsChart(daily, from, to) {
  const byDay = Object.fromEntries(daily.map((x) => [x.day, x.total]));
  const days = [];
  for (let d = new Date(from + 'T12:00:00'); ymd(d) <= to && days.length < 92; d.setDate(d.getDate() + 1)) days.push(ymd(d));
  if (!days.length || !daily.length) return empty('No tips logged in this period.');

  const W = 760, H = 220, L = 52, R = 8, T = 10, B = 26;
  const max = Math.max(...days.map((d) => byDay[d] || 0));
  const step = niceStep(max / 4);
  const top = Math.max(step * Math.ceil(max / step), step);
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const slot = (W - L - R) / days.length;
  const bw = Math.max(2, Math.min(28, slot - 2));
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'chart');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Tips per day from ${from} to ${to}. Highest day ${money(max)}.`);
  const add = (tag, attrs, text) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (text) n.textContent = text; svg.append(n); return n; };

  for (let v = 0; v <= top + 1e-9; v += step) {
    add('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? 'axis' : 'grid' });
    add('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'tick' }, '$' + Math.round(v).toLocaleString());
  }
  const labelEvery = Math.ceil(days.length / 10);
  const tip = document.getElementById('tooltip');
  days.forEach((d, i) => {
    const v = byDay[d] || 0;
    const cx = L + slot * i + slot / 2;
    if (v > 0) {
      const h = Math.max(1, y(0) - y(v));
      const r = Math.min(4, bw / 2, h);
      // Rounded top, square base.
      add('path', { class: 'bar', d: `M${cx - bw / 2},${y(0)} V${y(v) + r} Q${cx - bw / 2},${y(v)} ${cx - bw / 2 + r},${y(v)} H${cx + bw / 2 - r} Q${cx + bw / 2},${y(v)} ${cx + bw / 2},${y(v) + r} V${y(0)} Z` });
    }
    if (i % labelEvery === 0) {
      const dt = new Date(d + 'T12:00:00');
      add('text', { x: cx, y: H - 8, 'text-anchor': 'middle', class: 'tick' }, `${dt.getMonth() + 1}/${dt.getDate()}`);
    }
    const hit = add('rect', { x: L + slot * i, y: T, width: slot, height: H - T - B, class: 'hit' });
    const show = (e) => {
      tip.replaceChildren(el('strong', {}, niceDate(d)), el('span', {}, money(v)));
      tip.hidden = false;
      const px = e.clientX ?? hit.getBoundingClientRect().left;
      const py = e.clientY ?? hit.getBoundingClientRect().top;
      tip.style.left = Math.min(px + 14, window.innerWidth - 170) + 'px';
      tip.style.top = (py - 10) + 'px';
      hit.classList.add('on');
    };
    hit.addEventListener('mousemove', show);
    hit.addEventListener('mouseleave', () => { tip.hidden = true; hit.classList.remove('on'); });
  });

  const table = el('details', { class: 'table-view' }, el('summary', {}, 'Show as table'),
    el('table', { class: 'compact' }, el('tbody', {}, days.filter((d) => byDay[d]).map((d) =>
      el('tr', {}, el('td', {}, niceDate(d)), el('td', { class: 'num' }, money(byDay[d])))))));
  return el('div', {}, el('div', { class: 'chart-wrap' }, svg), table);
}

function niceStep(raw) {
  if (raw <= 0) return 10;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
}

/* ----------------------------------------------------------------- my tips */

const myTipsState = { from: monthStart(), to: today() };

async function renderMyTips(view) {
  const rows = await api(`/tips?from=${myTipsState.from}&to=${myTipsState.to}`);
  const total = rows.reduce((a, r) => a + r.cash_tips + r.card_tips, 0);
  fill(view, 
    el('h1', {}, 'My tips'),
    card('Add tips for a shift', tipForm()),
    card('My entries',
      rangePicker(myTipsState, rerender),
      el('p', { class: 'summary' }, `${rows.length} shift(s) · `, el('strong', {}, money(total)), ' total'),
      rows.length ? el('div', { class: 'table-wrap' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Date', 'Shift', 'Cash', 'Card', 'Total', 'Hours', 'Notes', ''].map((h, i) => el('th', { class: i >= 2 && i <= 5 ? 'num' : '' }, h)))),
        el('tbody', {}, rows.map((r) => el('tr', {},
          el('td', {}, niceDate(r.work_date)), el('td', {}, r.shift),
          el('td', { class: 'num' }, money(r.cash_tips)), el('td', { class: 'num' }, money(r.card_tips)),
          el('td', { class: 'num strong' }, money(r.cash_tips + r.card_tips)), el('td', { class: 'num' }, r.hours ?? '—'),
          el('td', { class: 'muted' }, r.notes || ''),
          el('td', { class: 'row-actions' },
            el('button', { class: 'link', onclick: () => modal('Edit tips', tipForm(r)) }, 'Edit'),
            el('button', { class: 'link danger', onclick: () => removeEntry('tips', r.id) }, 'Delete')))))))
        : empty('No tips entered for these dates.')));
}

function tipForm(r) {
  const form = el('form', { class: 'form grid-form' },
    field('Date', input({ type: 'date', name: 'work_date', value: r?.work_date || today(), max: today(), required: true })),
    field('Shift', select('shift', S.meta.shifts, r?.shift || 'evening')),
    field('Cash tips ($)', input({ type: 'number', name: 'cash_tips', min: 0, step: '0.01', inputmode: 'decimal', value: r?.cash_tips ?? '', placeholder: '0.00' })),
    field('Card tips ($)', input({ type: 'number', name: 'card_tips', min: 0, step: '0.01', inputmode: 'decimal', value: r?.card_tips ?? '', placeholder: '0.00' })),
    field('Hours worked', input({ type: 'number', name: 'hours', min: 0, max: 24, step: '0.25', inputmode: 'decimal', value: r?.hours ?? '' }), 'Optional'),
    field('Notes', input({ type: 'text', name: 'notes', maxlength: 500, value: r?.notes || '' }), 'Optional'),
    el('p', { class: 'form-error span-all', role: 'alert' }),
    el('div', { class: 'span-all' }, el('button', { class: 'btn', type: 'submit' }, r ? 'Save changes' : 'Add tips')));
  return submitter(form, async (data) => {
    await api(r ? `/tips/${r.id}` : '/tips', { method: r ? 'PUT' : 'POST', body: data });
    document.querySelector('.modal-wrap')?.remove();
    toast(r ? 'Tips updated.' : 'Tips added. Thank you!');
    rerender();
  });
}

async function removeEntry(kind, id) {
  if (!confirm('Delete this entry?')) return;
  try { await api(`/${kind}/${id}`, { method: 'DELETE' }); toast('Deleted.'); rerender(); }
  catch (e) { toast(e.message, 'error'); }
}

/* ------------------------------------------------------------- my spendings */

const myExpState = { from: monthStart(), to: today() };
const statusPill = (s) => el('span', { class: 'pill ' + s }, s === 'pending' ? '⏳ pending' : s === 'approved' ? '✔ approved' : '✖ rejected');

async function renderMyExpenses(view) {
  const rows = await api(`/expenses?from=${myExpState.from}&to=${myExpState.to}`);
  const total = rows.filter((r) => r.status !== 'rejected').reduce((a, r) => a + r.amount, 0);
  fill(view, 
    el('h1', {}, 'My spendings'),
    card('Add a spending', el('p', { class: 'muted small' }, 'Money you spent for work (supplies, coals, food, transport…). The owner will review it.'), expenseForm()),
    card('My entries',
      rangePicker(myExpState, rerender),
      el('p', { class: 'summary' }, `${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} · `, el('strong', {}, money(total)), ' (not counting rejected)'),
      rows.length ? el('div', { class: 'table-wrap' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Date', 'Category', 'Description', 'Amount', 'Status', ''].map((h, i) => el('th', { class: i === 3 ? 'num' : '' }, h)))),
        el('tbody', {}, rows.map((r) => el('tr', {},
          el('td', {}, niceDate(r.spent_on)), el('td', {}, r.category), el('td', { class: 'muted' }, r.description || ''),
          el('td', { class: 'num strong' }, money(r.amount)),
          el('td', {}, statusPill(r.status), r.reviewed_by_name ? el('span', { class: 'muted small block' }, 'by ' + r.reviewed_by_name) : null),
          el('td', { class: 'row-actions' }, r.status === 'pending' || isOwner() ? [
            el('button', { class: 'link', onclick: () => modal('Edit spending', expenseForm(r)) }, 'Edit'),
            el('button', { class: 'link danger', onclick: () => removeEntry('expenses', r.id) }, 'Delete')] : null))))))
        : empty('No spendings entered for these dates.')));
}

function expenseForm(r) {
  const form = el('form', { class: 'form grid-form' },
    field('Date', input({ type: 'date', name: 'spent_on', value: r?.spent_on || today(), required: true })),
    field('Category', el('select', { name: 'category' }, S.meta.expense_categories.map((c) => el('option', { value: c, selected: c === r?.category }, c)))),
    field('Amount ($)', input({ type: 'number', name: 'amount', min: '0.01', step: '0.01', inputmode: 'decimal', required: true, value: r?.amount ?? '', placeholder: '0.00' })),
    field('What was it for?', input({ type: 'text', name: 'description', maxlength: 500, value: r?.description || '', placeholder: 'e.g. 2 boxes of coal from the supplier' })),
    el('p', { class: 'form-error span-all', role: 'alert' }),
    el('div', { class: 'span-all' }, el('button', { class: 'btn', type: 'submit' }, r ? 'Save changes' : 'Add spending')));
  return submitter(form, async (data) => {
    await api(r ? `/expenses/${r.id}` : '/expenses', { method: r ? 'PUT' : 'POST', body: data });
    document.querySelector('.modal-wrap')?.remove();
    toast(r ? 'Spending updated.' : 'Spending added.');
    rerender();
  });
}

/* --------------------------------------------------------------- shortages */

const when = (sqlTime) => new Date(sqlTime.replace(' ', 'T') + (sqlTime.endsWith('Z') ? '' : 'Z')).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const shortageWhat = (s) => s.level === 'bought' ? `Bought ${s.item}` : s.level === 'out' ? `Out of stock: ${s.item}` : `Running low: ${s.item}`;
const shortagesState = { status: 'open' };
const levelPill = (s) => s.level === 'out' ? el('span', { class: 'pill rejected' }, '⛔ out of stock')
  : s.level === 'low' ? el('span', { class: 'pill pending' }, '▼ running low')
  : el('span', { class: 'pill owner' }, '🛒 bought by staff');
const paybackPill = (st) => !st ? null : el('span', { class: 'pill ' + st }, st === 'pending' ? 'payback waiting for approval' : st === 'approved' ? '✔ payback approved' : '✖ payback rejected');

/** Item names to suggest for each category, from the website menu plus common supplies. */
function shortageSuggestions(site) {
  const fromMenu = (key) => String(site[key] || '').split('\n').map((l) => l.split(/\s+[—–-]\s+/)[0].trim()).filter(Boolean);
  return {
    'Hookah flavor': fromMenu('menu_hookah'),
    Coal: ['Coconut coal', 'Quick-light coal'],
    Ice: ['Ice', 'Crushed ice'],
    Drinks: [...fromMenu('menu_drinks'), 'Water bottles', 'Red Bull', 'Soda cans', 'Milk', 'Juice'],
    'Food & ingredients': [...fromMenu('menu_food'), 'Mint', 'Lemons', 'Bread / pita'],
    'Supplies (cups, foil, hoses…)': ['Foil', 'Hoses', 'Mouth tips', 'Cups', 'Straws', 'Napkins', 'Bowls', 'Cleaning supplies'],
    Other: [],
  };
}

async function renderShortages(view) {
  const all = can('handle_shortages');
  const st = shortagesState;
  const [rows, site] = await Promise.all([api(`/shortages?status=${st.status}${all ? '&user_id=all' : ''}`), api('/site')]);

  const resolve = (s) => {
    const form = el('form', { class: 'form' },
      el('p', { class: 'muted' }, `${shortageWhat(s)} — reported by ${s.user_name}`),
      field('What was done? (optional)', input({ name: 'note', maxlength: 500, placeholder: 'e.g. Ordered 2 boxes, arriving Friday' }),
        'The person who reported it will see this.'),
      el('p', { class: 'form-error', role: 'alert' }),
      el('button', { class: 'btn', type: 'submit' }, 'Mark as restocked / resolved'));
    modal('Resolve shortage', submitter(form, async (data) => {
      await api(`/shortages/${s.id}/resolve`, { method: 'POST', body: { status: 'resolved', note: data.note } });
      document.querySelector('.modal-wrap')?.remove();
      toast('Marked as resolved.');
      rerender();
    }));
  };
  const reopen = async (s) => { try { await api(`/shortages/${s.id}/resolve`, { method: 'POST', body: { status: 'open' } }); toast('Reopened.'); rerender(); } catch (e) { toast(e.message, 'error'); } };

  const tabs = el('div', { class: 'tabs' }, [['open', 'Still short'], ['resolved', 'Restocked / bought'], ['all', 'All']].map(([v, l]) =>
    el('button', { class: 'chip' + (st.status === v ? ' active' : ''), onclick: () => { st.status = v; rerender(); } }, l)));

  const canDelete = (s) => isOwner() || (s.user_id === S.me.id && (s.level === 'bought' ? s.payback_status === 'pending' : s.status === 'open'));
  const list = rows.length ? el('div', { class: 'shortage-list' }, rows.map((s) => el('article', { class: 'shortage ' + (s.status === 'open' ? s.level : 'done') },
    el('div', { class: 'shortage-main' },
      el('div', { class: 'shortage-title' }, el('strong', {}, s.item), levelPill(s),
        s.level === 'bought' ? el('span', { class: 'strong' }, ' ' + money(s.cost)) : null,
        s.level === 'bought' ? paybackPill(s.payback_status) : null),
      el('span', { class: 'muted small' }, [s.category, s.quantity, all ? s.user_name : null, when(s.created_at)].filter(Boolean).join(' · ')),
      s.notes ? el('p', { class: 'shortage-notes' }, s.notes) : null,
      s.status === 'resolved' && s.level !== 'bought'
        ? el('p', { class: 'muted small' }, `✔ Resolved by ${s.resolved_by_name || '—'} · ${when(s.resolved_at)}${s.resolution_note ? ' — ' + s.resolution_note : ''}`) : null),
    el('div', { class: 'row-actions' },
      all && s.status === 'open' ? el('button', { class: 'btn btn-small', onclick: () => resolve(s) }, 'Restocked') : null,
      can('approve_expenses') && s.level === 'bought' && s.payback_status === 'pending' ? el('a', { class: 'btn btn-small', href: '#approvals' }, 'Approve payback') : null,
      all && s.status === 'resolved' && s.level !== 'bought' ? el('button', { class: 'link', onclick: () => reopen(s) }, 'Reopen') : null,
      canDelete(s) ? el('button', { class: 'link danger', onclick: () => removeEntry('shortages', s.id) }, 'Delete') : null))))
    : empty(st.status === 'open' ? 'Nothing is short right now. 👍' : 'Nothing here.');

  fill(view,
    el('h1', {}, 'Shortages'),
    can('report_shortages') ? card('Report a shortage',
      el('p', { class: 'muted small' }, 'Running low or out of a hookah flavor, ice, drinks or supplies? Or you bought something yourself? Report it here — the owner is notified right away.'),
      shortageForm(shortageSuggestions(site))) : null,
    card(all ? 'All reports' : 'My reports', tabs, list));
}

function shortageForm(suggest) {
  const cats = S.meta.shortage_categories;
  const catSel = el('select', { name: 'category' }, cats.map((c) => el('option', { value: c }, c)));
  const list = el('datalist', { id: 'shortage-items' });
  const fillList = () => list.replaceChildren(...(suggest[catSel.value] || []).map((n) => el('option', { value: n })));
  const otherInput = input({ name: 'other_category', maxlength: 60, placeholder: 'e.g. Cleaning, Kitchen equipment' });
  const otherCat = field('Which category?', otherInput, 'You chose Other — write the category yourself.');
  const syncCat = () => {
    const isOther = catSel.value === 'Other';
    otherCat.hidden = !isOther;
    otherInput.required = isOther;
    if (isOther) otherInput.focus();
  };
  catSel.addEventListener('change', () => { fillList(); syncCat(); });
  fillList();

  const levels = el('div', { class: 'level-choice span-all', role: 'radiogroup', 'aria-label': 'Status' },
    Object.entries(S.meta.shortage_levels).map(([k, label], i) => el('label', { class: 'level-opt level-' + k },
      input({ type: 'radio', name: 'level', value: k, checked: i === 0 }), el('span', {}, label))));
  const cost = field('How much did you pay? ($)', input({ type: 'number', name: 'cost', min: '0.01', step: '0.01', inputmode: 'decimal', placeholder: '0.00' }),
    'This goes to the owner as a spending to pay you back.');
  const sync = () => { cost.hidden = levels.querySelector('input:checked')?.value !== 'bought'; };
  levels.addEventListener('change', sync);

  const form = el('form', { class: 'form grid-form' },
    field('Category', catSel),
    otherCat,
    field('What is short?', input({ name: 'item', required: true, maxlength: 120, list: 'shortage-items', placeholder: 'e.g. Blue Mist' })),
    list,
    levels,
    field('Quantity (optional)', input({ name: 'quantity', maxlength: 60, placeholder: 'e.g. 1 box left' })),
    cost,
    el('label', { class: 'span-all' }, 'Details (optional)', el('textarea', { name: 'notes', rows: 2, maxlength: 1000, placeholder: 'e.g. Bought at the corner store because we ran out at 10pm' })),
    el('p', { class: 'form-error span-all', role: 'alert' }),
    el('div', { class: 'span-all' }, el('button', { class: 'btn', type: 'submit' }, 'Send report')));
  sync();
  otherCat.hidden = true;
  return submitter(form, async (data) => {
    await api('/shortages', { method: 'POST', body: data });
    toast(data.level === 'bought' ? 'Reported. The owner will see what you paid and can pay you back.' : 'Reported. The owner has been notified.');
    rerender();
  });
}

/* --------------------------------------------------------------- approvals */

const approvalsState = { from: ymd(new Date(Date.now() - 90 * 864e5)), to: today(), status: 'pending' };

async function renderApprovals(view) {
  const st = approvalsState;
  const rows = await api(`/expenses?from=${st.from}&to=${st.to}&user_id=all${st.status ? '&status=' + st.status : ''}`);
  const review = async (r, status) => {
    try { await api(`/expenses/${r.id}/review`, { method: 'POST', body: { status } }); toast(`Marked ${status}.`); rerender(); }
    catch (e) { toast(e.message, 'error'); }
  };
  const statusTabs = el('div', { class: 'tabs' }, [['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['', 'All']].map(([v, l]) =>
    el('button', { class: 'chip' + (st.status === v ? ' active' : ''), onclick: () => { st.status = v; rerender(); } }, l)));
  fill(view, 
    el('h1', {}, 'Approve spendings'),
    card(null, statusTabs, rangePicker(st, rerender),
      el('p', { class: 'summary' }, `${rows.length} item(s) · `, el('strong', {}, money(rows.reduce((a, r) => a + r.amount, 0)))),
      rows.length ? el('div', { class: 'table-wrap' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Date', 'Employee', 'Category', 'Description', 'Amount', 'Status', ''].map((h, i) => el('th', { class: i === 4 ? 'num' : '' }, h)))),
        el('tbody', {}, rows.map((r) => el('tr', {},
          el('td', {}, niceDate(r.spent_on)), el('td', {}, r.user_name), el('td', {}, r.category),
          el('td', { class: 'muted' }, r.description || ''), el('td', { class: 'num strong' }, money(r.amount)), el('td', {}, statusPill(r.status)),
          el('td', { class: 'row-actions' },
            r.status !== 'approved' ? el('button', { class: 'btn btn-small', onclick: () => review(r, 'approved') }, 'Approve') : null,
            r.status !== 'rejected' ? el('button', { class: 'btn btn-ghost btn-small', onclick: () => review(r, 'rejected') }, 'Reject') : null,
            r.status !== 'pending' ? el('button', { class: 'link', onclick: () => review(r, 'pending') }, 'Undo') : null)))))) : empty('Nothing here.')));
}

/* -------------------------------------------------------------------- staff */

async function renderStaff(view) {
  const staff = await api('/staff');
  const P = S.meta.permissions;
  fill(view, 
    el('div', { class: 'page-head' }, el('h1', {}, 'Staff & permissions'),
      el('button', { class: 'btn', onclick: () => modal('Add staff member', staffForm()) }, '+ Add staff')),
    !isOwner() ? el('p', { class: 'muted' }, 'Only the owner can change what each person is allowed to do.') : null,
    el('div', { class: 'staff-grid' }, staff.map((u) => el('article', { class: 'card staff-card' + (u.active ? '' : ' inactive') },
      el('div', { class: 'staff-head' },
        el('div', {}, el('h3', {}, u.name), el('p', { class: 'muted small' }, [u.position, u.email, u.phone].filter(Boolean).join(' · '))),
        u.role === 'owner' ? el('span', { class: 'pill owner' }, 'Owner') : !u.active ? el('span', { class: 'pill rejected' }, 'Turned off') : null),
      u.role === 'owner' ? el('p', { class: 'muted small' }, 'The owner can do everything.')
        : permissionEditor(u, P),
      el('div', { class: 'row-actions' },
        el('button', { class: 'link', onclick: () => modal('Edit ' + u.name, staffForm(u)) }, 'Edit details'),
        el('button', { class: 'link', onclick: () => modal('Reset password for ' + u.name, resetForm(u)) }, 'Reset password'),
        u.role !== 'owner' ? el('button', { class: 'link ' + (u.active ? 'danger' : ''), onclick: () => toggleActive(u) }, u.active ? 'Turn off access' : 'Turn access back on') : null)))));
}

function permissionEditor(u, P) {
  const box = el('fieldset', { class: 'perms', disabled: !isOwner() },
    el('legend', {}, 'Allowed to'),
    Object.entries(P).map(([key, label]) => el('label', { class: 'check' },
      el('input', { type: 'checkbox', value: key, checked: u.permissions.includes(key), onchange: save }), label)));
  async function save() {
    const permissions = [...box.querySelectorAll('input:checked')].map((i) => i.value);
    try { await api(`/staff/${u.id}/permissions`, { method: 'PUT', body: { permissions } }); toast(`Permissions saved for ${u.name}.`); }
    catch (e) { toast(e.message, 'error'); }
  }
  return box;
}

async function toggleActive(u) {
  if (u.active && !confirm(`Turn off access for ${u.name}? They will be signed out and can't sign in. Their tips and spendings are kept.`)) return;
  try { await api(`/staff/${u.id}`, { method: 'PUT', body: { active: !u.active } }); toast('Saved.'); rerender(); }
  catch (e) { toast(e.message, 'error'); }
}

function staffForm(u) {
  const P = S.meta.permissions;
  const form = el('form', { class: 'form' },
    field('Full name', input({ name: 'name', required: true, maxlength: 100, value: u?.name || '' })),
    field('Email (used to sign in)', input({ type: 'email', name: 'email', required: true, value: u?.email || '' })),
    field('Phone', input({ type: 'tel', name: 'phone', value: u?.phone || '' }), 'Optional'),
    field('Position', input({ name: 'position', value: u?.position || '', placeholder: 'e.g. Hookah server, Waiter, Manager', list: 'positions' })),
    el('datalist', { id: 'positions' }, ['Manager', 'Hookah server', 'Hookah master', 'Waiter', 'Bartender', 'Cook', 'Host', 'Cleaner'].map((p) => el('option', { value: p }))),
    !u ? field('Temporary password', input({ name: 'password', required: true, minlength: 8, value: suggestPassword() }), 'Give this to them. They will choose their own password the first time they sign in.') : null,
    !u && isOwner() ? el('fieldset', { class: 'perms' }, el('legend', {}, 'Allowed to'),
      Object.entries(P).map(([key, label]) => el('label', { class: 'check' },
        el('input', { type: 'checkbox', name: 'perm_' + key, 'data-group': 'permissions', value: key, checked: S.meta.default_staff_permissions?.includes(key) ?? ['log_tips', 'log_expenses'].includes(key) }), label))) : null,
    el('p', { class: 'form-error', role: 'alert' }),
    el('button', { class: 'btn', type: 'submit' }, u ? 'Save' : 'Add staff member'));
  return submitter(form, async (data) => {
    await api(u ? `/staff/${u.id}` : '/staff', { method: u ? 'PUT' : 'POST', body: data });
    document.querySelector('.modal-wrap')?.remove();
    toast(u ? 'Saved.' : `${data.name} added. Share their email and temporary password with them.`);
    if (u && u.id === S.me.id) S.me = await api('/me');
    rerender();
  });
}

function suggestPassword() {
  const words = ['mint', 'apple', 'cloud', 'ember', 'lemon', 'cedar', 'grape', 'amber', 'river', 'tiger'];
  const a = crypto.getRandomValues(new Uint32Array(3));
  return `${words[a[0] % 10]}-${words[a[1] % 10]}-${100 + (a[2] % 900)}`;
}

function resetForm(u) {
  const form = el('form', { class: 'form' },
    field('New temporary password', input({ name: 'password', required: true, minlength: 8, value: suggestPassword() }),
      u.id === S.me.id ? null : 'They will be signed out and asked to pick a new password at next sign in.'),
    el('p', { class: 'form-error', role: 'alert' }),
    el('button', { class: 'btn', type: 'submit' }, 'Reset password'));
  return submitter(form, async (data) => {
    await api(`/staff/${u.id}/reset-password`, { method: 'POST', body: data });
    document.querySelector('.modal-wrap')?.remove();
    toast('Password reset. Share the new password with them.');
  });
}

/* ----------------------------------------------------------------- licenses */

async function renderLicenses(view) {
  const list = await api('/licenses');
  const label = (l) => l.status === 'expired' ? `Expired ${-l.days_left} day(s) ago`
    : l.days_left === 0 ? 'Expires today' : `${l.days_left} day(s) left`;
  fill(view, 
    el('div', { class: 'page-head' }, el('h1', {}, 'Licenses'),
      el('button', { class: 'btn', onclick: () => modal('Add license', licenseForm()) }, '+ Add license')),
    el('p', { class: 'muted' }, `The owner gets a reminder here in the portal (and by email, when email is set up) ${S.meta.reminder_days} days before a license expires, again 1 day before, and if it expires.`),
    list.length ? el('div', { class: 'table-wrap card' }, el('table', {},
      el('thead', {}, el('tr', {}, ['License', 'Number', 'Issued by', 'Issued', 'Expires', 'Status', ''].map((h) => el('th', {}, h)))),
      el('tbody', {}, list.map((l) => el('tr', { class: 'lic-' + l.status },
        el('td', {}, el('strong', {}, l.name), l.notes ? el('span', { class: 'muted small block' }, l.notes) : null),
        el('td', {}, l.license_number || '—'), el('td', {}, l.issuer || '—'),
        el('td', {}, l.issued_on ? niceDate(l.issued_on) : '—'), el('td', {}, niceDate(l.expires_on)),
        el('td', {}, el('span', { class: 'pill ' + (l.status === 'expired' ? 'rejected' : l.status === 'expiring' ? 'pending' : 'approved') },
          (l.status === 'expired' ? '⛔ ' : l.status === 'expiring' ? '⚠️ ' : '✔ ') + label(l))),
        el('td', { class: 'row-actions' },
          el('button', { class: 'link', onclick: () => modal('Edit license', licenseForm(l)) }, 'Edit / renew'),
          el('button', { class: 'link danger', onclick: async () => {
            if (!confirm(`Delete ${l.name}?`)) return;
            await api(`/licenses/${l.id}`, { method: 'DELETE' }); toast('Deleted.'); rerender();
          } }, 'Delete')))))))
      : card(null, empty('No licenses yet. Add your business, hookah/tobacco, liquor, food and fire licenses so you never miss a renewal.')));
}

function licenseForm(l) {
  const form = el('form', { class: 'form grid-form' },
    field('License name', input({ name: 'name', required: true, value: l?.name || '', list: 'lic-names', placeholder: 'e.g. Tobacco / Hookah license' })),
    el('datalist', { id: 'lic-names' }, ['Business license', 'Tobacco / Hookah license', 'Liquor license', 'Food service permit', 'Health permit', 'Fire safety certificate', 'Certificate of occupancy', 'Music / entertainment license', 'Sign permit'].map((n) => el('option', { value: n }))),
    field('License number', input({ name: 'license_number', value: l?.license_number || '' }), 'Optional'),
    field('Issued by', input({ name: 'issuer', value: l?.issuer || '', placeholder: 'e.g. City Health Department' }), 'Optional'),
    field('Issue date', input({ type: 'date', name: 'issued_on', value: l?.issued_on || '' }), 'Optional'),
    field('Expiry date', input({ type: 'date', name: 'expires_on', required: true, value: l?.expires_on || '' }), l ? 'When you renew, put the new expiry date here.' : null),
    el('label', { class: 'span-all' }, 'Notes', el('textarea', { name: 'notes', rows: 2 }, l?.notes || '')),
    el('p', { class: 'form-error span-all', role: 'alert' }),
    el('div', { class: 'span-all' }, el('button', { class: 'btn', type: 'submit' }, l ? 'Save' : 'Add license')));
  return submitter(form, async (data) => {
    await api(l ? `/licenses/${l.id}` : '/licenses', { method: l ? 'PUT' : 'POST', body: data });
    document.querySelector('.modal-wrap')?.remove();
    toast('License saved.');
    setTimeout(refreshBell, 500);
    rerender();
  });
}

/* ------------------------------------------------------------------ website */

async function renderWebsite(view) {
  const s = await api('/site');
  const t = (name, label, rows, hint) => el('label', { class: rows > 1 ? 'span-all' : '' }, label,
    rows > 1 ? el('textarea', { name, rows }, s[name] || '') : input({ name, value: s[name] || '' }),
    hint ? el('span', { class: 'hint' }, hint) : null);
  const form = el('form', { class: 'form grid-form' },
    t('business_name', 'Business name', 1), t('tagline', 'Tagline', 1),
    t('phone', 'Phone', 1), t('email', 'Email', 1),
    t('address', 'Address', 2), t('hours', 'Opening hours', 4, 'One line per day or group of days.'),
    t('about', 'About us', 4),
    t('menu_hookah', 'Hookah menu', 6, 'One item per line, like: Mint Breeze — $25'),
    t('menu_food', 'Food menu', 6, 'One item per line, like: Hummus & Pita — $9'),
    t('menu_drinks', 'Drinks menu', 6, 'One item per line.'),
    el('p', { class: 'form-error span-all', role: 'alert' }),
    el('div', { class: 'span-all' }, el('button', { class: 'btn', type: 'submit' }, 'Publish changes'), ' ',
      el('a', { class: 'btn btn-ghost', href: 'index.html', target: '_blank', rel: 'noopener' }, 'View website ↗')));
  fill(view, el('h1', {}, 'Website'), card('Text shown on the public website', submitter(form, async (data) => {
    await api('/site', { method: 'PUT', body: data });
    toast('Website updated.');
  })));
}

/* ------------------------------------------------------------------ account */

function passwordForm(onDone) {
  const form = el('form', { class: 'form' },
    field('Current password', input({ type: 'password', name: 'current_password', required: true, autocomplete: 'current-password' })),
    field('New password', input({ type: 'password', name: 'new_password', required: true, minlength: 8, autocomplete: 'new-password' }), 'At least 8 characters.'),
    field('Repeat new password', input({ type: 'password', name: 'repeat', required: true, autocomplete: 'new-password' })),
    el('p', { class: 'form-error', role: 'alert' }),
    el('button', { class: 'btn', type: 'submit' }, 'Change password'));
  return submitter(form, async (data) => {
    if (data.new_password !== data.repeat) throw new Error('The new passwords do not match.');
    await api('/me/password', { method: 'POST', body: data });
    form.reset();
    toast('Password changed.');
    onDone?.();
  });
}

function renderAccount(view) {
  fill(view, el('h1', {}, 'My account'),
    card('Profile', el('dl', { class: 'profile' },
      el('dt', {}, 'Name'), el('dd', {}, S.me.name), el('dt', {}, 'Email'), el('dd', {}, S.me.email),
      el('dt', {}, 'Position'), el('dd', {}, S.me.position || '—'),
      el('dt', {}, 'Allowed to'), el('dd', {}, S.me.permissions.map((p) => S.meta.permissions[p]).join(', ') || 'Nothing yet — ask the owner.'))),
    card('Change password', passwordForm()));
}

function forcePasswordChange() {
  const close = modal('Choose your own password', el('div', {},
    el('p', { class: 'muted' }, 'You signed in with a temporary password. Please choose your own now.'),
    passwordForm(() => { S.me.must_change_password = false; close(); })));
}

boot();
