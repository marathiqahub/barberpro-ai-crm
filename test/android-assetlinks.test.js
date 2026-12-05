'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAssetLinks } = require('../src/android/assetlinks');
const fingerprint = Array(32).fill('ab').join(':');

test('publishes no statement until a fingerprint is configured', () => {
  assert.deepEqual(buildAssetLinks({}), []);
  assert.deepEqual(buildAssetLinks({ ANDROID_CERT_SHA256: 'not-a-fingerprint' }), []);
});

test('normalises valid fingerprints for the Android package', () => {
  const [statement] = buildAssetLinks({ ANDROID_CERT_SHA256: ` ${fingerprint} ,junk,${fingerprint}` });
  assert.equal(statement.target.package_name, 'ai.barberpro.app');
  assert.deepEqual(statement.target.sha256_cert_fingerprints, [fingerprint.toUpperCase(), fingerprint.toUpperCase()]);
});
