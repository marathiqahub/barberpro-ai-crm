'use strict';
const crypto = require('node:crypto');

function signature(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function createUnsubscribeToken(payload, secret) {
  if (!secret || typeof secret !== 'string') throw new TypeError('Unsubscribe signing secret is required.');
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return encoded + '.' + signature(encoded, secret);
}

function verifyUnsubscribeToken(token, secret, now = Date.now()) {
  if (typeof token !== 'string' || !secret || typeof secret !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = Buffer.from(signature(parts[0], secret));
  const supplied = Buffer.from(parts[1]);
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!Number.isSafeInteger(Number(payload.shopId)) || Number(payload.shopId) < 1 ||
        typeof payload.destination !== 'string' || !payload.destination ||
        !Number.isSafeInteger(Number(payload.expiresAt)) || Number(payload.expiresAt) <= now) return null;
    return { shopId: Number(payload.shopId), destination: payload.destination };
  } catch {
    return null;
  }
}

module.exports = { createUnsubscribeToken, verifyUnsubscribeToken };
