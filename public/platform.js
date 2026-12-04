(()=>{'use strict';
const $=s=>document.querySelector(s),view=$('#view'),tabs=$('#tabs'),notice=$('#notice'),signout=$('#signout');
const csrf=()=>decodeURIComponent((document.cookie.split('; ').find(x=>x.startsWith('bp_csrf='))||'').split('=').slice(1).join('=')||'');
const el=(tag,props={},...children)=>{const node=Object.assign(document.createElement(tag),props);node.append(...children);return node};
const say=(message,kind='')=>{notice.textContent=message;notice.className=kind};
const money=paise=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(Number(paise||0)/100);
const when=v=>new Date(v).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'});

async function request(path,method='GET',body,retried=false){
 const headers={'Content-Type':'application/json'};if(method!=='GET')headers['X-CSRF-Token']=csrf();
 const r=await fetch('/api'+path,{method,headers,credentials:'same-origin',body:body?JSON.stringify(body):undefined});
 const data=await r.json().catch(()=>({}));
 if(r.status===401&&!retried&&!path.startsWith('/auth/')&&csrf()){
  const refreshed=await fetch('/api/auth/refresh',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},credentials:'same-origin',body:'{}'});
  if(refreshed.ok)return request(path,method,body,true);
 }
 if(!r.ok)throw Object.assign(Error(data.error||'Request failed ('+r.status+')'),{status:r.status});
 return data;
}

const button=(label,action,className='')=>{const b=el('button',{type:'button',textContent:label,className});b.onclick=async()=>{b.disabled=true;try{await action()}catch(e){fail(e)}finally{b.disabled=false}};return b};
const chip=(label,bad=false)=>el('span',{className:bad?'chip bad':'chip',textContent:label});
const cell=(main,sub)=>{const box=el('div',{},main??'—');if(sub)box.append(el('small',{textContent:sub}));return box};
function table(columns,rows){
 if(!rows.length)return el('div',{className:'card empty',textContent:'Nothing to show.'});
 return el('div',{className:'tablewrap'},el('table',{},el('thead',{},el('tr',{},...columns.map(c=>el('th',{textContent:c})))),el('tbody',{},...rows.map(r=>el('tr',{},...r.map(c=>el('td',{},c)))))));
}
function form(fields,label,submit){
 const node=el('form',{className:'tools'});
 for(const [name,placeholder,type='text',required=true] of fields)node.append(el('input',{name,placeholder,type,required,ariaLabel:placeholder}));
 const go=el('button',{className:'primary',textContent:label});node.append(go);
 node.onsubmit=async e=>{e.preventDefault();go.disabled=true;try{await submit(Object.fromEntries(new FormData(node)),node)}catch(x){fail(x)}finally{go.disabled=false}};
 return node;
}
const state={tab:'overview',q:'',page:1};
function pager(count,size){
 const prev=button('← Newer',async()=>{state.page--;await show()}),next=button('Older →',async()=>{state.page++;await show()});
 prev.disabled=state.page===1;next.disabled=count<size;
 return el('div',{className:'tools'},prev,el('span',{textContent:'Page '+state.page}),next);
}
function searchBox(label){return form([['q',label,'search',false]],'Search',async({q})=>{state.q=q;state.page=1;await show()})}
const query=()=>'?q='+encodeURIComponent(state.q)+'&page='+state.page;
async function act(path,method,body,done){const out=await request(path,method,body);await show();say(done,'good');return out}

