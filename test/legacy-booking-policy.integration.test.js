'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Pool}=require('pg');

const url=process.env.TEST_DATABASE_URL;
test('legacy deposit and no-show policy writes stay synchronized with canonical booking policy',{skip:!url,timeout:30000},async()=>{
 const pool=new Pool({connectionString:url,max:2});
 const slug='legacy-policy-'+require('node:crypto').randomUUID();
 let shopId;
 try{
  const shop=await pool.query("INSERT INTO shops(name,slug) VALUES('Legacy policy test',$1) RETURNING id",[slug]);
  shopId=shop.rows[0].id;
  await pool.query(`INSERT INTO shop_booking_policies(shop_id,deposit_enabled,deposit_type,deposit_value,no_show_fee_paise) VALUES($1,FALSE,'FIXED',0,0)`,[shopId]);
  await pool.query(`INSERT INTO shop_appointment_policies
    (shop_id,deposits_enabled,deposit_type,deposit_value,cancellation_window_hours,no_show_fee_paise)
    VALUES($1,TRUE,'PERCENT',25,6,500)`,[shopId]);
  let canonical=await pool.query('SELECT deposit_enabled,deposit_type,deposit_value,cancellation_notice_hours,no_show_fee_paise FROM shop_booking_policies WHERE shop_id=$1',[shopId]);
  assert.equal(canonical.rows[0].deposit_enabled,true);
  assert.equal(canonical.rows[0].deposit_type,'PERCENT');
  assert.equal(Number(canonical.rows[0].deposit_value),2500);
  assert.equal(canonical.rows[0].cancellation_notice_hours,6);
  assert.equal(Number(canonical.rows[0].no_show_fee_paise),500);
  await pool.query(`UPDATE shop_appointment_policies SET deposit_value=40,cancellation_window_hours=12,no_show_fee_paise=750 WHERE shop_id=$1`,[shopId]);
  canonical=await pool.query('SELECT deposit_value,cancellation_notice_hours,no_show_fee_paise FROM shop_booking_policies WHERE shop_id=$1',[shopId]);
  assert.equal(Number(canonical.rows[0].deposit_value),4000);
  assert.equal(canonical.rows[0].cancellation_notice_hours,12);
  assert.equal(Number(canonical.rows[0].no_show_fee_paise),750);
 }finally{
  if(shopId)await pool.query('DELETE FROM shops WHERE id=$1',[shopId]).catch(()=>{});
  await pool.end();
 }
});
