'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createShopAdminMiddleware}=require('../src/auth/shop-admin');

function invoke(user,memberRows){
 let statusCode=200,body=null,nextCalled=false;
 const req={user,shopScopeId:7};
 const res={status(code){statusCode=code;return this;},json(value){body=value;return this;}};
 const middleware=createShopAdminMiddleware({query:async()=>({rowCount:memberRows.length,rows:memberRows})});
 return middleware(req,res,()=>{nextCalled=true;}).then(()=>({statusCode,body,nextCalled}));
}
test('shop owner/admin membership authorizes only the selected shop',async()=>{
 const result=await invoke({id:1,role:'ADMIN'},[{role:'SHOP_OWNER'}]);
 assert.equal(result.nextCalled,true);
});
test('global ADMIN without a shop membership is denied',async()=>{
 const result=await invoke({id:1,role:'ADMIN'},[]);
 assert.equal(result.statusCode,403);
 assert.equal(result.nextCalled,false);
});
test('non-admin role cannot use shop-admin middleware',async()=>{
 const result=await invoke({id:2,role:'BARBER'},[{role:'SHOP_OWNER'}]);
 assert.equal(result.statusCode,403);
});
