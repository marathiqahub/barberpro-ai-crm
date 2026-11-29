'use strict';

function calculateDepositPaise(priceRupees, policy) {
  if (!policy || policy.deposit_enabled !== true) return 0;
  const servicePaise = Math.round(Number(priceRupees) * 100);
  const value = Number(policy.deposit_value || 0);
  if (!Number.isSafeInteger(servicePaise) || servicePaise < 0 ||
      !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('Invalid shop deposit policy or service price.');
  }
  const amount = policy.deposit_type === 'PERCENT'
    ? Math.round(servicePaise * value / 10000)
    : value;
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError('Invalid shop deposit amount.');
  }
  return Math.min(servicePaise, amount);
}

module.exports = { calculateDepositPaise };
