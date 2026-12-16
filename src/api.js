'use strict';
const express = require('express');
const v = require('./validate');
const { hashPassword, verifyPassword } = require('./passwords');
const { PERMISSIONS, ALL_PERMISSIONS, DEFAULT_STAFF_PERMISSIONS } = require('./permissions');
const {
  createSession, destroySession, requireAuth, requirePermission, requireOwner, loginLimiter,
} = require('./auth');
const { todayLocal, daysBetween, licenseStatus } = require('./reminders');
const { DEFAULT_SITE } = require('./db');

const SHIFTS = ['morning', 'afternoon', 'evening', 'late night', 'double'];
const EXPENSE_CATEGORIES = ['Supplies', 'Hookah / Coals', 'Food & Ingredients', 'Cleaning', 'Transport', 'Repairs', 'Other'];
const EXPENSE_STATUSES = ['pending', 'approved', 'rejected'];
const SHORTAGE_CATEGORIES = ['Hookah flavor', 'Coal', 'Ice', 'Drinks', 'Food & ingredients', 'Supplies (cups, foil, hoses…)', 'Other'];
const SHORTAGE_LEVELS = { low: 'Running low', out: 'Out of stock', bought: 'I bought it myself' };
// Which spending category a staff purchase goes under.
const SHORTAGE_EXPENSE_CATEGORY = {
  'Hookah flavor': 'Hookah / Coals', Coal: 'Hookah / Coals', Ice: 'Food & Ingredients', Drinks: 'Food & Ingredients',
  'Food & ingredients': 'Food & Ingredients', 'Supplies (cups, foil, hoses…)': 'Supplies', Other: 'Other',
};

