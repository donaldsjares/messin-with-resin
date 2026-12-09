'use strict';

/* Commission-requests API.
 *   POST /api/commissions { name, email, phone, occasion, budget, details }
 *        (public) -> { ok: true }   Stores the request and emails the owner.
 *   GET  /api/commissions            (owner) -> { commissions: [...] } newest first
 *   POST /api/commissions { id, status }  (owner) -> { commission }
 *        status: 'new' | 'handled' | 'archived'
 *
 * The public submit path is how the storefront's "Custom Commission" form
 * reaches the shop. The record is always stored (so a request is never lost),
 * and an owner email is sent best-effort when email is configured. */

var crypto = require('crypto');
var auth = require('../lib/auth');
var commissions = require('../lib/commissions');
var email = require('../lib/email');

function clean(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max || 500);
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var VALID_STATUS = { 'new': 1, handled: 1, archived: 1 };

function ownerEmailHtml(c) {
  function row(label, value) {
    if (!value) return '';
    return '<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">' +
      escapeHtml(label) + '</td><td style="padding:4px 0;color:#111827">' + escapeHtml(value) + '</td></tr>';
  }
  return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#111827">' +
    '<h2 style="margin:0 0 4px">New commission request</h2>' +
    '<p style="margin:0 0 16px;color:#6b7280">A customer submitted the Custom Commission form on your website.</p>' +
    '<table style="border-collapse:collapse">' +
    row('Name', c.name) + row('Email', c.email) + row('Phone', c.phone) +
    row('Occasion', c.occasion) + row('Budget', c.budget) +
    '</table>' +
    '<p style="margin:16px 0 4px;color:#6b7280">Details</p>' +
    '<div style="white-space:pre-wrap;padding:12px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px">' +
    escapeHtml(c.details || '') + '</div>' +
    '<p style="margin:16px 0 0;color:#6b7280;font-size:12px">Reply directly to this email to reach the customer.</p>' +
    '</div>';
}

module.exports = async function handler(req, res) {
  // Owner: list all requests.
  if (req.method === 'GET') {
    if (!auth.isAuthed(req)) return res.status(401).json({ error: 'Unauthorized.' });
    try {
      var list = await commissions.listCommissions(200);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ commissions: list });
    } catch (e) {
      return res.status(500).json({ error: 'Failed to load commission requests.' });
    }
  }

  if (req.method === 'POST') {
    var body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch (e) { body = null; }
    }
    if (!body || typeof body !== 'object') {
      return res.status(400).json({ error: 'Expected a JSON body.' });
    }

    // Owner: update a request's status.
    if (auth.isAuthed(req) && body.id && body.status) {
      if (!VALID_STATUS[body.status]) {
        return res.status(400).json({ error: 'status must be new, handled, or archived.' });
      }
      try {
        var updated = await commissions.updateCommission(String(body.id), { status: body.status });
        if (!updated) return res.status(404).json({ error: 'Request not found.' });
        return res.status(200).json({ commission: updated });
      } catch (e) {
        return res.status(500).json({ error: 'Failed to update request.' });
      }
    }

    // Public: a new commission submission.
    var record = {
      id: 'cmr_' + crypto.randomBytes(9).toString('hex'),
      createdAt: new Date().toISOString(),
      status: 'new',
      name: clean(body.name, 120),
      email: clean(body.email, 200),
      phone: clean(body.phone, 40),
      occasion: clean(body.occasion, 120),
      budget: clean(body.budget, 80),
      details: clean(body.details, 4000)
    };
    if (!record.name || !record.details || (!record.email && !record.phone)) {
      return res.status(400).json({ error: 'Please include your name, a way to reach you, and some details.' });
    }

    var stored = false;
    try {
      await commissions.createCommission(record);
      stored = true;
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('Commission store failed:', e.message);
    }

    var emailed = false;
    try {
      var r = await email.send({
        subject: 'New commission request — ' + record.name,
        html: ownerEmailHtml(record),
        replyTo: record.email || undefined
      });
      emailed = !!(r && r.id);
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('Commission email failed:', e.message);
    }

    // Only fail the request if it was neither saved nor emailed — otherwise the
    // owner has it one way or another.
    if (!stored && !emailed) {
      return res.status(502).json({ error: 'Could not submit your request. Please email us directly.' });
    }
    return res.status(200).json({ ok: true });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'Method not allowed.' });
};
