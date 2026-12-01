(()=>{'use strict';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const token=new URLSearchParams(location.search).get('token');

if(token){
  // Preserve the existing secure, token-based display URL.
  const updated=$('#updated');
  if(!updated)return;
  async function refreshTokenQueue(){
    try{
      const r=await fetch('/api/public/queue/'+encodeURIComponent(token),{cache:'no-store'});
      const d=await r.json();
      if(!r.ok)throw Error(d.error||'Queue unavailable');
      $('#shop').textContent=d.shopName;
      $('#label').textContent=d.label||'Now serving and next up';
      $('#current').innerHTML=d.nowServing?'<div class="person">'+esc(d.nowServing.customer_label)+'</div><div class="detail">'+esc(d.nowServing.service_name)+' · '+esc(d.nowServing.display_name)+'</div>':'<div class="empty">Waiting for the next customer…</div>';
      $('#next').innerHTML=d.nextUp.length?d.nextUp.map((x,i)=>'<div class="next"><div><b>'+(i+1)+'. '+esc(x.customer_label)+'</b><div class="detail">'+esc(x.service_name)+' · '+esc(x.display_name)+'</div></div><b>'+new Date(x.starts_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+'</b></div>').join(''):'<div class="empty">No one is waiting.</div>';
      updated.textContent='Last updated '+new Date(d.updatedAt).toLocaleTimeString();
    }catch(e){updated.textContent=e.message}
  }
  refreshTokenQueue();
  window.setInterval(refreshTokenQueue,5000);
  return;
}

// Public shop queue at /queue/:shopId.
const shopId=location.pathname.split('/').filter(Boolean).pop();
const serving=$('#serving'),next=$('#next'),status=$('#status');
if(!serving||!next||!status)return;
const renderTicket=(parent,item)=>{
  const row=document.createElement('div');row.className='ticket';
  const left=document.createElement('div');
  const number=document.createElement('div');number.className='number';number.textContent=item.ticket||'';
  const service=document.createElement('div');service.className='service';service.textContent=item.service||'Appointment';
  const barber=document.createElement('div');barber.className='muted';barber.textContent=item.barber||'';
  left.append(number,service,barber);row.append(left);parent.append(row);
};
async function refreshShopQueue(){
  try{
    const response=await fetch('/api/public/shops/'+encodeURIComponent(shopId)+'/queue',{cache:'no-store',headers:{Accept:'application/json'}});
    if(!response.ok){const body=await response.json().catch(()=>({}));throw Error(body.error||'Queue is not available (HTTP '+response.status+').')}
    const data=await response.json();
    serving.replaceChildren();next.replaceChildren();
    (Array.isArray(data.nowServing)?data.nowServing:[]).forEach(item=>renderTicket(serving,item));
    (Array.isArray(data.nextUp)?data.nextUp:[]).forEach(item=>renderTicket(next,item));
    if(!serving.children.length)serving.textContent='No appointment is being served right now.';
    if(!next.children.length)next.textContent='No customers are waiting.';
    status.textContent='Last updated '+new Date().toLocaleTimeString()+' · Refreshes every 5 seconds';
  }catch(e){status.textContent=e.message||'Unable to load the live queue. Retrying…'}
}
if(!shopId||!/^\\d+$/.test(shopId)){status.textContent='Invalid shop queue link.';return}
refreshShopQueue();
window.setInterval(refreshShopQueue,5000);
})();