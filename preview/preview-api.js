/*
 * PREVIEW ONLY. Stands in for the server so the site and portal can be tried
 * without hosting: answers the same /api calls from sample data kept in this
 * browser (localStorage). The real app (server.js) does not use this file.
 */
(function () {
  'use strict';
  const KEY = 'champions-preview-v4';
  const SESSION = 'champions-preview-session';

  const PERMISSIONS = {
    log_tips: 'Enter their own tips',
    log_expenses: 'Enter their own spendings',
    view_reports: "See the dashboard and everyone's tips & spendings",
    approve_expenses: 'Approve or reject spendings',
    report_shortages: 'Report shortages (cash short, supplies running out)',
    handle_shortages: 'See and resolve shortage reports, and get notified',
    manage_staff: 'Add staff, edit their details and reset passwords',
    manage_licenses: 'Add and edit business licenses',
    edit_website: 'Edit the public website (hours, menu, contact)',
  };
  const ALL = Object.keys(PERMISSIONS);
  const DEFAULT_PERMS = ['log_tips', 'log_expenses', 'report_shortages'];
  const SHORTAGE_CATEGORIES = ['Hookah flavor', 'Coal', 'Ice', 'Drinks', 'Food & ingredients', 'Supplies (cups, foil, hoses…)', 'Other'];
  const SHORTAGE_LEVELS = { low: 'Running low', out: 'Out of stock', bought: 'I bought it myself' };
  const SHORTAGE_EXPENSE_CATEGORY = { 'Hookah flavor': 'Hookah / Coals', Coal: 'Hookah / Coals', Ice: 'Food & Ingredients', Drinks: 'Food & Ingredients',
    'Food & ingredients': 'Food & Ingredients', 'Supplies (cups, foil, hoses…)': 'Supplies', Other: 'Other' };
  const SHIFTS = ['morning', 'afternoon', 'evening', 'late night', 'double'];
  const CATEGORIES = ['Supplies', 'Hookah / Coals', 'Food & Ingredients', 'Cleaning', 'Transport', 'Repairs', 'Other'];
  const STATUSES = ['pending', 'approved', 'rejected'];
  const REMINDER_DAYS = 7;

  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => ymd(new Date());
  const daysFromNow = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
  const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
  const nowSql = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

  /* ------------------------------------------------------------ sample data */

  function sampleData() {
    const db = { seq: 100, users: [], perms: {}, tips: [], expenses: [], shortages: [], licenses: [], reminders: [], notifications: [], site: {} };
    db.site = {
      business_name: 'Champion', tagline: 'Sports Bar & Restaurant',
      about: 'Catch every game on the big screens with great food, cold drinks and premium hookah. Bring your friends and stay a while.',
      address: '123 Main Street, Your City', phone: '(703) 379-2535', email: 'hello@example.com',
      hours: 'Mon–Thu: 5pm – 1am\nFri–Sat: 5pm – 3am\nSun: 4pm – 12am',
      menu_hookah: 'Classic Double Apple — $25\nMint Breeze — $25\nBlue Mist — $28\nHouse Signature Mix — $32',
      menu_food: 'Mixed Grill Platter — $24\nChicken Shawarma Wrap — $14\nHummus & Pita — $9\nLoaded Fries — $8',
      menu_drinks: 'Fresh Mint Lemonade — $6\nMoroccan Tea — $5\nTurkish Coffee — $5\nSoft Drinks — $3',
    };
    const created = nowSql();
    const addUser = (name, email, position, role, password, perms) => {
      const id = ++db.seq;
      db.users.push({ id, name, email, phone: null, position, role, password, active: 1, must_change_password: 0, created_at: created });
      db.perms[id] = perms;
      return id;
    };
    addUser('Owner', 'owner@champions.local', 'Owner', 'owner', 'owner-pass-1', []);
    const ids = [
      addUser('Layla Haddad', 'layla@champions.local', 'Manager', 'staff', 'demo-pass-1', ['log_tips', 'log_expenses', 'report_shortages', 'view_reports', 'approve_expenses', 'handle_shortages']),
      addUser('Omar Saleh', 'omar@champions.local', 'Hookah master', 'staff', 'demo-pass-1', ['log_tips', 'log_expenses', 'report_shortages']),
      addUser('Maria Lopez', 'maria@champions.local', 'Waiter', 'staff', 'demo-pass-1', ['log_tips', 'log_expenses', 'report_shortages']),
      addUser('Jake Turner', 'jake@champions.local', 'Bartender', 'staff', 'demo-pass-1', ['log_tips', 'report_shortages']),
    ];
    // Same pattern every time so the preview looks the same for everyone.
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let day = -34; day <= 0; day++) {
      const date = daysFromNow(day);
      const weekend = [5, 6].includes(new Date(date + 'T12:00:00').getDay());
      ids.forEach((id, i) => {
        if ((day + i) % 3 === 0) return;
        const base = (weekend ? 70 : 35) + i * 6;
        db.tips.push({ id: ++db.seq, user_id: id, work_date: date, shift: 'evening',
          cash_tips: Math.round(base * (0.6 + rnd() * 0.6)), card_tips: Math.round(base * (0.4 + rnd() * 0.5)),
          hours: weekend ? 8 : 6, notes: null, created_at: created });
      });
    }
    const exp = (uid, d, cat, amount, desc, status) => db.expenses.push({ id: ++db.seq, user_id: uid, spent_on: daysFromNow(d), category: cat, amount, description: desc, status,
      reviewed_by: status === 'pending' ? null : 101, reviewed_at: status === 'pending' ? null : created, created_at: created });
    exp(ids[1], -12, 'Hookah / Coals', 48.5, 'Natural coconut coals, 2 boxes', 'approved');
    exp(ids[2], -6, 'Food & Ingredients', 23.1, 'Lemons and mint (ran out)', 'approved');
    exp(ids[1], -2, 'Supplies', 35, 'Hoses and foil', 'pending');
    exp(ids[2], -1, 'Transport', 18.75, 'Taxi for supply pickup', 'pending');
    exp(ids[0], -3, 'Cleaning', 12.4, 'Glass cleaner', 'rejected');
    const ago = (h) => new Date(Date.now() - h * 36e5).toISOString().slice(0, 19).replace('T', ' ');
    const sh = (o) => db.shortages.push({ id: ++db.seq, quantity: null, cost: null, expense_id: null, notes: null, status: 'open', resolved_by: null, resolved_at: null, resolution_note: null, ...o });
    const note = (title, body, link, h) => db.notifications.push({ id: ++db.seq, user_id: 101, title, body, link, read_at: null, created_at: ago(h) });
    sh({ user_id: ids[1], category: 'Hookah flavor', item: 'Blue Mist', level: 'out', notes: 'Two tables asked for it tonight.', created_at: ago(1) });
    note('OUT OF STOCK: Blue Mist (reported by Omar Saleh)', 'What: Blue Mist (Hookah flavor)\nStatus: Out of stock\nDetails: Two tables asked for it tonight.\nReported by: Omar Saleh (Hookah master)', '#shortages', 1);
    sh({ user_id: ids[3], category: 'Drinks', item: 'Red Bull', level: 'low', quantity: '4 cans left', created_at: ago(5) });
    note('Running low: Red Bull (reported by Jake Turner)', 'What: Red Bull (Drinks)\nStatus: Running low\nQuantity: 4 cans left\nReported by: Jake Turner (Bartender)', '#shortages', 5);
    const iceExp = { id: ++db.seq, user_id: ids[2], spent_on: today(), category: 'Food & Ingredients', amount: 9.5, description: 'Bought Ice (2 bags) — shortage report: Ran out at 10pm, got it from the corner store',
      status: 'pending', reviewed_by: null, reviewed_at: null, created_at: ago(3) };
    db.expenses.push(iceExp);
    sh({ user_id: ids[2], category: 'Ice', item: 'Ice', level: 'bought', quantity: '2 bags', cost: 9.5, expense_id: iceExp.id, notes: 'Ran out at 10pm, got it from the corner store',
      status: 'resolved', resolved_by: ids[2], resolved_at: ago(3), resolution_note: 'Bought by Maria Lopez', created_at: ago(3) });
    note('Maria Lopez bought Ice (2 bags) — $9.50 to pay back', 'What: Ice (Ice)\nStatus: Bought it myself\nQuantity: 2 bags\nPaid: $9.50 — waiting for your approval under "Approve spendings"\nReported by: Maria Lopez (Waiter)', '#approvals', 3);
    const lic = (name, num, issuer, issued, expires) => db.licenses.push({ id: ++db.seq, name, license_number: num, issuer,
      issued_on: daysFromNow(issued), expires_on: daysFromNow(expires), notes: null, created_at: created });
    lic('Tobacco / Hookah license', 'TOB-2291', 'State Revenue Department', -360, 6);
    lic('Food service permit', 'FS-55120', 'County Health Department', -200, 165);
    lic('Liquor license', 'LQ-8812', 'State Alcohol Board', -300, 64);
    lic('Fire safety certificate', 'FIRE-301', 'City Fire Marshal', -100, 265);
    return db;
  }

  let db;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; }
  if (!db || !db.users) db = sampleData();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* preview still works without saving */ } };
  const getSession = () => { try { return Number(localStorage.getItem(SESSION)) || null; } catch { return window.__previewSession || null; } };
  const setSession = (id) => { window.__previewSession = id; try { id ? localStorage.setItem(SESSION, id) : localStorage.removeItem(SESSION); } catch { /* ignore */ } };

  /* ------------------------------------------------------------- reminders */

  function checkLicenses() {
    const t = today();
    const recipients = db.users.filter((u) => u.active && (u.role === 'owner' || (db.perms[u.id] || []).includes('manage_licenses')));
    for (const lic of [...db.licenses].sort((a, b) => a.expires_on.localeCompare(b.expires_on))) {
      const left = daysBetween(t, lic.expires_on);
      const steps = [{ kind: 'before_7d', days: 7 }, { kind: 'before_1d', days: 1 }, { kind: 'expired', days: -1 }];
      const due = steps.filter((s) => (s.kind === 'expired' ? left < 0 : left <= s.days));
      if (!due.length) continue;
      const cur = due[due.length - 1];
      const has = (k) => db.reminders.some((r) => r.license_id === lic.id && r.expires_on === lic.expires_on && r.kind === k);
      if (has(cur.kind)) continue;
      due.forEach((s) => { if (!has(s.kind)) db.reminders.push({ license_id: lic.id, expires_on: lic.expires_on, kind: s.kind }); });
      const title = left < 0 ? `${lic.name} EXPIRED on ${lic.expires_on}` : left === 0 ? `${lic.name} expires TODAY (${lic.expires_on})`
        : left === 1 ? `${lic.name} expires TOMORROW (${lic.expires_on})` : `${lic.name} expires in ${left} days (${lic.expires_on})`;
      const body = [`License: ${lic.name}`, lic.license_number && `Number: ${lic.license_number}`, lic.issuer && `Issued by: ${lic.issuer}`,
        `Expiry date: ${lic.expires_on}`, left < 0 ? 'This license has expired. Renew it as soon as possible.' : 'Please renew it before it expires.'].filter(Boolean).join('\n');
      recipients.forEach((u) => notify(u.id, title, body, '#licenses'));
    }
    save();
  }
  function notify(user_id, title, body, link) {
    db.notifications.push({ id: ++db.seq, user_id, title, body, link, read_at: null, created_at: nowSql() });
  }

  /* --------------------------------------------------------------- helpers */

  class Bad extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
  const permsOf = (u) => (u.role === 'owner' ? [...ALL] : (db.perms[u.id] || []).filter((p) => ALL.includes(p)));
  const userById = (id) => db.users.find((u) => u.id === Number(id));
  const pub = (u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, position: u.position, role: u.role, active: !!u.active, created_at: u.created_at, permissions: permsOf(u) });
  const nameOf = (id) => userById(id)?.name || '';

  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const vDate = (v, f, opt) => { if (opt && !v) return null; if (!DATE.test(String(v || ''))) throw new Bad(`${f} must be a date (YYYY-MM-DD).`); return v; };
  const vMoney = (v, f, opt) => { if (opt && (v === '' || v == null)) return 0; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 1e6) throw new Bad(`${f} must be an amount of 0 or more.`); return Math.round(n * 100) / 100; };
  const vText = (v, f, opt, max = 500) => { const s = String(v ?? '').trim(); if (!s) { if (opt) return null; throw new Bad(`${f} is required.`); } if (s.length > max) throw new Bad(`${f} is too long.`); return s; };
  const vOne = (v, f, list) => { if (!list.includes(v)) throw new Bad(`${f} must be one of: ${list.join(', ')}.`); return v; };
  const vEmail = (v) => { const s = vText(v, 'Email').toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new Bad('Email is not a valid email address.'); return s; };
  const vPass = (v) => { const s = String(v ?? ''); if (s.length < 8) throw new Bad('Password must be at least 8 characters.'); return s; };

  function range(q) {
    const to = vDate(q.get('to') || today(), 'To date');
    const from = vDate(q.get('from') || to.slice(0, 8) + '01', 'From date');
    if (from > to) throw new Bad('From date must be before To date.');
    return { from, to };
  }
  const byDateDesc = (k) => (a, b) => b[k].localeCompare(a[k]) || b.id - a.id;
  function licView(l) {
    const days_left = daysBetween(today(), l.expires_on);
    return { ...l, days_left, status: days_left < 0 ? 'expired' : days_left <= REMINDER_DAYS ? 'expiring' : 'ok' };
  }

  /* ---------------------------------------------------------------- routes */

  function handle(method, path, q, body, me) {
    const need = (...perms) => { if (!me) throw new Bad('Please sign in.', 401); if (!perms.some((p) => me.permissions.includes(p))) throw new Bad('You do not have permission to do that. Ask the owner.', 403); };
    const auth = () => { if (!me) throw new Bad('Please sign in.', 401); };
    const scope = () => { const a = q.get('user_id'); if (!a || a === 'me') return me.id; if (!me.permissions.includes('view_reports')) throw new Bad('You can only see your own entries.'); return a === 'all' ? null : Number(a); };
    const own = (list, id) => { const row = list.find((r) => r.id === Number(id)); if (!row) throw new Bad('Not found.', 404); if (row.user_id !== me.id && me.role !== 'owner') throw new Bad('You can only change your own entries.', 403); return row; };
    let m;
    const at = (re) => (m = path.match(re));

    if (method === 'GET' && path === '/site') return { ...db.site };
    if (method === 'GET' && path === '/meta') return { permissions: PERMISSIONS, shifts: SHIFTS, expense_categories: CATEGORIES, reminder_days: REMINDER_DAYS, default_staff_permissions: DEFAULT_PERMS, shortage_categories: SHORTAGE_CATEGORIES, shortage_levels: SHORTAGE_LEVELS };

    if (method === 'POST' && path === '/auth/login') {
      const u = db.users.find((x) => x.email === String(body.email || '').trim().toLowerCase());
      if (!u || u.password !== body.password) throw new Bad('Wrong email or password.', 401);
      if (!u.active) throw new Bad('This account is turned off. Ask the owner.', 403);
      setSession(u.id);
      return { ok: true, must_change_password: !!u.must_change_password };
    }
    if (method === 'POST' && path === '/auth/logout') { setSession(null); return { ok: true }; }
    if (method === 'GET' && path === '/me') { auth(); return me; }
    if (method === 'POST' && path === '/me/password') {
      auth();
      const u = userById(me.id);
      if (u.password !== body.current_password) throw new Bad('Your current password is wrong.');
      u.password = vPass(body.new_password); u.must_change_password = 0;
      return { ok: true };
    }

    /* tips */
    if (method === 'GET' && path === '/tips') {
      auth(); const { from, to } = range(q); const uid = scope();
      return db.tips.filter((t) => t.work_date >= from && t.work_date <= to && (!uid || t.user_id === uid))
        .sort(byDateDesc('work_date')).map((t) => ({ ...t, user_name: nameOf(t.user_id) }));
    }
    const readTip = (b) => {
      const cash = vMoney(b.cash_tips, 'Cash tips', true), card = vMoney(b.card_tips, 'Card tips', true);
      if (cash + card === 0) throw new Bad('Enter cash tips, card tips, or both.');
      const hours = b.hours === '' || b.hours == null ? null : vMoney(b.hours, 'Hours');
      if (hours !== null && hours > 24) throw new Bad('Hours cannot be more than 24.');
      return { work_date: vDate(b.work_date, 'Date'), shift: vOne(b.shift || 'evening', 'Shift', SHIFTS), cash_tips: cash, card_tips: card, hours, notes: vText(b.notes, 'Notes', true) };
    };
    if (method === 'POST' && path === '/tips') {
      need('log_tips'); const t = readTip(body);
      if (t.work_date > today()) throw new Bad('You cannot enter tips for a future date.');
      const row = { id: ++db.seq, user_id: me.id, ...t, created_at: nowSql() }; db.tips.push(row); return row;
    }
    if (at(/^\/tips\/(\d+)$/)) {
      if (method === 'PUT') { need('log_tips'); const row = own(db.tips, m[1]); Object.assign(row, readTip(body)); return row; }
      if (method === 'DELETE') { auth(); const row = own(db.tips, m[1]); db.tips = db.tips.filter((x) => x !== row); return { ok: true }; }
    }

    /* expenses */
    if (method === 'GET' && path === '/expenses') {
      auth(); const { from, to } = range(q); const uid = scope();
      const st = q.get('status') ? vOne(q.get('status'), 'Status', STATUSES) : null;
      return db.expenses.filter((e) => e.spent_on >= from && e.spent_on <= to && (!uid || e.user_id === uid) && (!st || e.status === st))
        .sort(byDateDesc('spent_on')).map((e) => ({ ...e, user_name: nameOf(e.user_id), reviewed_by_name: e.reviewed_by ? nameOf(e.reviewed_by) : null }));
    }
    const readExp = (b) => {
      const amount = vMoney(b.amount, 'Amount'); if (!amount) throw new Bad('Amount must be more than 0.');
      return { spent_on: vDate(b.spent_on, 'Date'), category: vOne(b.category, 'Category', CATEGORIES), amount, description: vText(b.description, 'Description', true) };
    };
    if (method === 'POST' && path === '/expenses') {
      need('log_expenses');
      const row = { id: ++db.seq, user_id: me.id, ...readExp(body), status: 'pending', reviewed_by: null, reviewed_at: null, created_at: nowSql() };
      db.expenses.push(row); return row;
    }
    if (at(/^\/expenses\/(\d+)$/)) {
      if (method === 'PUT') need('log_expenses'); else auth();
      const row = own(db.expenses, m[1]);
      if (row.status !== 'pending' && me.role !== 'owner') throw new Bad('This spending was already reviewed and can no longer be changed.');
      if (method === 'PUT') { Object.assign(row, readExp(body)); return row; }
      if (method === 'DELETE') { db.expenses = db.expenses.filter((x) => x !== row); return { ok: true }; }
    }
    if (method === 'POST' && at(/^\/expenses\/(\d+)\/review$/)) {
      need('approve_expenses');
      const status = vOne(body.status, 'Status', STATUSES);
      const row = db.expenses.find((e) => e.id === Number(m[1])); if (!row) throw new Bad('Not found.', 404);
      if (row.user_id === me.id && me.role !== 'owner') throw new Bad('You cannot review your own spending.', 403);
      const pending = status === 'pending';
      Object.assign(row, { status, reviewed_by: pending ? null : me.id, reviewed_at: pending ? null : nowSql() });
      if (!pending && row.user_id !== me.id) notify(row.user_id, `Your spending of $${row.amount.toFixed(2)} was ${status}`, `${row.category} on ${row.spent_on}${row.description ? ' — ' + row.description : ''}`, '#expenses');
      return row;
    }

    /* dashboard */
    if (method === 'GET' && path === '/dashboard') {
      need('view_reports'); const { from, to } = range(q);
      const tips = db.tips.filter((t) => t.work_date >= from && t.work_date <= to);
      const exps = db.expenses.filter((e) => e.spent_on >= from && e.spent_on <= to);
      const sum = (arr, f) => arr.reduce((a, x) => a + (f(x) || 0), 0);
      const expenses = Object.fromEntries(STATUSES.map((s) => { const l = exps.filter((e) => e.status === s); return [s, { total: sum(l, (e) => e.amount), count: l.length }]; }));
      const by_staff = db.users.map((u) => {
        const t = tips.filter((x) => x.user_id === u.id), e = exps.filter((x) => x.user_id === u.id);
        return { id: u.id, name: u.name, position: u.position, active: u.active, role: u.role,
          cash_tips: sum(t, (x) => x.cash_tips), card_tips: sum(t, (x) => x.card_tips), hours: sum(t, (x) => x.hours), shifts: t.length,
          spendings: sum(e.filter((x) => x.status !== 'rejected'), (x) => x.amount), pending_spendings: e.filter((x) => x.status === 'pending').length };
      }).filter((s) => (s.active && s.role === 'staff') || s.shifts > 0 || s.spendings > 0)
        .sort((a, b) => (b.cash_tips + b.card_tips) - (a.cash_tips + a.card_tips) || a.name.localeCompare(b.name));
      const daily = {};
      tips.forEach((t) => { daily[t.work_date] = (daily[t.work_date] || 0) + t.cash_tips + t.card_tips; });
      return { from, to,
        tips: { cash: sum(tips, (t) => t.cash_tips), card: sum(tips, (t) => t.card_tips), hours: sum(tips, (t) => t.hours), shifts: tips.length },
        expenses, by_staff, daily: Object.keys(daily).sort().map((day) => ({ day, total: daily[day] })),
        shortages_open: db.shortages.filter((x) => x.status === 'open').sort((a, b) => (b.level === 'out') - (a.level === 'out') || b.id - a.id).slice(0, 20).map((x) => ({ ...x, user_name: nameOf(x.user_id) })),
        licenses_attention: db.licenses.map(licView).filter((l) => l.status !== 'ok').sort((a, b) => a.expires_on.localeCompare(b.expires_on)) };
    }

    /* staff */
    if (method === 'GET' && path === '/staff') {
      need('manage_staff', 'view_reports');
      return [...db.users].sort((a, b) => (a.role === 'owner') - (b.role === 'owner') || b.active - a.active || a.name.localeCompare(b.name)).map(pub);
    }
    if (method === 'POST' && path === '/staff') {
      need('manage_staff');
      const email = vEmail(body.email);
      if (db.users.some((u) => u.email === email)) throw new Bad('That email is already used by another account.');
      const u = { id: ++db.seq, name: vText(body.name, 'Name', false, 100), email, phone: vText(body.phone, 'Phone', true), position: vText(body.position, 'Position', true),
        role: 'staff', password: vPass(body.password), active: 1, must_change_password: 1, created_at: nowSql() };
      db.users.push(u);
      db.perms[u.id] = me.role === 'owner' && Array.isArray(body.permissions) ? body.permissions.filter((p) => ALL.includes(p)) : [...DEFAULT_PERMS];
      return pub(u);
    }
    const editable = (id) => { const u = userById(id); if (!u) throw new Bad('Not found.', 404); if (u.role === 'owner' && me.id !== u.id) throw new Bad('The owner account can only be changed by the owner.', 403); return u; };
    if (method === 'PUT' && at(/^\/staff\/(\d+)$/)) {
      need('manage_staff'); const u = editable(m[1]);
      const email = vEmail(body.email ?? u.email);
      if (db.users.some((x) => x.email === email && x.id !== u.id)) throw new Bad('That email is already used by another account.');
      Object.assign(u, { name: vText(body.name ?? u.name, 'Name', false, 100), email, phone: vText(body.phone ?? u.phone, 'Phone', true), position: vText(body.position ?? u.position, 'Position', true) });
      if (u.role !== 'owner' && body.active !== undefined) u.active = body.active ? 1 : 0;
      return pub(u);
    }
    if (method === 'PUT' && at(/^\/staff\/(\d+)\/permissions$/)) {
      auth(); if (me.role !== 'owner') throw new Bad('Only the owner can do that.', 403);
      const u = userById(m[1]); if (!u) throw new Bad('Not found.', 404);
      if (u.role === 'owner') throw new Bad('The owner always has every permission.');
      db.perms[u.id] = [...new Set((body.permissions || []).filter((p) => ALL.includes(p)))];
      return pub(u);
    }
    if (method === 'POST' && at(/^\/staff\/(\d+)\/reset-password$/)) {
      need('manage_staff'); const u = editable(m[1]);
      u.password = vPass(body.password); u.must_change_password = u.id === me.id ? 0 : 1;
      return { ok: true };
    }

    /* shortages */
    if (method === 'GET' && path === '/shortages') {
      auth();
      const a = q.get('user_id');
      let uid = me.id;
      if (a && a !== 'me') { if (!me.permissions.includes('handle_shortages')) throw new Bad('You can only see your own reports.'); uid = a === 'all' ? null : Number(a); }
      const st = q.get('status') && q.get('status') !== 'all' ? vOne(q.get('status'), 'Status', ['open', 'resolved']) : null;
      return db.shortages.filter((x) => (!uid || x.user_id === uid) && (!st || x.status === st))
        .sort((x, y) => (y.status === 'open') - (x.status === 'open') || (y.level === 'out') - (x.level === 'out') || y.id - x.id)
        .map((x) => ({ ...x, user_name: nameOf(x.user_id), resolved_by_name: x.resolved_by ? nameOf(x.resolved_by) : null,
          payback_status: x.expense_id ? db.expenses.find((e) => e.id === x.expense_id)?.status || null : null }));
    }
    if (method === 'POST' && path === '/shortages') {
      need('report_shortages');
      const sh = { category: vOne(body.category, 'Category', SHORTAGE_CATEGORIES) === 'Other' ? vText(body.other_category, 'Category name (you chose Other)', false, 60) : body.category, item: vText(body.item, 'What is short (e.g. Blue Mist, ice, Red Bull)', false, 120),
        level: vOne(body.level, 'Status', Object.keys(SHORTAGE_LEVELS)), quantity: vText(body.quantity, 'Quantity', true, 60), notes: vText(body.notes, 'Details', true, 1000), cost: null, expense_id: null };
      const bought = sh.level === 'bought';
      if (bought) {
        sh.cost = vMoney(body.cost, 'How much you paid');
        if (!sh.cost) throw new Bad('Enter how much you paid, so the owner can pay you back.');
        const e = { id: ++db.seq, user_id: me.id, spent_on: today(), category: SHORTAGE_EXPENSE_CATEGORY[sh.category] || 'Other', amount: sh.cost,
          description: `Bought ${sh.item}${sh.quantity ? ' (' + sh.quantity + ')' : ''} — shortage report${sh.notes ? ': ' + sh.notes : ''}`.slice(0, 500),
          status: 'pending', reviewed_by: null, reviewed_at: null, created_at: nowSql() };
        db.expenses.push(e); sh.expense_id = e.id;
      }
      const row = { id: ++db.seq, user_id: me.id, ...sh, status: bought ? 'resolved' : 'open', resolved_by: bought ? me.id : null,
        resolved_at: bought ? new Date().toISOString() : null, resolution_note: bought ? `Bought by ${me.name}` : null, created_at: nowSql() };
      db.shortages.push(row);
      const title = bought ? `${me.name} bought ${sh.item}${sh.quantity ? ' (' + sh.quantity + ')' : ''} — $${sh.cost.toFixed(2)} to pay back`
        : sh.level === 'out' ? `OUT OF STOCK: ${sh.item} (reported by ${me.name})` : `Running low: ${sh.item} (reported by ${me.name})`;
      const text = [`What: ${sh.item} (${sh.category})`, `Status: ${SHORTAGE_LEVELS[sh.level].replace('I bought', 'Bought')}`, sh.quantity && `Quantity: ${sh.quantity}`,
        bought && `Paid: $${sh.cost.toFixed(2)} — waiting for your approval under "Approve spendings"`, sh.notes && `Details: ${sh.notes}`,
        `Reported by: ${me.name}${me.position ? ' (' + me.position + ')' : ''}`].filter(Boolean).join('\n');
      db.users.filter((u) => u.active && u.id !== me.id && (u.role === 'owner' || (db.perms[u.id] || []).includes('handle_shortages')))
        .forEach((u) => notify(u.id, title, text, bought ? '#approvals' : '#shortages'));
      return row;
    }
    if (method === 'POST' && at(/^\/shortages\/(\d+)\/resolve$/)) {
      need('handle_shortages');
      const row = db.shortages.find((x) => x.id === Number(m[1])); if (!row) throw new Bad('Not found.', 404);
      const status = vOne(body.status || 'resolved', 'Status', ['open', 'resolved']);
      if (status === 'resolved') {
        const n = vText(body.note, 'Note', true);
        Object.assign(row, { status, resolved_by: me.id, resolved_at: new Date().toISOString(), resolution_note: n });
        if (row.user_id !== me.id) notify(row.user_id, `Your shortage report was handled: ${row.item}`, n ? `${me.name}: ${n}` : `Marked as resolved by ${me.name}.`, '#shortages');
      } else Object.assign(row, { status: 'open', resolved_by: null, resolved_at: null, resolution_note: null });
      return row;
    }
    if (method === 'DELETE' && at(/^\/shortages\/(\d+)$/)) {
      auth(); const row = own(db.shortages, m[1]);
      const pay = row.expense_id ? db.expenses.find((e) => e.id === row.expense_id) : null;
      const editable = row.level === 'bought' ? !pay || pay.status === 'pending' : row.status === 'open';
      if (!editable && me.role !== 'owner') throw new Bad('This report was already handled and can no longer be deleted.');
      if (pay && pay.status === 'pending') db.expenses = db.expenses.filter((e) => e !== pay);
      db.shortages = db.shortages.filter((x) => x !== row); return { ok: true };
    }

    /* licenses */
    const readLic = (b) => {
      const issued = vDate(b.issued_on, 'Issue date', true), expires = vDate(b.expires_on, 'Expiry date');
      if (issued && issued > expires) throw new Bad('Issue date must be before the expiry date.');
      return { name: vText(b.name, 'License name', false, 120), license_number: vText(b.license_number, 'License number', true), issuer: vText(b.issuer, 'Issued by', true),
        issued_on: issued, expires_on: expires, notes: vText(b.notes, 'Notes', true, 1000) };
    };
    if (path === '/licenses' && method === 'GET') { need('manage_licenses'); return db.licenses.map(licView).sort((a, b) => a.expires_on.localeCompare(b.expires_on)); }
    if (path === '/licenses' && method === 'POST') {
      need('manage_licenses'); const l = { id: ++db.seq, ...readLic(body), created_at: nowSql() };
      db.licenses.push(l); checkLicenses(); return licView(l);
    }
    if (at(/^\/licenses\/(\d+)$/)) {
      need('manage_licenses'); const l = db.licenses.find((x) => x.id === Number(m[1])); if (!l) throw new Bad('Not found.', 404);
      if (method === 'PUT') { Object.assign(l, readLic(body)); checkLicenses(); return licView(l); }
      if (method === 'DELETE') { db.licenses = db.licenses.filter((x) => x !== l); return { ok: true, deleted: 1 }; }
    }

    /* notifications */
    if (method === 'GET' && path === '/notifications') {
      auth(); const mine = db.notifications.filter((n) => n.user_id === me.id);
      return { unread: mine.filter((n) => !n.read_at).length, items: mine.sort((a, b) => b.id - a.id).slice(0, 50) };
    }
    if (method === 'POST' && path === '/notifications/read-all') {
      auth(); db.notifications.forEach((n) => { if (n.user_id === me.id && !n.read_at) n.read_at = nowSql(); }); return { ok: true };
    }

    /* website */
    if (method === 'PUT' && path === '/site') {
      need('edit_website');
      Object.keys(db.site).forEach((k) => { if (k in body) db.site[k] = vText(body[k], k, true, 4000) || ''; });
      return { ...db.site };
    }
    throw new Bad('Not found.', 404);
  }

  /* --------------------------------------------- hook into the page's fetch */

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    const at = url.pathname.indexOf('/api/');
    if (typeof input !== 'string' || !String(input).startsWith('/api/') || at < 0) return realFetch(input, init);
    const path = url.pathname.slice(at + 4);
    const method = (init.method || 'GET').toUpperCase();
    let body = {};
    try { body = init.body ? JSON.parse(init.body) : {}; } catch { /* empty */ }
    const uid = getSession();
    const user = uid ? userById(uid) : null;
    const me = user && user.active ? { id: user.id, name: user.name, email: user.email, phone: user.phone, position: user.position, role: user.role,
      active: 1, must_change_password: !!user.must_change_password, permissions: permsOf(user) } : null;
    let status = 200, out;
    try {
      out = handle(method, path, url.searchParams, body, me);
      if (method === 'POST' && /^\/(tips|expenses|staff|licenses|shortages)$/.test(path)) status = 201;
      if (method !== 'GET') save();
    } catch (e) {
      status = e.status || 500; out = { error: e.status ? e.message : 'Something went wrong.' };
      if (!e.status) console.error(e);
    }
    await new Promise((r) => setTimeout(r, 60));
    return new Response(JSON.stringify(out), { status, headers: { 'Content-Type': 'application/json' } });
  };

  // The preview frame blocks confirm() dialogs and file downloads.
  window.confirm = () => true;
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href*="/api/reports/"]');
    if (!a) return;
    e.preventDefault();
    const t = document.getElementById('toast');
    if (t) { t.textContent = 'CSV downloads work in the real app (not in this preview).'; t.className = 'toast'; t.hidden = false; setTimeout(() => { t.hidden = true; }, 3500); }
  }, true);

  /* ------------------------------------------- preview banner + demo logins */

  function banner() {
    const isLogin = /login\.html$/.test(location.pathname) || document.body.classList.contains('login-page');
    const bar = document.createElement('div');
    bar.className = 'preview-bar';
    const text = document.createElement('span');
    text.textContent = 'Preview with sample data — changes stay in this browser only.';
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = 'Reset sample data';
    reset.onclick = () => { try { localStorage.removeItem(KEY); localStorage.removeItem(SESSION); } catch { /* ignore */ } location.href = 'login.html'; };
    bar.append(text, reset);
    document.body.append(bar);

    if (isLogin) {
      const card = document.querySelector('.login-card');
      const box = document.createElement('div');
      box.className = 'demo-logins';
      const h = document.createElement('p');
      h.textContent = 'Try it — tap a sample account:';
      box.append(h);
      [['Owner', 'owner@champions.local', 'owner-pass-1'], ['Layla (manager)', 'layla@champions.local', 'demo-pass-1'],
       ['Maria (waiter)', 'maria@champions.local', 'demo-pass-1'], ['Omar (hookah master)', 'omar@champions.local', 'demo-pass-1']].forEach(([label, email, pw]) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'chip'; b.textContent = label;
        b.onclick = () => { const f = document.getElementById('login-form'); f.email.value = email; f.password.value = pw; f.requestSubmit(); };
        box.append(b);
      });
      card.insertBefore(box, card.querySelector('form'));
    }
  }
  const css = document.createElement('style');
  css.textContent = `.preview-bar{position:fixed;left:0;right:0;bottom:0;z-index:70;display:flex;gap:.8rem;align-items:center;justify-content:center;flex-wrap:wrap;
    padding:.45rem 1rem;background:#fbf3e2;color:#1d1a16;border-top:1px solid #e8c77d;font:13px/1.4 system-ui,sans-serif}
    .preview-bar button{background:none;border:1px solid #8a5d0f;color:#8a5d0f;border-radius:999px;padding:.25rem .8rem;font:inherit;cursor:pointer;min-height:32px}
    body{padding-bottom:3rem}.toast{bottom:3.6rem!important}
    .demo-logins{display:flex;flex-wrap:wrap;gap:.4rem;margin:0 0 1.2rem;padding:.8rem;border:1px dashed #e0c180;background:#fdf9f0;border-radius:10px}
    .demo-logins p{width:100%;margin:0 0 .2rem;color:#5f5850;font-size:.85rem}.demo-logins .chip{min-height:36px}`;
  document.head.append(css);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', banner); else banner();

  checkLicenses();
})();
