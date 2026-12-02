'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCookies } = require('../src/auth/middleware');
const { isValidShopId, hasExplicitTimezone } = require('../src/utils/validation');
const { matchStaffResourcePath, isSubscriptionPlanPatchPath } = require('../src/auth/path-guards');

test('malformed cookie percent-encoding never throws', () => {
  assert.doesNotThrow(() => parseCookies('bp_access=%E0%A4%A; bp_csrf=valid'));
  assert.equal(parseCookies('bp_access=%E0%A4%A').bp_access, '%E0%A4%A');
});

test('cookie parser preserves normal decoded values and ignores malformed pairs safely', () => {
  assert.deepEqual(parseCookies('bp_access=abc%2F123; bp_csrf=token; malformed'), {
    bp_access: 'abc/123',
    bp_csrf: 'token',
    malformed: ''
  });
});

test('public queue accepts positive decimal shop IDs only', () => {
  assert.equal(isValidShopId('1'), true);
  assert.equal(isValidShopId('12'), true);
  assert.equal(isValidShopId('0'), false);
  assert.equal(isValidShopId('abc'), false);
  assert.equal(isValidShopId('1/2'), false);
});

test('appointment timestamps must carry an explicit UTC offset', () => {
  assert.equal(hasExplicitTimezone('2026-12-01T10:00:00Z'), true);
  assert.equal(hasExplicitTimezone('2026-12-01T10:00:00+05:30'), true);
  assert.equal(hasExplicitTimezone('2026-12-01T10:00'), false);
  assert.equal(hasExplicitTimezone('2026-12-01'), false);
});

test('staff route authorization matcher includes IDs 1, 9 and 10', () => {
  for (const id of [1, 9, 10]) {
    assert.equal(matchStaffResourcePath(`/staff/${id}/hours`)[1], String(id));
    assert.equal(matchStaffResourcePath(`/staff/${id}/time-off`)[1], String(id));
    assert.equal(matchStaffResourcePath(`/staff/${id}/services/2`)[1], String(id));
  }
  assert.equal(matchStaffResourcePath('/staff/0/hours'), null);
  assert.equal(matchStaffResourcePath('/staff/01/hours'), null);
});

test('subscription plan PATCH authorization matcher includes IDs 1, 9 and 10', () => {
  for (const id of [1, 9, 10]) {
    assert.equal(isSubscriptionPlanPatchPath(`/admin/subscription-plans/${id}`), true);
  }
  assert.equal(isSubscriptionPlanPatchPath('/admin/subscription-plans/0'), false);
  assert.equal(isSubscriptionPlanPatchPath('/admin/subscription-plans/01'), false);
});
