'use strict';

function createPlatformAdminMiddleware(pool) {
  return async function requirePlatformAdmin(req,res,next) {
    try {
      if(!req.user||req.user.role!=='ADMIN')return res.status(403).json({error:'Platform administrator access is required.'});
      const member=await pool.query('SELECT 1 FROM platform_admin_members WHERE user_id=$1 AND is_active=TRUE',[req.user.id]);
      if(!member.rowCount)return res.status(403).json({error:'Platform administrator access is required.'});
      return next();
    } catch(error) { return next(error); }
  };
}

module.exports={createPlatformAdminMiddleware};
