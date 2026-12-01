'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {hasFeatureEntitlement}=require('../src/subscriptions/entitlements');

test('missing subscription fails closed for premium features',()=>{
 assert.equal(hasFeatureEntitlement(null,'REFERENCE_PHOTOS'),false);
 assert.equal(hasFeatureEntitlement(undefined,'WORKFORCE'),false);
});
test('active subscriptions grant only explicitly true features',()=>{
 const sub={status:'ACTIVE',current_end:new Date(Date.now()+60000),feature_entitlements:{WORKFORCE:true,REFERENCE_PHOTOS:false}};
 assert.equal(hasFeatureEntitlement(sub,'WORKFORCE'),true);
 assert.equal(hasFeatureEntitlement(sub,'REFERENCE_PHOTOS'),false);
 assert.equal(hasFeatureEntitlement(sub,'UNLISTED'),false);
});
test('expired, cancelled and invalid trials do not grant premium features',()=>{
 const flags={WORKFORCE:true};
 assert.equal(hasFeatureEntitlement({status:'ACTIVE',current_end:new Date(Date.now()-1),feature_entitlements:flags},'WORKFORCE'),false);
 assert.equal(hasFeatureEntitlement({status:'CANCELLED',feature_entitlements:flags},'WORKFORCE'),false);
 assert.equal(hasFeatureEntitlement({status:'TRIALING',trial_ends_at:new Date(Date.now()-1),feature_entitlements:flags},'WORKFORCE'),false);
 assert.equal(hasFeatureEntitlement({status:'TRIALING',trial_ends_at:null,feature_entitlements:flags},'WORKFORCE'),false);
});
test('current trial grants explicitly enabled features',()=>{
 assert.equal(hasFeatureEntitlement({status:'TRIALING',trial_ends_at:new Date(Date.now()+60000),feature_entitlements:{TIPS:true}},'TIPS'),true);
});
