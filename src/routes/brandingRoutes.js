'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { createAuthMiddleware } = require('../auth/middleware');
const { createShopAdminMiddleware } = require('../auth/shop-admin');
const { isValidShopId } = require('../utils/validation');
const { parseImageDataUrl, parseBackgroundInput, LOGO_MAX_BYTES, AUDIENCES } = require('../branding/images');

function createBrandingRouter(pool, tokenService) {
  const router = express.Router();
  const { authenticate, requireRole } = createAuthMiddleware(pool, tokenService);
  const shopAdmin = [authenticate, requireRole('ADMIN'), createShopAdminMiddleware(pool)];
  const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'Too many branding changes. Try again later.' }
  });
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const audienceOf = value => AUDIENCES.find(item => item === String(value).toUpperCase());

  async function loadBranding(shopIds) {
    if (!shopIds.length) return [];
    const [shops, logos, backgrounds] = await Promise.all([
      pool.query('SELECT id,name FROM shops WHERE id = ANY($1::bigint[]) ORDER BY name', [shopIds]),
      pool.query(`SELECT shop_id, floor(extract(epoch FROM updated_at)*1000)::bigint AS version
        FROM shop_logos WHERE shop_id = ANY($1::bigint[])`, [shopIds]),
      pool.query(`SELECT shop_id,audience,kind,color,color2,wash,floor(extract(epoch FROM updated_at)*1000)::bigint AS version
        FROM shop_backgrounds WHERE shop_id = ANY($1::bigint[])`, [shopIds])
    ]);
    return shops.rows.map(shop => {
      const id = Number(shop.id);
      const logo = logos.rows.find(row => Number(row.shop_id) === id);
      const result = { shopId: id, shopName: shop.name, logoUrl: logo ? `/api/shops/${id}/branding/logo?v=${logo.version}` : null, backgrounds: {} };
      for (const audience of AUDIENCES) {
        const row = backgrounds.rows.find(item => Number(item.shop_id) === id && item.audience === audience);
        result.backgrounds[audience] = row ? {
          type: row.kind, color: row.color, color2: row.color2, wash: Number(row.wash),
          imageUrl: row.kind === 'IMAGE' ? `/api/shops/${id}/branding/backgrounds/${audience.toLowerCase()}/image?v=${row.version}` : null
        } : null;
      }
      return result;
    });
  }

  function publicShopId(req, res, next) {
    if (!isValidShopId(req.params.shopId)) return res.status(404).json({ error: 'Shop not found.' });
    return next();
  }
  function sendImage(res, row) {
    if (!row || !row.image) return res.status(404).json({ error: 'Image not found.' });
    res.set('Cache-Control', 'public, max-age=300');
    return res.type(row.mime).send(row.image);
  }

  router.get('/shops/:shopId/branding', publicShopId, wrap(async (req, res) => {
    const [branding] = await loadBranding([Number(req.params.shopId)]);
    if (!branding) return res.status(404).json({ error: 'Shop not found.' });
    return res.json({ branding });
  }));
  router.get('/shops/:shopId/branding/logo', publicShopId, wrap(async (req, res) => {
    const out = await pool.query('SELECT image,mime FROM shop_logos WHERE shop_id=$1', [req.params.shopId]);
    return sendImage(res, out.rows[0]);
  }));
  router.get('/shops/:shopId/branding/backgrounds/:audience/image', publicShopId, wrap(async (req, res) => {
    const audience = audienceOf(req.params.audience);
    if (!audience) return res.status(404).json({ error: 'Image not found.' });
    const out = await pool.query("SELECT image,mime FROM shop_backgrounds WHERE shop_id=$1 AND audience=$2 AND kind='IMAGE'", [req.params.shopId, audience]);
    return sendImage(res, out.rows[0]);
  }));

  // The shops whose branding applies to the signed-in user.
  router.get('/branding/mine', authenticate, wrap(async (req, res) => {
    const { id, role } = req.user;
    let ids = [];
    let isPlatformAdmin = false;
    if (role === 'ADMIN') {
      const own = await pool.query('SELECT shop_id FROM shop_admin_members WHERE user_id=$1 AND is_active=TRUE ORDER BY shop_id', [id]);
      ids = own.rows.map(row => Number(row.shop_id));
      const platform = await pool.query('SELECT 1 FROM platform_admin_members WHERE user_id=$1 AND is_active=TRUE', [id]);
      isPlatformAdmin = platform.rowCount > 0;
    } else if (role === 'BARBER') {
      const own = await pool.query('SELECT shop_id FROM shop_staff WHERE user_id=$1 AND is_active=TRUE ORDER BY shop_id', [id]);
      ids = own.rows.map(row => Number(row.shop_id));
    }
    res.set('Cache-Control', 'no-store');
    return res.json({ role, isPlatformAdmin, shops: await loadBranding(ids) });
  }));

  router.put('/admin/shops/:shopId/branding/logo', uploadLimiter, ...shopAdmin, wrap(async (req, res) => {
    const parsed = parseImageDataUrl(req.body?.dataUrl, LOGO_MAX_BYTES);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    await pool.query(`INSERT INTO shop_logos(shop_id,image,mime,updated_by) VALUES($1,$2,$3,$4)
      ON CONFLICT(shop_id) DO UPDATE SET image=EXCLUDED.image,mime=EXCLUDED.mime,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
    [req.shopScopeId, parsed.image, parsed.mime, req.user.id]);
    const [branding] = await loadBranding([req.shopScopeId]);
    return res.json({ branding });
  }));
  router.delete('/admin/shops/:shopId/branding/logo', uploadLimiter, ...shopAdmin, wrap(async (req, res) => {
    await pool.query('DELETE FROM shop_logos WHERE shop_id=$1', [req.shopScopeId]);
    const [branding] = await loadBranding([req.shopScopeId]);
    return res.json({ branding });
  }));

  router.put('/admin/shops/:shopId/branding/backgrounds/:audience', uploadLimiter, ...shopAdmin, wrap(async (req, res) => {
    const audience = audienceOf(req.params.audience);
    if (!audience) return res.status(400).json({ error: 'audience must be customer, barber or admin.' });
    const parsed = parseBackgroundInput(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const v = parsed.value;
    if (v.kind === 'IMAGE' && !v.image) {
      // No new file: adjust the wash of the image already stored.
      const updated = await pool.query(`UPDATE shop_backgrounds SET wash=$3,updated_by=$4,updated_at=NOW()
        WHERE shop_id=$1 AND audience=$2 AND kind='IMAGE' RETURNING shop_id`, [req.shopScopeId, audience, v.wash, req.user.id]);
      if (!updated.rowCount) return res.status(400).json({ error: 'Choose an image to upload.' });
    } else {
      await pool.query(`INSERT INTO shop_backgrounds(shop_id,audience,kind,color,color2,image,mime,wash,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT(shop_id,audience) DO UPDATE SET kind=EXCLUDED.kind,color=EXCLUDED.color,color2=EXCLUDED.color2,
          image=EXCLUDED.image,mime=EXCLUDED.mime,wash=EXCLUDED.wash,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
      [req.shopScopeId, audience, v.kind, v.color, v.color2, v.image, v.mime, v.wash, req.user.id]);
    }
    const [branding] = await loadBranding([req.shopScopeId]);
    return res.json({ branding });
  }));
  router.delete('/admin/shops/:shopId/branding/backgrounds/:audience', uploadLimiter, ...shopAdmin, wrap(async (req, res) => {
    const audience = audienceOf(req.params.audience);
    if (!audience) return res.status(400).json({ error: 'audience must be customer, barber or admin.' });
    await pool.query('DELETE FROM shop_backgrounds WHERE shop_id=$1 AND audience=$2', [req.shopScopeId, audience]);
    const [branding] = await loadBranding([req.shopScopeId]);
    return res.json({ branding });
  }));

  return router;
}

module.exports = { createBrandingRouter };
