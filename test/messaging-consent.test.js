'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeDestination,recordOptOut,clearOptOut,isOptedOut}=require('../src/messaging/consent');
const {createUnsubscribeToken,verifyUnsubscribeToken}=require('../src/messaging/unsubscribe');

test('normalizes email case and phone digits for shop-scoped opt-outs',()=>{
 assert.equal(normalizeDestination('EMAIL','  User@Example.COM '),'user@example.com');
 assert.equal(normalizeDestination('SMS','+91 (98765) 43210'),'919876543210');
 assert.equal(normalizeDestination('WHATSAPP','whatsapp:+91-98765-43210'),'919876543210');
});

test('records opt-outs without requiring an existing consent row',async()=>{
 let captured;
 const db={query:async(sql,params)=>{captured={sql,params};return {rowCount:1,rows:[{id:9,shop_id:3,channel:'WHATSAPP'}]};}};
 const result=await recordOptOut(db,{shopId:3,channel:'WHATSAPP',destination:'+919876543210',source:'WHATSAPP_KEYWORD'});
 assert.equal(result.rowCount,1);
 assert.match(captured.sql,/INSERT INTO shop_message_opt_outs/);
 assert.match(captured.sql,/ON CONFLICT/);
 assert.equal(captured.params[3],'919876543210');
});

test('clears an opt-out only for the explicit shop, channel and destination',async()=>{
 let captured;
 const db={query:async(sql,params)=>{captured={sql,params};return {rowCount:1,rows:[]};}};
 await clearOptOut(db,{shopId:4,channel:'SMS',destination:'+91 98765 43210'});
 assert.match(captured.sql,/DELETE FROM shop_message_opt_outs/);
 assert.deepEqual(captured.params,[4,'SMS','919876543210']);
});

test('send-time opt-out lookup fails closed when destination is missing',async()=>{
 const db={query:async()=>({rowCount:0,rows:[]})};
 assert.equal(await isOptedOut(db,{shopId:4,channel:'EMAIL',destination:''}),true);
});

test('email unsubscribe tokens are signed, scoped and expire',()=>{
 const secret='test-only-unsubscribe-secret';
 const now=Date.now();
 const token=createUnsubscribeToken({shopId:7,destination:'person@example.test',expiresAt:now+60000},secret);
 assert.deepEqual(verifyUnsubscribeToken(token,secret,now),{shopId:7,destination:'person@example.test'});
 assert.equal(verifyUnsubscribeToken(token+'x',secret,now),null);
 assert.equal(verifyUnsubscribeToken(token,secret,now+60001),null);
 assert.equal(verifyUnsubscribeToken(token,'wrong-secret',now),null);
});
