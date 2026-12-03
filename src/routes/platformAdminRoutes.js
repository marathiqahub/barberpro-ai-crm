'use strict';

const express = require('express');
const { createAuthMiddleware } = require('../auth/middleware');
const { createPlatformAdminMiddleware } = require('../auth/platform-admin');

function createPlatformAdminRouter(pool, tokenService) {
  const router = express.Router();
  const { authenticate, requireRole } = createAuthMiddleware(pool, tokenService);
  const requirePlatformAdmin = createPlatformAdminMiddleware(pool);
  const platformAdmin = [authenticate, requireRole('ADMIN'), requirePlatformAdmin];
  const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
  const validId = value => /^[1-9]\d*$/.test(String(value)) ? Number(value) : null;

  router.get('/dashboard', ...platformAdmin, asyncRoute(async (req, res) => {
    const result = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM shops) AS total_shops,
        (SELECT COUNT(*)::int FROM shops WHERE is_active=TRUE) AS active_shops,
        (SELECT COUNT(*)::int FROM users WHERE is_active=TRUE) AS active_users,
        (SELECT COUNT(*)::int FROM users WHERE is_active=TRUE AND role='BARBER') AS active_barbers,
        (SELECT COUNT(*)::int FROM appointments) AS total_appointments,
        (SELECT COUNT(*)::int FROM appointments WHERE starts_at >= date_trunc('month',NOW())) AS appointments_this_month,
        (SELECT COUNT(*)::int FROM shop_subscriptions WHERE status IN ('ACTIVE','TRIALING')
          AND (status<>'TRIALING' OR trial_ends_at>NOW())
          AND (status<>'ACTIVE' OR current_end IS NULL OR current_end>NOW())) AS current_subscriptions,
        (SELECT COUNT(*)::int FROM shop_subscriptions WHERE status='TRIALING' AND trial_ends_at>NOW()) AS trials,
        (SELECT COALESCE(SUM(p.amount_paise),0)::bigint FROM subscription_payments p
          WHERE p.status='CAPTURED' AND p.paid_at >= date_trunc('month',NOW())) AS subscription_revenue_this_month
    `);
    const statuses = await pool.query(`
      SELECT status,COUNT(*)::int AS count
      FROM shop_subscriptions GROUP BY status ORDER BY status
    `);
    res.json({ metrics: result.rows[0], subscriptionStatuses: statuses.rows });
  }));

  router.get('/shops', ...platformAdmin, asyncRoute(async (req, res) => {
    const result = await pool.query(`
      SELECT sh.id,sh.name,sh.slug,sh.address,sh.phone,sh.timezone,sh.is_active,sh.created_at,
        COALESCE(staff.staff_count,0)::int AS staff_count,
        COALESCE(services.service_count,0)::int AS service_count,
        COALESCE(appts.appointment_count,0)::int AS appointment_count,
        sub.status AS subscription_status,sub.plan_name,sub.plan_code,
        sub.current_end,sub.trial_ends_at
      FROM shops sh
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS staff_count FROM shop_staff st
        WHERE st.shop_id=sh.id AND st.is_active=TRUE
      ) staff ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS service_count FROM services sv
        WHERE sv.shop_id=sh.id AND sv.is_active=TRUE
      ) services ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS appointment_count FROM appointments a
        WHERE a.shop_id=sh.id
      ) appts ON TRUE
      LEFT JOIN LATERAL (
        SELECT ss.status,ss.current_end,ss.trial_ends_at,p.name AS plan_name,p.code AS plan_code
        FROM shop_subscriptions ss
        JOIN barberpro_subscription_plans p ON p.id=ss.plan_id
        WHERE ss.shop_id=sh.id
        ORDER BY ss.created_at DESC LIMIT 1
      ) sub ON TRUE
      ORDER BY sh.created_at DESC,sh.id DESC
      LIMIT 250
    `);
    res.json({ shops: result.rows });
  }));

  router.get('/subscriptions', ...platformAdmin, asyncRoute(async (req, res) => {
    const result = await pool.query(`
      SELECT ss.id,ss.shop_id,sh.name AS shop_name,ss.status,ss.created_at,
        ss.current_start,ss.current_end,ss.trial_ends_at,ss.cancel_at_period_end,
        p.id AS plan_id,p.code AS plan_code,p.name AS plan_name,p.billing_period,p.amount_paise
      FROM shop_subscriptions ss
      JOIN shops sh ON sh.id=ss.shop_id
      JOIN barberpro_subscription_plans p ON p.id=ss.plan_id
      ORDER BY ss.created_at DESC,ss.id DESC
      LIMIT 200
    `);
    res.json({ subscriptions: result.rows });
  }));

  router.get('/plans', ...platformAdmin, asyncRoute(async (req, res) => {
    const result = await pool.query(`
      SELECT p.id,p.code,p.name,p.billing_period,p.amount_paise,p.max_barbers,
        p.feature_entitlements,p.is_active,p.created_at,
        COUNT(ss.id)::int AS subscription_count
      FROM barberpro_subscription_plans p
      LEFT JOIN shop_subscriptions ss ON ss.plan_id=p.id
      GROUP BY p.id
      ORDER BY p.created_at DESC,p.id DESC
    `);
    res.json({ plans: result.rows });
  }));

  router.patch('/shops/:shopId/status', ...platformAdmin, asyncRoute(async (req, res) => {
    const shopId = validId(req.params.shopId);
    const isActive = req.body?.isActive;
    if (!shopId || typeof isActive !== 'boolean') {
      return res.status(400).json({ error: 'Provide a valid shop id and boolean isActive value.' });
    }
    const result = await pool.query(
      'UPDATE shops SET is_active=$2,updated_at=NOW() WHERE id=$1 RETURNING id,name,is_active',
      [shopId,isActive]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Shop not found.' });
    res.json({ shop: result.rows[0] });
  }));

  return router;
}

module.exports = { createPlatformAdminRouter };
