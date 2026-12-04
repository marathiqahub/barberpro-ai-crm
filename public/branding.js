(()=>{'use strict';
const app=document.querySelector('#app');if(!app)return;
const AUDIENCES=[['CUSTOMER','Customer dashboard'],['BARBER','Barber dashboard'],['ADMIN','Your admin dashboard']];
const csrf=()=>decodeURIComponent((document.cookie.split('; ').find(x=>x.startsWith('bp_csrf='))||'').split('=').slice(1).join('=')||'');
async function api(path,options={}){const method=options.method||'GET',headers={'Content-Type':'application/json'};if(method!=='GET')headers['X-CSRF-Token']=csrf();const r=await fetch('/api'+path,{...options,headers,credentials:'same-origin'});const data=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(Error(data.error||'Request failed ('+r.status+')'),{status:r.status});return data}
const el=(tag,props={},...children)=>{const node=Object.assign(document.createElement(tag),props);node.append(...children);return node};
let mine=null,loading=false,activeShop=null,view=null;

// Shop selection is a per-browser convenience only.
const remember=id=>{try{localStorage.setItem('bp_brand_shop',String(id))}catch{}};
const remembered=()=>{try{return Number(localStorage.getItem('bp_brand_shop'))}catch{return 0}};

function currentView(){
 if(app.querySelector('.customer-shell'))return 'CUSTOMER';
 const label=app.querySelector('.shell .heading .eyebrow')?.textContent||'';
 if(label.endsWith('/ ADMIN'))return 'ADMIN';
 if(label.endsWith('/ BARBER'))return 'BARBER';
 return null;
}

function clear(){
 document.querySelector('#bp-backdrop')?.remove();
 document.body.classList.remove('bp-has-bg');
 document.querySelectorAll('[data-bp-logo]').forEach(n=>n.remove());
 document.querySelectorAll('[data-bp-branded]').forEach(n=>{n.hidden=false;delete n.dataset.bpBranded});
}

function apply(branding,audience){
 clear();if(!branding)return;
 const bg=branding.backgrounds[audience];
 if(bg){
  const layer=el('div',{id:'bp-backdrop'});layer.setAttribute('aria-hidden','true');
  // The wash blends the dashboard's base colour over the background to keep text readable.
  const base=audience==='CUSTOMER'?'248,245,247':'247,244,238',a=bg.wash/100;
  const wash=`linear-gradient(rgba(${base},${a}),rgba(${base},${a}))`;
  if(bg.type==='COLOR')layer.style.backgroundImage=`${wash},linear-gradient(${bg.color},${bg.color})`;
  if(bg.type==='GRADIENT')layer.style.backgroundImage=`${wash},linear-gradient(135deg,${bg.color},${bg.color2})`;
  if(bg.type==='IMAGE')layer.style.backgroundImage=`${wash},url("${bg.imageUrl}")`;
  document.body.prepend(layer);document.body.classList.add('bp-has-bg');
 }
 if(branding.logoUrl){
  const home=app.querySelector('.customer-brand')||document.querySelector('.top .brand');
  if(home){
   const link=el('a',{href:home.getAttribute('href'),className:'bp-shop-brand',title:branding.shopName},el('img',{src:branding.logoUrl,alt:branding.shopName+' logo'}),el('span',{textContent:branding.shopName}));
   link.dataset.bpLogo='1';home.dataset.bpBranded='1';home.hidden=true;home.before(link);
  }
 }
}

const readFile=(file,limit)=>new Promise((resolve,reject)=>{
 if(!['image/png','image/jpeg','image/webp'].includes(file.type))return reject(Error('Choose a PNG, JPEG or WebP image.'));
 if(file.size>limit)return reject(Error(`Image must be ${limit/1024} KB or smaller.`));
 const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Could not read that file.'));reader.readAsDataURL(file);
});

function adminPanel(){
 const shop=activeShop;
 const panel=el('section',{className:'panel bp-branding',id:'bp-branding'});
 const status=el('p',{className:'muted'});status.setAttribute('role','status');
 const picker=el('select',{});mine.shops.forEach(s=>picker.append(el('option',{value:s.shopId,textContent:s.shopName,selected:s.shopId===shop.shopId})));
 picker.onchange=()=>{activeShop=mine.shops.find(s=>s.shopId===Number(picker.value));remember(activeShop.shopId);render(true)};
 const base=`/admin/shops/${shop.shopId}/branding`;
 async function save(button,work,done){
  button.disabled=true;status.className='muted';status.textContent='Saving…';
  try{const {branding}=await work();mine.shops=mine.shops.map(s=>s.shopId===branding.shopId?branding:s);activeShop=branding;render(true);const note=app.querySelector('#bp-branding [role=status]');if(note){note.textContent=done;note.className='good'}}
  catch(error){status.textContent=error.message;status.className='error';button.disabled=false}
 }
 const logoFile=el('input',{type:'file',accept:'image/png,image/jpeg,image/webp'});
 const logoSave=el('button',{type:'button',className:'primary',textContent:shop.logoUrl?'Replace logo':'Add logo'});
 logoSave.onclick=()=>save(logoSave,async()=>{if(!logoFile.files[0])throw Error('Choose a logo file first.');return api(base+'/logo',{method:'PUT',body:JSON.stringify({dataUrl:await readFile(logoFile.files[0],512*1024)})})},'Logo saved.');
 const logoRemove=el('button',{type:'button',textContent:'Remove logo',className:'bp-secondary',hidden:!shop.logoUrl});
 logoRemove.onclick=()=>save(logoRemove,()=>api(base+'/logo',{method:'DELETE'}),'Logo removed.');
 const logoBox=el('div',{className:'bp-card'},el('h3',{textContent:'Shop logo'}));
 if(shop.logoUrl)logoBox.append(el('img',{src:shop.logoUrl,alt:shop.shopName+' logo',className:'bp-preview-logo'}));
 logoBox.append(el('label',{},'PNG, JPEG or WebP, up to 512 KB',logoFile),el('div',{className:'actions'},logoSave,logoRemove));
 const cards=el('div',{className:'bp-cards'},logoBox);
 for(const [audience,title] of AUDIENCES){
  const bg=shop.backgrounds[audience];
  const type=el('select',{});[['COLOR','Solid colour'],['GRADIENT','Gradient'],['IMAGE','Image']].forEach(([v,t])=>type.append(el('option',{value:v,textContent:t,selected:bg?.type===v})));
  const one=el('input',{type:'color',value:bg?.color||'#b91c1c'}),two=el('input',{type:'color',value:bg?.color2||'#c9a227'});
  const file=el('input',{type:'file',accept:'image/png,image/jpeg,image/webp'});
  const wash=el('input',{type:'range',min:0,max:95,value:bg?.wash??70});
  const rows={one:el('label',{},'Colour',one),two:el('label',{},'Second colour',two),file:el('label',{},bg?.imageUrl?'Replace image (up to 2 MB)':'Image (up to 2 MB)',file)};
  const sync=()=>{rows.one.hidden=type.value==='IMAGE';rows.two.hidden=type.value!=='GRADIENT';rows.file.hidden=type.value!=='IMAGE'};type.onchange=sync;sync();
  const submit=el('button',{type:'button',className:'primary',textContent:bg?'Change background':'Add background'});
  const path=base+'/backgrounds/'+audience.toLowerCase();
  submit.onclick=()=>save(submit,async()=>{const body={type:type.value,color:one.value,color2:two.value,wash:Number(wash.value)};if(type.value==='IMAGE'){if(file.files[0])body.dataUrl=await readFile(file.files[0],2048*1024);else if(bg?.type!=='IMAGE')throw Error('Choose an image first.')}return api(path,{method:'PUT',body:JSON.stringify(body)})},title+' background saved.');
  const remove=el('button',{type:'button',className:'bp-secondary',textContent:'Remove',hidden:!bg});
  remove.onclick=()=>save(remove,()=>api(path,{method:'DELETE'}),title+' background removed.');
  cards.append(el('div',{className:'bp-card'},el('h3',{textContent:title}),el('label',{},'Style',type),rows.one,rows.two,rows.file,el('label',{},'Readability wash (higher is fainter)',wash),el('div',{className:'actions'},submit,remove)));
 }
 panel.append(el('h2',{textContent:'Shop branding'}),el('label',{className:'bp-shop-picker'},'Shop',picker),cards,status);
 return panel;
}

function render(force=false){
 const next=currentView();
 if(!next||!mine){if(view){clear();view=null}return}
 const select=next==='CUSTOMER'?app.querySelector('#book select[name="shopId"]'):null;
 if(select&&!select.dataset.bpBound){
  select.dataset.bpBound='1';select.addEventListener('change',()=>loadCustomer(select.value));loadCustomer(select.value);
 }
 const shell=app.firstElementChild;
 if(!force&&shell?.dataset.bpDone===next)return;
 if(next!=='CUSTOMER'){
  if(!activeShop||!mine.shops.some(s=>s.shopId===activeShop.shopId))activeShop=mine.shops.find(s=>s.shopId===remembered())||mine.shops[0]||null;
 }
 if(shell)shell.dataset.bpDone=next;view=next;
 apply(activeShop,next);
 if(next==='ADMIN'){
  app.querySelector('#bp-branding')?.remove();
  const anchor=app.querySelector('.shell .grid');
  if(anchor&&activeShop)anchor.after(adminPanel());
 }
 if(next!=='CUSTOMER'&&next!=='ADMIN'&&mine.shops.length>1)addSwitcher();
}

function addSwitcher(){
 const heading=app.querySelector('.shell .heading');if(!heading||heading.querySelector('[data-bp-switch]'))return;
 const picker=el('select',{className:'bp-switch'});picker.dataset.bpSwitch='1';picker.setAttribute('aria-label','Shop branding');
 mine.shops.forEach(s=>picker.append(el('option',{value:s.shopId,textContent:s.shopName,selected:s.shopId===activeShop.shopId})));
 picker.onchange=()=>{activeShop=mine.shops.find(s=>s.shopId===Number(picker.value));remember(activeShop.shopId);render(true)};
 heading.append(picker);
}

async function loadCustomer(shopId){
 if(!shopId)return;
 try{const {branding}=await api('/shops/'+Number(shopId)+'/branding');const select=app.querySelector('#book select[name="shopId"]');if(select?.value!==String(shopId))return;activeShop=branding;view='CUSTOMER';apply(branding,'CUSTOMER')}catch{clear()}
}

function platformLink(){
 const nav=document.querySelector('.top nav');
 if(nav&&mine?.isPlatformAdmin&&!nav.querySelector('[data-bp-platform]')){const a=el('a',{href:'/platform',textContent:'Platform'});a.dataset.bpPlatform='1';nav.append(a)}
}

async function update(){
 if(!currentView()){mine=null;activeShop=null;view=null;clear();document.querySelector('[data-bp-platform]')?.remove();return}
 if(!mine){
  if(loading)return;loading=true;
  try{mine=await api('/branding/mine')}catch{return}finally{loading=false}
 }
 platformLink();render();
}
new MutationObserver(()=>update()).observe(app,{childList:true});
update();
})();
