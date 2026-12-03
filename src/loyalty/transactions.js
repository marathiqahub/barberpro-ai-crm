'use strict';

async function awardLoyaltyPoints(db,{paymentId,appointmentId,customerId,amountPaise}) {
  if(!Number.isSafeInteger(Number(paymentId))||Number(paymentId)<1||
     !Number.isSafeInteger(Number(appointmentId))||Number(appointmentId)<1||
     !Number.isSafeInteger(Number(customerId))||Number(customerId)<1||
     !Number.isSafeInteger(Number(amountPaise))||Number(amountPaise)<0) {
    throw new TypeError('Valid payment, appointment, customer and paise amount are required.');
  }
  const appointment=await db.query(
    'SELECT shop_id,customer_id FROM appointments WHERE id=$1 AND customer_id=$2 FOR UPDATE',
    [Number(appointmentId),Number(customerId)]
  );
  if(!appointment.rowCount)return {awarded:false,points:0,reason:'APPOINTMENT_NOT_FOUND'};
  const shopId=Number(appointment.rows[0].shop_id);
  const policy=await db.query(
    'SELECT enabled,points_per_100_rupees FROM shop_loyalty_settings WHERE shop_id=$1',
    [shopId]
  );
  if(!policy.rowCount||!policy.rows[0].enabled)return {awarded:false,points:0,reason:'LOYALTY_DISABLED'};
  const rate=Number(policy.rows[0].points_per_100_rupees);
  const points=Math.floor(Number(amountPaise)/10000)*rate;
  if(!Number.isSafeInteger(points)||points<=0)return {awarded:false,points:0,reason:'BELOW_EARNING_THRESHOLD'};
  await db.query(
    'INSERT INTO shop_loyalty_accounts(shop_id,customer_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
    [shopId,Number(customerId)]
  );
  const inserted=await db.query(
    `INSERT INTO shop_loyalty_transactions
      (shop_id,customer_id,points,transaction_type,reason,reference,payment_id)
     VALUES($1,$2,$3,'EARN',$4,$5,$6)
     ON CONFLICT (payment_id) WHERE payment_id IS NOT NULL DO NOTHING
     RETURNING id`,
    [shopId,Number(customerId),points,'Automatic points for captured checkout','PAYMENT:'+paymentId,Number(paymentId)]
  );
  if(!inserted.rowCount)return {awarded:false,points:0,reason:'ALREADY_AWARDED'};
  await db.query(
    `UPDATE shop_loyalty_accounts
     SET balance_points=balance_points+$3,
         lifetime_earned_points=lifetime_earned_points+$3,
         updated_at=NOW()
     WHERE shop_id=$1 AND customer_id=$2`,
    [shopId,Number(customerId),points]
  );
  return {awarded:true,points,transactionId:inserted.rows[0].id,shopId};
}

async function redeemLoyaltyPoints(db,{shopId,customerId,appointmentId,points,createdBy}) {
  if(!Number.isSafeInteger(Number(shopId))||Number(shopId)<1||
     !Number.isSafeInteger(Number(customerId))||Number(customerId)<1||
     !Number.isSafeInteger(Number(appointmentId))||Number(appointmentId)<1||
     !Number.isSafeInteger(points)||points<1) {
    throw new TypeError('A valid shop, customer, appointment and positive whole points amount are required.');
  }
  const appointment=await db.query(
    `SELECT a.id,a.status,a.loyalty_discount_paise,a.loyalty_points_redeemed,
            ROUND(sv.price*100)::bigint service_amount_paise
     FROM appointments a JOIN services sv ON sv.id=a.service_id
     WHERE a.id=$1 AND a.shop_id=$2 AND a.customer_id=$3
       AND a.status IN('BOOKED','CONFIRMED') FOR UPDATE OF a`,
    [appointmentId,shopId,customerId]
  );
  if(!appointment.rowCount)throw Object.assign(new Error('An active appointment for this customer was not found.'),{code:'APPOINTMENT_NOT_FOUND'});
  if(Number(appointment.rows[0].loyalty_points_redeemed)>0)throw Object.assign(new Error('Loyalty points have already been redeemed for this appointment.'),{code:'ALREADY_REDEEMED'});
  const paid=await db.query(
    `SELECT 1 FROM payments WHERE appointment_id=$1 AND payment_purpose='APPOINTMENT'
      AND status IN('CAPTURED','PARTIALLY_REFUNDED') LIMIT 1`,
    [appointmentId]
  );
  if(paid.rowCount)throw Object.assign(new Error('Loyalty points must be redeemed before checkout payment.'),{code:'CHECKOUT_ALREADY_PAID'});
  const policy=await db.query(
    'SELECT enabled,redeem_paise_per_point,max_redemption_percent FROM shop_loyalty_settings WHERE shop_id=$1',
    [shopId]
  );
  if(!policy.rowCount||!policy.rows[0].enabled||Number(policy.rows[0].redeem_paise_per_point)<=0)
    throw Object.assign(new Error('Loyalty redemption is not enabled for this shop.'),{code:'LOYALTY_DISABLED'});
  const account=await db.query(
    'SELECT balance_points FROM shop_loyalty_accounts WHERE shop_id=$1 AND customer_id=$2 FOR UPDATE',
    [shopId,customerId]
  );
  const balance=Number(account.rows[0]?.balance_points||0);
  if(balance<points)throw Object.assign(new Error('Insufficient loyalty points.'),{code:'INSUFFICIENT_POINTS'});
  const discountPaise=points*Number(policy.rows[0].redeem_paise_per_point);
  const maximumDiscount=Math.floor(Number(appointment.rows[0].service_amount_paise)*Number(policy.rows[0].max_redemption_percent)/100);
  if(!Number.isSafeInteger(discountPaise)||discountPaise<1||discountPaise>maximumDiscount)
    throw Object.assign(new Error('The requested points exceed this shop’s checkout redemption limit.'),{code:'REDEMPTION_LIMIT'});
  const reference='APPOINTMENT_REDEEM:'+appointmentId;
  const ledger=await db.query(
    `INSERT INTO shop_loyalty_transactions(shop_id,customer_id,points,transaction_type,reason,reference,created_by,appointment_id)
     VALUES($1,$2,$3,'REDEEM','Customer checkout redemption',$4,$5,$6)
     ON CONFLICT (shop_id,reference) WHERE transaction_type='REDEEM' AND reference IS NOT NULL DO NOTHING
     RETURNING id`,
    [shopId,customerId,-points,reference,createdBy||null,appointmentId]
  );
  if(!ledger.rowCount)throw Object.assign(new Error('Loyalty points have already been redeemed for this appointment.'),{code:'ALREADY_REDEEMED'});
  await db.query(
    'UPDATE shop_loyalty_accounts SET balance_points=balance_points-$3,updated_at=NOW() WHERE shop_id=$1 AND customer_id=$2',
    [shopId,customerId,points]
  );
  await db.query(
    'UPDATE appointments SET loyalty_discount_paise=$2,loyalty_points_redeemed=$3,updated_at=NOW() WHERE id=$1',
    [appointmentId,discountPaise,points]
  );
  return {pointsRedeemed:points,discountPaise,balancePoints:balance-points};
}

module.exports={awardLoyaltyPoints,redeemLoyaltyPoints};
