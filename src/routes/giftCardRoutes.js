'use strict';
const express=require('express');
const crypto=require('node:crypto');
const {createAuthMiddleware}=require('../auth/middleware');

function createGiftCardRouter(pool,tokenService,options={}){
 const router=express.Router(),env=options.env||process.env,fetchImpl=options.fetchImpl||global.fetch;
 const {authenticate,requireRole}=createAuthMiddleware(pool,tokenService);
 const customer=[authenticate,requireRole('CUSTOMER')],admin=[authenticate,requireRole('ADMIN')];
 const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
 const validId=v=>/^[1-9]\d*$/.test(String(v))&&Number.isSafeInteger(Number(v));
 const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
 const code=orderId=>'KIMAYA-'+crypto.createHmac('sha256',env.GIFT_CARD_CODE_SECRET||env.RAZORPAY_KEY_SECRET||'').update('kimaya-gift-card:'+orderId).digest('hex').toUpperCase().match(/.{1,6}/g).slice(0,6).join('-');
 async function razorpay(path,method,body){
  if(!env.RAZORPAY_KEY_ID||!env.RAZORPAY_KEY_SECRET)throw Object.assign(new Error('Razorpay is not configured.'),{status:503});
  const r=await fetchImpl('https://api.razorpay.com/v1'+path,{method,headers:{Authorization:'Basic '+Buffer.from(env.RAZORPAY_KEY_ID+':'+env.RAZORPAY_KEY_SECRET).toString('base64'),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const data=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(data.error?.description||'Payment provider request failed.'),{status:502});return data;
 }
 async function shopAdmin(req,shopId){
  if(req.user.role!=='ADMIN')return false;
  const r=await pool.query('SELECT role FROM shop_admin_members WHERE shop_id=$1 AND user_id=$2 AND is_active=TRUE',[shopId,req.user.id]);
  req.shopMembership=r.rows[0]||null;return r.rowCount>0;
 }
 async function issueCard(client,order,paymentId){
  const locked=await client.query('SELECT * FROM shop_gift_card_orders WHERE id=$1 FOR UPDATE',[order.id]);
  const row=locked.rows[0];if(!row)throw Object.assign(new Error('Gift-card order not found.'),{status:404});
  if(row.status==='PAID'&&row.gift_card_id)return {giftCardId:Number(row.gift_card_id),code:null,alreadyIssued:true};
  const rawCode=code(row.id),digest=hash(rawCode);
  const card=await client.query(`INSERT INTO shop_gift_cards(shop_id,order_id,purchaser_id,recipient_name,recipient_email,recipient_phone,code_hash,code_hint,currency,initial_amount_minor,balance_minor)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING id,shop_id,recipient_name,recipient_email,currency,initial_amount_minor,balance_minor,status,created_at`,
   [row.shop_id,row.id,row.purchaser_id,row.recipient_name,row.recipient_email,row.recipient_phone,digest,rawCode.slice(-4),row.currency,row.amount_minor]);
  await client.query(`INSERT INTO shop_gift_card_transactions(gift_card_id,shop_id,transaction_type,amount_minor,balance_after_minor,reference,performed_by)
   VALUES($1,$2,'ISSUE',$3,$3,$4,$5)`,[card.rows[0].id,row.shop_id,row.amount_minor,'gift-order-'+row.id,row.purchaser_id]);
  await client.query(`UPDATE shop_gift_card_orders SET status='PAID',provider_payment_id=$2,gift_card_id=$3,paid_at=COALESCE(paid_at,NOW()) WHERE id=$1`,[row.id,paymentId,card.rows[0].id]);
  return {giftCard:card.rows[0],code:rawCode};
 }
 router.get('/shops/:shopId',...customer,wrap(async(req,res)=>{
  if(!validId(req.params.shopId))return res.status(400).json({error:'Invalid shop id.'});
  const r=await pool.query(`SELECT sh.id,sh.name,COALESCE(gs.currency,'INR') currency,COALESCE(gs.min_amount_minor,50000) min_amount_minor,
   COALESCE(gs.max_amount_minor,1000000) max_amount_minor,COALESCE(gs.denominations_minor,ARRAY[50000,100000]::BIGINT[]) denominations_minor
   FROM shops sh LEFT JOIN shop_gift_card_settings gs ON gs.shop_id=sh.id AND gs.enabled=TRUE
   WHERE sh.id=$1 AND sh.is_active=TRUE AND (gs.shop_id IS NOT NULL OR NOT EXISTS(SELECT 1 FROM shop_gift_card_settings x WHERE x.shop_id=sh.id))`,[Number(req.params.shopId)]);
  if(!r.rowCount)return res.status(404).json({error:'Gift cards are not enabled for this shop.'});
  res.json({shop:r.rows[0]});
 }));
 router.post('/orders',...customer,wrap(async(req,res)=>{
  const b=req.body||{},shopId=Number(b.shopId),amount=Number(b.amountMinor);
  const recipientName=typeof b.recipientName==='string'?b.recipientName.trim():'';
  const recipientEmail=typeof b.recipientEmail==='string'?b.recipientEmail.trim().toLowerCase():'';
  const recipientPhone=typeof b.recipientPhone==='string'?b.recipientPhone.trim():null;
  const message=typeof b.message==='string'?b.message.trim():null;
  if(!validId(shopId)||!Number.isSafeInteger(amount)||!recipientName||recipientName.length>120||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)||recipientEmail.length>254||(recipientPhone&&recipientPhone.length>30)||(message&&message.length>500))return res.status(400).json({error:'Provide a valid shop, amount and recipient details.'});
  const setting=await pool.query(`SELECT sh.id,COALESCE(gs.currency,'INR') currency,COALESCE(gs.min_amount_minor,50000) min_amount_minor,COALESCE(gs.max_amount_minor,1000000) max_amount_minor,COALESCE(gs.enabled,TRUE) enabled
   FROM shops sh LEFT JOIN shop_gift_card_settings gs ON gs.shop_id=sh.id WHERE sh.id=$1 AND sh.is_active=TRUE`,[shopId]);
  if(!setting.rowCount||!setting.rows[0].enabled)return res.status(404).json({error:'Gift cards are not available for this shop.'});
  const s=setting.rows[0];if(amount<Number(s.min_amount_minor)||amount>Number(s.max_amount_minor))return res.status(400).json({error:'Gift-card amount is outside this shop’s allowed range.'});
  const order=await razorpay('/orders','POST',{amount,currency:s.currency,receipt:'gift_'+crypto.randomBytes(8).toString('hex'),notes:{type:'KIMAYA_GIFT_CARD',shopId:String(shopId),purchaserId:String(req.user.id)}});
  const saved=await pool.query(`INSERT INTO shop_gift_card_orders(shop_id,purchaser_id,amount_minor,currency,provider_order_id,recipient_name,recipient_email,recipient_phone,gift_message)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,amount_minor,currency,status,provider_order_id`,
   [shopId,req.user.id,amount,s.currency,order.id,recipientName,recipientEmail,recipientPhone,message]);
  res.status(201).json({order:saved.rows[0],keyId:env.RAZORPAY_KEY_ID,providerOrder:order});
 }));
 router.post('/verify',...customer,wrap(async(req,res)=>{
  const b=req.body||{},orderId=b.razorpay_order_id,paymentId=b.razorpay_payment_id,signature=b.razorpay_signature;
  if(![orderId,paymentId,signature].every(v=>typeof v==='string'&&v.length>0&&v.length<200))return res.status(400).json({error:'Payment verification details are required.'});
  const expected=crypto.createHmac('sha256',env.RAZORPAY_KEY_SECRET||'').update(orderId+'|'+paymentId).digest('hex');
  const left=Buffer.from(expected,'hex'),right=Buffer.from(signature,'hex');
  if(!env.RAZORPAY_KEY_SECRET||left.length!==right.length||!crypto.timingSafeEqual(left,right))return res.status(400).json({error:'Invalid payment signature.'});
  const intent=await pool.query('SELECT * FROM shop_gift_card_orders WHERE provider_order_id=$1 AND purchaser_id=$2',[orderId,req.user.id]);
  if(!intent.rowCount)return res.status(404).json({error:'Gift-card order not found.'});
  const payment=await razorpay('/payments/'+encodeURIComponent(paymentId),'GET'),row=intent.rows[0];
  if(payment.order_id!==orderId||Number(payment.amount)!==Number(row.amount_minor)||payment.currency!==row.currency)return res.status(400).json({error:'Payment does not match this gift-card order.'});
  if(payment.status!=='captured')return res.status(409).json({error:'Payment is not captured yet. The gift card will be issued after capture confirmation.'});
  const client=await pool.connect();
  try{await client.query('BEGIN');const result=await issueCard(client,row,paymentId);await client.query('COMMIT');res.json(result);}
  catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 }));
 router.get('/mine',...customer,wrap(async(req,res)=>{
  const r=await pool.query(`SELECT c.id,c.shop_id,s.name shop_name,c.recipient_name,c.recipient_email,c.code_hint,c.currency,c.initial_amount_minor,c.balance_minor,c.status,c.expires_at,c.created_at,o.id order_id
   FROM shop_gift_cards c JOIN shops s ON s.id=c.shop_id JOIN shop_gift_card_orders o ON o.id=c.order_id WHERE c.purchaser_id=$1 OR lower(c.recipient_email)=lower($2) ORDER BY c.created_at DESC`,[req.user.id,req.user.email]);
  res.json({giftCards:r.rows.map(({order_id,...card})=>({...card,code:code(order_id)}))});
 }));
 router.get('/admin/shops/:shopId',...admin,wrap(async(req,res)=>{
  const shopId=Number(req.params.shopId);if(!validId(shopId)||!await shopAdmin(req,shopId))return res.status(403).json({error:'Shop administrator access is required.'});
  const [cards,settings]=await Promise.all([
   pool.query(`SELECT c.id,c.recipient_name,c.recipient_email,c.code_hint,c.currency,c.initial_amount_minor,c.balance_minor,c.status,c.created_at,
    (SELECT COALESCE(json_agg(json_build_object('type',t.transaction_type,'amount',t.amount_minor,'balance',t.balance_after_minor,'at',t.created_at) ORDER BY t.created_at DESC),'[]'::json) FROM shop_gift_card_transactions t WHERE t.gift_card_id=c.id) transactions
    FROM shop_gift_cards c WHERE c.shop_id=$1 ORDER BY c.created_at DESC LIMIT 200`,[shopId]),
   pool.query('SELECT currency,min_amount_minor,max_amount_minor,denominations_minor,enabled FROM shop_gift_card_settings WHERE shop_id=$1',[shopId])
  ]);
  res.json({giftCards:cards.rows,settings:settings.rows[0]||{currency:'INR',min_amount_minor:50000,max_amount_minor:1000000,denominations_minor:[50000,100000],enabled:true}});
 }));
 router.put('/admin/shops/:shopId/settings',...admin,wrap(async(req,res)=>{
  const shopId=Number(req.params.shopId),b=req.body||{};
  if(!validId(shopId)||!await shopAdmin(req,shopId))return res.status(403).json({error:'Shop administrator access is required.'});
  const currency=String(b.currency||'').toUpperCase(),min=Number(b.minAmountMinor),max=Number(b.maxAmountMinor),enabled=b.enabled;
  if(!/^[A-Z]{3}$/.test(currency)||!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||min<100||max<min||max>100000000||typeof enabled!=='boolean'||!Array.isArray(b.denominationsMinor)||b.denominationsMinor.length>20||b.denominationsMinor.some(v=>!Number.isSafeInteger(v)||v<min||v>max))return res.status(400).json({error:'Invalid gift-card settings.'});
  const r=await pool.query(`INSERT INTO shop_gift_card_settings(shop_id,currency,min_amount_minor,max_amount_minor,denominations_minor,enabled,updated_by,updated_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,NOW()) ON CONFLICT(shop_id) DO UPDATE SET currency=EXCLUDED.currency,min_amount_minor=EXCLUDED.min_amount_minor,max_amount_minor=EXCLUDED.max_amount_minor,denominations_minor=EXCLUDED.denominations_minor,enabled=EXCLUDED.enabled,updated_by=EXCLUDED.updated_by,updated_at=NOW()
   RETURNING currency,min_amount_minor,max_amount_minor,denominations_minor,enabled`,[shopId,currency,min,max,b.denominationsMinor,enabled,req.user.id]);
  res.json({settings:r.rows[0]});
 }));
 router.post('/admin/shops/:shopId/redeem',...admin,wrap(async(req,res)=>{
  const shopId=Number(req.params.shopId),b=req.body||{},giftCode=typeof b.code==='string'?b.code.trim().toUpperCase():'',amount=Number(b.amountMinor);
  if(!validId(shopId)||!await shopAdmin(req,shopId))return res.status(403).json({error:'Shop administrator access is required.'});
  if(!giftCode||giftCode.length>80||!Number.isSafeInteger(amount)||amount<1)return res.status(400).json({error:'Enter a valid gift-card code and redemption amount.'});
  const client=await pool.connect();
  try{await client.query('BEGIN');
   const found=await client.query('SELECT * FROM shop_gift_cards WHERE shop_id=$1 AND code_hash=$2 FOR UPDATE',[shopId,hash(giftCode)]);
   if(!found.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Gift card not found for this shop.'});}
   const card=found.rows[0];if(card.status!=='ACTIVE'||(card.expires_at&&new Date(card.expires_at)<=new Date())){await client.query('ROLLBACK');return res.status(409).json({error:'This gift card is not active.'});}
   if(amount>Number(card.balance_minor)){await client.query('ROLLBACK');return res.status(409).json({error:'Redemption exceeds the available gift-card balance.',balanceMinor:Number(card.balance_minor)});}
   const balance=Number(card.balance_minor)-amount,status=balance===0?'REDEEMED':'ACTIVE';
   await client.query('UPDATE shop_gift_cards SET balance_minor=$2,status=$3 WHERE id=$1',[card.id,balance,status]);
   await client.query(`INSERT INTO shop_gift_card_transactions(gift_card_id,shop_id,transaction_type,amount_minor,balance_after_minor,reference,performed_by)
    VALUES($1,$2,'REDEEM',$3,$4,$5,$6)`,[card.id,shopId,amount,balance,typeof b.reference==='string'?b.reference.slice(0,120):null,req.user.id]);
   await client.query('COMMIT');res.json({redeemed:true,currency:card.currency,balanceMinor:balance,status});
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 }));
 return router;
}
module.exports={createGiftCardRouter};
