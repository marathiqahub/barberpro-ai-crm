'use strict';

function createShopAdminMiddleware(pool) {
  return async function requireShopAdmin(req, res, next) {
    try {
      const shopId = Number(req.shopScopeId ?? req.params?.shopId);
      if (!Number.isSafeInteger(shopId) || shopId < 1) {
        return res.status(400).json({ error: 'A valid shop id is required.' });
      }
      if (!req.user || req.user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Shop administrator access is required.' });
      }
      const member = await pool.query(`SELECT role FROM shop_admin_members
        WHERE shop_id=$1 AND user_id=$2 AND is_active=TRUE`,[shopId,req.user.id]);
      if (!member.rowCount) {
        return res.status(403).json({ error: 'You are not an administrator of this shop.' });
      }
      req.shopMembership = member.rows[0];
      req.shopScopeId = shopId;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { createShopAdminMiddleware };
