'use strict';

function subscriptionIsCurrent(subscription, now = Date.now()) {
  if (!subscription) return false;
  if (subscription.status === 'ACTIVE') {
    return !subscription.current_end || new Date(subscription.current_end).getTime() > now;
  }
  if (subscription.status === 'TRIALING') {
    return Boolean(subscription.trial_ends_at) && new Date(subscription.trial_ends_at).getTime() > now;
  }
  return false;
}

function hasFeatureEntitlement(subscription, feature, now = Date.now()) {
  return Boolean(
    subscriptionIsCurrent(subscription, now) &&
    typeof feature === 'string' &&
    feature.length > 0 &&
    subscription.feature_entitlements &&
    subscription.feature_entitlements[feature] === true
  );
}

module.exports = { subscriptionIsCurrent, hasFeatureEntitlement };
