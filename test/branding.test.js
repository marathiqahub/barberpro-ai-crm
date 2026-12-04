'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseImageDataUrl,parseBackgroundInput,LOGO_MAX_BYTES}=require('../src/branding/images');
const {createPlatformAdminMiddleware}=require('../src/auth/platform-admin');
const png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);
const url=(mime,buffer)=>`data:${mime};base64,${buffer.toString('base64')}`;

test('accepts a real PNG signature',()=>{
 assert.equal(parseImageDataUrl(url('image/png',png),LOGO_MAX_BYTES).mime,'image/png');
});
test('rejects SVG, mismatched content and oversized images',()=>{
 assert.ok(parseImageDataUrl(url('image/svg+xml',Buffer.from('<svg/>')),LOGO_MAX_BYTES).error);
 assert.ok(parseImageDataUrl(url('image/jpeg',png),LOGO_MAX_BYTES).error);
 assert.ok(parseImageDataUrl(url('image/png',Buffer.concat([png,Buffer.alloc(LOGO_MAX_BYTES)])),LOGO_MAX_BYTES).error);
});
test('background input only accepts hex colours and a bounded wash',()=>{
 assert.equal(parseBackgroundInput({type:'COLOR',color:'#AABBCC'}).value.color,'#aabbcc');
 assert.ok(parseBackgroundInput({type:'COLOR',color:'red;url(x)'}).error);
 assert.ok(parseBackgroundInput({type:'GRADIENT',color:'#000000'}).error);
 assert.ok(parseBackgroundInput({type:'COLOR',color:'#000000',wash:100}).error);
});
test('platform middleware fails closed for non-admins',async()=>{
 let status=200,next=false;
 const res={status(c){status=c;return this;},json(){return this;}};
 await createPlatformAdminMiddleware({query:async()=>({rowCount:1})})({user:{id:2,role:'CUSTOMER'}},res,()=>{next=true;});
 assert.equal(status,403);
 assert.equal(next,false);
});
