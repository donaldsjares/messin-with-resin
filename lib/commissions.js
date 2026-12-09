'use strict';

/* Commission-request storage. Each request is a JSON document; in production it
 * lives in Upstash Redis (KV) under mwr:commission:<id>, with mwr:commissions
 * holding a list of ids newest-first. Locally (no KV) it falls back to
 * data/commissions.json so `vercel dev` works. Mirrors lib/orders.js. */

var fs = require('fs');
var path = require('path');

var INDEX = 'mwr:commissions';
var DOC = 'mwr:commission:';

function kvUrl() {
  return process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
}
function kvToken() {
  return process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
}
function hasKV() {
  return !!(kvUrl() && kvToken());
}

function authHeaders() {
  return { Authorization: 'Bearer ' + kvToken() };
}

async function kvCmd(pathParts, body) {
  var url = kvUrl() + '/' + pathParts.map(encodeURIComponent).join('/');
  var opts = { headers: authHeaders() };
  if (body !== undefined) {
    opts.method = 'POST';
    opts.headers['Content-Type'] = 'text/plain';
    opts.body = body;
  }
  var res = await fetch(url, opts);
  if (!res.ok) throw new Error('KV ' + pathParts[0] + ' failed: ' + res.status);
  return res.json();
}

var FILE = path.join(process.cwd(), 'data', 'commissions.json');

function fileAll() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8')).commissions || [];
  } catch (e) {
    return [];
  }
}
function fileWrite(list) {
  fs.writeFileSync(FILE, JSON.stringify({ commissions: list }, null, 2) + '\n');
}

async function createCommission(c) {
  if (hasKV()) {
    await kvCmd(['set', DOC + c.id], JSON.stringify(c));
    await kvCmd(['lpush', INDEX, c.id]);
    return c;
  }
  var all = fileAll();
  all.unshift(c);
  fileWrite(all);
  return c;
}

async function getCommission(id) {
  if (hasKV()) {
    var data = await kvCmd(['get', DOC + id]);
    return data && data.result ? JSON.parse(data.result) : null;
  }
  var found = null;
  fileAll().forEach(function (c) { if (c.id === id) found = c; });
  return found;
}

async function updateCommission(id, patch) {
  var existing = await getCommission(id);
  if (!existing) return null;
  var merged = Object.assign({}, existing, patch);
  if (hasKV()) {
    await kvCmd(['set', DOC + id], JSON.stringify(merged));
    return merged;
  }
  var all = fileAll().map(function (c) { return c.id === id ? merged : c; });
  fileWrite(all);
  return merged;
}

async function listCommissions(limit) {
  var max = limit || 200;
  if (hasKV()) {
    var idx = await kvCmd(['lrange', INDEX, '0', String(max - 1)]);
    var ids = (idx && idx.result) || [];
    var docs = await Promise.all(ids.map(function (id) { return getCommission(id); }));
    return docs.filter(Boolean);
  }
  return fileAll().slice(0, max);
}

module.exports = {
  createCommission: createCommission,
  getCommission: getCommission,
  updateCommission: updateCommission,
  listCommissions: listCommissions,
  hasKV: hasKV
};
