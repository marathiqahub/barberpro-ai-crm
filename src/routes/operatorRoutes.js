const express = require('express');
const rateLimit = require('express-rate-limit');
const argon2 = require('argon2');
const crypto = require('node:crypto');

const passwordHashOptions = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };
const activationTtlHours = 48;

function createOperatorRouter(pool) {
  const router = express.Router();
  const operatorSecret = process.env.OPERATOR_PROVISIONING_SECRET || '';

  function requireOperator(req, res, next) {
    const supplied = req.get('x-operator-secret') || '';
    const expected = Buffer.from(operatorSecret);
    const actual = Buffer.from(supplied);
    if (expected.length < 32 || actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
      return res.status(404).json({ error: 'Not found.' });
    }
    return next();
  }

  const activationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many activation attempts. Try again later.' }
  });

  // One-time bootstrap for the initial workspace. The route is inert unless a
  // 32+ byte operator secret is configured and no administrator exists yet.
  router.post('/bootstrap', requireOperator, async (req, res, next) => {
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('barberpro:operator:bootstrap'))");

      const admins = await client.query("SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1 FOR UPDATE");
      if (admins.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Initial administrator is already provisioned.' });
      }

      const input = req.body || {};
      const clean = value => typeof value === 'string' ? value.trim() : '';
      const admin = input.admin || {};
      const barberInput = input.barber || {};
      const shopInput = input.shop || {};
      const definitions = [
        { name: clean(admin.name), email: clean(admin.email).toLowerCase(), role: 'ADMIN' },
        { name: clean(barberInput.name), email: clean(barberInput.email).toLowerCase(), role: 'BARBER' }
      ];
      const shop = {
        name: clean(shopInput.name),
        slug: clean(shopInput.slug).toLowerCase(),
        address: clean(shopInput.address),
        timezone: clean(shopInput.timezone)
      };
      const validEmail = value => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
      if (definitions.some(item => !item.name || item.name.length > 120 || !validEmail(item.email)) ||
          definitions[0].email === definitions[1].email ||
          !shop.name || shop.name.length > 160 ||
          !shop.slug || shop.slug.length > 120 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(shop.slug) ||
          shop.address.length > 500 || shop.timezone.length > 80) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Provide admin {name,email}, barber {name,email}, and shop {name,slug,address,timezone}. Use unique valid emails and a URL-safe shop slug.' });
      }
      const validTimezone = await client.query('SELECT 1 FROM pg_timezone_names WHERE name=$1',[shop.timezone]);
      if (!validTimezone.rowCount) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Shop timezone must be a valid IANA timezone.' });
      }
      const emails = definitions.map((item) => item.email);
      const existing = await client.query('SELECT email FROM users WHERE email = ANY($1::text[])', [emails]);
      if (existing.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'One or more bootstrap email addresses already exist. Resolve the existing accounts before retrying.' });
      }

      const created = [];
      for (const definition of definitions) {
        const placeholderPassword = crypto.randomBytes(48).toString('base64url');
        const placeholderHash = await argon2.hash(placeholderPassword, passwordHashOptions);
        const result = await client.query(
          `INSERT INTO users (name, email, password_hash, role, is_active)
           VALUES ($1, $2, $3, $4, FALSE)
           RETURNING id, name, email, role`,
          [definition.name, definition.email, placeholderHash, definition.role]
        );
        created.push(result.rows[0]);
      }

      const shopResult = await client.query(
        `INSERT INTO shops (name, slug, address, timezone)
         VALUES ($1,$2,NULLIF($3,''),$4)
         RETURNING id, name, slug, address, timezone`,
        [shop.name, shop.slug, shop.address, shop.timezone]
      );
      const barber = created.find((user) => user.role === 'BARBER');
      await client.query(
        `INSERT INTO shop_staff (shop_id, user_id, display_name)
         VALUES ($1, $2, $3)
         ON CONFLICT (shop_id, user_id) DO UPDATE SET display_name = EXCLUDED.display_name, is_active = TRUE`,
        [shopResult.rows[0].id, barber.id, barber.name]
      );
      await client.query(`INSERT INTO shop_admin_members(shop_id,user_id,role)
        VALUES($1,$2,'SHOP_OWNER') ON CONFLICT(shop_id,user_id) DO UPDATE SET role=EXCLUDED.role,is_active=TRUE`,
        [shopResult.rows[0].id,created.find(user=>user.role==='ADMIN').id]);
      await client.query(`INSERT INTO shop_billing_members(shop_id,user_id,role)
        VALUES($1,$2,'SHOP_OWNER') ON CONFLICT(shop_id,user_id) DO UPDATE SET role=EXCLUDED.role`,
        [shopResult.rows[0].id,created.find(user=>user.role==='ADMIN').id]);

      const activations = [];
      for (const user of created) {
        await client.query('DELETE FROM account_activation_tokens WHERE user_id = $1', [user.id]);
        const token = crypto.randomBytes(32).toString('base64url');
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const expiresAt = new Date(Date.now() + activationTtlHours * 60 * 60 * 1000);
        await client.query(
          'INSERT INTO account_activation_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
          [user.id, tokenHash, expiresAt]
        );
        activations.push({ name: user.name, email: user.email, role: user.role, token, expiresAt: expiresAt.toISOString() });
      }

      await client.query('COMMIT');
      return res.status(201).json({
        message: 'Initial accounts and shop provisioned. Activation tokens are shown once; share each only with its intended user.',
        activationEndpoint: '/api/operator/activate',
        activationTokens: activations,
        shop: shopResult.rows[0],
        barberLinked: { name: barber.name, shop: shopResult.rows[0].name }
      });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') return res.status(409).json({ error: 'A conflicting account or shop record already exists.' });
      return next(error);
    } finally {
      if (client) client.release();
    }
  });

  // Secure, repeat-safe-by-conflict batch provisioning for additional workspaces.
  // All users, shops, memberships and activation tokens are created atomically.
  router.post('/provision-workspace', requireOperator, async (req, res, next) => {
    const body = req.body || {};
    const admin = body.admin || {};
    const shops = body.shops;
    const cleanPart = value => typeof value === 'string' ? value.trim() : '';
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const validPerson = person => {
      const firstName = cleanPart(person?.firstName);
      const lastName = cleanPart(person?.lastName);
      const email = cleanPart(person?.email).toLowerCase();
      return firstName.length > 0 && firstName.length <= 80 &&
        lastName.length > 0 && lastName.length <= 80 &&
        email.length <= 254 && emailPattern.test(email)
        ? { firstName, lastName, name: firstName + ' ' + lastName, email }
        : null;
    };
    const normalizedAdmin = validPerson(admin);
    if (!normalizedAdmin || !Array.isArray(shops) || shops.length < 1 || shops.length > 10) {
      return res.status(400).json({ error: 'Provide one valid admin and between 1 and 10 shops, each with one barber.' });
    }
    const normalizedShops = [];
    for (const item of shops) {
      const barber = validPerson(item?.barber);
      const name = cleanPart(item?.name);
      const slug = cleanPart(item?.slug).toLowerCase();
      const timezone = cleanPart(item?.timezone) || 'Asia/Kolkata';
      if (!name || name.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
          timezone.length > 80 || !barber) {
        return res.status(400).json({ error: 'Each shop needs a valid name, unique URL-safe slug, timezone and barber identity.' });
      }
      normalizedShops.push({ name, slug, timezone, barber });
    }
    const emails = [normalizedAdmin.email, ...normalizedShops.map(item => item.barber.email)];
    const slugs = normalizedShops.map(item => item.slug);
    if (new Set(emails).size !== emails.length || new Set(slugs).size !== slugs.length) {
      return res.status(400).json({ error: 'Emails and shop slugs must be unique within the request.' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('barberpro:operator:provision-workspace'))");
      const existingUsers = await client.query('SELECT email FROM users WHERE email = ANY($1::text[])', [emails]);
      if (existingUsers.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'One or more email addresses already belong to an account.', existingEmails: existingUsers.rows.map(row => row.email) });
      }
      const existingShops = await client.query('SELECT slug FROM shops WHERE slug = ANY($1::text[])', [slugs]);
      if (existingShops.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'One or more shop slugs already exist.', existingSlugs: existingShops.rows.map(row => row.slug) });
      }
      for (const shop of normalizedShops) {
        const validTimezone = await client.query('SELECT 1 FROM pg_timezone_names WHERE name = $1', [shop.timezone]);
        if (!validTimezone.rowCount) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Each shop timezone must be a valid IANA timezone.' });
        }
      }

      const createdUsers = [];
      const createUser = async (person, role) => {
        const placeholder = crypto.randomBytes(48).toString('base64url');
        const passwordHash = await argon2.hash(placeholder, passwordHashOptions);
        const result = await client.query(
          `INSERT INTO users (name, email, password_hash, role, is_active)
           VALUES ($1, $2, $3, $4, FALSE)
           RETURNING id, name, email, role`,
          [person.name, person.email, passwordHash, role]
        );
        createdUsers.push(result.rows[0]);
        return result.rows[0];
      };
      const adminUser = await createUser(normalizedAdmin, 'ADMIN');
      const createdShops = [];
      for (const item of normalizedShops) {
        const barberUser = await createUser(item.barber, 'BARBER');
        const shopResult = await client.query(
          `INSERT INTO shops (name, slug, timezone)
           VALUES ($1, $2, $3)
           RETURNING id, name, slug, timezone`,
          [item.name, item.slug, item.timezone]
        );
        const shop = shopResult.rows[0];
        const membership = await client.query(
          `INSERT INTO shop_staff (shop_id, user_id, display_name)
           VALUES ($1, $2, $3)
           RETURNING id, shop_id, user_id, display_name, is_active`,
          [shop.id, barberUser.id, barberUser.name]
        );
        await client.query(`INSERT INTO shop_admin_members(shop_id,user_id,role)
          VALUES($1,$2,'SHOP_OWNER') ON CONFLICT(shop_id,user_id) DO UPDATE SET role=EXCLUDED.role,is_active=TRUE`,
          [shop.id,adminUser.id]);
        await client.query(`INSERT INTO shop_billing_members(shop_id,user_id,role)
          VALUES($1,$2,'SHOP_OWNER') ON CONFLICT(shop_id,user_id) DO UPDATE SET role=EXCLUDED.role`,
          [shop.id,adminUser.id]);
        createdShops.push({ shop, barber: barberUser, membership: membership.rows[0] });
      }

      const activations = [];
      for (const user of createdUsers) {
        const token = crypto.randomBytes(32).toString('base64url');
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const expiresAt = new Date(Date.now() + activationTtlHours * 60 * 60 * 1000);
        await client.query(
          'INSERT INTO account_activation_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
          [user.id, tokenHash, expiresAt]
        );
        activations.push({ name: user.name, email: user.email, role: user.role, token, expiresAt: expiresAt.toISOString() });
      }
      await client.query('COMMIT');
      return res.status(201).json({
        message: 'Workspace provisioned. Each activation token is displayed once and must be shared privately with its account holder.',
        activationEndpoint: '/api/operator/activate',
        admin: adminUser,
        shops: createdShops,
        activationTokens: activations
      });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') return res.status(409).json({ error: 'A conflicting account, shop or membership already exists. No records were committed.' });
      return next(error);
    } finally {
      if (client) client.release();
    }
  });

  // Securely attach an existing ADMIN account to an explicitly selected shop.
  // Used once during rollout for pre-existing accounts that predate shop-admin memberships.
  router.post('/admin-memberships', requireOperator, async (req,res,next) => {
    const shopId=Number(req.body?.shopId);
    const email=typeof req.body?.email==='string'?req.body.email.trim().toLowerCase():'';
    const role=req.body?.role||'SHOP_OWNER';
    if(!Number.isSafeInteger(shopId)||shopId<1||!email||email.length>254||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!['SHOP_OWNER','SHOP_ADMIN'].includes(role)){
      return res.status(400).json({error:'Provide a valid shopId, ADMIN email and SHOP_OWNER or SHOP_ADMIN role.'});
    }
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      const user=await client.query("SELECT id FROM users WHERE lower(email)=$1 AND role='ADMIN' AND is_active=TRUE FOR UPDATE",[email]);
      const shop=await client.query('SELECT id FROM shops WHERE id=$1 AND is_active=TRUE FOR UPDATE',[shopId]);
      if(!user.rowCount||!shop.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Active ADMIN account or shop not found.'});}
      await client.query(`INSERT INTO shop_admin_members(shop_id,user_id,role)
        VALUES($1,$2,$3) ON CONFLICT(shop_id,user_id) DO UPDATE SET role=EXCLUDED.role,is_active=TRUE`,
        [shopId,user.rows[0].id,role]);
      if(role==='SHOP_OWNER'){
        await client.query(`INSERT INTO shop_billing_members(shop_id,user_id,role)
          VALUES($1,$2,'SHOP_OWNER') ON CONFLICT(shop_id,user_id) DO UPDATE SET role='SHOP_OWNER'`,
          [shopId,user.rows[0].id]);
      } else {
        await client.query("DELETE FROM shop_billing_members WHERE shop_id=$1 AND user_id=$2 AND role='SHOP_OWNER'",
          [shopId,user.rows[0].id]);
      }
      await client.query('COMMIT');
      return res.status(200).json({assigned:true,shopId,userId:user.rows[0].id,role});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});return next(error);}
    finally{client.release();}
  });

  router.post('/platform-admins', requireOperator, async (req,res,next) => {
    const email=typeof req.body?.email==='string'?req.body.email.trim().toLowerCase():'';
    if(!email||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return res.status(400).json({error:'Provide a valid ADMIN email address.'});
    try{
      const user=await pool.query("SELECT id FROM users WHERE lower(email)=$1 AND role='ADMIN' AND is_active=TRUE",[email]);
      if(!user.rowCount)return res.status(404).json({error:'Active ADMIN account not found.'});
      await pool.query(`INSERT INTO platform_admin_members(user_id) VALUES($1)
        ON CONFLICT(user_id) DO UPDATE SET is_active=TRUE`,[user.rows[0].id]);
      return res.status(200).json({assigned:true,userId:user.rows[0].id});
    }catch(error){return next(error);}
  });

  router.post('/activate', activationLimiter, async (req, res, next) => {
    const { token, password } = req.body ?? {};
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,100}$/.test(token) ||
        typeof password !== 'string' || password.length < 12 || password.length > 128) {
      return res.status(400).json({ error: 'A valid activation token and a 12–128 character password are required.' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const found = await client.query(
        `SELECT at.id, at.user_id, u.name, u.email, u.role
         FROM account_activation_tokens at
         JOIN users u ON u.id = at.user_id
         WHERE at.token_hash = $1 AND at.consumed_at IS NULL AND at.expires_at > NOW()
           AND u.is_active = FALSE
         FOR UPDATE OF at, u`,
        [tokenHash]
      );
      if (!found.rowCount) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Activation token is invalid, expired, or already used.' });
      }

      const passwordHash = await argon2.hash(password, passwordHashOptions);
      const user = found.rows[0];
      await client.query('UPDATE users SET password_hash = $2, is_active = TRUE, updated_at = NOW() WHERE id = $1', [user.user_id, passwordHash]);
      await client.query('UPDATE account_activation_tokens SET consumed_at = NOW() WHERE id = $1', [found.rows[0].id]);
      await client.query('COMMIT');
      return res.status(200).json({
        message: 'Account activated. You can now sign in.',
        user: { name: user.name, email: user.email, role: user.role }
      });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return next(error);
    } finally {
      if (client) client.release();
    }
  });

  return router;
}

module.exports = { createOperatorRouter };
