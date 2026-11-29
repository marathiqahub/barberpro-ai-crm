'use strict';

function calculateDepositPaise(priceRupees, policy) {
  if (!policy || policy.deposit_enabled !== true) return 0;
  const servicePaise = Math.round(Number(priceRupees) * 100);
  const value = Number(policy.deposit_value || 0);
  if (!Number.isSafeInteger(servicePaise) || servicePaise < 0 ||
      !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('Invalid shop deposit policy or service price.');
  }
  if (!['PERCENT','FIXED'].includes(policy.deposit_type) ||
      (policy.deposit_type === 'PERCENT' && value > 10000)) {
    throw new RangeError('Deposit policy type or percentage is outside the supported range.');
  }
  const amount = policy.deposit_type === 'PERCENT'
    ? Math.round(servicePaise * value / 10000)
    : value;
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError('Invalid shop deposit amount.');
  }
  const boundedAmount = Math.min(servicePaise, amount);
  if (boundedAmount > 0 && boundedAmount < 100) {
    throw new RangeError('A configured deposit must be at least INR 1.');
  }
  return boundedAmount;
}

module.exports = { calculateDepositPaise };
