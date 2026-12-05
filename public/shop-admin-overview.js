(()=>{'use strict';
const app=document.querySelector('#app');if(!app)return;
const icons=['▣','◷','▦','♙','▥','₹','✂','▤','⚙','✉','◈','▧'];
const descriptions={
 'Shops':'Shop details, locations and access',
 'Staff performance':'Team productivity and performance reports',
 'Services':'Manage services, prices and durations',
 'Shop report':'Appointments, cancellations and revenue',
 'AI business advisor':'Get operational insights from shop data',
 'GST profile & return preparation':'Tax details and sales-register exports',
 'Issue invoice / bill of supply':'Create customer invoices and bills',
 'Invoice register & daily close':'Review invoices and reconcile daily cash',
 'Barber commission':'Commission rates and staff earnings',
 'Inventory, suppliers & workforce':'Stock, suppliers and staff operations',
 'Platform operations & shop controls':'Customers, policies and shop operations',
 'Tips, reference photos & shift requests':'Barber tools and shift requests',
 'Your preferences & booking tools':'Customer preferences and appointment tools'
};
const style=document.createElement('style');
style.textContent=`
.shop-admin-overview{margin:18px 0 24px}
.shop-admin-overview-head{display:flex;align-items:end;justify-content:space-between;gap:12px;margin:0 0 14px}
.shop-admin-overview-head h2{margin:0;font-size:clamp(20px,2.2vw,26px);color:var(--bp-black,#141414)}
.shop-admin-overview-head p{margin:4px 0 0;color:var(--bp-muted,#6b7280)}
.shop-admin-feature-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.shop-admin-feature-card{display:flex;align-items:center;gap:13px;min-width:0;min-height:88px;padding:16px;background:#fff;border:1px solid #14141418;border-radius:14px;color:#141414;text-align:left;cursor:pointer;box-shadow:0 5px 18px #14141408;transition:border-color .16s,transform .16s,box-shadow .16s}
.shop-admin-feature-card:hover,.shop-admin-feature-card:focus-visible{border-color:#15803d66;box-shadow:0 9px 24px #14141412;transform:translateY(-1px)}
.shop-admin-feature-icon{display:grid;place-items:center;flex:0 0 42px;width:42px;height:42px;border-radius:50%;background:#eaf2ec;color:#116239;font-size:22px;font-weight:800}
.shop-admin-feature-copy{display:block;min-width:0;flex:1}
.shop-admin-feature-copy strong{display:block;font-size:14px;line-height:1.3}
.shop-admin-feature-copy small{display:block;margin-top:5px;color:#6b7280;font-size:12px;line-height:1.35}
.shop-admin-feature-arrow{font-size:22px;color:#4b5563}
.shop-admin-overview-sections{display:none}
.shop-admin-overview-sections.active{display:block}
.shop-admin-overview-sections .panel{scroll-margin-top:18px}
.shop-admin-overview-sections .panel[aria-current="true"]{border-color:#15803d66!important;box-shadow:0 0 0 2px #15803d12}
@media(max-width:760px){.shop-admin-feature-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.shop-admin-feature-card{padding:12px;min-height:82px}.shop-admin-feature-icon{flex-basis:36px;width:36px;height:36px}}
@media(max-width:480px){.shop-admin-feature-grid{grid-template-columns:1fr}.shop-admin-feature-card{min-height:72px}}
`;
document.head.append(style);
let scheduled=false;
function build(){
 const shell=app.querySelector('.shell');
 const role=shell?.querySelector('.heading .eyebrow')?.textContent||'';
 if(!shell||!role.includes('ADMIN'))return;
 const panels=[...shell.querySelectorAll(':scope > .panel')].filter(p=>p.querySelector(':scope > h2'));
 if(!panels.length)return;
 let overview=shell.querySelector(':scope > .shop-admin-overview');
 if(!overview){
  overview=document.createElement('section');overview.className='shop-admin-overview';
  overview.innerHTML='<div class="shop-admin-overview-head"><div><h2>Feature Overview</h2><p>All your shop tools, organised in one place.</p></div></div><div class="shop-admin-feature-grid"></div>';
  const heading=shell.querySelector(':scope > .heading');
  if(heading)heading.insertAdjacentElement('afterend',overview);else shell.prepend(overview);
 }
 const grid=overview.querySelector('.shop-admin-feature-grid');
 const existing=new Set([...grid.querySelectorAll('[data-panel-key]')].map(x=>x.dataset.panelKey));
 panels.forEach((panel,index)=>{
  const heading=panel.querySelector(':scope > h2');if(!heading)return;
  const key=heading.textContent.trim()+'-'+index;
  if(existing.has(key))return;
  const title=heading.textContent.trim();
  const desc=descriptions[title]||panel.querySelector(':scope > p')?.textContent?.trim()||'Open this section to manage the feature';
  const card=document.createElement('button');card.type='button';card.className='shop-admin-feature-card';card.dataset.panelKey=key;
  const icon=document.createElement('span');icon.className='shop-admin-feature-icon';icon.setAttribute('aria-hidden','true');icon.textContent=icons[index%icons.length];
  const copy=document.createElement('span');copy.className='shop-admin-feature-copy';
  const name=document.createElement('strong');name.textContent=title;
  const detail=document.createElement('small');detail.textContent=desc;
  copy.append(name,detail);
  const arrow=document.createElement('span');arrow.className='shop-admin-feature-arrow';arrow.setAttribute('aria-hidden','true');arrow.textContent='›';
  card.append(icon,copy,arrow);
  card.addEventListener('click',()=>{
   panels.forEach(p=>{const d=p.querySelector(':scope > details.admin-panel-details');if(d)d.open=p===panel;p.removeAttribute('aria-current')});
   panel.setAttribute('aria-current','true');
   panel.scrollIntoView({behavior:'smooth',block:'start'});
   const summary=panel.querySelector(':scope > details > summary');if(summary)summary.focus({preventScroll:true});
  });
  grid.append(card);
 });
 // The advanced operations panel contains several independent workflows.
 // Give each H3 subsection its own shortcut instead of hiding them behind one card.
 panels.forEach((panel,panelIndex)=>{
  if(!panel.classList.contains('advanced-panel'))return;
  const parentTitle=panel.querySelector(':scope > h2')?.textContent?.trim()||'Shop operations';
  [...panel.querySelectorAll(':scope > h3')].forEach((subheading,subIndex)=>{
   const key='sub-'+panelIndex+'-'+subIndex;
   if([...grid.querySelectorAll('[data-panel-key]')].some(x=>x.dataset.panelKey===key))return;
   const title=subheading.textContent.trim();
   const card=document.createElement('button');card.type='button';card.className='shop-admin-feature-card';card.dataset.panelKey=key;
   const icon=document.createElement('span');icon.className='shop-admin-feature-icon';icon.setAttribute('aria-hidden','true');icon.textContent=icons[(panels.length+subIndex)%icons.length];
   const copy=document.createElement('span');copy.className='shop-admin-feature-copy';
   const name=document.createElement('strong');name.textContent=title;
   const detail=document.createElement('small');detail.textContent=descriptions[title]||'Part of '+parentTitle;
   copy.append(name,detail);
   const arrow=document.createElement('span');arrow.className='shop-admin-feature-arrow';arrow.setAttribute('aria-hidden','true');arrow.textContent='›';
   card.append(icon,copy,arrow);
   card.addEventListener('click',()=>{
    panels.forEach(p=>{const d=p.querySelector(':scope > details.admin-panel-details');if(d)d.open=p===panel;p.removeAttribute('aria-current')});
    panel.setAttribute('aria-current','true');
    subheading.scrollIntoView({behavior:'smooth',block:'start'});
   });
   grid.append(card);
  });
 });
}
const observer=new MutationObserver(()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;build()})});
observer.observe(app,{childList:true,subtree:true});
build();
})();