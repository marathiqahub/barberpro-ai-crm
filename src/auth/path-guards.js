'use strict';

const STAFF_RESOURCE_PATH = /^\/staff\/([1-9]\d*)\//;
const SUBSCRIPTION_PLAN_PATCH_PATH = /^\/admin\/subscription-plans\/([1-9]\d*)$/;

function matchStaffResourcePath(path) {
  return STAFF_RESOURCE_PATH.exec(path);
}

function isSubscriptionPlanPatchPath(path) {
  return SUBSCRIPTION_PLAN_PATCH_PATH.test(path);
}

module.exports = { matchStaffResourcePath, isSubscriptionPlanPatchPath };
