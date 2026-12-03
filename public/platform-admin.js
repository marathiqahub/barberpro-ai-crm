(()=>{'use strict';
const $=s=>document.querySelector(s);
const csrf=()=>decodeURIComponent((document.cookie.split('; ').find(x=>x.startsWith('bp_csrf='))||'').split('=').slice(1).join('=')||'');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=v=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(Number(v||0)/100);
async function api(path,options={}){const method=(options.method||'GET').toUpperCase(),headers={'Content-Type':'application/json',...(options.headers||{})};if(!['GET','HEAD','OPTIONS'].includes(method))headers['X-CSRF-Token']=csrf();const response=await fetch('/api/platform-admin'+path,{...options,headers,credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Request failed ('+response.status+').');return data}
function error(message){const node=$('#platform-error');node.textContent=message;node.hidden=false}
function table(headers,rows){return '<table><thead><tr>'+headers.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table>'}
async function load(){
 $('#platform-error').hidden=true;$('#platform-notice').textContent='Refreshing platform data…';
 try{
  const [dashboard,shops,subscriptions,plans]=await Promise.all([api('/dashboard'),api('/shops'),api('/subscriptions'),api('/plans')]);
  const m=dashboard.metrics||{};
  const kpis=[['Total shops',m.total_shops],['Active shops',m.active_shops],['Active users',m.active_users],['Active barbers',m.active_barbers],['Appointments',m.total_appointments],['Appointments this month',m.appointments_this_month],['Current subscriptions',m.current_subscriptions],['Active trials',m.trials],['Subscription revenue this month',money(m.subscription_revenue_this_month)]];
  $('#platform-kpis').innerHTML=kpis.map(([label,value])=>'<article class="platform-kpi"><span>'+label+'</span><strong>'+esc(value??0)+'</strong></article>').join('');
  $('#platform-status').innerHTML=(dashboard.subscriptionStatuses||[]).map(x=>'<div class="item"><strong>'+esc(x.status)+'</strong><span>'+esc(x.count)+'</span></div>').join('')||'<p class="platform-muted">No subscriptions recorded.</p>';
  $('#platform-plans').innerHTML=(plans.plans||[]).map(p=>'<div class="item"><div><strong>'+esc(p.name)+' <small>('+esc(p.code)+')</small></strong><small>'+money(p.amount_paise)+' / '+esc(p.billing_period)+' · '+esc(p.max_barbers??'Not configured')+' barbers · '+esc(p.subscription_count)+' subscriptions</small><small>'+((p.is_active)?'Active':'Inactive')+'</small></div><span class="platform-pill">'+(p.is_active?'LIVE':'OFF')+'</span></div>').join('')||'<p class="platform-muted">No plans configured.</p>';
  const shopRows=(shops.shops||[]).map(s=>'<tr><td><strong>'+esc(s.name)+'</strong><br><small>#'+esc(s.id)+' · '+esc(s.slug)+'</small></td><td><span class="platform-pill '+(s.is_active?'':'off')+'">'+(s.is_active?'Active':'Inactive')+'</span></td><td>'+esc(s.staff_count)+'</td><td>'+esc(s.service_count)+'</td><td>'+esc(s.appointment_count)+'</td><td>'+esc(s.plan_name||'No plan')+'<br><small>'+esc(s.subscription_status||'—')+'</small></td><td class="platform-actions"><button type="button" data-shop-id="'+esc(s.id)+'" data-active="'+(!s.is_active)+'">'+(s.is_active?'Deactivate':'Activate')+'</button></td></tr>').join('');
  $('#platform-shops').innerHTML=table(['Shop','Status','Barbers','Services','Appointments','Plan / subscription','Action'],shopRows||'<tr><td colspan="7">No shops found.</td></tr>');
  $('#platform-shop-count').textContent='('+((shops.shops||[]).length)+' shown; max 250)';
  const subRows=(subscriptions.subscriptions||[]).map(s=>'<tr><td>'+esc(s.shop_name)+' <small>#'+esc(s.shop_id)+'</small></td><td>'+esc(s.plan_name)+'</td><td>'+esc(s.status)+'</td><td>'+money(s.amount_paise)+'</td><td>'+esc(s.current_end?new Date(s.current_end).toLocaleDateString('en-IN'):s.trial_ends_at?new Date(s.trial_ends_at).toLocaleDateString('en-IN'):'—')+'</td><td>'+esc(new Date(s.created_at).toLocaleDateString('en-IN'))+'</td></tr>').join('');
  $('#platform-subscriptions').innerHTML=table(['Shop','Plan','Status','Price','Current end / trial end','Created'],subRows||'<tr><td colspan="6">No subscriptions found.</td></tr>');
  $('#platform-user').textContent='Signed in as '+(window.platformAdminUser||'platform administrator')+' · Global platform scope';
  $('#platform-notice').textContent='Updated just now.';
 }catch(e){error(e.message);$('#platform-notice').textContent='Platform data could not be loaded.'}
}
$('#platform-shops').addEventListener('click',async e=>{const button=e.target.closest('[data-shop-id]');if(!button)return;const active=button.dataset.active==='true',shopId=button.dataset.shopId;if(!confirm((active?'Activate':'Deactivate')+' this shop?'))return;button.disabled=true;try{const result=await api('/shops/'+shopId+'/status',{method:'PATCH',body:JSON.stringify({isActive:active})});$('#platform-notice').textContent=result.shop.name+' is now '+(result.shop.is_active?'active.':'inactive.');await load()}catch(err){error(err.message);button.disabled=false}});
$('#platform-refresh').addEventListener('click',load);
$('#platform-signout').addEventListener('click',async()=>{try{await fetch('/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf()},credentials:'same-origin',body:'{}'});location.href='/app'}catch(e){error('Could not sign out. Please retry.')}});
(async()=>{try{const response=await fetch('/api/auth/me',{credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Please sign in first using your BarberPro admin account.');window.platformAdminUser=data.user?.name||data.user?.email||'administrator';await load()}catch(e){error(e.message)}})();
})();