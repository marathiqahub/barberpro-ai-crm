const express = require('express');
const { createAuthMiddleware } = require('../auth/middleware');
const { validateLoyaltyTransaction, nextLoyaltyBalance, campaignCanBePrepared } = require('../crm/rules');
const { deliver } = require('../messaging/delivery');
const { isOptedOut } = require('../messaging/consent');
const { createUnsubscribeToken } = require('../messaging/unsubscribe');
const { redeemLoyaltyPoints } = require('../loyalty/transactions');

function createCrmRouter(pool, tokenService) {
  const router = express.Router();
  const { authenticate, requireRole } = createAuthMiddleware(pool, tokenService);
  const admin = [authenticate, requireRole('ADMIN')];
  const customer = [authenticate, requireRole('CUSTOMER')];
  const asyncRoute = handler => (req,res,next) => Promise.resolve(handler(req,res,next)).catch(next);
  const id = value => /^[1-9]\d*$/.test(String(value)) ? Number(value) : null;

  async function activeShop(shopId) {
    const result = await pool.query('SELECT id FROM shops WHERE id=$1 AND is_active=TRUE',[shopId]);
    return result.rowCount > 0;
  }


  router.get('/admin/shops/:shopId/loyalty-policy', ...admin, asyncRoute(async(req,res)=>{
    const shopId=id(req.params.shopId);
    if(!shopId)return res.status(400).json({error:'Invalid shop id.'});
    const result=await pool.query('SELECT enabled,points_per_100_rupees,redeem_paise_per_point,max_redemption_percent,updated_at FROM shop_loyalty_settings WHERE shop_id=$1',[shopId]);
    res.json({policy:result.rows[0]||{enabled:false,points_per_100_rupees:1,redeem_paise_per_point:100,max_redemption_percent:50}});
  }));

  router.put('/admin/shops/:shopId/loyalty-policy', ...admin, asyncRoute(async(req,res)=>{
    const shopId=id(req.params.shopId),b=req.body||{};
    if(!shopId||typeof b.enabled!=='boolean'||
       !Number.isInteger(b.pointsPer100Rupees)||b.pointsPer100Rupees<0||b.pointsPer100Rupees>10000||
       !Number.isInteger(b.redeemPaisePerPoint)||b.redeemPaisePerPoint<0||b.redeemPaisePerPoint>100000||
       !Number.isInteger(b.maxRedemptionPercent)||b.maxRedemptionPercent<1||b.maxRedemptionPercent>100)
      return res.status(400).json({error:'Provide enabled, points per ₹100, paise per redeem point and a redemption percentage from 1 to 100.'});
    if(!await activeShop(shopId))return res.status(404).json({error:'Active shop not found.'});
    const result=await pool.query(
      `INSERT INTO shop_loyalty_settings(shop_id,enabled,points_per_100_rupees,redeem_paise_per_point,max_redemption_percent,updated_by,updated_at)
       VALUES($1,$2,$3,$4,$5,$6,NOW())
       ON CONFLICT(shop_id) DO UPDATE SET enabled=EXCLUDED.enabled,
        points_per_100_rupees=EXCLUDED.points_per_100_rupees,
        redeem_paise_per_point=EXCLUDED.redeem_paise_per_point,
        max_redemption_percent=EXCLUDED.max_redemption_percent,
        updated_by=EXCLUDED.updated_by,updated_at=NOW()
       RETURNING enabled,points_per_100_rupees,redeem_paise_per_point,max_redemption_percent,updated_at`,
      [shopId,b.enabled,b.pointsPer100Rupees,b.redeemPaisePerPoint,b.maxRedemptionPercent,req.user.id]);
    res.json({policy:result.rows[0]});
  }));

  router.post('/customer/appointments/:appointmentId/loyalty-redemption', ...customer, asyncRoute(async(req,res)=>{
    const appointmentId=id(req.params.appointmentId),points=req.body?.points;
    if(!appointmentId||!Number.isSafeInteger(points)||points<1)
      return res.status(400).json({error:'Provide a valid appointment and positive whole points amount.'});
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      const appointment=await client.query('SELECT shop_id FROM appointments WHERE id=$1 AND customer_id=$2',[appointmentId,req.user.id]);
      if(!appointment.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Appointment not found for this customer.'});}
      const result=await redeemLoyaltyPoints(client,{
        shopId:Number(appointment.rows[0].shop_id),customerId:Number(req.user.id),
        appointmentId,points,createdBy:req.user.id
      });
      await client.query('COMMIT');
      res.status(201).json({redemption:result});
    }catch(error){
      await client.query('ROLLBACK');
      if(['APPOINTMENT_NOT_FOUND','ALREADY_REDEEMED','CHECKOUT_ALREADY_PAID','LOYALTY_DISABLED','INSUFFICIENT_POINTS','REDEMPTION_LIMIT'].includes(error.code))
        return res.status(409).json({error:error.message,code:error.code});
      throw error;
    }finally{client.release();}
  }));

  router.get('/admin/shops/:shopId/customers', ...admin, asyncRoute(async(req,res)=>{
    const shopId=id(req.params.shopId), search=typeof req.query.search==='string'?req.query.search.trim().slice(0,100):'';
    if(!shopId)return res.status(400).json({error:'Invalid shop id.'});
    if(!await activeShop(shopId))return res.status(404).json({error:'Active shop not found.'});
    const result=await pool.query(
      `SELECT u.id customer_id,u.name,u.email,
        COUNT(DISTINCT a.id)::int appointment_count,
        COUNT(DISTINCT a.id) FILTER(WHERE a.status='COMPLETED')::int completed_visits,
        MAX(a.starts_at) last_visit,
        COALESCE(la.balance_points,0)::int loyalty_points,
        COALESCE(cp.marketing_email_consent,FALSE) marketing_email_consent,
        COALESCE(cp.marketing_sms_consent,FALSE) marketing_sms_consent,
        cp.notes
       FROM users u
       LEFT JOIN appointments a ON a.customer_id=u.id AND a.shop_id=$1
       LEFT JOIN shop_customer_profiles cp ON cp.shop_id=$1 AND cp.customer_id=u.id
       LEFT JOIN shop_loyalty_accounts la ON la.shop_id=$1 AND la.customer_id=u.id
       WHERE u.role='CUSTOMER' AND (a.id IS NOT NULL OR cp.customer_id IS NOT NULL) AND ($2='' OR u.name ILIKE '%'||$2||'%' OR u.email ILIKE '%'||$2||'%' OR u.phone ILIKE '%'||$2||'%')
       GROUP BY u.id,u.name,u.email,la.balance_points,cp.marketing_email_consent,cp.marketing_sms_consent,cp.notes
       ORDER BY last_visit DESC NULLS LAST,u.name LIMIT 500`,[shopId,search]);
    res.json({shopId,customers:result.rows});
  }));

  router.put('/admin/shops/:shopId/customers/:customerId/profile', ...admin, asyncRoute(async(req,res)=>{
    const shopId=id(req.params.shopId),customerId=id(req.params.customerId),b=req.body||{};
    if(!shopId||!customerId||typeof b.marketingEmailConsent!=='boolean'||
       typeof b.marketingSmsConsent!=='boolean'||(b.notes!==undefined&&(typeof b.notes!=='string'||b.notes.length>2000)))
      return res.status(400).json({error:'Provide valid consent choices and notes.'});
    if(!await activeShop(shopId))return res.status(404).json({error:'Active shop not found.'});
    const customer=await pool.query(`SELECT 1 FROM users u WHERE u.id=$2 AND u.role='CUSTOMER' AND (EXISTS(SELECT 1 FROM appointments WHERE shop_id=$1 AND customer_id=$2) OR EXISTS(SELECT 1 FROM shop_customer_profiles WHERE shop_id=$1 AND customer_id=$2))`,[shopId,customerId]);
    if(!customer.rowCount)return res.status(404).json({error:'Customer is not linked to this shop.'});
    const result=await pool.query(
      `INSERT INTO shop_customer_profiles(shop_id,customer_id,marketing_email_consent,marketing_sms_consent,consent_updated_at,notes)
       VALUES($1,$2,$3,$4,NOW(),$5)
       ON CONFLICT(shop_id,customer_id) DO UPDATE SET
        marketing_email_consent=EXCLUDED.marketing_email_consent,
        marketing_sms_consent=EXCLUDED.marketing_sms_consent,
        consent_updated_at=NOW(),notes=EXCLUDED.notes,updated_at=NOW()
       RETURNING shop_id,customer_id,marketing_email_consent,marketing_sms_consent,consent_updated_at,notes`,
      [shopId,customerId,b.marketingEmailConsent,b.marketingSmsConsent,b.notes??null]);
    await pool.query(`INSERT INTO shop_customer_consent_events(shop_id,customer_id,purpose,channel,consent,notice_version,source)
      VALUES($1,$2,'MARKETING','EMAIL',$3,'v1','ADMIN_CRM'),($1,$2,'MARKETING','SMS',$4,'v1','ADMIN_CRM')`,
      [shopId,customerId,b.marketingEmailConsent,b.marketingSmsConsent]);
    res.json({profile:result.rows[0]});
  }));

  router.post('/admin/shops/:shopId/customers/:customerId/loyalty', ...admin, asyncRoute(async(req,res)=>{
    const shopId=id(req.params.shopId),customerId=id(req.params.customerId),b=req.body||{};
    const points=b.points, type=b.transactionType, reason=typeof b.reason==='string'?b.reason.trim():'';
    if(!shopId||!customerId||!validateLoyaltyTransaction(points,type,reason))
      return res.status(400).json({error:'Provide non-zero whole points, a matching transaction type and reason.'});
    if(!await activeShop(shopId))return res.status(404).json({error:'Active shop not found.'});
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      const booking=await client.query('SELECT 1 FROM appointments WHERE shop_id=$1 AND customer_id=$2 LIMIT 1',[shopId,customerId]);
      if(!booking.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Customer has no booking history at this shop.'});}
      await client.query(`INSERT INTO shop_loyalty_accounts(shop_id,customer_id) VALUES($1,$2) ON CONFLICT DO NOTHING`,[shopId,customerId]);
      const account=await client.query('SELECT balance_points FROM shop_loyalty_accounts WHERE shop_id=$1 AND customer_id=$2 FOR UPDATE',[shopId,customerId]);
      let next;
      try{next=nextLoyaltyBalance(Number(account.rows[0].balance_points),points);}
      catch(error){await client.query('ROLLBACK');return res.status(400).json({error:error.message});}
      await client.query(
        `UPDATE shop_loyalty_accounts SET balance_points=$3,
         lifetime_earned_points=lifetime_earned_points+CASE WHEN $4='EARN' THEN $5 ELSE 0 END,updated_at=NOW()
         WHERE shop_id=$1 AND customer_id=$2`,[shopId,customerId,next,type,Math.max(points,0)]);
      const transaction=await client.query(
        `INSERT INTO shop_loyalty_transactions(shop_id,customer_id,points,transaction_type,reason,created_by)
         VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[shopId,customerId,points,type,reason,req.user.id]);
      await client.query('COMMIT');
      res.status(201).json({transaction:transaction.rows[0],balancePoints:next});
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }));

  router.get('/admin/shops/:shopId/customers/:customerId/loyalty', ...admin, asyncRoute(async(req,res)=>{
    const shopId=id(req.params.shopId),customerId=id(req.params.customerId);
    if(!shopId||!customerId)return res.status(400).json({error:'Invalid shop or customer id.'});
    const result=await pool.query(
      `SELECT a.balance_points,a.lifetime_earned_points,
       COALESCE(json_agg(json_build_object('id',t.id,'points',t.points,'type',t.transaction_type,'reason',t.reason,'createdAt',t.created_at) ORDER BY t.created_at DESC)
       FILTER(WHERE t.id IS NOT NULL),'[]'::json) transactions
       FROM shop_loyalty_accounts a LEFT JOIN shop_loyalty_transactions t
        ON t.shop_id=a.shop_id AND t.customer_id=a.customer_id
       WHERE a.shop_id=$1 AND a.customer_id=$2 GROUP BY a.shop_id,a.customer_id`,[shopId,customerId]);
    res.json({loyalty:result.rows[0]||{balance_points:0,lifetime_earned_points:0,transactions:[]}});
  }));

  router.get('/admin/shops/:shopId/campaigns', ...admin, asyncRoute(async(req,res)=>{
    const shopId=id(req.params.shopId);
    if(!shopId)return res.status(400).json({error:'Invalid shop id.'});
    const result=await pool.query(
      `SELECT c.*,
       (SELECT COUNT(*)::int FROM shop_customer_profiles p
        WHERE p.shop_id=c.shop_id
          AND ((c.channel='EMAIL' AND p.marketing_email_consent=TRUE) OR (c.channel='SMS' AND p.marketing_sms_consent=TRUE))
          AND (c.audience<>'NO_VISIT_30_DAYS' OR NOT EXISTS(
            SELECT 1 FROM appointments a WHERE a.shop_id=p.shop_id AND a.customer_id=p.customer_id
              AND a.status='COMPLETED' AND a.starts_at>=NOW()-INTERVAL '30 days'))
          AND (c.audience<>'LOYALTY_MEMBERS' OR EXISTS(
            SELECT 1 FROM shop_loyalty_accounts la WHERE la.shop_id=p.shop_id AND la.customer_id=p.customer_id AND la.balance_points>0))) eligible_consent_count
       FROM shop_marketing_campaigns c WHERE c.shop_id=$1 ORDER BY c.created_at DESC LIMIT 100`,[shopId]);
    res.json({campaigns:result.rows});
  }));

  router.post('/admin/shops/:shopId/campaigns', ...admin, asyncRoute(async(req,res)=>{
    const shopId=id(req.params.shopId),b=req.body||{};
    const name=typeof b.name==='string'?b.name.trim():'',message=typeof b.message==='string'?b.message.trim():'';
    const channel=b.channel,audience=b.audience||'ALL_CONSENTED',subject=typeof b.subject==='string'?b.subject.trim():null,providerTemplateName=typeof b.providerTemplateName==='string'?b.providerTemplateName.trim():null;
    if(!shopId||!name||name.length>160||!message||message.length>2000||
       !campaignCanBePrepared(channel,subject,message,audience))
      return res.status(400).json({error:'Provide a valid campaign name, channel, email subject when applicable, message and audience.'});
    if(!await activeShop(shopId))return res.status(404).json({error:'Active shop not found.'});
    const result=await pool.query(
      `INSERT INTO shop_marketing_campaigns(shop_id,name,channel,subject,message,audience,provider_template_name,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [shopId,name,channel,subject,message,audience,providerTemplateName||null,req.user.id]);
    res.status(201).json({campaign:result.rows[0]});
  }));

  // Explicit, admin-triggered campaign delivery. Each recipient is recorded once to prevent duplicate sends.
  router.post('/admin/shops/:shopId/campaigns/:campaignId/send', ...admin, asyncRoute(async(req,res)=>{
    const shopId=id(req.params.shopId),campaignId=id(req.params.campaignId);
    if(!shopId||!campaignId)return res.status(400).json({error:'Select a valid shop and campaign.'});
    const found=await pool.query('SELECT * FROM shop_marketing_campaigns WHERE id=$1 AND shop_id=$2',[campaignId,shopId]);
    if(!found.rowCount)return res.status(404).json({error:'Campaign not found for this shop.'});
    const campaign=found.rows[0];
    if(campaign.status!=='READY')return res.status(409).json({error:'Mark this campaign as Ready before sending.'});
    if(campaign.sent_at)return res.status(409).json({error:'This campaign has already been sent. Create a new campaign for another send.'});
    if(campaign.channel==='EMAIL'&&(!process.env.RESEND_API_KEY||!process.env.MAIL_FROM))return res.status(503).json({error:'Email delivery is not configured. Set RESEND_API_KEY and MAIL_FROM on the BarberPro web service.'});
    if(campaign.channel==='EMAIL'&&(!process.env.APP_BASE_URL||!process.env.MESSAGE_UNSUBSCRIBE_SECRET))return res.status(503).json({error:'Email unsubscribe is not configured. Set APP_BASE_URL and MESSAGE_UNSUBSCRIBE_SECRET before sending campaigns.'});
    if(campaign.channel==='SMS'&&(!process.env.TWILIO_ACCOUNT_SID||!process.env.TWILIO_AUTH_TOKEN||!process.env.TWILIO_SMS_FROM))return res.status(503).json({error:'SMS delivery is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_SMS_FROM on the BarberPro web service.'});
    if(campaign.channel==='SMS'&&process.env.TWILIO_INDIA_SMS_ROUTE!=='INTERNATIONAL'&&!campaign.provider_template_name)return res.status(400).json({error:'For India domestic SMS, enter the approved DLT template ID in the campaign before sending.'});
    if(campaign.channel==='SMS'&&process.env.TWILIO_INDIA_SMS_ROUTE!=='INTERNATIONAL'&&!process.env.TWILIO_DLT_PE_ID)return res.status(503).json({error:'India domestic SMS is missing TWILIO_DLT_PE_ID. Configure the registered DLT principal entity ID in Render before sending.'});
    const quiet=await pool.query(`SELECT CASE
      WHEN m.quiet_hours_start IS NULL OR m.quiet_hours_end IS NULL THEN FALSE
      WHEN m.quiet_hours_start<m.quiet_hours_end THEN
        (NOW() AT TIME ZONE sh.timezone)::time>=m.quiet_hours_start AND (NOW() AT TIME ZONE sh.timezone)::time<m.quiet_hours_end
      ELSE
        (NOW() AT TIME ZONE sh.timezone)::time>=m.quiet_hours_start OR (NOW() AT TIME ZONE sh.timezone)::time<m.quiet_hours_end
      END AS is_quiet
      FROM shops sh LEFT JOIN shop_messaging_settings m ON m.shop_id=sh.id WHERE sh.id=$1`,[shopId]);
    if(quiet.rows[0]?.is_quiet)return res.status(409).json({error:'This shop is currently in quiet hours. Send the campaign after quiet hours end.'});
    const claimed=await pool.query('UPDATE shop_marketing_campaigns SET sending_at=NOW(),updated_at=NOW() WHERE id=$1 AND shop_id=$2 AND sent_at IS NULL AND sending_at IS NULL RETURNING id',[campaignId,shopId]);
    if(!claimed.rowCount)return res.status(409).json({error:'This campaign is already being sent or has already been sent.'});
    const recipients=await pool.query(`SELECT u.id,u.email,u.phone
      FROM shop_customer_profiles p JOIN users u ON u.id=p.customer_id
      WHERE p.shop_id=$1 AND ((($2='EMAIL' AND p.marketing_email_consent=TRUE AND u.email IS NOT NULL) OR ($2='SMS' AND p.marketing_sms_consent=TRUE AND u.phone IS NOT NULL)))
       AND ($3<>'NO_VISIT_30_DAYS' OR NOT EXISTS(SELECT 1 FROM appointments a WHERE a.shop_id=p.shop_id AND a.customer_id=p.customer_id AND a.status='COMPLETED' AND a.starts_at>=NOW()-INTERVAL '30 days'))
       AND ($3<>'LOYALTY_MEMBERS' OR EXISTS(SELECT 1 FROM shop_loyalty_accounts la WHERE la.shop_id=p.shop_id AND la.customer_id=p.customer_id AND la.balance_points>0))
       AND NOT EXISTS (
         SELECT 1 FROM shop_message_opt_outs o
         WHERE o.shop_id=p.shop_id AND o.channel=$2
           AND o.destination_normalized=CASE WHEN $2='EMAIL'
             THEN lower(trim(u.email))
             ELSE regexp_replace(COALESCE(u.phone,''),'[^0-9]','','g') END
       )
      ORDER BY u.id LIMIT 5000`,[shopId,campaign.channel,campaign.audience]);
    if(!recipients.rowCount){await pool.query('UPDATE shop_marketing_campaigns SET sending_at=NULL,updated_at=NOW() WHERE id=$1 AND shop_id=$2',[campaignId,shopId]);return res.status(409).json({error:'No customers match this audience with valid contact details and active marketing consent.'});}
    const destinationFor=x=>campaign.channel==='EMAIL'?x.email:x.phone;
    for(const recipient of recipients.rows){
      await pool.query(`INSERT INTO shop_marketing_campaign_deliveries(campaign_id,shop_id,customer_id,destination,status)
        VALUES($1,$2,$3,$4,'PENDING') ON CONFLICT(campaign_id,customer_id) DO NOTHING`,
        [campaignId,shopId,recipient.id,destinationFor(recipient)]);
    }
    const pending=await pool.query(`SELECT id,customer_id,destination FROM shop_marketing_campaign_deliveries
      WHERE campaign_id=$1 AND status='PENDING' ORDER BY id`,[campaignId]);
    let sent=0,failed=0;
    for(const row of pending.rows){
      try{
        if(await isOptedOut(pool,{shopId,channel:campaign.channel,destination:row.destination})){
          await pool.query(`UPDATE shop_marketing_campaign_deliveries SET status='FAILED',error_message='OPTED_OUT',attempted_at=NOW(),updated_at=NOW() WHERE id=$1`,[row.id]);
          failed++;
          continue;
        }
        const unsubscribeToken=campaign.channel==='EMAIL'?createUnsubscribeToken({
          shopId,destination:row.destination,expiresAt:Date.now()+365*24*60*60*1000
        },process.env.MESSAGE_UNSUBSCRIBE_SECRET):null;
        const unsubscribeUrl=unsubscribeToken?process.env.APP_BASE_URL.replace(/\/$/,'')+'/api/public/unsubscribe/email/'+unsubscribeToken:null;
        const escapeHtml=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
        const messageBody=campaign.channel==='EMAIL'
          ?'<div>'+escapeHtml(campaign.message).replace(/\r?\n/g,'<br>')+'</div><p><a href="'+unsubscribeUrl+'">Unsubscribe</a></p>'
          :campaign.message;
        const result=await deliver(campaign.channel,row.destination,
          {subject:campaign.subject||undefined,body:messageBody,headers:unsubscribeUrl?{
            'List-Unsubscribe':'<'+unsubscribeUrl+'>',
            'List-Unsubscribe-Post':'List-Unsubscribe=One-Click'
          }:undefined},
          process.env,global.fetch,
          {from:campaign.channel==='EMAIL'?process.env.MAIL_FROM:process.env.TWILIO_SMS_FROM,
           templateName:campaign.channel==='SMS'?campaign.provider_template_name||undefined:undefined});
        await pool.query(`UPDATE shop_marketing_campaign_deliveries SET status='SENT',provider=$2,provider_reference=$3,attempted_at=NOW(),updated_at=NOW() WHERE id=$1`,
          [row.id,result?.provider||null,result?.reference||null]);
        sent++;
      }catch(error){
        await pool.query(`UPDATE shop_marketing_campaign_deliveries SET status='FAILED',error_message=$2,attempted_at=NOW(),updated_at=NOW() WHERE id=$1`,
          [row.id,String(error.message||'Delivery failed').slice(0,500)]);
        failed++;
      }
    }
    const counts=await pool.query(`SELECT COUNT(*) FILTER(WHERE status='SENT')::int sent,COUNT(*) FILTER(WHERE status='FAILED')::int failed
      FROM shop_marketing_campaign_deliveries WHERE campaign_id=$1`,[campaignId]);
    await pool.query('UPDATE shop_marketing_campaigns SET sent_at=NOW(),sending_at=NULL,updated_at=NOW() WHERE id=$1 AND shop_id=$2',[campaignId,shopId]);
    res.json({campaignId,total:recipients.rowCount,sent:counts.rows[0].sent,failed:counts.rows[0].failed,deliveryPerformed:true,
      message:'Campaign send finished. Failed deliveries are listed in the campaign result and were not automatically retried.'});
  }));

  router.patch('/admin/shops/:shopId/campaigns/:campaignId', ...admin, asyncRoute(async(req,res)=>{
    const shopId=id(req.params.shopId),campaignId=id(req.params.campaignId),status=req.body?.status;
    if(!shopId||!campaignId||!['DRAFT','READY','ARCHIVED'].includes(status))
      return res.status(400).json({error:'Status must be DRAFT, READY or ARCHIVED.'});
    const result=await pool.query(
      `UPDATE shop_marketing_campaigns SET status=$3,updated_at=NOW()
       WHERE id=$1 AND shop_id=$2 RETURNING *`,[campaignId,shopId,status]);
    if(!result.rowCount)return res.status(404).json({error:'Campaign not found for this shop.'});
    res.json({campaign:result.rows[0],deliveryPerformed:false});
  }));
  return router;
}
module.exports={createCrmRouter};
