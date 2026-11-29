'use strict';

async function getBarberLimit(db, shopId) {
  const result = await db.query(`SELECT ss.status,ss.current_end,ss.trial_ends_at,p.max_barbers
    FROM shop_subscriptions ss
    JOIN barberpro_subscription_plans p ON p.id=ss.plan_id
    WHERE ss.shop_id=$1
      AND ((ss.status='ACTIVE' AND (ss.current_end IS NULL OR ss.current_end>NOW()))
        OR (ss.status='TRIALING' AND ss.trial_ends_at>NOW()))
    ORDER BY ss.created_at DESC LIMIT 1`,[shopId]);
  if (!result.rowCount) return 1; // Core, unsubscribed shops start with one barber.
  const value = result.rows[0].max_barbers;
  return Number.isSafeInteger(Number(value)) && Number(value) >= 1 ? Number(value) : null;
}

module.exports = { getBarberLimit };
