'use strict';

/**
 * Every permission the owner can grant to a staff member.
 * The owner always has all of them.
 */
const PERMISSIONS = {
  log_tips:        'Enter their own tips',
  log_expenses:    'Enter their own spendings',
  view_reports:    'See the dashboard and everyone\'s tips & spendings',
  approve_expenses:'Approve or reject spendings',
  report_shortages:'Report shortages (cash short, supplies running out)',
  handle_shortages:'See and resolve shortage reports, and get notified',
  manage_staff:    'Add staff, edit their details and reset passwords',
  manage_licenses: 'Add and edit business licenses',
  edit_website:    'Edit the public website (hours, menu, contact)',
};

const ALL_PERMISSIONS = Object.keys(PERMISSIONS);

/** What a newly added staff member gets unless the owner picks otherwise. */
const DEFAULT_STAFF_PERMISSIONS = ['log_tips', 'log_expenses', 'report_shortages'];

module.exports = { PERMISSIONS, ALL_PERMISSIONS, DEFAULT_STAFF_PERMISSIONS };