function createApi(db, config) {
  const r = express.Router();
  const h = v.handle;
  const can = (req, perm) => req.user?.permissions.includes(perm);

  /* ------------------------------------------------------------ helpers */

  function range(query) {
    const today = todayLocal();
    const to = v.date(query.to || today, 'To date');
    const from = v.date(query.from || to.slice(0, 8) + '01', 'From date');
    if (from > to) throw new v.ValidationError('From date must be before To date.');
    return { from, to };
  }

  /** Which user's rows the caller may list: their own, or anyone's with view_reports. */
  function listScope(req) {
    const asked = req.query.user_id;
    if (!asked || asked === 'me') return req.user.id;
    if (!can(req, 'view_reports')) throw new v.ValidationError('You can only see your own entries.');
    return asked === 'all' ? null : Number(asked);
  }

  function userPublic(u, db_) {
    const perms = u.role === 'owner'
      ? ALL_PERMISSIONS
      : db_.prepare('SELECT permission FROM user_permissions WHERE user_id = ?').all(u.id).map((x) => x.permission);
    return {
      id: u.id, name: u.name, email: u.email, phone: u.phone, position: u.position,
      role: u.role, active: !!u.active, created_at: u.created_at, permissions: perms,
    };
  }

  function setPermissions(userId, perms) {
    const clean = [...new Set((Array.isArray(perms) ? perms : []).filter((p) => ALL_PERMISSIONS.includes(p)))];
    db.prepare('DELETE FROM user_permissions WHERE user_id = ?').run(userId);
    const ins = db.prepare('INSERT INTO user_permissions (user_id, permission) VALUES (?, ?)');
    for (const p of clean) ins.run(userId, p);
  }

  function licenseView(l) {
    const days_left = daysBetween(todayLocal(), l.expires_on);
    return { ...l, days_left, status: licenseStatus(days_left, config.reminderDays) };
  }

  /* ------------------------------------------------------------- public */

  r.get('/site', h(() => {
    const rows = db.prepare('SELECT key, value FROM site_settings').all();
    return Object.fromEntries(rows.map((x) => [x.key, x.value]));
  }));

  r.get('/meta', h(() => ({
    permissions: PERMISSIONS, shifts: SHIFTS, expense_categories: EXPENSE_CATEGORIES,
    reminder_days: config.reminderDays, default_staff_permissions: DEFAULT_STAFF_PERMISSIONS,
    shortage_categories: SHORTAGE_CATEGORIES, shortage_levels: SHORTAGE_LEVELS,
  })));

  /* --------------------------------------------------------------- auth */

  r.post('/auth/login', loginLimiter(), h((req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !verifyPassword(req.body?.password || '', user.password_hash)) {
      return res.status(401).json({ error: 'Wrong email or password.' });
    }
    if (!user.active) return res.status(403).json({ error: 'This account is turned off. Ask the owner.' });
    createSession(db, res, user.id, config.secureCookies);
    return { ok: true, must_change_password: !!user.must_change_password };
  }));

  r.post('/auth/logout', h((req, res) => {
    destroySession(db, req, res);
    return { ok: true };
  }));

  r.get('/me', requireAuth, h((req) => ({ ...req.user, must_change_password: !!req.user.must_change_password })));

  r.post('/me/password', requireAuth, h((req) => {
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!verifyPassword(req.body?.current_password || '', row.password_hash)) {
      throw new v.ValidationError('Your current password is wrong.');
    }
    const pw = v.password(req.body?.new_password);
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(pw), req.user.id);
    return { ok: true };
  }));

  /* --------------------------------------------------------------- tips */

  r.get('/tips', requireAuth, h((req) => {
    const { from, to } = range(req.query);
    const userId = listScope(req);
    return db.prepare(
      `SELECT t.*, u.name AS user_name FROM tips t JOIN users u ON u.id = t.user_id
        WHERE t.work_date BETWEEN ? AND ? ${userId ? 'AND t.user_id = ?' : ''}
        ORDER BY t.work_date DESC, t.id DESC`
    ).all(...[from, to, userId].filter((x) => x !== null && x !== undefined));
  }));

  function readTip(body) {
    const cash = v.money(body.cash_tips, 'Cash tips', { optional: true });
    const card = v.money(body.card_tips, 'Card tips', { optional: true });
    if (cash + card === 0) throw new v.ValidationError('Enter cash tips, card tips, or both.');
    const hours = body.hours === '' || body.hours == null ? null : v.money(body.hours, 'Hours');
    if (hours !== null && hours > 24) throw new v.ValidationError('Hours cannot be more than 24.');
    return {
      work_date: v.date(body.work_date, 'Date'),
      shift: v.oneOf(body.shift || 'evening', 'Shift', SHIFTS),
      cash_tips: cash, card_tips: card, hours,
      notes: v.text(body.notes, 'Notes', { optional: true }),
    };
  }

  r.post('/tips', requirePermission('log_tips'), h((req, res) => {
    const t = readTip(req.body || {});
    if (t.work_date > todayLocal()) throw new v.ValidationError('You cannot enter tips for a future date.');
    const info = db.prepare(
      'INSERT INTO tips (user_id, work_date, shift, cash_tips, card_tips, hours, notes) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(req.user.id, t.work_date, t.shift, t.cash_tips, t.card_tips, t.hours, t.notes);
    res.status(201);
    return db.prepare('SELECT * FROM tips WHERE id = ?').get(info.lastInsertRowid);
  }));

  function ownedOrOwner(table, req) {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(req.params.id));
    if (!row) return { status: 404, error: 'Not found.' };
    if (row.user_id !== req.user.id && req.user.role !== 'owner') {
      return { status: 403, error: 'You can only change your own entries.' };
    }
    return { row };
  }

  r.put('/tips/:id', requirePermission('log_tips'), h((req, res) => {
    const found = ownedOrOwner('tips', req);
    if (found.error) return res.status(found.status).json({ error: found.error });
    const t = readTip(req.body || {});
    db.prepare('UPDATE tips SET work_date=?, shift=?, cash_tips=?, card_tips=?, hours=?, notes=? WHERE id=?')
      .run(t.work_date, t.shift, t.cash_tips, t.card_tips, t.hours, t.notes, found.row.id);
    return db.prepare('SELECT * FROM tips WHERE id = ?').get(found.row.id);
  }));

  r.delete('/tips/:id', requireAuth, h((req, res) => {
    const found = ownedOrOwner('tips', req);
    if (found.error) return res.status(found.status).json({ error: found.error });
    db.prepare('DELETE FROM tips WHERE id = ?').run(found.row.id);
    return { ok: true };
  }));

  /* ----------------------------------------------------------- expenses */

  r.get('/expenses', requireAuth, h((req) => {
    const { from, to } = range(req.query);
    const userId = listScope(req);
    const status = req.query.status ? v.oneOf(req.query.status, 'Status', EXPENSE_STATUSES) : null;
    const args = [from, to];
    let where = 'e.spent_on BETWEEN ? AND ?';
    if (userId) { where += ' AND e.user_id = ?'; args.push(userId); }
    if (status) { where += ' AND e.status = ?'; args.push(status); }
    return db.prepare(
      `SELECT e.*, u.name AS user_name, rv.name AS reviewed_by_name
         FROM expenses e JOIN users u ON u.id = e.user_id
         LEFT JOIN users rv ON rv.id = e.reviewed_by
        WHERE ${where} ORDER BY e.spent_on DESC, e.id DESC`
    ).all(...args);
  }));

  function readExpense(body) {
    const amount = v.money(body.amount, 'Amount');
    if (amount === 0) throw new v.ValidationError('Amount must be more than 0.');
    return {
      spent_on: v.date(body.spent_on, 'Date'),
      category: v.oneOf(body.category, 'Category', EXPENSE_CATEGORIES),
      amount,
      description: v.text(body.description, 'Description', { optional: true }),
    };
  }

  r.post('/expenses', requirePermission('log_expenses'), h((req, res) => {
    const e = readExpense(req.body || {});
    const info = db.prepare('INSERT INTO expenses (user_id, spent_on, category, amount, description) VALUES (?, ?, ?, ?, ?)')
      .run(req.user.id, e.spent_on, e.category, e.amount, e.description);
    res.status(201);
    return db.prepare('SELECT * FROM expenses WHERE id = ?').get(info.lastInsertRowid);
  }));

  r.put('/expenses/:id', requirePermission('log_expenses'), h((req, res) => {
    const found = ownedOrOwner('expenses', req);
    if (found.error) return res.status(found.status).json({ error: found.error });
    if (found.row.status !== 'pending' && req.user.role !== 'owner') {
      return res.status(400).json({ error: 'This spending was already reviewed and can no longer be changed.' });
    }
    const e = readExpense(req.body || {});
    db.prepare('UPDATE expenses SET spent_on=?, category=?, amount=?, description=? WHERE id=?')
      .run(e.spent_on, e.category, e.amount, e.description, found.row.id);
    return db.prepare('SELECT * FROM expenses WHERE id = ?').get(found.row.id);
  }));

  r.delete('/expenses/:id', requireAuth, h((req, res) => {
    const found = ownedOrOwner('expenses', req);
    if (found.error) return res.status(found.status).json({ error: found.error });
    if (found.row.status !== 'pending' && req.user.role !== 'owner') {
      return res.status(400).json({ error: 'This spending was already reviewed and can no longer be deleted.' });
    }
    db.prepare('DELETE FROM expenses WHERE id = ?').run(found.row.id);
    return { ok: true };
  }));

  r.post('/expenses/:id/review', requirePermission('approve_expenses'), h((req, res) => {
    const status = v.oneOf(req.body?.status, 'Status', EXPENSE_STATUSES);
    const row = db.prepare('SELECT * FROM expenses WHERE id = ?').get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Not found.' });
    if (row.user_id === req.user.id && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'You cannot review your own spending.' });
    }
    const pending = status === 'pending';
    db.prepare('UPDATE expenses SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?')
      .run(status, pending ? null : req.user.id, pending ? null : new Date().toISOString(), row.id);
    if (!pending && row.user_id !== req.user.id) {
      db.prepare('INSERT INTO notifications (user_id, title, body, link) VALUES (?, ?, ?, ?)').run(
        row.user_id,
        `Your spending of $${row.amount.toFixed(2)} was ${status}`,
        `${row.category} on ${row.spent_on}${row.description ? ' — ' + row.description : ''}`,
        '#expenses'
      );
    }
    return db.prepare('SELECT * FROM expenses WHERE id = ?').get(row.id);
  }));

  /* ---------------------------------------------------------- dashboard */

  r.get('/dashboard', requirePermission('view_reports'), h((req) => {
    const { from, to } = range(req.query);
    const tips = db.prepare(
      `SELECT COALESCE(SUM(cash_tips),0) cash, COALESCE(SUM(card_tips),0) card,
              COALESCE(SUM(hours),0) hours, COUNT(*) shifts
         FROM tips WHERE work_date BETWEEN ? AND ?`
    ).get(from, to);
    const expenses = Object.fromEntries(EXPENSE_STATUSES.map((s) => [s, { total: 0, count: 0 }]));
    for (const row of db.prepare(
      `SELECT status, SUM(amount) total, COUNT(*) count FROM expenses
        WHERE spent_on BETWEEN ? AND ? GROUP BY status`
    ).all(from, to)) expenses[row.status] = { total: row.total, count: row.count };

    const byStaff = db.prepare(
      `SELECT u.id, u.name, u.position, u.active,
              COALESCE(t.cash,0) cash_tips, COALESCE(t.card,0) card_tips,
              COALESCE(t.hours,0) hours, COALESCE(t.shifts,0) shifts,
              COALESCE(e.total,0) spendings, COALESCE(e.pending,0) pending_spendings
         FROM users u
         LEFT JOIN (SELECT user_id, SUM(cash_tips) cash, SUM(card_tips) card, SUM(hours) hours, COUNT(*) shifts
                      FROM tips WHERE work_date BETWEEN ? AND ? GROUP BY user_id) t ON t.user_id = u.id
         LEFT JOIN (SELECT user_id, SUM(CASE WHEN status != 'rejected' THEN amount ELSE 0 END) total,
                           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) pending
                      FROM expenses WHERE spent_on BETWEEN ? AND ? GROUP BY user_id) e ON e.user_id = u.id
        WHERE (u.active = 1 AND u.role = 'staff') OR t.shifts > 0 OR e.total > 0
        ORDER BY (COALESCE(t.cash,0) + COALESCE(t.card,0)) DESC, u.name`
    ).all(from, to, from, to);

    const daily = db.prepare(
      `SELECT work_date AS day, SUM(cash_tips + card_tips) AS total
         FROM tips WHERE work_date BETWEEN ? AND ? GROUP BY work_date ORDER BY work_date`
    ).all(from, to);

    const licenses = db.prepare('SELECT * FROM licenses ORDER BY expires_on').all()
      .map(licenseView).filter((l) => l.status !== 'ok');

    const shortagesOpen = db.prepare(
      `SELECT s.*, u.name AS user_name FROM shortages s JOIN users u ON u.id = s.user_id
        WHERE s.status = 'open' ORDER BY (s.level = 'out') DESC, s.id DESC LIMIT 20`
    ).all();

    return { from, to, tips, expenses, by_staff: byStaff, daily, licenses_attention: licenses, shortages_open: shortagesOpen };
  }));

  function csv(rows, columns) {
    const esc = (x) => {
      const s = x === null || x === undefined ? '' : String(x);
      const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; // keep spreadsheet formulas from running
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    return [columns.join(','), ...rows.map((r_) => columns.map((c) => esc(r_[c])).join(','))].join('\n');
  }

  r.get('/reports/tips.csv', requirePermission('view_reports'), h((req, res) => {
    const { from, to } = range(req.query);
    const rows = db.prepare(
      `SELECT t.work_date, u.name AS employee, t.shift, t.cash_tips, t.card_tips,
              t.cash_tips + t.card_tips AS total, t.hours, t.notes
         FROM tips t JOIN users u ON u.id = t.user_id
        WHERE t.work_date BETWEEN ? AND ? ORDER BY t.work_date, u.name`
    ).all(from, to);
    res.type('text/csv').attachment(`tips_${from}_to_${to}.csv`)
      .send(csv(rows, ['work_date', 'employee', 'shift', 'cash_tips', 'card_tips', 'total', 'hours', 'notes']));
  }));

  r.get('/reports/expenses.csv', requirePermission('view_reports'), h((req, res) => {
    const { from, to } = range(req.query);
    const rows = db.prepare(
      `SELECT e.spent_on, u.name AS employee, e.category, e.amount, e.description, e.status
         FROM expenses e JOIN users u ON u.id = e.user_id
        WHERE e.spent_on BETWEEN ? AND ? ORDER BY e.spent_on, u.name`
    ).all(from, to);
    res.type('text/csv').attachment(`spendings_${from}_to_${to}.csv`)
      .send(csv(rows, ['spent_on', 'employee', 'category', 'amount', 'description', 'status']));
  }));

  /* -------------------------------------------------------------- staff */

  r.get('/staff', requirePermission('manage_staff', 'view_reports'), h(() =>
    db.prepare('SELECT * FROM users ORDER BY role DESC, active DESC, name').all().map((u) => userPublic(u, db))));

  r.post('/staff', requirePermission('manage_staff'), h((req, res) => {
    const b = req.body || {};
    const pw = v.password(b.password);
    const info = db.prepare(
      `INSERT INTO users (name, email, phone, position, role, password_hash, must_change_password)
       VALUES (?, ?, ?, ?, 'staff', ?, 1)`
    ).run(v.text(b.name, 'Name', { max: 100 }), v.email(b.email), v.text(b.phone, 'Phone', { optional: true, max: 40 }),
      v.text(b.position, 'Position', { optional: true, max: 60 }), hashPassword(pw));
    const id = Number(info.lastInsertRowid);
    // Only the owner chooses permissions; anyone else adding staff gives the defaults.
    setPermissions(id, req.user.role === 'owner' && Array.isArray(b.permissions) ? b.permissions : DEFAULT_STAFF_PERMISSIONS);
    res.status(201);
    return userPublic(db.prepare('SELECT * FROM users WHERE id = ?').get(id), db);
  }));

  function editableStaff(req, res) {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
    if (!u) { res.status(404).json({ error: 'Not found.' }); return null; }
    if (u.role === 'owner' && req.user.id !== u.id) {
      res.status(403).json({ error: 'The owner account can only be changed by the owner.' }); return null;
    }
    return u;
  }

  r.put('/staff/:id', requirePermission('manage_staff'), h((req, res) => {
    const u = editableStaff(req, res);
    if (!u) return;
    const b = req.body || {};
    const active = u.role === 'owner' ? 1 : (b.active === undefined ? u.active : (b.active ? 1 : 0));
    db.prepare('UPDATE users SET name=?, email=?, phone=?, position=?, active=? WHERE id=?').run(
      v.text(b.name ?? u.name, 'Name', { max: 100 }), v.email(b.email ?? u.email),
      v.text(b.phone ?? u.phone, 'Phone', { optional: true, max: 40 }),
      v.text(b.position ?? u.position, 'Position', { optional: true, max: 60 }), active, u.id);
    if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    return userPublic(db.prepare('SELECT * FROM users WHERE id = ?').get(u.id), db);
  }));

  r.put('/staff/:id/permissions', requireOwner, h((req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
    if (!u) return res.status(404).json({ error: 'Not found.' });
    if (u.role === 'owner') throw new v.ValidationError('The owner always has every permission.');
    setPermissions(u.id, req.body?.permissions);
    return userPublic(u, db);
  }));

  r.post('/staff/:id/reset-password', requirePermission('manage_staff'), h((req, res) => {
    const u = editableStaff(req, res);
    if (!u) return;
    const pw = v.password(req.body?.password);
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?')
      .run(hashPassword(pw), u.id === req.user.id ? 0 : 1, u.id);
    if (u.id !== req.user.id) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    return { ok: true };
  }));

  /* ----------------------------------------------------------- licenses */

  function readLicense(b) {
    const issued = v.date(b.issued_on, 'Issue date', { optional: true });
    const expires = v.date(b.expires_on, 'Expiry date');
    if (issued && issued > expires) throw new v.ValidationError('Issue date must be before the expiry date.');
    return {
      name: v.text(b.name, 'License name', { max: 120 }),
      license_number: v.text(b.license_number, 'License number', { optional: true, max: 80 }),
      issuer: v.text(b.issuer, 'Issued by', { optional: true, max: 120 }),
      issued_on: issued, expires_on: expires,
      notes: v.text(b.notes, 'Notes', { optional: true, max: 1000 }),
    };
  }

  r.get('/licenses', requirePermission('manage_licenses'), h(() =>
    db.prepare('SELECT * FROM licenses ORDER BY expires_on').all().map(licenseView)));

  r.post('/licenses', requirePermission('manage_licenses'), h((req, res) => {
    const l = readLicense(req.body || {});
    const info = db.prepare(
      'INSERT INTO licenses (name, license_number, issuer, issued_on, expires_on, notes) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(l.name, l.license_number, l.issuer, l.issued_on, l.expires_on, l.notes);
    config.onLicensesChanged?.();
    res.status(201);
    return licenseView(db.prepare('SELECT * FROM licenses WHERE id = ?').get(info.lastInsertRowid));
  }));

  r.put('/licenses/:id', requirePermission('manage_licenses'), h((req, res) => {
    const row = db.prepare('SELECT * FROM licenses WHERE id = ?').get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Not found.' });
    const l = readLicense(req.body || {});
    db.prepare('UPDATE licenses SET name=?, license_number=?, issuer=?, issued_on=?, expires_on=?, notes=? WHERE id=?')
      .run(l.name, l.license_number, l.issuer, l.issued_on, l.expires_on, l.notes, row.id);
    config.onLicensesChanged?.();
    return licenseView(db.prepare('SELECT * FROM licenses WHERE id = ?').get(row.id));
  }));

  r.delete('/licenses/:id', requirePermission('manage_licenses'), h((req) => {
    const { changes } = db.prepare('DELETE FROM licenses WHERE id = ?').run(Number(req.params.id));
    return { ok: true, deleted: changes };
  }));

  /* ---------------------------------------------------------- shortages */

  const money2 = (n) => '$' + Number(n).toFixed(2);
  function shortageTitle(s, who) {
    if (s.level === 'bought') return `${who} bought ${s.item}${s.quantity ? ' (' + s.quantity + ')' : ''} — ${money2(s.cost)} to pay back`;
    if (s.level === 'out') return `OUT OF STOCK: ${s.item} (reported by ${who})`;
    return `Running low: ${s.item} (reported by ${who})`;
  }

  r.get('/shortages', requireAuth, h((req) => {
    const asked = req.query.user_id;
    let userId = req.user.id;
    if (asked && asked !== 'me') {
      if (!can(req, 'handle_shortages')) throw new v.ValidationError('You can only see your own reports.');
      userId = asked === 'all' ? null : Number(asked);
    }
    const status = req.query.status && req.query.status !== 'all' ? v.oneOf(req.query.status, 'Status', ['open', 'resolved']) : null;
    const args = [];
    let where = '1=1';
    if (userId) { where += ' AND s.user_id = ?'; args.push(userId); }
    if (status) { where += ' AND s.status = ?'; args.push(status); }
    return db.prepare(
      `SELECT s.*, u.name AS user_name, rv.name AS resolved_by_name, e.status AS payback_status
         FROM shortages s JOIN users u ON u.id = s.user_id
         LEFT JOIN users rv ON rv.id = s.resolved_by
         LEFT JOIN expenses e ON e.id = s.expense_id
        WHERE ${where} ORDER BY (s.status = 'open') DESC, (s.level = 'out') DESC, s.id DESC LIMIT 200`
    ).all(...args);
  }));

  r.post('/shortages', requirePermission('report_shortages'), h((req, res) => {
    const b = req.body || {};
    const s = {
      category: v.oneOf(b.category, 'Category', SHORTAGE_CATEGORIES) === 'Other'
        ? v.text(b.other_category, 'Category name (you chose Other)', { max: 60 })
        : b.category,
      item: v.text(b.item, 'What is short (e.g. Blue Mist, ice, Red Bull)', { max: 120 }),
      level: v.oneOf(b.level, 'Status', Object.keys(SHORTAGE_LEVELS)),
      quantity: v.text(b.quantity, 'Quantity', { optional: true, max: 60 }),
      notes: v.text(b.notes, 'Details', { optional: true, max: 1000 }),
      cost: null, expense_id: null,
    };
    const bought = s.level === 'bought';
    if (bought) {
      s.cost = v.money(b.cost, 'How much you paid');
      if (!s.cost) throw new v.ValidationError('Enter how much you paid, so the owner can pay you back.');
    }

    db.exec('BEGIN');
    try {
      if (bought) {
        // The purchase becomes a spending waiting for approval, so the owner can pay it back.
        const exp = db.prepare("INSERT INTO expenses (user_id, spent_on, category, amount, description) VALUES (?, ?, ?, ?, ?)")
          .run(req.user.id, todayLocal(), SHORTAGE_EXPENSE_CATEGORY[s.category] || 'Other', s.cost,
            `Bought ${s.item}${s.quantity ? ' (' + s.quantity + ')' : ''} — shortage report${s.notes ? ': ' + s.notes : ''}`.slice(0, 500));
        s.expense_id = Number(exp.lastInsertRowid);
      }
      var info = db.prepare(
        `INSERT INTO shortages (user_id, category, item, level, quantity, cost, expense_id, notes, status, resolved_by, resolved_at, resolution_note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(req.user.id, s.category, s.item, s.level, s.quantity, s.cost, s.expense_id, s.notes,
        bought ? 'resolved' : 'open', bought ? req.user.id : null, bought ? new Date().toISOString() : null,
        bought ? `Bought by ${req.user.name}` : null);
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }

    // Tell the owner (and anyone allowed to handle shortages) right away.
    const title = shortageTitle(s, req.user.name);
    const body = [
      `What: ${s.item} (${s.category})`,
      `Status: ${SHORTAGE_LEVELS[s.level].replace('I bought', 'Bought')}`,
      s.quantity ? `Quantity: ${s.quantity}` : null,
      bought ? `Paid: ${money2(s.cost)} — waiting for your approval under "Approve spendings"` : null,
      s.notes ? `Details: ${s.notes}` : null,
      `Reported by: ${req.user.name}${req.user.position ? ' (' + req.user.position + ')' : ''}`,
    ].filter(Boolean).join('\n');
    const notify = db.prepare('INSERT INTO notifications (user_id, title, body, link) VALUES (?, ?, ?, ?)');
    for (const u of db.prepare(
      `SELECT DISTINCT u.id FROM users u
         LEFT JOIN user_permissions p ON p.user_id = u.id AND p.permission = 'handle_shortages'
        WHERE u.active = 1 AND u.id != ? AND (u.role = 'owner' OR p.user_id IS NOT NULL)`
    ).all(req.user.id)) notify.run(u.id, title, body, bought ? '#approvals' : '#shortages');
    config.emailOwner?.(title, body);

    res.status(201);
    return db.prepare('SELECT * FROM shortages WHERE id = ?').get(info.lastInsertRowid);
  }));

  r.post('/shortages/:id/resolve', requirePermission('handle_shortages'), h((req, res) => {
    const row = db.prepare('SELECT * FROM shortages WHERE id = ?').get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Not found.' });
    const status = v.oneOf(req.body?.status || 'resolved', 'Status', ['open', 'resolved']);
    const note = v.text(req.body?.note, 'Note', { optional: true, max: 500 });
    if (status === 'resolved') {
      db.prepare('UPDATE shortages SET status = ?, resolved_by = ?, resolved_at = ?, resolution_note = ? WHERE id = ?')
        .run(status, req.user.id, new Date().toISOString(), note, row.id);
      if (row.user_id !== req.user.id) {
        db.prepare('INSERT INTO notifications (user_id, title, body, link) VALUES (?, ?, ?, ?)').run(
          row.user_id, `Your shortage report was handled: ${row.item}`,
          note ? `${req.user.name}: ${note}` : `Marked as resolved by ${req.user.name}.`, '#shortages');
      }
    } else {
      db.prepare("UPDATE shortages SET status = 'open', resolved_by = NULL, resolved_at = NULL, resolution_note = NULL WHERE id = ?").run(row.id);
    }
    return db.prepare('SELECT * FROM shortages WHERE id = ?').get(row.id);
  }));

  r.delete('/shortages/:id', requireAuth, h((req, res) => {
    const found = ownedOrOwner('shortages', req);
    if (found.error) return res.status(found.status).json({ error: found.error });
    const s = found.row;
    const payback = s.expense_id ? db.prepare('SELECT status FROM expenses WHERE id = ?').get(s.expense_id) : null;
    const editable = s.level === 'bought' ? !payback || payback.status === 'pending' : s.status === 'open';
    if (!editable && req.user.role !== 'owner') {
      return res.status(400).json({ error: 'This report was already handled and can no longer be deleted.' });
    }
    // A purchase nobody has reviewed yet goes away with its report.
    if (payback?.status === 'pending') db.prepare('DELETE FROM expenses WHERE id = ?').run(s.expense_id);
    db.prepare('DELETE FROM shortages WHERE id = ?').run(s.id);
    return { ok: true };
  }));

  /* ------------------------------------------------------ notifications */

  r.get('/notifications', requireAuth, h((req) => ({
    unread: db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(req.user.id).n,
    items: db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(req.user.id),
  })));

  r.post('/notifications/read-all', requireAuth, h((req) => {
    db.prepare("UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL").run(req.user.id);
    return { ok: true };
  }));

  /* -------------------------------------------------------------- site */

  r.put('/site', requirePermission('edit_website'), h((req) => {
    const up = db.prepare('INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const key of Object.keys(DEFAULT_SITE)) {
      if (req.body && key in req.body) up.run(key, v.text(req.body[key], key, { optional: true, max: 4000 }) || '');
    }
    return Object.fromEntries(db.prepare('SELECT key, value FROM site_settings').all().map((x) => [x.key, x.value]));
  }));

  r.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  return r;
}

module.exports = { createApi, SHIFTS, EXPENSE_CATEGORIES };
