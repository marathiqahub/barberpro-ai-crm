'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createPlatformAdminMiddleware}=require('../src/auth/platform-admin');

async function invoke(user,rows){
 let statusCode=200,body=null,nextCalled=false;
 const req={user};
 const res={status(code){statusCode=code;return this;},json(value){body=value;return this;}};
 const middleware=createPlatformAdminMiddleware({query:async()=>({rowCount:rows.length,rows})});
 await middleware(req,res,()=>{nextCalled=true;});
 return {statusCode,body,nextCalled};
}
test('ADMIN without explicit platform membership cannot administer plans or platform data',async()=>{
 const result=await invoke({id:1,role:'ADMIN'},[]);
 assert.equal(result.statusCode,403);
 assert.equal(result.nextCalled,false);
});
test('explicit platform administrator membership is accepted',async()=>{
 const result=await invoke({id:1,role:'ADMIN'},[{}]);
 assert.equal(result.nextCalled,true);
});
test('non-ADMIN users are rejected instead of passed through',async()=>{
 const result=await invoke({id:2,role:'CUSTOMER'},[{}]);
 assert.equal(result.statusCode,403);
 assert.equal(result.nextCalled,false);
});
