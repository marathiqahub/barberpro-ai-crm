'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {createServer}=require('node:http');
const {createPaymentRouter}=require('../src/routes/paymentRoutes');

function createHarness(){
  const payment={id:7,appointment_id:3,customer_id:11,provider_payment_id:'pay_test_7',amount_paise:10000,status:'CAPTURED'};
  const refunds=[];
  let nextId=1,providerCalls=0,tail=Promise.resolve();
  const pool={
    async query(sql,params){
      if(sql.includes('FROM users u WHERE u.id=$1')){
        return {rowCount:1,rows:[{id:1,role:'ADMIN',name:'Admin',email:'admin@test.invalid'}]};
      }
      if(sql.startsWith('UPDATE payment_refunds SET provider_refund_id=')){
        const row=refunds.find(r=>r.id===params[0]);
        if(!row)return {rowCount:0,rows:[]};
        row.provider_refund_id=params[1];row.status=params[2];row.provider_payload=JSON.parse(params[3]);
        return {rowCount:1,rows:[{...row}]};
      }
      if(sql.startsWith('UPDATE payments p SET status=CASE')){
        const id=params[0],rows=refunds.filter(r=>r.payment_id===id&&r.status==='PROCESSED');
        payment.status=rows.reduce((n,r)=>n+r.amount_paise,0)>=payment.amount_paise?'REFUNDED':'PARTIALLY_REFUNDED';
        return {rowCount:1,rows:[]};
      }
      throw new Error('Unexpected pool query: '+sql);
    },
    async connect(){
      let unlock=null;
      return {
        async query(sql,params){
          if(sql==='BEGIN')return {rowCount:0,rows:[]};
          if(sql==='COMMIT'||sql==='ROLLBACK'){if(unlock){unlock();unlock=null;}return {rowCount:0,rows:[]};}
          if(sql.includes('SELECT p.* FROM payments p WHERE p.id=$1 AND EXISTS(')){
            let release;const previous=tail;tail=new Promise(resolve=>{release=resolve;});await previous;unlock=release;
            return {rowCount:1,rows:[{...payment}]};
          }
          if(sql.includes('SELECT * FROM payment_refunds WHERE payment_id=$1 AND idempotency_key=$2')){
            const row=refunds.find(r=>r.payment_id===params[0]&&r.idempotency_key===params[1]);
            return {rowCount:row?1:0,rows:row?[{...row}]:[]};
          }
          if(sql.includes('SELECT COALESCE(SUM(amount_paise),0)::bigint AS refunded')){
            const amount=refunds.filter(r=>r.payment_id===params[0]&&['PENDING','PROCESSED'].includes(r.status)).reduce((n,r)=>n+r.amount_paise,0);
            return {rowCount:1,rows:[{refunded:String(amount)}]};
          }
          if(sql.startsWith('UPDATE payment_refunds SET provider_refund_id=')){
            const row=refunds.find(r=>r.id===params[0]);
            if(!row)return {rowCount:0,rows:[]};
            row.provider_refund_id=params[1];row.status=params[2];row.provider_payload=JSON.parse(params[3]);
            return {rowCount:1,rows:[{...row}]};
          }
          if(sql.startsWith('UPDATE payments p SET status=CASE')){
            const rows=refunds.filter(r=>r.payment_id===params[0]&&r.status==='PROCESSED');
            payment.status=rows.reduce((n,r)=>n+r.amount_paise,0)>=payment.amount_paise?'REFUNDED':'PARTIALLY_REFUNDED';
            return {rowCount:1,rows:[]};
          }
          if(sql.includes('INSERT INTO payment_refunds')){
            const row={id:nextId++,payment_id:params[0],amount_paise:params[1],status:'PENDING',reason:params[2],idempotency_key:params[3],provider_refund_id:null};
            refunds.push(row);return {rowCount:1,rows:[{...row}]};
          }
          throw new Error('Unexpected client query: '+sql);
        },
        release(){if(unlock){unlock();unlock=null;}}
      };
    }
  };
  const oldFetch=global.fetch;
  global.fetch=async(url,options)=>{
    if(String(url).startsWith('https://api.razorpay.com/v1')){
      providerCalls++;
      return {ok:true,json:async()=>({id:'rfnd_test_'+providerCalls,status:'processed'})};
    }
    return oldFetch(url,options);
  };
  process.env.RAZORPAY_KEY_ID='test_key';
  process.env.RAZORPAY_KEY_SECRET='test_secret';
  process.env.RAZORPAY_WEBHOOK_SECRET='test_webhook';
  const tokenService={verifyAccessToken:()=>({sub:'1',familyId:'admin-family'})};
  const app=express();app.use(express.json());app.use('/api/payments',createPaymentRouter(pool,tokenService));
  const server=createServer(app);
  return {server,refunds,get providerCalls(){return providerCalls;},restore(){global.fetch=oldFetch;}};
}

test('same refund idempotency key creates at most one provider refund',async t=>{
  const h=createHarness();await new Promise(resolve=>h.server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{h.restore();await new Promise(resolve=>h.server.close(resolve));});
  const base='http://127.0.0.1:'+h.server.address().port;
  const request=()=>fetch(base+'/api/payments/7/refunds',{method:'POST',headers:{authorization:'Bearer admin-token','content-type':'application/json','Idempotency-Key':'refund-request-0001'},body:JSON.stringify({amountPaise:10000})});
  const [first,second]=await Promise.all([request(),request()]);
  assert.ok([201,202].includes(first.status));
  assert.ok([200,201,202].includes(second.status));
  assert.equal(h.providerCalls,1);
  assert.equal(h.refunds.length,1);
});

test('concurrent distinct refund keys cannot reserve more than the captured amount',async t=>{
  const h=createHarness();await new Promise(resolve=>h.server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{h.restore();await new Promise(resolve=>h.server.close(resolve));});
  const base='http://127.0.0.1:'+h.server.address().port;
  const request=key=>fetch(base+'/api/payments/7/refunds',{method:'POST',headers:{authorization:'Bearer admin-token','content-type':'application/json','Idempotency-Key':key},body:JSON.stringify({amountPaise:10000})});
  const responses=await Promise.all([request('refund-request-0002'),request('refund-request-0003')]);
  assert.equal(responses.filter(r=>r.status===201).length,1);
  assert.ok(responses.some(r=>[400,409].includes(r.status)));
  assert.equal(h.providerCalls,1);
  assert.equal(h.refunds.length,1);
});
