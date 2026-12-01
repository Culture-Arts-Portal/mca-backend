// src/modules/notifications/onStatusChange.js
// Person 6's status hook. Person 3's updateStatus and the submit call it AFTER the new status and its
// history row are saved, without waiting for it (API.md, "Notifications and the status hook"):
//
//   onStatusChange(application, from, to, actor, comment, extra).catch(...)
//
//   application  the application as saved
//   from, to     the old and new status, e.g. 'UNDER_REVIEW', 'APPROVED_FOR_PAYMENT'
//   actor        who made the change: { id, name, role }; the system is { id: null, name: 'System', role: 'SYSTEM' }
//   comment      the officer's comment, or null
//   extra        anything else, e.g. { declaration } at submit
//
// For now it does nothing (a "no-op"), so Person 3 can wire in the call today. Emails (Week 5),
// invoices and receipts (Week 4) and the GS documents (Week 6) are added here later.
// Rules for later: never throw back to the caller, never write a status directly
// (use Person 3's applyStatusChange), never log personal data.

const SYSTEM_ACTOR = Object.freeze({ id: null, name: 'System', role: 'SYSTEM' });

async function onStatusChange(application, from, to, actor, comment, extra = {}) {
  // Nothing yet.
}

module.exports = { onStatusChange, SYSTEM_ACTOR };
