'use strict';
const express = require('express');
const crypto = require('node:crypto');
const argon2 = require('argon2');
const { createAuthMiddleware } = require('../auth/middleware');
const { createPlatformAdminMiddleware } = require('../auth/platform-admin');

const PAGE_SIZE = 50;
const LEAD_STATUSES = ['NEW', 'CONTACTED', 'QUALIFIED', 'CLOSED', 'SPAM'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createPlatformRouter(pool, tokenService) {
  const router = express.Router();
  const { authenticate, requireRole } = createAuthMiddleware(pool, tokenService);
  router.use(authenticate, requireRole('ADMIN'), createPlatformAdminMiddleware(pool), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const id = value => /^[1-9]\d{0,14}$/.test(String(value)) ? Number(value) : null;
  const text = value => typeof value === 'string' ? value.trim() : '';
  const search = value => '%' + text(value).slice(0, 100).replace(/[\\%_]/g, '\\$&') + '%';
  const offset = value => (Math.min(id(value) || 1, 10000) - 1) * PAGE_SIZE;
  const fail = (status, message) => Object.assign(new Error(message), { status });

  const audit = (db, req, action, targetType, targetId, details = {}) => db.query(
    `INSERT INTO platform_audit_events(actor_user_id,action,target_type,target_id,details)
     VALUES($1,$2,$3,$4,$5::jsonb)`, [req.user.id, action, targetType, targetId, JSON.stringify(details)]);

  // Runs work and its audit record atomically; fail() errors become JSON responses.
  const transaction = work => wrap(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const body = await work(req, client);
      await client.query('COMMIT');
      return res.json(body);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (error.code === '23505') return res.status(409).json({ error: 'That record already exists.' });
      throw error;
    } finally {
      client.release();
    }
  });

  router.get('/overview', wrap(async (req, res) => {
    const out = await pool.query(`SELECT
      (SELECT COUNT(*)::int FROM shops WHERE is_active) AS active_shops,
      (SELECT COUNT(*)::int FROM shops WHERE platform_suspended_at IS NOT NULL) AS suspended_shops,
      (SELECT COUNT(*)::int FROM shops) AS total_shops,
      (SELECT COUNT(*)::int FROM users WHERE is_active AND role='CUSTOMER') AS customers,
      (SELECT COUNT(*)::int FROM users WHERE is_active AND role='BARBER') AS barbers,
      (SELECT COUNT(*)::int FROM appointments WHERE starts_at >= NOW()-INTERVAL '30 days' AND starts_at <= NOW()) AS appointments_30d,
      (SELECT COALESCE(SUM(amount_paise),0)::bigint FROM payments
        WHERE status IN ('CAPTURED','PARTIALLY_REFUNDED','REFUNDED') AND created_at >= NOW()-INTERVAL '30 days') AS captured_30d_paise,
      (SELECT COALESCE(SUM(amount_paise),0)::bigint FROM payment_refunds
        WHERE status='PROCESSED' AND created_at >= NOW()-INTERVAL '30 days') AS refunded_30d_paise,
      (SELECT COUNT(*)::int FROM shop_subscriptions WHERE status='ACTIVE' AND (current_end IS NULL OR current_end>NOW())) AS active_subscriptions,
      (SELECT COUNT(*)::int FROM shop_subscriptions WHERE status='TRIALING' AND trial_ends_at>NOW()) AS trials,
      (SELECT COUNT(*)::int FROM marketing_leads WHERE status='NEW') AS new_leads`);
    res.json({ overview: out.rows[0] });
  }));

  router.get('/shops', wrap(async (req, res) => {
    const out = await pool.query(`SELECT sh.id,sh.name,sh.slug,sh.timezone,sh.is_active,sh.platform_suspended_at,sh.platform_suspension_reason,
      (SELECT COUNT(*)::int FROM shop_staff st WHERE st.shop_id=sh.id AND st.is_active) AS barbers,
      (SELECT string_agg(u.email, ', ' ORDER BY u.email) FROM shop_admin_members m JOIN users u ON u.id=m.user_id
        WHERE m.shop_id=sh.id AND m.is_active AND m.role='SHOP_OWNER') AS owners,
      sub.status AS subscription_status, sub.plan_name
      FROM shops sh LEFT JOIN LATERAL (
        SELECT ss.status,p.name AS plan_name FROM shop_subscriptions ss JOIN barberpro_subscription_plans p ON p.id=ss.plan_id
        WHERE ss.shop_id=sh.id ORDER BY ss.created_at DESC LIMIT 1) sub ON TRUE
      WHERE sh.name ILIKE $1 OR sh.slug ILIKE $1
      ORDER BY sh.created_at DESC, sh.id DESC LIMIT ${PAGE_SIZE} OFFSET $2`, [search(req.query.q), offset(req.query.page)]);
    res.json({ shops: out.rows, pageSize: PAGE_SIZE });
  }));

  router.post('/shops', transaction(async (req, db) => {
    const b = req.body || {};
    const name = text(b.name), slug = text(b.slug), timezone = text(b.timezone) || 'Asia/Kolkata';
    const ownerEmail = text(b.ownerEmail).toLowerCase(), ownerName = text(b.ownerName);
    if (!name || name.length > 160 || slug.length > 120 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
        ownerEmail.length > 254 || !EMAIL.test(ownerEmail) || ownerName.length > 120) {
      throw fail(400, 'Provide a shop name, URL-safe slug and owner email.');
    }
    const zone = await db.query('SELECT 1 FROM pg_timezone_names WHERE name=$1', [timezone]);
    if (!zone.rowCount) throw fail(400, 'Timezone must be a valid IANA timezone.');
    let owner = (await db.query('SELECT id,role,is_active FROM users WHERE lower(email)=$1 FOR UPDATE', [ownerEmail])).rows[0];
    let activation = null;
    if (owner && (owner.role !== 'ADMIN' || !owner.is_active)) throw fail(409, 'That email belongs to an account that is not an active ADMIN.');
    if (!owner) {
      if (!ownerName) throw fail(400, 'Owner name is required for a new owner account.');
      const hash = await argon2.hash(crypto.randomBytes(48).toString('base64url'), { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
      owner = (await db.query(`INSERT INTO users(name,email,password_hash,role,is_active) VALUES($1,$2,$3,'ADMIN',FALSE) RETURNING id`, [ownerName, ownerEmail, hash])).rows[0];
      const token = crypto.randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
      await db.query('INSERT INTO account_activation_tokens(user_id,token_hash,expires_at) VALUES($1,$2,$3)',
        [owner.id, crypto.createHash('sha256').update(token).digest('hex'), expiresAt]);
      activation = { email: ownerEmail, token, expiresAt };
    }
    const shop = (await db.query('INSERT INTO shops(name,slug,timezone) VALUES($1,$2,$3) RETURNING id,name,slug', [name, slug, timezone])).rows[0];
    await db.query(`INSERT INTO shop_admin_members(shop_id,user_id,role,created_by) VALUES($1,$2,'SHOP_OWNER',$3)`, [shop.id, owner.id, req.user.id]);
    await db.query(`INSERT INTO shop_billing_members(shop_id,user_id,role) VALUES($1,$2,'SHOP_OWNER')`, [shop.id, owner.id]);
    await audit(db, req, 'SHOP_CREATED', 'SHOP', shop.id, { name, slug, ownerEmail });
    return { shop, activation };
  }));

  router.post('/shops/:shopId/suspension', transaction(async (req, db) => {
    const shopId = id(req.params.shopId), suspended = req.body?.suspended, reason = text(req.body?.reason);
    if (!shopId || typeof suspended !== 'boolean' || reason.length > 500 || (suspended && !reason)) {
      throw fail(400, 'Provide suspended (true or false); suspending also needs a reason.');
    }
    const shop = (await db.query('SELECT is_active,platform_suspended_at FROM shops WHERE id=$1 FOR UPDATE', [shopId])).rows[0];
    if (!shop) throw fail(404, 'Shop not found.');
    if (Boolean(shop.platform_suspended_at) === suspended) throw fail(409, suspended ? 'Shop is already suspended.' : 'Shop is not suspended.');
    if (suspended) {
      await db.query(`UPDATE shops SET active_before_suspension=is_active,platform_suspended_at=NOW(),
        platform_suspension_reason=$2,updated_at=NOW() WHERE id=$1`, [shopId, reason]);
    } else {
      await db.query(`UPDATE shops SET is_active=COALESCE(active_before_suspension,TRUE),platform_suspended_at=NULL,
        platform_suspension_reason=NULL,active_before_suspension=NULL,updated_at=NOW() WHERE id=$1`, [shopId]);
    }
    await audit(db, req, suspended ? 'SHOP_SUSPENDED' : 'SHOP_REACTIVATED', 'SHOP', shopId, { reason });
    return { shopId, suspended };
  }));

  router.get('/users', wrap(async (req, res) => {
    const out = await pool.query(`SELECT u.id,u.name,u.email,u.role,u.is_active,u.created_at,
      EXISTS(SELECT 1 FROM platform_admin_members p WHERE p.user_id=u.id AND p.is_active) AS is_platform_admin,
      EXISTS(SELECT 1 FROM account_activation_tokens t WHERE t.user_id=u.id AND t.consumed_at IS NULL) AS pending_activation
      FROM users u WHERE u.name ILIKE $1 OR u.email ILIKE $1
      ORDER BY u.created_at DESC, u.id DESC LIMIT ${PAGE_SIZE} OFFSET $2`, [search(req.query.q), offset(req.query.page)]);
    res.json({ users: out.rows, pageSize: PAGE_SIZE });
  }));

  router.post('/users/:userId/status', transaction(async (req, db) => {
    const userId = id(req.params.userId), isActive = req.body?.isActive;
    if (!userId || typeof isActive !== 'boolean') throw fail(400, 'Provide isActive (true or false).');
    if (userId === Number(req.user.id)) throw fail(409, 'You cannot change your own account status.');
    const user = (await db.query('SELECT imported_pending_activation FROM users WHERE id=$1 FOR UPDATE', [userId])).rows[0];
    if (!user) throw fail(404, 'User not found.');
    const platform = await db.query('SELECT 1 FROM platform_admin_members WHERE user_id=$1 AND is_active', [userId]);
    if (platform.rowCount) throw fail(409, 'Revoke platform access before changing this account.');
    const pending = await db.query('SELECT 1 FROM account_activation_tokens WHERE user_id=$1 AND consumed_at IS NULL', [userId]);
    if (pending.rowCount || user.imported_pending_activation) throw fail(409, 'This account has not completed activation yet.');
    await db.query('UPDATE users SET is_active=$2,updated_at=NOW() WHERE id=$1', [userId, isActive]);
    if (!isActive) await db.query('UPDATE refresh_tokens SET revoked_at=NOW() WHERE user_id=$1 AND revoked_at IS NULL', [userId]);
    await audit(db, req, isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', 'USER', userId);
    return { userId, isActive };
  }));

  router.get('/admins', wrap(async (req, res) => {
    const out = await pool.query(`SELECT u.id,u.name,u.email,p.created_at FROM platform_admin_members p
      JOIN users u ON u.id=p.user_id WHERE p.is_active ORDER BY u.email`);
    res.json({ admins: out.rows, currentUserId: req.user.id });
  }));

  router.post('/admins', transaction(async (req, db) => {
    const email = text(req.body?.email).toLowerCase();
    if (email.length > 254 || !EMAIL.test(email)) throw fail(400, 'Provide a valid email address.');
    const user = (await db.query("SELECT id FROM users WHERE lower(email)=$1 AND role='ADMIN' AND is_active", [email])).rows[0];
    if (!user) throw fail(404, 'No active ADMIN account has that email.');
    await db.query(`INSERT INTO platform_admin_members(user_id,created_by) VALUES($1,$2)
      ON CONFLICT(user_id) DO UPDATE SET is_active=TRUE`, [user.id, req.user.id]);
    await audit(db, req, 'PLATFORM_ADMIN_GRANTED', 'USER', user.id, { email });
    return { userId: user.id };
  }));

  // Self-removal is refused, so at least one platform administrator always remains.
  router.delete('/admins/:userId', transaction(async (req, db) => {
    const userId = id(req.params.userId);
    if (!userId) throw fail(400, 'Invalid user id.');
    if (userId === Number(req.user.id)) throw fail(409, 'You cannot revoke your own platform access.');
    // Serialise revocations so two admins cannot remove each other concurrently.
    await db.query("SELECT pg_advisory_xact_lock(hashtext('barberpro:platform:admins'))");
    const actor = await db.query('SELECT 1 FROM platform_admin_members WHERE user_id=$1 AND is_active', [req.user.id]);
    if (!actor.rowCount) throw fail(403, 'Platform administrator access is required.');
    const out = await db.query('UPDATE platform_admin_members SET is_active=FALSE WHERE user_id=$1 AND is_active RETURNING user_id', [userId]);
    if (!out.rowCount) throw fail(404, 'Platform administrator not found.');
    await audit(db, req, 'PLATFORM_ADMIN_REVOKED', 'USER', userId);
    return { userId };
  }));

  router.get('/plans', wrap(async (req, res) => {
    const out = await pool.query(`SELECT id,code,name,billing_period,amount_paise,max_barbers,feature_entitlements,is_active
      FROM barberpro_subscription_plans ORDER BY amount_paise,id`);
    res.json({ plans: out.rows });
  }));

  router.get('/leads', wrap(async (req, res) => {
    const out = await pool.query(`SELECT id,name,shop_name,phone,email,segment,plan,message,status,created_at
      FROM marketing_leads ORDER BY created_at DESC, id DESC LIMIT ${PAGE_SIZE} OFFSET $1`, [offset(req.query.page)]);
    res.json({ leads: out.rows, statuses: LEAD_STATUSES, pageSize: PAGE_SIZE });
  }));

  router.post('/leads/:leadId/status', transaction(async (req, db) => {
    const leadId = id(req.params.leadId), status = req.body?.status;
    if (!leadId || !LEAD_STATUSES.includes(status)) throw fail(400, 'Invalid lead status.');
    const out = await db.query('UPDATE marketing_leads SET status=$2 WHERE id=$1 RETURNING id', [leadId, status]);
    if (!out.rowCount) throw fail(404, 'Lead not found.');
    await audit(db, req, 'LEAD_STATUS_CHANGED', 'LEAD', leadId, { status });
    return { leadId, status };
  }));

  router.get('/audit', wrap(async (req, res) => {
    const out = await pool.query(`SELECT e.id,e.action,e.target_type,e.target_id,e.details,e.created_at,u.email AS actor
      FROM platform_audit_events e LEFT JOIN users u ON u.id=e.actor_user_id
      ORDER BY e.id DESC LIMIT ${PAGE_SIZE} OFFSET $1`, [offset(req.query.page)]);
    res.json({ events: out.rows, pageSize: PAGE_SIZE });
  }));

  return router;
}

module.exports = { createPlatformRouter };
