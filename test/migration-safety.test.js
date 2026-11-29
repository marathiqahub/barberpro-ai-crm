'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const sql=fs.readFileSync(path.join(__dirname,'../db/migrations/036_booking_deposit_refund_safety.sql'),'utf8');
test('migration 036 only backfills future BOOKED/CONFIRMED appointments',()=>{
 assert.match(sql,/a\.status IN \('BOOKED','CONFIRMED'\)/);
 assert.match(sql,/a\.starts_at\s*>=\s*NOW\(\)/);
 assert.doesNotMatch(sql,/COMPLETED/);
});
