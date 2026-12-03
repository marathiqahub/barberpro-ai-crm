'use strict';

const express = require('express');
const { createAuthMiddleware } = require('../auth/middleware');
const { createShopAdminMiddleware } = require('../auth/shop-admin');

const IMAGE_TYPES = new Set(['image/png','image/jpeg','image/webp']);
const HEX = /^#[0-9a-fA-F]{6}$/;
const MAX_LOGO_BYTES = 512 * 1024;
const MAX_BACKGROUND_BYTES = 2 * 1024 * 1024;

function decodeImage(value, maxBytes) {
  if (typeof value !== 'string' || value.length > Math.ceil(maxBytes * 4 / 3) + 8) {
    return { error: 'Image is missing or exceeds the upload limit.' };
  }
  const match = value.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match || !IMAGE_TYPES.has(match[1])) return { error: 'Upload a PNG, JPEG or WebP image.' };
  const data = Buffer.from(match[2], 'base64');
  if (!data.length || data.length > maxBytes || data.toString('base64').replace(/=+$/,'') !== match[2].replace(/=+$/,'')) {
    return { error: 'Image is invalid or exceeds the upload limit.' };
  }
  const mime = match[1];
  const valid = mime === 'image/png'
    ? data.length >= 24 && data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    : mime === 'image/jpeg'
      ? data.length >= 4 && data[0] === 0xff && data[1] === 0xd8 && data[data.length-2] === 0xff && data[data.length-1] === 0xd9
      : data.length >= 12 && data.toString('ascii',0,4) === 'RIFF' && data.toString('ascii',8,12) === 'WEBP';
  if (!valid) return { error: 'The file contents do not match the selected image type.' };
  if (mime === 'image/png') {
    const width = data.readUInt32BE(16), height = data.readUInt32BE(20);
    if (!width || !height || width > 5000 || height > 5000) return { error: 'Image dimensions must be between 1 and 5000 pixels.' };
  }
  return { data, mime };
}

