'use strict';
const express=require('express');
const crypto=require('node:crypto');
const {createAuthMiddleware}=require('../auth/middleware');
const {recordOptOut,clearOptOut}=require('../messaging/consent');
const {verifyUnsubscribeToken}=require('../messaging/unsubscribe');
function createMessagingRouter(pool,tokens){
 const r=express.Router(),{authenticate,requireRole}=createAuthMiddleware(pool,tokens),admin=[authenticate,requireRole('ADMIN')],signed=[authenticate];
 const wrap=fn=>(q,s,n)=>Promise.resolve(fn(q,s)).catch(n),id=v=>/^[1-9]\d*$/.test(String(v))?Number(v):null;

 const xmlEscape=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[ch]));
 const validTwilioSignature=q=>{
  const secret=process.env.TWILIO_AUTH_TOKEN,provided=q.get('x-twilio-signature')||'';
  if(!secret||!provided)return false;
  const url=q.protocol+'://'+q.get('host')+q.originalUrl;
  const data=Object.keys(q.body||{}).sort().reduce((value,key)=>value+key+String(q.body[key]),url);
  const expected=crypto.createHmac('sha1',secret).update(data).digest('base64');
  const a=Buffer.from(provided),b=Buffer.from(expected);
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
 };
 r.post('/webhooks/sms',express.urlencoded({extended:false,limit:'16kb'}),wrap(async(q,s)=>{
  if(!validTwilioSignature(q))return s.sendStatus(403);
  const from=String(q.body?.From||'').trim(),toDigits=String(q.body?.To||'').replace(/\\D/g,'');
  const body=String(q.body?.Body||'').trim().toUpperCase();
  if(!from||!toDigits)return s.sendStatus(400);
  const shop=await pool.query(`SELECT sh.id,sh.name FROM shops sh
    JOIN shop_messaging_settings m ON m.shop_id=sh.id
    WHERE regexp_replace(COALESCE(m.sms_from,''),'[^0-9]','','g')=$1 AND sh.is_active=TRUE`,[toDigits]);
  if(!shop.rowCount)return s.sendStatus(404);
  const shopId=shop.rows[0].id,fromDigits=from.replace(/\\D/g,'');
  let reply='Reply STOP to unsubscribe from SMS messages from '+shop.rows[0].name+'.';
  if(/^(STOP|STOPALL|UNSUBSCRIBE|CANCEL|END|QUIT)$/.test(body)){
   await recordOptOut(pool,{shopId,channel:'SMS',destination:from,source:'TWILIO_KEYWORD'});
   await pool.query(`UPDATE shop_message_consents SET consent=FALSE,revoked_at=NOW()
    WHERE shop_id=$1 AND channel='SMS' AND regexp_replace(destination,'[^0-9]','','g')=$2`,[shopId,fromDigits]);
   await pool.query(`UPDATE shop_customer_reminders r SET status='CANCELLED',processing_at=NULL
    WHERE r.shop_id=$1 AND r.channel='SMS' AND r.status IN('PENDING','PROCESSING')
    AND EXISTS(SELECT 1 FROM users u WHERE u.id=r.customer_id AND regexp_replace(COALESCE(u.phone,''),'[^0-9]','','g')=$2)`,[shopId,fromDigits]);
   reply='You have been unsubscribed from SMS messages from '+shop.rows[0].name+'.';
  }else if(/^(START|UNSTOP)$/.test(body)){
   await clearOptOut(pool,{shopId,channel:'SMS',destination:from});
   const customer=await pool.query(`SELECT id FROM users WHERE role='CUSTOMER' AND is_active=TRUE
    AND regexp_replace(COALESCE(phone,''),'[^0-9]','','g')=$1 ORDER BY id LIMIT 1`,[fromDigits]);
   if(customer.rowCount){
    await pool.query(`INSERT INTO shop_message_consents(shop_id,customer_id,channel,destination,consent,consent_source,consented_at,revoked_at)
     VALUES($1,$2,'SMS',$3,TRUE,'TWILIO_START_KEYWORD',NOW(),NULL)
     ON CONFLICT(shop_id,customer_id,channel,destination) DO UPDATE SET consent=TRUE,consent_source='TWILIO_START_KEYWORD',consented_at=NOW(),revoked_at=NULL`,[shopId,customer.rows[0].id,from]);
   }
   reply='You have been resubscribed to SMS messages from '+shop.rows[0].name+'.';
  }
  s.status(200).type('text/xml').send('<Response><Message>'+xmlEscape(reply)+'</Message></Response>');
 }));
 const emailUnsubscribe=q=>verifyUnsubscribeToken(q.method==='GET'?q.params.token:q.body?.token,process.env.MESSAGE_UNSUBSCRIBE_SECRET);
 r.get('/public/unsubscribe/email/:token',wrap(async(q,s)=>{
  const payload=emailUnsubscribe(q);
  if(!payload)return s.status(400).type('html').send('<p>This unsubscribe link is invalid or expired.</p>');
  s.set('Cache-Control','no-store').type('html').send('<!doctype html><html><body><h1>Unsubscribe from BarberPro emails</h1><p>Confirm to stop marketing emails from this shop.</p><form method="post" action="/api/public/unsubscribe/email"><input type="hidden" name="token" value="'+xmlEscape(q.params.token)+'"><button type="submit">Unsubscribe</button></form></body></html>');
 }));
 r.post('/public/unsubscribe/email/:token',wrap(async(q,s)=>{
  const payload=verifyUnsubscribeToken(q.params.token,process.env.MESSAGE_UNSUBSCRIBE_SECRET);
  if(!payload)return s.sendStatus(400);
  await recordOptOut(pool,{shopId:payload.shopId,channel:'EMAIL',destination:payload.destination,source:'EMAIL_UNSUBSCRIBE_ONE_CLICK'});
  await pool.query(`UPDATE shop_message_consents SET consent=FALSE,revoked_at=NOW()
   WHERE shop_id=$1 AND channel='EMAIL' AND lower(trim(destination))=lower(trim($2))`,[payload.shopId,payload.destination]);
  await pool.query(`UPDATE shop_customer_reminders r SET status='CANCELLED',processing_at=NULL
   WHERE r.shop_id=$1 AND r.channel='EMAIL' AND r.status IN('PENDING','PROCESSING')
   AND EXISTS(SELECT 1 FROM users u WHERE u.id=r.customer_id AND lower(trim(COALESCE(u.email,'')))=lower(trim($2)))`,[payload.shopId,payload.destination]);
  s.status(200).type('text/plain').send('Unsubscribed');
 }));
 r.post('/public/unsubscribe/email',express.urlencoded({extended:false,limit:'8kb'}),wrap(async(q,s)=>{
  const payload=emailUnsubscribe(q);
  if(!payload)return s.status(400).type('html').send('<p>This unsubscribe link is invalid or expired.</p>');
  await recordOptOut(pool,{shopId:payload.shopId,channel:'EMAIL',destination:payload.destination,source:'EMAIL_UNSUBSCRIBE_LINK'});
  await pool.query(`UPDATE shop_message_consents SET consent=FALSE,revoked_at=NOW()
   WHERE shop_id=$1 AND channel='EMAIL' AND lower(trim(destination))=lower(trim($2))`,[payload.shopId,payload.destination]);
  await pool.query(`UPDATE shop_customer_reminders r SET status='CANCELLED',processing_at=NULL
   WHERE r.shop_id=$1 AND r.channel='EMAIL' AND r.status IN('PENDING','PROCESSING')
   AND EXISTS(SELECT 1 FROM users u WHERE u.id=r.customer_id AND lower(trim(COALESCE(u.email,'')))=lower(trim($2)))`,[payload.shopId,payload.destination]);
  s.set('Cache-Control','no-store').type('html').send('<!doctype html><html><body><h1>You are unsubscribed</h1><p>Marketing emails from this shop have been stopped.</p></body></html>');
 }));
 const validQuietTime=v=>v==null||v===''||(typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v));
 r.put('/admin/shops/:shopId/messaging-settings',...admin,wrap(async(q,s)=>{const shop=id(q.params.shopId),b=q.body||{},hasQuietStart=Object.prototype.hasOwnProperty.call(b,'quietHoursStart'),hasQuietEnd=Object.prototype.hasOwnProperty.call(b,'quietHoursEnd'),quietHoursProvided=hasQuietStart&&hasQuietEnd,quietStart=b.quietHoursStart||null,quietEnd=b.quietHoursEnd||null;if(!shop||!Array.isArray(b.enabledChannels)||b.enabledChannels.some(x=>!['EMAIL','SMS','WHATSAPP','IN_APP'].includes(x))||hasQuietStart!==hasQuietEnd||!validQuietTime(quietStart)||!validQuietTime(quietEnd)||((quietStart===null)!==(quietEnd===null))||(quietStart&&quietStart===quietEnd))return s.status(400).json({error:'Provide valid enabled channels and either both quiet-hour times (HH:MM) or neither.'});
 const out=await pool.query(`INSERT INTO shop_messaging_settings(shop_id,email_provider,sms_provider,whatsapp_provider,sender_email,sender_name,sms_from,whatsapp_phone_number_id,whatsapp_business_account_id,enabled_channels,quiet_hours_start,quiet_hours_end,updated_by,updated_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::time,$12::time,$14,NOW()) ON CONFLICT(shop_id) DO UPDATE SET email_provider=EXCLUDED.email_provider,sms_provider=EXCLUDED.sms_provider,whatsapp_provider=EXCLUDED.whatsapp_provider,sender_email=EXCLUDED.sender_email,sender_name=EXCLUDED.sender_name,sms_from=EXCLUDED.sms_from,whatsapp_phone_number_id=EXCLUDED.whatsapp_phone_number_id,whatsapp_business_account_id=EXCLUDED.whatsapp_business_account_id,enabled_channels=EXCLUDED.enabled_channels,quiet_hours_start=CASE WHEN $13::boolean THEN EXCLUDED.quiet_hours_start ELSE shop_messaging_settings.quiet_hours_start END,quiet_hours_end=CASE WHEN $13::boolean THEN EXCLUDED.quiet_hours_end ELSE shop_messaging_settings.quiet_hours_end END,updated_by=EXCLUDED.updated_by,updated_at=NOW() RETURNING *`,
 [shop,b.emailProvider||'RESEND',b.smsProvider||'TWILIO',b.whatsappProvider||'META',b.senderEmail||null,b.senderName||null,b.smsFrom||null,b.whatsappPhoneNumberId||null,b.whatsappBusinessAccountId||null,b.enabledChannels,quietStart,quietEnd,quietHoursProvided,q.user.id]);s.json({settings:out.rows[0]})}));
 r.put('/admin/shops/:shopId/message-templates',...admin,wrap(async(q,s)=>{const shop=id(q.params.shopId),b=q.body||{};if(!shop||!['EMAIL','SMS','WHATSAPP'].includes(b.channel)||!/^[A-Z_]{2,40}$/.test(b.templateKey||'')||typeof b.body!=='string'||!b.body.trim()||b.body.length>4000||(b.providerTemplateLanguage!==undefined&&!/^[a-z]{2}(?:_[A-Z]{2})?$/.test(b.providerTemplateLanguage)))return s.status(400).json({error:'Provide channel, template key and message body.'});
 const out=await pool.query(`INSERT INTO shop_message_templates(shop_id,channel,template_key,subject,body,provider_template_name,provider_template_language) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(shop_id,channel,template_key) DO UPDATE SET subject=EXCLUDED.subject,body=EXCLUDED.body,provider_template_name=EXCLUDED.provider_template_name,provider_template_language=EXCLUDED.provider_template_language,is_active=TRUE RETURNING *`,[shop,b.channel,b.templateKey,b.subject||null,b.body.trim(),b.providerTemplateName||null,b.providerTemplateLanguage||'en_US']);s.status(201).json({template:out.rows[0]})}));
 r.post('/customer/shops/:shopId/message-consent',...signed,wrap(async(q,s)=>{const shop=id(q.params.shopId),b=q.body||{};if(!shop||!['EMAIL','SMS','WHATSAPP'].includes(b.channel)||typeof b.destination!=='string'||b.destination.length>254||typeof b.consent!=='boolean')return s.status(400).json({error:'Provide a channel, destination and explicit consent choice.'});
 const out=await pool.query(`INSERT INTO shop_message_consents(shop_id,customer_id,channel,destination,consent,consent_source,consented_at,revoked_at) SELECT $1,$2,$3,$4,$5,'CUSTOMER_SETTINGS',NOW(),CASE WHEN $5 THEN NULL ELSE NOW() END WHERE EXISTS(SELECT 1 FROM shops WHERE id=$1 AND is_active=TRUE) ON CONFLICT(shop_id,customer_id,channel,destination) DO UPDATE SET consent=EXCLUDED.consent,consented_at=NOW(),revoked_at=CASE WHEN EXCLUDED.consent THEN NULL ELSE NOW() END RETURNING id,channel,destination,consent,consented_at,revoked_at`,[shop,q.user.id,b.channel,b.destination.trim(),b.consent]);if(!out.rowCount)return s.status(404).json({error:'Shop not found.'});if(b.consent)await clearOptOut(pool,{shopId:shop,channel:b.channel,destination:b.destination.trim()});else await recordOptOut(pool,{shopId:shop,channel:b.channel,destination:b.destination.trim(),source:'CUSTOMER_SETTINGS'});s.status(201).json({consent:out.rows[0]})}));
 r.get('/customer/profile',...signed,wrap(async(q,s)=>{const out=await pool.query('SELECT email,phone,phone_verified_at FROM users WHERE id=$1',[q.user.id]);s.json({profile:out.rows[0]||{}})}));
 r.post('/customer/profile/phone/verification/start',...signed,wrap(async(q,s)=>{const phone=typeof q.body?.phone==='string'?q.body.phone.trim():'';const sid=process.env.TWILIO_VERIFY_SERVICE_SID;if(!/^\+[1-9][0-9]{7,14}$/.test(phone))return s.status(400).json({error:'Provide a valid phone number in international format.'});if(!sid||!process.env.TWILIO_ACCOUNT_SID||!process.env.TWILIO_AUTH_TOKEN)return s.status(503).json({error:'Phone verification is not configured. Set Twilio Verify credentials.'});const form=new URLSearchParams({To:phone,Channel:'sms'});const response=await fetch('https://verify.twilio.com/v2/Services/'+sid+'/Verifications',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(process.env.TWILIO_ACCOUNT_SID+':'+process.env.TWILIO_AUTH_TOKEN).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:form,signal:AbortSignal.timeout(10000)});const data=await response.json().catch(()=>({}));if(!response.ok)return s.status(502).json({error:data.message||'Could not send verification code.'});await pool.query('UPDATE users SET phone=$2,phone_verified_at=NULL WHERE id=$1',[q.user.id,phone]);s.json({sent:true,message:'Verification code sent by SMS.'})}));
 r.post('/customer/profile/phone/verification/check',...signed,wrap(async(q,s)=>{const phone=typeof q.body?.phone==='string'?q.body.phone.trim():'',code=typeof q.body?.code==='string'?q.body.code.trim():'';const sid=process.env.TWILIO_VERIFY_SERVICE_SID;if(!/^\+[1-9][0-9]{7,14}$/.test(phone)||!/^[0-9]{4,10}$/.test(code)||!sid||!process.env.TWILIO_ACCOUNT_SID||!process.env.TWILIO_AUTH_TOKEN)return s.status(400).json({error:'Provide the phone number and verification code.'});const form=new URLSearchParams({To:phone,Code:code});const response=await fetch('https://verify.twilio.com/v2/Services/'+sid+'/VerificationCheck',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(process.env.TWILIO_ACCOUNT_SID+':'+process.env.TWILIO_AUTH_TOKEN).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:form,signal:AbortSignal.timeout(10000)});const data=await response.json().catch(()=>({}));if(!response.ok||data.status!=='approved')return s.status(400).json({error:'Phone verification code is invalid or expired.'});await pool.query('UPDATE users SET phone=$2,phone_verified_at=NOW() WHERE id=$1',[q.user.id,phone]);s.json({verified:true,phone})}));
 r.put('/customer/profile/phone',...signed,wrap(async(q,s)=>{const phone=typeof q.body?.phone==='string'?q.body.phone.trim():'';if(!/^\+[1-9][0-9]{7,14}$/.test(phone))return s.status(400).json({error:'Provide a valid phone number in international format.'});await pool.query('UPDATE users SET phone=$2,phone_verified_at=NULL WHERE id=$1',[q.user.id,phone]);s.json({phone})}));
 r.get('/barber/payslips',...signed,wrap(async(q,s)=>{if(q.user.role!=='BARBER')return s.status(403).json({error:'Barber account required.'});const out=await pool.query(`SELECT p.id,p.employment_type,p.gross_paise,p.deductions_paise,p.net_paise,p.created_at,r.period_start,r.period_end,sh.name shop_name FROM shop_payslips p JOIN shop_payroll_runs r ON r.id=p.payroll_run_id JOIN shop_staff st ON st.id=p.staff_id JOIN shops sh ON sh.id=p.shop_id WHERE st.user_id=$1 ORDER BY r.period_start DESC LIMIT 60`,[q.user.id]);s.json({payslips:out.rows})}));
 return r;
}
module.exports={createMessagingRouter};
