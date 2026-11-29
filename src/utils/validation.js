'use strict';

const SHOP_ID_RE = /^[1-9]\\d*$/;
const EXPLICIT_TIMEZONE_RE = /(?:Z|[+-]\\d{2}:\\d{2})$/i;

function isValidShopId(value) {
  return typeof value === 'string' && SHOP_ID_RE.test(value);
}

function hasExplicitTimezone(value) {
  return typeof value === 'string' && EXPLICIT_TIMEZONE_RE.test(value);
}

module.exports = { isValidShopId, hasExplicitTimezone };
