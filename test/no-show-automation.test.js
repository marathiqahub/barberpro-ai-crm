'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {markNoShows}=require('../src/appointments/no-show');

test('automatic no-show processing uses shop grace periods and applies shop fees',async()=>{
 let captured;
 const db={query:async(sql,params)=>{captured={sql,params};return {rowCount:1,rows:[{id:12,shop_id:3,customer_id:8,no_show_fee_due_paise:500,no_show_fee_status:'DUE',reminders_queued:1}]};}};
 const result=await markNoShows(db);
 assert.equal(result.rowCount,1);
 assert.match(captured.sql,/no_show_auto_mark_enabled=TRUE/);
 assert.match(captured.sql,/make_interval\(mins=>bp\.no_show_grace_minutes\)/);
 assert.match(captured.sql,/status IN\('BOOKED','CONFIRMED'\)/);
 assert.match(captured.sql,/no_show_fee_due_paise=GREATEST\(0,e\.no_show_fee_paise\)/);
 assert.match(captured.sql,/INSERT INTO appointment_events/);
 assert.match(captured.sql,/STATUS_CHANGED/);
 assert.match(captured.sql,/NO_SHOW_NOTICE/);
 assert.deepEqual(captured.params,undefined);
});
