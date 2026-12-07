'use strict';

const express = require('express');
const crypto = require('node:crypto');
const argon2 = require('argon2');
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
      SELECT sh.id,sh.name,sh.slug,sh.address,sh.phone,sh.timezone,sh.is_active,sh.platform_suspended_at,sh.platform_suspension_reason,sh.created_at,
        COALESCE(staff.staff_count,0)::int AS staff_count,
        COALESCE(services.service_count,0)::int AS service_count,
        COALESCE(appts.appointment_count,0)::int AS appointment_count,
        (SELECT string_agg(u.email, ', ' ORDER BY u.email) FROM shop_admin_members m JOIN users u ON u.id=m.user_id WHERE m.shop_id=sh.id AND m.is_active=TRUE AND m.role='SHOP_OWNER') AS owners,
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
    await pool.query('INSERT INTO platform_audit_events(actor_user_id,action,target_type,target_id,details) VALUES($1,$2,$3,$4,$5::jsonb)',
      [req.user.id, isActive ? 'SHOP_ACTIVATED' : 'SHOP_DEACTIVATED', 'SHOP', shopId, JSON.stringify({ isActive })]);
    res.json({ shop: result.rows[0] });
  }));


  const clean = value => typeof value === 'string' ? value.trim() : '';
  const page = value => Math.min(validId(value) || 1, 10000);
  const like = value => '%' + clean(value).slice(0, 100) + '%';
  const audit = (db, req, action, targetType, targetId, details = {}) => db.query(
    'INSERT INTO platform_audit_events(actor_user_id,action,target_type,target_id,details) VALUES($1,$2,$3,$4,$5::jsonb)',
    [req.user.id, action, targetType, targetId, JSON.stringify(details)]
  );
  const transaction = work => asyncRoute(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Pass the response through so transaction callbacks can return
      // validation/not-found responses without throwing ReferenceError.
      const body = await work(req, client, res);
      if (res.headersSent) { await client.query('ROLLBACK'); return; }
      await client.query('COMMIT');
      return res.json(body);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (error.code === '23505') return res.status(409).json({ error: 'That record already exists.' });
      throw error;
    } finally { client.release(); }
  });

  router.post('/shops', ...platformAdmin, transaction(async (req, db) => {
    const b = req.body || {};
    const name = clean(b.name), slug = clean(b.slug).toLowerCase();
    const timezone = clean(b.timezone) || 'Asia/Kolkata';
    const ownerEmail = clean(b.ownerEmail).toLowerCase(), ownerName = clean(b.ownerName);
    if (!name || name.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 120 ||
        ownerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail) || ownerName.length > 120)
      return res.status(400).json({ error: 'Provide a shop name, URL-safe slug and valid owner email.' });
    const zone = await db.query('SELECT 1 FROM pg_timezone_names WHERE name=$1', [timezone]);
    if (!zone.rowCount) return res.status(400).json({ error: 'Timezone must be a valid IANA timezone.' });
    let owner = (await db.query('SELECT id,role,is_active FROM users WHERE lower(email)=$1 FOR UPDATE', [ownerEmail])).rows[0];
    let activation = null;
    if (owner && (owner.role !== 'ADMIN' || !owner.is_active))
      return res.status(409).json({ error: 'That email belongs to an account that is not an active ADMIN.' });
    if (!owner) {
      if (!ownerName) return res.status(400).json({ error: 'Owner name is required for a new owner account.' });
      const hash = await argon2.hash(crypto.randomBytes(48).toString('base64url'), { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
      owner = (await db.query("INSERT INTO users(name,email,password_hash,role,is_active) VALUES($1,$2,$3,'ADMIN',FALSE) RETURNING id",
        [ownerName, ownerEmail, hash])).rows[0];
      const token = crypto.randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
      await db.query('INSERT INTO account_activation_tokens(user_id,token_hash,expires_at) VALUES($1,$2,$3)',
        [owner.id, crypto.createHash('sha256').update(token).digest('hex'), expiresAt]);
      activation = { email: ownerEmail, token, expiresAt };
    }
    const shop = (await db.query('INSERT INTO shops(name,slug,timezone) VALUES($1,$2,$3) RETURNING id,name,slug,timezone',
      [name, slug, timezone])).rows[0];
    await db.query("INSERT INTO shop_admin_members(shop_id,user_id,role,created_by) VALUES($1,$2,'SHOP_OWNER',$3) ON CONFLICT(shop_id,user_id) DO UPDATE SET role='SHOP_OWNER',is_active=TRUE",
      [shop.id, owner.id, req.user.id]);
    await db.query("INSERT INTO shop_billing_members(shop_id,user_id,role) VALUES($1,$2,'SHOP_OWNER') ON CONFLICT(shop_id,user_id) DO UPDATE SET role='SHOP_OWNER'",
      [shop.id, owner.id]);
    await audit(db, req, 'SHOP_CREATED', 'SHOP', shop.id, { name, slug, ownerEmail });
    return { shop, activation };
  }));

  router.post('/shops/:shopId/suspension', ...platformAdmin, transaction(async (req, db) => {
    const shopId = validId(req.params.shopId), suspended = req.body?.suspended, reason = clean(req.body?.reason);
    if (!shopId || typeof suspended !== 'boolean' || reason.length > 500 || (suspended && !reason))
      return res.status(400).json({ error: 'Provide suspended (true or false); suspending requires a reason up to 500 characters.' });
    const shop = (await db.query('SELECT is_active,platform_suspended_at FROM shops WHERE id=$1 FOR UPDATE', [shopId])).rows[0];
    if (!shop) return res.status(404).json({ error: 'Shop not found.' });
    if (Boolean(shop.platform_suspended_at) === suspended)
      return res.status(409).json({ error: suspended ? 'Shop is already suspended.' : 'Shop is not suspended.' });
    if (suspended) {
      await db.query('UPDATE shops SET active_before_suspension=is_active,platform_suspended_at=NOW(),platform_suspension_reason=$2,updated_at=NOW() WHERE id=$1',
        [shopId, reason]);
    } else {
      await db.query('UPDATE shops SET is_active=COALESCE(active_before_suspension,TRUE),platform_suspended_at=NULL,platform_suspension_reason=NULL,active_before_suspension=NULL,updated_at=NOW() WHERE id=$1',
        [shopId]);
    }
    await audit(db, req, suspended ? 'SHOP_SUSPENDED' : 'SHOP_REACTIVATED', 'SHOP', shopId, { reason });
    return { shopId, suspended };
  }));

  router.get('/users', ...platformAdmin, asyncRoute(async (req, res) => {
    const result = await pool.query(`SELECT u.id,u.name,u.email,u.role,u.is_active,u.created_at,
      EXISTS(SELECT 1 FROM platform_admin_members p WHERE p.user_id=u.id AND p.is_active) AS is_platform_admin,
      EXISTS(SELECT 1 FROM account_activation_tokens t WHERE t.user_id=u.id AND t.consumed_at IS NULL AND t.expires_at>NOW()) AS pending_activation
      FROM users u WHERE u.name ILIKE $1 OR u.email ILIKE $1
      ORDER BY u.created_at DESC,u.id DESC LIMIT 50 OFFSET $2`, [like(req.query.q), (page(req.query.page)-1)*50]);
    res.json({ users: result.rows, pageSize: 50 });
  }));

  router.post('/users/:userId/status', ...platformAdmin, transaction(async (req, db) => {
    const userId = validId(req.params.userId), isActive = req.body?.isActive;
    if (!userId || typeof isActive !== 'boolean') return res.status(400).json({ error: 'Provide isActive (true or false).' });
    if (userId === Number(req.user.id)) return res.status(409).json({ error: 'You cannot change your own account status.' });
    const user = (await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId])).rows[0];
    if (!user) return res.status(404).json({ error: 'User not found.' });
    const platform = await db.query('SELECT 1 FROM platform_admin_members WHERE user_id=$1 AND is_active', [userId]);
    if (platform.rowCount) return res.status(409).json({ error: 'Revoke platform access before changing this account.' });
    const pending = await db.query('SELECT 1 FROM account_activation_tokens WHERE user_id=$1 AND consumed_at IS NULL AND expires_at>NOW()', [userId]);
    if (pending.rowCount) return res.status(409).json({ error: 'This account has not completed activation yet.' });
    await db.query('UPDATE users SET is_active=$2,updated_at=NOW() WHERE id=$1', [userId, isActive]);
    if (!isActive) await db.query('UPDATE refresh_tokens SET revoked_at=NOW() WHERE user_id=$1 AND revoked_at IS NULL', [userId]);
    await audit(db, req, isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', 'USER', userId);
    return { userId, isActive };
  }));

  router.get('/admins', ...platformAdmin, asyncRoute(async (req, res) => {
    const result = await pool.query(`SELECT u.id,u.name,u.email,p.created_at FROM platform_admin_members p
      JOIN users u ON u.id=p.user_id WHERE p.is_active ORDER BY u.email`);
    res.json({ admins: result.rows, currentUserId: req.user.id });
  }));

  router.post('/admins', ...platformAdmin, transaction(async (req, db) => {
    const email = clean(req.body?.email).toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return res.status(400).json({ error: 'Provide a valid email address.' });
    const user = (await db.query("SELECT id FROM users WHERE lower(email)=$1 AND role='ADMIN' AND is_active=TRUE", [email])).rows[0];
    if (!user) return res.status(404).json({ error: 'No active ADMIN account has that email.' });
    await db.query('INSERT INTO platform_admin_members(user_id,created_by) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET is_active=TRUE',
      [user.id, req.user.id]);
    await audit(db, req, 'PLATFORM_ADMIN_GRANTED', 'USER', user.id, { email });
    return { userId: user.id };
  }));

  router.delete('/admins/:userId', ...platformAdmin, transaction(async (req, db) => {
    const userId = validId(req.params.userId);
    if (!userId) return res.status(400).json({ error: 'Invalid user id.' });
    if (userId === Number(req.user.id)) return res.status(409).json({ error: 'You cannot revoke your own platform access.' });
    await db.query("SELECT pg_advisory_xact_lock(hashtext('barberpro:platform:admins'))");
    const actor = await db.query('SELECT 1 FROM platform_admin_members WHERE user_id=$1 AND is_active=TRUE', [req.user.id]);
    if (!actor.rowCount) return res.status(403).json({ error: 'Platform administrator access is required.' });
    const active = await db.query('SELECT COUNT(*)::int AS count FROM platform_admin_members WHERE is_active=TRUE');
    if (Number(active.rows[0].count) <= 1) return res.status(409).json({ error: 'At least one platform administrator must remain.' });
    const out = await db.query('UPDATE platform_admin_members SET is_active=FALSE WHERE user_id=$1 AND is_active=TRUE RETURNING user_id', [userId]);
    if (!out.rowCount) return res.status(404).json({ error: 'Platform administrator not found.' });
    await audit(db, req, 'PLATFORM_ADMIN_REVOKED', 'USER', userId);
    return { userId };
  }));

  router.get('/leads', ...platformAdmin, asyncRoute(async (req, res) => {
    const result = await pool.query(`SELECT id,name,shop_name,phone,email,segment,plan,message,status,created_at
      FROM marketing_leads ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET $1`, [(page(req.query.page)-1)*50]);
    res.json({ leads: result.rows, statuses: ['NEW','CONTACTED','QUALIFIED','CLOSED','SPAM'], pageSize: 50 });
  }));

  router.post('/leads/:leadId/status', ...platformAdmin, transaction(async (req, db) => {
    const leadId = validId(req.params.leadId), status = req.body?.status;
    if (!leadId || !['NEW','CONTACTED','QUALIFIED','CLOSED','SPAM'].includes(status))
      return res.status(400).json({ error: 'Invalid lead status.' });
    const out = await db.query('UPDATE marketing_leads SET status=$2 WHERE id=$1 RETURNING id', [leadId, status]);
    if (!out.rowCount) return res.status(404).json({ error: 'Lead not found.' });
    await audit(db, req, 'LEAD_STATUS_CHANGED', 'LEAD', leadId, { status });
    return { leadId, status };
  }));

  router.get('/audit', ...platformAdmin, asyncRoute(async (req, res) => {
    const result = await pool.query(`SELECT e.id,e.action,e.target_type,e.target_id,e.details,e.created_at,u.email AS actor
      FROM platform_audit_events e LEFT JOIN users u ON u.id=e.actor_user_id
      ORDER BY e.id DESC LIMIT 50 OFFSET $1`, [(page(req.query.page)-1)*50]);
    res.json({ events: result.rows, pageSize: 50 });
  }));

  return router;
}

module.exports = { createPlatformAdminRouter };