const sections={
 overview:['Overview',async()=>{const {overview:o}=await request('/platform/overview');
  const stats=[['Active shops',o.active_shops],['All shops',o.total_shops],['Suspended shops',o.suspended_shops],['Active barbers',o.barbers],['Active customers',o.customers],['Appointments, 30 days',o.appointments_30d],['Shop payments captured, 30 days',money(o.captured_30d_paise)],['Refunds processed, 30 days',money(o.refunded_30d_paise)],['Active subscriptions',o.active_subscriptions],['Running trials',o.trials],['New leads',o.new_leads]];
  return [el('div',{className:'stats'},...stats.map(([k,v])=>el('div',{className:'card'},el('small',{textContent:k}),el('strong',{textContent:String(v)}))))]}],
 shops:['Shops',async()=>{const d=await request('/platform/shops'+query());
  const create=form([['name','Shop name'],['slug','url-safe-slug'],['ownerEmail','Owner email','email'],['ownerName','Owner name (new owners)','text',false],['timezone','Timezone (Asia/Kolkata)','text',false]],'Create shop',async values=>{
   const out=await request('/platform/shops','POST',values);await show();
   say(out.activation?`Shop created. Share this one-time activation token privately with ${out.activation.email} (expires ${when(out.activation.expiresAt)}; submit it to POST /api/operator/activate):\n${out.activation.token}`:'Shop created and linked to the existing owner.','good')});
  return [el('div',{className:'card'},create),searchBox('Search shops'),table(['Shop','Owners','Barbers','Subscription','Status',''],d.shops.map(s=>{
   const suspended=Boolean(s.platform_suspended_at);
   return [cell(s.name,s.slug+' · '+s.timezone),s.owners||'—',String(s.barbers),cell(s.plan_name,s.subscription_status),
    cell(chip(suspended?'Suspended':s.is_active?'Active':'Inactive',suspended||!s.is_active),s.platform_suspension_reason),
    button(suspended?'Reactivate':'Suspend',async()=>{let reason='';if(!suspended){reason=(prompt('Reason for suspending '+s.name+'?')||'').trim();if(!reason)return}await act(`/platform/shops/${s.id}/suspension`,'POST',{suspended:!suspended,reason},suspended?'Shop reactivated.':'Shop suspended.')})];
  })),pager(d.shops.length,d.pageSize)]}],
 users:['Users',async()=>{const d=await request('/platform/users'+query());
  return [searchBox('Search name or email'),table(['User','Role','Joined','Status',''],d.users.map(u=>{
   const locked=u.is_platform_admin||u.pending_activation;
   return [cell(u.name,u.email),cell(u.role,u.is_platform_admin?'Platform admin':''),when(u.created_at),chip(u.pending_activation?'Pending activation':u.is_active?'Active':'Disabled',!u.is_active),
    locked?'—':button(u.is_active?'Disable':'Enable',async()=>{if(u.is_active&&!confirm('Disable '+u.email+' and end their sessions?'))return;await act(`/platform/users/${u.id}/status`,'POST',{isActive:!u.is_active},'Account updated.')})];
  })),pager(d.users.length,d.pageSize)]}],
 plans:['Plans',async()=>{const {plans}=await request('/platform/plans');
  return [table(['Plan','Price','Barber limit','Premium features',''],plans.map(p=>{
   const limit=el('input',{type:'number',min:1,max:500,value:p.max_barbers??'',ariaLabel:'Barber limit for '+p.name});
   const keys=['REFERENCE_PHOTOS','CHEMICAL_CONSENT','TIPS','WORKFORCE','ACCOUNTING_EXPORT','CUSTOMER_IMPORT','MESSAGING_LOCALIZATION','AI_INSIGHTS'];
   const boxes=keys.map(k=>el('input',{type:'checkbox',value:k,checked:p.feature_entitlements?.[k]===true}));
   const features=el('div',{},...keys.map((k,i)=>el('label',{},boxes[i],' '+k.toLowerCase().replaceAll('_',' '),el('br'))));
   return [cell(p.name,p.code+(p.is_active?'':' · inactive')),cell(money(p.amount_paise),p.billing_period),limit,features,
    button('Save',()=>act('/admin/subscription-plans/'+p.id,'PATCH',{maxBarbers:Number(limit.value),featureEntitlements:{...p.feature_entitlements,...Object.fromEntries(boxes.map(b=>[b.value,b.checked]))}},'Plan saved.'),'primary')];
  }))]}],
 leads:['Leads',async()=>{const d=await request('/platform/leads'+query());
  return [table(['Contact','Shop','Message','Received','Status'],d.leads.map(l=>{
   const select=el('select',{ariaLabel:'Status for '+l.name},...d.statuses.map(s=>el('option',{value:s,textContent:s,selected:s===l.status})));
   select.onchange=()=>act(`/platform/leads/${l.id}/status`,'POST',{status:select.value},'Lead updated.').catch(fail);
   return [cell(l.name,l.email+' · '+l.phone),cell(l.shop_name,l.segment+(l.plan?' · '+l.plan:'')),l.message||'—',when(l.created_at),select];
  })),pager(d.leads.length,d.pageSize)]}],
 admins:['Platform admins',async()=>{const d=await request('/platform/admins');
  return [el('div',{className:'card'},form([['email','Email of an active ADMIN account','email']],'Grant access',v=>act('/platform/admins','POST',v,'Access granted.'))),
   table(['Administrator','Since',''],d.admins.map(a=>[cell(a.name,a.email),when(a.created_at),String(a.id)===String(d.currentUserId)?'You':button('Revoke',async()=>{if(confirm('Revoke platform access for '+a.email+'?'))await act('/platform/admins/'+a.id,'DELETE',undefined,'Access revoked.')})]))]}],
 audit:['Audit log',async()=>{const d=await request('/platform/audit'+query());
  return [table(['When','Who','Action','Target','Details'],d.events.map(e=>[when(e.created_at),e.actor||'—',e.action,e.target_type+' #'+e.target_id,JSON.stringify(e.details)])),pager(d.events.length,d.pageSize)]}]
};

let sequence=0;
async function show(){
 const mine=++sequence,[title,load]=sections[state.tab];
 const nodes=await load();if(mine!==sequence)return;
 tabs.hidden=false;signout.hidden=false;
 tabs.replaceChildren(...Object.entries(sections).map(([key,[label]])=>{const b=button(label,async()=>{Object.assign(state,{tab:key,q:'',page:1});say('');await show()});if(key===state.tab)b.setAttribute('aria-current','page');return b}));
 view.replaceChildren(el('h1',{textContent:title}),...nodes);
}

function login(){
 tabs.hidden=true;signout.hidden=true;
 const node=el('form',{className:'card login'},el('h1',{textContent:'Platform sign in'}),
  el('label',{},'Email',el('input',{name:'email',type:'email',required:true,autocomplete:'username'})),
  el('label',{},'Password',el('input',{name:'password',type:'password',required:true,autocomplete:'current-password'})),
  el('label',{},'Authenticator code (if enabled)',el('input',{name:'totpCode',inputMode:'numeric',autocomplete:'one-time-code'})),
  el('button',{className:'primary',textContent:'Sign in'}));
 node.onsubmit=async e=>{e.preventDefault();say('');try{const out=await request('/auth/login','POST',Object.fromEntries(new FormData(node)));if(!out.authenticated)throw Error('Finish authenticator setup in the main workspace, then sign in here.');await start()}catch(x){say(x.message,'error')}};
 view.replaceChildren(node);
}

function denied(message){tabs.hidden=true;signout.hidden=false;view.replaceChildren(el('div',{className:'card empty',textContent:message}))}
function fail(error){if(error.status===401)return login();if(error.status===403&&/Platform|permission/.test(error.message))return denied('This account does not have platform administrator access.');say(error.message,'error')}
async function start(){try{await show()}catch(e){fail(e);if(e.status!==401&&e.status!==403)view.replaceChildren()}}
signout.onclick=async()=>{try{await request('/auth/logout','POST',{})}catch{}say('');login()};
start();
})();
