'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {awardLoyaltyPoints,redeemLoyaltyPoints}=require('../src/loyalty/transactions');

test('awards checkout points once per captured payment',async()=>{
 const calls=[];
 const responses=[
  {rowCount:1,rows:[{shop_id:5,customer_id:8}]},
  {rowCount:1,rows:[{enabled:true,points_per_100_rupees:2}]},
  {rowCount:1,rows:[]},
  {rowCount:1,rows:[{id:17}]},
  {rowCount:1,rows:[]}
 ];
 const db={query:async(sql,params)=>{calls.push({sql,params});return responses.shift();}};
 const result=await awardLoyaltyPoints(db,{paymentId:22,appointmentId:33,customerId:8,amountPaise:12500});
 assert.equal(result.awarded,true);
 assert.equal(result.points,2);
 assert.match(calls[3].sql,/ON CONFLICT \(payment_id\)/);
 assert.equal(calls[3].params[2],2);
 assert.match(calls[4].sql,/lifetime_earned_points=lifetime_earned_points\+\$3/);
});

test('does not change balance when payment already has a loyalty ledger entry',async()=>{
 let count=0;
 const responses=[
  {rowCount:1,rows:[{shop_id:5,customer_id:8}]},
  {rowCount:1,rows:[{enabled:true,points_per_100_rupees:1}]},
  {rowCount:1,rows:[]},
  {rowCount:0,rows:[]}
 ];
 const db={query:async()=>{count++;return responses.shift();}};
 const result=await awardLoyaltyPoints(db,{paymentId:22,appointmentId:33,customerId:8,amountPaise:10000});
 assert.equal(result.reason,'ALREADY_AWARDED');
 assert.equal(count,4);
});

test('redeems only within configured balance and shop cap',async()=>{
 const calls=[];
 const responses=[
  {rowCount:1,rows:[{id:33,status:'BOOKED',loyalty_discount_paise:'0',loyalty_points_redeemed:0,service_amount_paise:'10000'}]},
  {rowCount:0,rows:[]},
  {rowCount:1,rows:[{enabled:true,redeem_paise_per_point:100,max_redemption_percent:50}]},
  {rowCount:1,rows:[{balance_points:20}]},
  {rowCount:1,rows:[{id:44}]},
  {rowCount:1,rows:[]},
  {rowCount:1,rows:[]}
 ];
 const db={query:async(sql,params)=>{calls.push({sql,params});return responses.shift();}};
 const result=await redeemLoyaltyPoints(db,{shopId:5,customerId:8,appointmentId:33,points:5,createdBy:9});
 assert.equal(result.pointsRedeemed,5);
 assert.equal(result.discountPaise,500);
 assert.equal(result.balancePoints,15);
 assert.equal(calls[4].params[2],-5);
});

test('rejects redemption that exceeds the shop maximum discount',async()=>{
 const responses=[
  {rowCount:1,rows:[{id:33,status:'BOOKED',loyalty_discount_paise:'0',loyalty_points_redeemed:0,service_amount_paise:'10000'}]},
  {rowCount:0,rows:[]},
  {rowCount:1,rows:[{enabled:true,redeem_paise_per_point:100,max_redemption_percent:20}]},
  {rowCount:1,rows:[{balance_points:100}]}
 ];
 const db={query:async()=>responses.shift()};
 await assert.rejects(
  redeemLoyaltyPoints(db,{shopId:5,customerId:8,appointmentId:33,points:30}),
  error=>error.code==='REDEMPTION_LIMIT'
 );
});
