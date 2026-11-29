'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {calculateDepositPaise}=require('../src/booking/deposit');

test('canonical deposit percentages are basis points and calculate in paise',()=>{
  assert.equal(calculateDepositPaise(1000,{deposit_enabled:true,deposit_type:'PERCENT',deposit_value:2000}),20000);
  assert.equal(calculateDepositPaise(799.5,{deposit_enabled:true,deposit_type:'PERCENT',deposit_value:1250}),9994);
});

test('fixed deposits are paise and cannot exceed service price',()=>{
  assert.equal(calculateDepositPaise(500,{deposit_enabled:true,deposit_type:'FIXED',deposit_value:15000}),15000);
  assert.equal(calculateDepositPaise(100,{deposit_enabled:true,deposit_type:'FIXED',deposit_value:25000}),10000);
});

test('disabled and zero-value policies produce no deposit',()=>{
  assert.equal(calculateDepositPaise(1000,{deposit_enabled:false,deposit_type:'PERCENT',deposit_value:2000}),0);
  assert.equal(calculateDepositPaise(1000,{deposit_enabled:true,deposit_type:'PERCENT',deposit_value:0}),0);
});

test('invalid money or policy values are rejected',()=>{
  assert.throws(()=>calculateDepositPaise(-1,{deposit_enabled:true,deposit_type:'FIXED',deposit_value:100}),RangeError);
  assert.throws(()=>calculateDepositPaise(100,{deposit_enabled:true,deposit_type:'PERCENT',deposit_value:-1}),RangeError);
  assert.throws(()=>calculateDepositPaise(100,{deposit_enabled:true,deposit_type:'PERCENT',deposit_value:10001}),RangeError);
  assert.throws(()=>calculateDepositPaise(100,{deposit_enabled:true,deposit_type:'FIXED',deposit_value:50}),RangeError);
});
