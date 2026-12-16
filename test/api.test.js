'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server');
const { openDatabase } = require('../src/db');
const { checkLicenses } = require('../src/reminders');

function setup() {
  const db = openDatabase(':memory:');
  const sentMail = [];
  const mailer = { enabled: true, send: async (m) => { sentMail.push(m); } };
  const { app } = createApp({
    db, mailer, quiet: true,
    env: { OWNER_EMAIL: 'boss@test.com', OWNER_PASSWORD: 'ownerpass1', NOTIFY_EMAILS: 'manager@test.com' },
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;

  /** A tiny client that keeps its own session cookie. */
  function client() {
    let cookie = '';
    const call = async (method, path, body) => {
      const res = await fetch(base + path, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const type = res.headers.get('content-type') || '';
      return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
    };
    return {
      get: (p) => call('GET', p), post: (p, b) => call('POST', p, b ?? {}), put: (p, b) => call('PUT', p, b), del: (p) => call('DELETE', p),
      login: (email, password) => call('POST', '/auth/login', { email, password }),
    };
  }
  return { db, server, client, sentMail };
}

const ymdOffset = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('staff portal end to end', async (t) => {
  const { db, server, client, sentMail } = setup();
  t.after(() => server.close());

  const owner = client();
  assert.equal((await owner.login('boss@test.com', 'wrong')).status, 401);
  assert.equal((await owner.login('BOSS@test.com', 'ownerpass1')).status, 200);
  const me = await owner.get('/me');
  assert.equal(me.body.role, 'owner');
  assert.ok(me.body.permissions.includes('manage_licenses'));

  await t.test('owner adds staff with chosen permissions', async () => {
    const r = await owner.post('/staff', {
      name: 'Sam Server', email: 'sam@test.com', position: 'Hookah server', password: 'temp-pass-1',
      permissions: ['log_tips', 'log_expenses'],
    });
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.permissions.sort(), ['log_expenses', 'log_tips']);
    const dup = await owner.post('/staff', { name: 'X', email: 'sam@test.com', password: 'temp-pass-1' });
    assert.equal(dup.status, 400);
  });

  const sam = client();
  await t.test('staff signs in, must change password, logs tips and spendings', async () => {
    const login = await sam.login('sam@test.com', 'temp-pass-1');
    assert.equal(login.body.must_change_password, true);
    assert.equal((await sam.post('/me/password', { current_password: 'temp-pass-1', new_password: 'short' })).status, 400);
    assert.equal((await sam.post('/me/password', { current_password: 'temp-pass-1', new_password: 'sam-new-pass' })).status, 200);

    const tip = await sam.post('/tips', { work_date: ymdOffset(0), shift: 'evening', cash_tips: 80.5, card_tips: 40, hours: 6 });
    assert.equal(tip.status, 201);
    assert.equal((await sam.post('/tips', { work_date: ymdOffset(0), cash_tips: 0, card_tips: 0 })).status, 400);
    assert.equal((await sam.post('/tips', { work_date: ymdOffset(2), cash_tips: 5 })).status, 400, 'no future tips');

    const exp = await sam.post('/expenses', { spent_on: ymdOffset(0), category: 'Hookah / Coals', amount: 22.4, description: 'Coal' });
    assert.equal(exp.status, 201);
    assert.equal(exp.body.status, 'pending');
  });

  await t.test('staff cannot see others, the dashboard, licenses or staff list', async () => {
    assert.equal((await sam.get('/tips?user_id=all')).status, 400);
    assert.equal((await sam.get('/dashboard')).status, 403);
    assert.equal((await sam.get('/licenses')).status, 403);
    assert.equal((await sam.post('/staff', { name: 'Y', email: 'y@test.com', password: 'whatever1' })).status, 403);
    assert.equal((await sam.put('/staff/2/permissions', { permissions: ['view_reports'] })).status, 403, 'cannot grant self permissions');
    const mine = await sam.get('/tips');
    assert.equal(mine.body.length, 1);
  });

  await t.test('owner sees everything on the dashboard and approves spendings', async () => {
    const d = await owner.get('/dashboard');
    assert.equal(d.status, 200);
    assert.equal(d.body.tips.cash, 80.5);
    assert.equal(d.body.tips.card, 40);
    assert.equal(d.body.expenses.pending.count, 1);
    const samRow = d.body.by_staff.find((s) => s.name === 'Sam Server');
    assert.equal(samRow.cash_tips + samRow.card_tips, 120.5);

    const [exp] = (await owner.get('/expenses?user_id=all&status=pending')).body;
    assert.equal((await owner.post(`/expenses/${exp.id}/review`, { status: 'approved' })).body.status, 'approved');
    // Sam gets notified and can no longer edit it.
    const n = await sam.get('/notifications');
    assert.equal(n.body.unread, 1);
    assert.match(n.body.items[0].title, /approved/);
    assert.equal((await sam.put(`/expenses/${exp.id}`, { spent_on: ymdOffset(0), category: 'Other', amount: 1 })).status, 400);

    const csv = await owner.get('/reports/tips.csv');
    assert.match(csv.body, /Sam Server,evening,80.5,40,120.5,6/);
  });

  await t.test('owner grants a permission and it takes effect', async () => {
    const samId = (await sam.get('/me')).body.id;
    const r = await owner.put(`/staff/${samId}/permissions`, { permissions: ['log_tips', 'log_expenses', 'view_reports', 'bogus'] });
    assert.deepEqual(r.body.permissions.sort(), ['log_expenses', 'log_tips', 'view_reports']);
    assert.equal((await sam.get('/dashboard')).status, 200);
    // Taking it away again.
    await owner.put(`/staff/${samId}/permissions`, { permissions: ['log_tips'] });
    assert.equal((await sam.get('/dashboard')).status, 403);
    assert.equal((await sam.post('/expenses', { spent_on: ymdOffset(0), category: 'Other', amount: 3 })).status, 403);
  });

  await t.test('turning off a staff member signs them out', async () => {
    const samId = (await sam.get('/me')).body.id;
    await owner.put(`/staff/${samId}`, { active: false });
    assert.equal((await sam.get('/me')).status, 401);
    assert.equal((await sam.login('sam@test.com', 'sam-new-pass')).status, 403);
  });

  await t.test('licenses: reminder one week before expiry, sent once', async () => {
    const lic = await owner.post('/licenses', { name: 'Tobacco license', license_number: 'TB-1', expires_on: ymdOffset(7) });
    assert.equal(lic.status, 201);
    assert.equal(lic.body.status, 'expiring');
    await owner.post('/licenses', { name: 'Liquor license', expires_on: ymdOffset(40) });
    await new Promise((r) => setTimeout(r, 50)); // the save triggers a check in the background

    const n = await owner.get('/notifications');
    const titles = n.body.items.map((i) => i.title);
    assert.ok(titles.some((x) => /Tobacco license expires in 7 days/.test(x)), titles.join(' | '));
    assert.ok(!titles.some((x) => /Liquor/.test(x)));
    assert.equal(sentMail.length, 1);
    assert.deepEqual(sentMail[0].to.sort(), ['boss@test.com', 'manager@test.com']);

    // Running the check again sends nothing new.
    assert.equal((await checkLicenses(db, { send: async () => {} }, { reminderDays: 7 })).length, 0);

    // Day before: a second reminder. After expiry: a third.
    const d1 = await checkLicenses(db, { send: async () => {} }, { reminderDays: 7, today: ymdOffset(6) });
    assert.deepEqual(d1.map((x) => x.kind), ['before_1d']);
    const exp = await checkLicenses(db, { send: async () => {} }, { reminderDays: 7, today: ymdOffset(8) });
    assert.deepEqual(exp.map((x) => x.kind), ['expired']);

    // Renewing (new expiry date) starts the reminders over.
    await owner.put(`/licenses/${lic.body.id}`, { name: 'Tobacco license', expires_on: ymdOffset(365) });
    const later = await checkLicenses(db, { send: async () => {} }, { reminderDays: 7, today: ymdOffset(360) });
    assert.deepEqual(later.filter((x) => x.license_id === lic.body.id).map((x) => x.kind), ['before_7d']);

    const dash = await owner.get('/dashboard');
    assert.equal(dash.body.licenses_attention.length, 0);
  });

  await t.test('website text is public, editing needs permission', async () => {
    const pub = client();
    assert.equal((await pub.get('/site')).body.business_name, 'Champions');
    assert.equal((await pub.put('/site', { tagline: 'x' })).status, 401);
    const r = await owner.put('/site', { tagline: 'Best hookah in town', unknown_key: 'ignored' });
    assert.equal(r.body.tagline, 'Best hookah in town');
    assert.equal(r.body.unknown_key, undefined);
  });

  await t.test('shortages: staff report supplies, owner is notified; purchases become paybacks', async () => {
    const add = await owner.post('/staff', { name: 'Rita Runner', email: 'rita@test.com', password: 'rita-pass-1' });
    assert.ok(add.body.permissions.includes('report_shortages'), 'new staff can report shortages by default');
    const rita = client();
    await rita.login('rita@test.com', 'rita-pass-1');
    sentMail.length = 0;

    assert.equal((await rita.post('/shortages', { category: 'Ice', level: 'out' })).status, 400, 'item is required');
    assert.equal((await rita.post('/shortages', { category: 'Ice', item: 'Ice', level: 'bought' })).status, 400, 'purchase needs a cost');

    const flavor = await rita.post('/shortages', { category: 'Hookah flavor', item: 'Blue Mist', level: 'out' });
    assert.equal(flavor.status, 201);
    assert.equal(flavor.body.status, 'open');
    const low = await rita.post('/shortages', { category: 'Drinks', item: 'Red Bull', level: 'low', quantity: '3 cans left' });
    assert.equal(low.status, 201);
    const ice = await rita.post('/shortages', { category: 'Ice', item: 'Ice', level: 'bought', quantity: '2 bags', cost: 9.5 });
    assert.equal(ice.status, 201);
    assert.equal(ice.body.status, 'resolved', 'buying it fixes the shortage');
    assert.ok(ice.body.expense_id, 'purchase is linked to a spending');

    // Owner is told about all three, in the portal and by email.
    const titles = (await owner.get('/notifications')).body.items.map((i) => i.title);
    assert.ok(titles.includes('OUT OF STOCK: Blue Mist (reported by Rita Runner)'), titles.join(' | '));
    assert.ok(titles.includes('Running low: Red Bull (reported by Rita Runner)'));
    assert.ok(titles.includes('Rita Runner bought Ice (2 bags) — $9.50 to pay back'));
    assert.equal(sentMail.length, 3);

    // The purchase waits for approval as a spending, so Rita can be paid back.
    const pending = (await owner.get('/expenses?user_id=all&status=pending')).body.find((e) => e.id === ice.body.expense_id);
    assert.equal(pending.amount, 9.5);
    assert.equal(pending.category, 'Food & Ingredients');
    assert.match(pending.description, /Bought Ice \(2 bags\)/);
    await owner.post(`/expenses/${pending.id}/review`, { status: 'approved' });
    const mine = (await rita.get('/shortages?status=all')).body;
    assert.equal(mine.find((x) => x.id === ice.body.id).payback_status, 'approved');
    assert.equal((await rita.del(`/shortages/${ice.body.id}`)).status, 400, 'cannot delete once paid back');

    // Staff see only their own; they cannot list everyone's or resolve.
    assert.equal((await rita.get('/shortages?user_id=all')).status, 400);
    assert.equal((await rita.post(`/shortages/${flavor.body.id}/resolve`, {})).status, 403);

    const dash = await owner.get('/dashboard');
    assert.deepEqual(dash.body.shortages_open.map((x) => x.item), ['Blue Mist', 'Red Bull'], 'out of stock first; purchases not listed');

    const res = await owner.post(`/shortages/${flavor.body.id}/resolve`, { status: 'resolved', note: 'Ordered 2 boxes' });
    assert.equal(res.body.status, 'resolved');
    const rn = (await rita.get('/notifications')).body.items;
    assert.ok(rn.some((n) => /handled: Blue Mist/.test(n.title) && /Ordered 2 boxes/.test(n.body)));

    // "Other" needs the waiter to write the category themselves.
    assert.equal((await rita.post('/shortages', { category: 'Other', item: 'Bleach', level: 'low' })).status, 400);
    const other = await rita.post('/shortages', { category: 'Other', other_category: 'Cleaning', item: 'Bleach', level: 'bought', cost: 4 });
    assert.equal(other.body.category, 'Cleaning');
    assert.equal((await rita.get('/expenses')).body.find((e) => e.id === other.body.expense_id).category, 'Other');

    // Deleting an unreviewed purchase removes its spending too.
    const cups = await rita.post('/shortages', { category: 'Supplies (cups, foil, hoses…)', item: 'Cups', level: 'bought', cost: 6 });
    assert.equal((await rita.del(`/shortages/${cups.body.id}`)).status, 200);
    assert.ok(!(await rita.get('/expenses')).body.some((e) => e.id === cups.body.expense_id));
  });

  await t.test('non-JSON writes are refused', async () => {
    const res = await fetch(server.address() && `http://127.0.0.1:${server.address().port}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=a&password=b',
    });
    assert.equal(res.status, 415);
  });
});
