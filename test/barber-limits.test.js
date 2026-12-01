'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {getBarberLimit}=require('../src/subscriptions/limits');

test('unsubscribed or expired shop receives one core barber seat',async()=>{
 const db={query:async()=>({rowCount:0,rows:[]})};
 assert.equal(await getBarberLimit(db,10),1);
});
test('active subscription uses its configured barber limit',async()=>{
 const db={query:async()=>({rowCount:1,rows:[{status:'ACTIVE',max_barbers:5}]})};
 assert.equal(await getBarberLimit(db,10),5);
});
test('active subscription without configured barber limit fails closed',async()=>{
 const db={query:async()=>({rowCount:1,rows:[{status:'ACTIVE',max_barbers:null}]})};
 assert.equal(await getBarberLimit(db,10),null);
});
