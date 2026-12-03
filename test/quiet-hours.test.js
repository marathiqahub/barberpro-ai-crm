'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {rescheduleQuietHourMessages}=require('../src/messaging/quiet-hours');

test('quiet-hour scheduler defers pending messages using each shop timezone',async()=>{
 let captured;
 const db={query:async(sql,params)=>{captured={sql,params};return {rows:[{id:11},{id:12}]}}};
 const result=await rescheduleQuietHourMessages(db);
 assert.equal(result.rows.length,2);
 assert.deepEqual(captured.params,undefined);
 assert.match(captured.sql,/FROM shop_messaging_settings m/);
 assert.match(captured.sql,/JOIN shops sh ON sh.id = m.shop_id/);
 assert.match(captured.sql,/NOW\(\) AT TIME ZONE sh\.timezone/);
 assert.match(captured.sql,/quiet_hours_start < m\.quiet_hours_end/);
 assert.match(captured.sql,/quiet_hours_start > m\.quiet_hours_end/);
 assert.match(captured.sql,/r\.status = 'PENDING'/);
 assert.match(captured.sql,/r\\.scheduled_at </);
 assert.match(captured.sql,/RETURNING r\.id/);
});
