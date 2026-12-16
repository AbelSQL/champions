'use strict';
/**
 * Fills the database with sample staff, tips, spendings and licenses so you can
 * try the portal. Run once:  npm run demo
 * Every sample staff member's password is:  demo-pass-1
 */
const path = require('node:path');
const { openDatabase, seed } = require('../src/db');
const { hashPassword } = require('../src/passwords');

const db = openDatabase(process.env.DB_FILE || path.join(__dirname, '..', 'data', 'champions.db'));
seed(db, { ownerEmail: (process.env.OWNER_EMAIL || 'owner@champions.local').toLowerCase(), ownerPassword: process.env.OWNER_PASSWORD || 'owner-pass-1' });

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysFromNow = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };

const staff = [
  ['Layla Haddad', 'layla@champions.local', 'Manager', ['log_tips', 'log_expenses', 'report_shortages', 'view_reports', 'approve_expenses', 'handle_shortages']],
  ['Omar Saleh', 'omar@champions.local', 'Hookah master', ['log_tips', 'log_expenses', 'report_shortages']],
  ['Maria Lopez', 'maria@champions.local', 'Waiter', ['log_tips', 'log_expenses', 'report_shortages']],
  ['Jake Turner', 'jake@champions.local', 'Bartender', ['log_tips', 'report_shortages']],
];
const ids = [];
for (const [name, email, position, perms] of staff) {
  let row = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (!row) {
    const info = db.prepare("INSERT INTO users (name, email, position, role, password_hash) VALUES (?, ?, ?, 'staff', ?)")
      .run(name, email, position, hashPassword('demo-pass-1'));
    row = { id: Number(info.lastInsertRowid) };
    for (const p of perms) db.prepare('INSERT INTO user_permissions (user_id, permission) VALUES (?, ?)').run(row.id, p);
  }
  ids.push(row.id);
}

if (!db.prepare('SELECT COUNT(*) n FROM tips').get().n) {
  const ins = db.prepare('INSERT INTO tips (user_id, work_date, shift, cash_tips, card_tips, hours) VALUES (?, ?, ?, ?, ?, ?)');
  for (let day = -34; day <= 0; day++) {
    const weekend = [5, 6].includes(new Date(daysFromNow(day) + 'T12:00:00').getDay());
    ids.forEach((id, i) => {
      if ((day + i) % 3 === 0) return; // days off
      const base = (weekend ? 70 : 35) + i * 6;
      ins.run(id, daysFromNow(day), 'evening', Math.round(base * (0.6 + Math.random() * 0.6)), Math.round(base * (0.4 + Math.random() * 0.5)), weekend ? 8 : 6);
    });
  }
  const exp = db.prepare('INSERT INTO expenses (user_id, spent_on, category, amount, description, status) VALUES (?, ?, ?, ?, ?, ?)');
  exp.run(ids[1], daysFromNow(-12), 'Hookah / Coals', 48.5, 'Natural coconut coals, 2 boxes', 'approved');
  exp.run(ids[2], daysFromNow(-6), 'Food & Ingredients', 23.1, 'Lemons and mint (ran out)', 'approved');
  exp.run(ids[1], daysFromNow(-2), 'Supplies', 35, 'Hoses and foil', 'pending');
  exp.run(ids[2], daysFromNow(-1), 'Transport', 18.75, 'Taxi for supply pickup', 'pending');
  exp.run(ids[0], daysFromNow(-3), 'Cleaning', 12.4, 'Glass cleaner', 'rejected');
}

if (!db.prepare('SELECT COUNT(*) n FROM shortages').get().n) {
  const ins = db.prepare("INSERT INTO shortages (user_id, kind, item, amount, urgent, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now', ?))");
  ins.run(ids[1], 'stock', 'Coconut coal', null, 1, 'Only half a box left for tonight.', '-2 hours');
  ins.run(ids[3], 'cash', 'Cash register', 18, 0, 'Bar register $18 short at closing. Counted twice.', '-20 hours');
  const owner = db.prepare("SELECT id FROM users WHERE role = 'owner'").get().id;
  const notify = db.prepare('INSERT INTO notifications (user_id, title, body, link) VALUES (?, ?, ?, ?)');
  notify.run(owner, 'Cash short $18.00 (reported by Jake Turner)', 'Type: Cash short (register)\nAmount short: $18.00\nDetails: Bar register $18 short at closing. Counted twice.', '#shortages');
  notify.run(owner, 'URGENT — Running out: Coconut coal (reported by Omar Saleh)', 'Type: Supplies low / out\nWhat: Coconut coal\nDetails: Only half a box left for tonight.', '#shortages');
}

if (!db.prepare('SELECT COUNT(*) n FROM licenses').get().n) {
  const ins = db.prepare('INSERT INTO licenses (name, license_number, issuer, issued_on, expires_on) VALUES (?, ?, ?, ?, ?)');
  ins.run('Tobacco / Hookah license', 'TOB-2291', 'State Revenue Department', daysFromNow(-360), daysFromNow(6));
  ins.run('Food service permit', 'FS-55120', 'County Health Department', daysFromNow(-200), daysFromNow(165));
  ins.run('Liquor license', 'LQ-8812', 'State Alcohol Board', daysFromNow(-300), daysFromNow(64));
  ins.run('Fire safety certificate', 'FIRE-301', 'City Fire Marshal', daysFromNow(-100), daysFromNow(265));
}

console.log('Sample data added.');
console.log('Owner:  ', db.prepare("SELECT email FROM users WHERE role='owner'").get().email, ' (password from OWNER_PASSWORD, or owner-pass-1 if this script created the owner)');
console.log('Staff:   layla@ / omar@ / maria@ / jake@champions.local  — password: demo-pass-1');