function createBrandingRouter(pool, tokenService) {
  const router = express.Router();
  const { authenticate, requireRole } = createAuthMiddleware(pool, tokenService);
  const requireShopAdmin = createShopAdminMiddleware(pool);
  const id = value => /^[1-9]\d*$/.test(String(value)) ? Number(value) : null;
  const asyncRoute = handler => (req,res,next) => Promise.resolve(handler(req,res,next)).catch(next);
  const shopScope = (req,res,next) => {
    req.shopScopeId = id(req.params.shopId);
    if (!req.shopScopeId) return res.status(400).json({ error: 'Invalid shop id.' });
    return requireShopAdmin(req,res,next);
  };
  const admin = [authenticate,requireRole('ADMIN'),shopScope];

  router.get('/shops/:shopId/branding', asyncRoute(async (req,res) => {
    const shopId=id(req.params.shopId);
    if (!shopId) return res.status(400).json({error:'Invalid shop id.'});
    const shop=await pool.query('SELECT id FROM shops WHERE id=$1 AND is_active=TRUE',[shopId]);
    if (!shop.rowCount) return res.status(404).json({error:'Active shop not found.'});
    const result=await pool.query(`SELECT background_type,background_color,background_secondary,accent_color,
      (logo_data IS NOT NULL) AS has_logo,(background_data IS NOT NULL) AS has_background,updated_at
      FROM shop_branding WHERE shop_id=$1`,[shopId]);
    const row=result.rows[0]||{};
    const version=row.updated_at ? new Date(row.updated_at).getTime() : 0;
    res.set('Cache-Control','no-store');
    res.json({branding:{
      backgroundType:row.background_type||'GRADIENT',
      backgroundColor:row.background_color||'#101613',
      backgroundSecondary:row.background_secondary||'#233B2D',
      accentColor:row.accent_color||'#C4E3A5',
      logoUrl:row.has_logo?`/shops/${shopId}/branding/assets/logo?v=${version}`:null,
      backgroundImageUrl:row.has_background?`/shops/${shopId}/branding/assets/background?v=${version}`:null
    }});
  }));

  router.get('/shops/:shopId/branding/assets/:asset', asyncRoute(async (req,res) => {
    const shopId=id(req.params.shopId), asset=req.params.asset;
    if (!shopId || !['logo','background'].includes(asset)) return res.sendStatus(404);
    const column=asset==='logo'?'logo':'background';
    const result=await pool.query(`SELECT b.${column}_data AS data,b.${column}_mime AS mime
      FROM shop_branding b JOIN shops s ON s.id=b.shop_id
      WHERE b.shop_id=$1 AND s.is_active=TRUE`,[shopId]);
    if (!result.rowCount || !result.rows[0].data) return res.sendStatus(404);
    res.set({
      'Content-Type':result.rows[0].mime,
      'Content-Length':String(result.rows[0].data.length),
      'Cache-Control':'public, max-age=300',
      'X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"default-src 'none'; sandbox"
    });
    return res.send(result.rows[0].data);
  }));

  router.put('/admin/shops/:shopId/branding',...admin,asyncRoute(async(req,res)=>{
    const b=req.body||{};
    const type=b.backgroundType;
    if (!['COLOR','GRADIENT','IMAGE'].includes(type) ||
        !HEX.test(b.backgroundColor||'') || !HEX.test(b.backgroundSecondary||'') || !HEX.test(b.accentColor||'')) {
      return res.status(400).json({error:'Choose a valid background type and three six-digit hex colors.'});
    }
    const existing=await pool.query('SELECT background_data IS NOT NULL AS has_background FROM shop_branding WHERE shop_id=$1',[req.shopScopeId]);
    if(type==='IMAGE'&&!existing.rows[0]?.has_background) return res.status(400).json({error:'Upload a background image before selecting image background.'});
    const result=await pool.query(`INSERT INTO shop_branding
      (shop_id,background_type,background_color,background_secondary,accent_color,updated_by)
      VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(shop_id) DO UPDATE SET background_type=EXCLUDED.background_type,
        background_color=EXCLUDED.background_color,background_secondary=EXCLUDED.background_secondary,
        accent_color=EXCLUDED.accent_color,updated_by=EXCLUDED.updated_by,updated_at=NOW(),
        background_data=CASE WHEN EXCLUDED.background_type='IMAGE' THEN shop_branding.background_data ELSE NULL END,
        background_mime=CASE WHEN EXCLUDED.background_type='IMAGE' THEN shop_branding.background_mime ELSE NULL END
      RETURNING background_type,background_color,background_secondary,accent_color,updated_at`,
      [req.shopScopeId,type,b.backgroundColor,b.backgroundSecondary,b.accentColor,req.user.id]);
    res.json({branding:result.rows[0]});
  }));

  router.post('/admin/shops/:shopId/branding/:asset',...admin,asyncRoute(async(req,res)=>{
    const asset=req.params.asset;
    if(!['logo','background'].includes(asset)) return res.status(404).json({error:'Unknown branding asset.'});
    const image=decodeImage(req.body?.image,asset==='logo'?MAX_LOGO_BYTES:MAX_BACKGROUND_BYTES);
    if(image.error) return res.status(400).json({error:image.error});
    const dataColumn=asset+'_data',mimeColumn=asset+'_mime';
    await pool.query(`INSERT INTO shop_branding(shop_id,${dataColumn},${mimeColumn},updated_by)
      VALUES($1,$2,$3,$4)
      ON CONFLICT(shop_id) DO UPDATE SET ${dataColumn}=EXCLUDED.${dataColumn},
        ${mimeColumn}=EXCLUDED.${mimeColumn},updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
      [req.shopScopeId,image.data,image.mime,req.user.id]);
    res.status(201).json({message:asset==='logo'?'Shop logo uploaded.':'Dashboard background uploaded.'});
  }));

  router.delete('/admin/shops/:shopId/branding/:asset',...admin,asyncRoute(async(req,res)=>{
    const asset=req.params.asset;
    if(!['logo','background'].includes(asset)) return res.status(404).json({error:'Unknown branding asset.'});
    await pool.query(`UPDATE shop_branding SET ${asset}_data=NULL,${asset}_mime=NULL,
      background_type=CASE WHEN $2='background' AND background_type='IMAGE' THEN 'GRADIENT' ELSE background_type END,
      updated_by=$3,updated_at=NOW() WHERE shop_id=$1`,
      [req.shopScopeId,asset,req.user.id]);
    res.json({message:asset==='logo'?'Shop logo removed.':'Dashboard background removed.'});
  }));

  return router;
}

module.exports={createBrandingRouter,decodeImage};
