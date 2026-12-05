'use strict';

const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

// Digital Asset Links statement proving this site and the Android app share an owner.
// ANDROID_CERT_SHA256 holds one or more certificate fingerprints, comma separated.
function buildAssetLinks(env = process.env) {
  const fingerprints = String(env.ANDROID_CERT_SHA256 || '')
    .split(',').map(value => value.trim().toUpperCase()).filter(value => FINGERPRINT.test(value));
  if (!fingerprints.length) return [];
  return [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: 'ai.barberpro.app', sha256_cert_fingerprints: fingerprints }
  }];
}

module.exports = { buildAssetLinks };
