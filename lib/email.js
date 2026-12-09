'use strict';

/* Minimal transactional-email helper — plain fetch against the Resend API, no
 * SDK (matching lib/stripe.js / lib/usps.js). Used to notify the owner of new
 * commission requests (and, later, orders).
 *
 * Configure via env:
 *   RESEND_API_KEY  — re_…           (required to send; absent = emails skipped)
 *   NOTIFY_FROM     — verified sender, e.g. "Messin With Resin <hello@messinwithresintx.com>"
 *   NOTIFY_EMAIL    — the owner's inbox that notifications go to
 *
 * Everything degrades gracefully: isConfigured() lets callers store data and
 * carry on when email isn't set up, and send() resolves to { skipped: true }
 * instead of throwing so a failed email never loses the underlying record.
 */

var API = 'https://api.resend.com/emails';

function apiKey() { return process.env.RESEND_API_KEY || ''; }
function from() { return process.env.NOTIFY_FROM || 'Messin With Resin <onboarding@resend.dev>'; }
function ownerInbox() { return process.env.NOTIFY_EMAIL || ''; }

function isConfigured() {
  return !!(apiKey() && ownerInbox());
}

/* Send one email. Resolves { id } on success, { skipped, reason } when email
 * isn't configured, or { error } on a send failure — never throws. */
async function send(opts) {
  if (!isConfigured()) return { skipped: true, reason: 'email not configured' };
  var payload = {
    from: from(),
    to: opts.to || [ownerInbox()],
    subject: opts.subject || '(no subject)',
    html: opts.html || ''
  };
  if (opts.replyTo) payload.reply_to = opts.replyTo;
  try {
    var res = await fetch(API, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    var data = await res.json().catch(function () { return null; });
    if (!res.ok) {
      var msg = (data && data.message) || ('Resend error ' + res.status);
      if (typeof console !== 'undefined') console.warn('Email send failed:', msg);
      return { error: msg };
    }
    return { id: data && data.id };
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('Email send threw:', e.message);
    return { error: e.message };
  }
}

/* Owner inbox (for callers that want to address it explicitly). */
function owner() { return ownerInbox(); }

module.exports = {
  isConfigured: isConfigured,
  send: send,
  owner: owner
};
