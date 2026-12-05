(()=>{'use strict';
const app=document.querySelector('#app');
if(!app)return;
const $=(selector,root=document)=>root.querySelector(selector);
const csrf=()=>{try{return decodeURIComponent((document.cookie.split('; ').find(x=>x.startsWith('bp_csrf='))||'').split('=').slice(1).join('='))}catch{return ''}};
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const validColor=value=>/^#[0-9a-f]{6}$/i.test(value);
async function request(path,options={}){const method=(options.method||'GET').toUpperCase(),headers={'Content-Type':'application/json'};if(!['GET','HEAD','OPTIONS'].includes(method))headers['X-CSRF-Token']=csrf();const response=await fetch('/api'+path,{...options,headers,credentials:'same-origin'});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Branding request failed.');return data}
function currentAudience(){if($('#app .customer-shell'))return 'customer';const label=$('#app .shell .heading .eyebrow')?.textContent||'';const role=label.split('/').pop().trim().toUpperCase();if(role==='BARBER')return 'barber';if(role==='ADMIN')return 'admin';return null;}
function currentShopId(){
 return $('#book select[name="shopId"]')?.value||$('#work-shop')?.value||$('#bp-audience-shop')?.value||$('#bp-branding-shop')?.value||$('#fd-shop')?.value||'';
}
function setLogo(url,shopName){
 document.querySelectorAll('.brand,.customer-brand').forEach(node=>{
  if(url){node.replaceChildren();const img=document.createElement('img');img.src=url;img.alt=shopName+' logo';img.className='bp-shop-logo';node.append(img);node.setAttribute('aria-label',shopName)}
  else if(node.classList.contains('customer-brand')){node.textContent='✂ BarberPro';node.removeAttribute('aria-label')}
  else{node.replaceChildren(document.createTextNode('✂ BarberPro '));const span=document.createElement('span');span.textContent='AI CRM';node.append(span);node.removeAttribute('aria-label')}
 });
}
function applyTheme(branding,shopName){
 const b=branding||{},base=validColor(b.backgroundColor)?b.backgroundColor:'#101613',secondary=validColor(b.backgroundSecondary)?b.backgroundSecondary:'#233B2D',accent=validColor(b.accentColor)?b.accentColor:'#C4E3A5';
 document.documentElement.style.setProperty('--bp-brand-accent',accent);
 document.documentElement.style.setProperty('--bp-brand-primary',accent);
 const wash=Math.max(0,Math.min(95,Number(b.wash??0)))/100;
 const washRgb=currentAudience()==='customer'?'248,245,247':'247,244,238';
 const overlay='linear-gradient(rgba('+washRgb+','+wash+'),rgba('+washRgb+','+wash+'))';
 const imageMode=b.backgroundType==='IMAGE'&&typeof b.backgroundImageUrl==='string'&&b.backgroundImageUrl.length>0;
 let background;
 if(b.backgroundType==='GRADIENT')background=overlay+',linear-gradient(135deg,'+base+','+secondary+')';
 else if(imageMode)background=overlay+',url("'+b.backgroundImageUrl.replace(/["\\\\]/g,'')+'") center/cover fixed';
 else background=overlay+',linear-gradient('+base+','+base+')';
 document.body.style.setProperty('background',background,'important');
 document.querySelectorAll('.customer-shell').forEach(node=>node.style.setProperty('background',background,'important'));
 document.querySelectorAll('.customer-welcome').forEach(node=>node.style.setProperty('background',imageMode?background:'linear-gradient(115deg,'+base+','+secondary+')','important'));
 setLogo(b.logoUrl,shopName||'Shop');
}
let lastShop='',busy=false;
async function applyForShop(shopId){
 if(!shopId||busy)return;
 if(String(shopId)+':'+(currentAudience()||'shared')===lastShop)return;
 busy=true;
 try{const audience=currentAudience(),path=audience?('/shops/'+encodeURIComponent(shopId)+'/branding/audiences/'+audience):('/shops/'+encodeURIComponent(shopId)+'/branding');const data=await request(path);applyTheme(data.branding,document.querySelector('#bp-branding-shop option:checked')?.textContent||'Shop');lastShop=String(shopId)+':'+(audience||'shared')}
 catch(error){console.warn('Shop branding unavailable:',error.message)}
 finally{busy=false}
}
function addAdminEditor(){
 const shell=$('.shell',app),eyebrow=$('.heading .eyebrow',shell);
 if(!shell||!eyebrow||!eyebrow.textContent.includes('ADMIN')||$('#bp-branding-panel'))return;
 const panel=document.createElement('section');panel.className='panel bp-branding-panel';panel.id='bp-branding-panel';
 panel.innerHTML=`<h2>Shop branding</h2><p class="muted">Set the logo and dashboard appearance shared by your customers, barbers and shop admin team.</p>
 <div class="rowform"><label>Shop<select id="bp-branding-shop" required><option value="">Loading shops…</option></select></label></div>
 <div class="bp-branding-grid">
 <div><h3>Shop logo</h3><p class="muted">PNG, JPEG or WebP · max 2 MB</p><input id="bp-branding-logo" type="file" accept="image/png,image/jpeg,image/webp"><div class="bp-branding-actions"><button type="button" id="bp-logo-upload">Upload logo</button><button type="button" id="bp-logo-remove" class="bp-secondary">Remove logo</button></div></div>
 <div><h3>Dashboard background</h3><label>Background style<select id="bp-background-type"><option value="GRADIENT">Gradient</option><option value="COLOR">Solid colour</option><option value="IMAGE">Uploaded image</option></select></label>
 <label>Background colour<input id="bp-background-color" type="color" value="#101613"></label><label>Secondary colour<input id="bp-background-secondary" type="color" value="#233B2D"></label><label>Accent colour<input id="bp-accent-color" type="color" value="#C4E3A5"></label>
 <p class="muted">Image background: PNG, JPEG or WebP · max 2 MB</p><input id="bp-branding-background" type="file" accept="image/png,image/jpeg,image/webp"><div class="bp-branding-actions"><button type="button" id="bp-background-upload">Upload background</button><button type="button" id="bp-background-remove" class="bp-secondary">Remove background image</button></div></div></div>
 <div class="bp-branding-actions"><button type="button" id="bp-branding-save" class="primary">Save appearance</button><span id="bp-branding-status" role="status" class="muted"></span></div>`;
 shell.append(panel);
 const shopSelect=$('#bp-branding-shop');
 const status=$('#bp-branding-status');
 async function loadShops(){
  try{const data=await request('/admin/shops');const shops=data.shops||[];shopSelect.innerHTML=shops.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>').join('');if(!shops.length){shopSelect.innerHTML='<option value="">No shops assigned</option>';status.textContent='Your account has no active shop-admin membership.';return}await loadSettings()}
  catch(error){shopSelect.innerHTML='<option value="">Unable to load shops</option>';status.textContent=error.message}
 }
 async function loadSettings(){
  const id=shopSelect.value;if(!id)return;
  lastShop='';
  const data=await request('/shops/'+encodeURIComponent(id)+'/branding'),b=data.branding||{};
  $('#bp-background-type').value=b.backgroundType||'GRADIENT';
  $('#bp-background-color').value=validColor(b.backgroundColor)?b.backgroundColor:'#101613';
  $('#bp-background-secondary').value=validColor(b.backgroundSecondary)?b.backgroundSecondary:'#233B2D';
  $('#bp-accent-color').value=validColor(b.accentColor)?b.accentColor:'#C4E3A5';
  await applyForShop(id);status.textContent='Loaded appearance settings.';
 }
 async function fileData(input){const file=input.files?.[0];if(!file)throw new Error('Choose an image file first.');const max=input.id==='bp-branding-logo'?2*1024*1024:5*1024*1024;if(file.size>max)throw new Error('The selected image exceeds the upload limit.');return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Could not read the selected image.'));reader.readAsDataURL(file)})}
 async function upload(asset,input){const id=shopSelect.value;if(!id)throw new Error('Select a shop first.');status.textContent='Uploading '+asset+'…';const image=await fileData(input);await request('/admin/shops/'+id+'/branding/'+asset,{method:'POST',body:JSON.stringify({image})});input.value='';status.textContent=asset==='logo'?'Logo uploaded.':'Background image uploaded.';lastShop='';await loadSettings()}
 async function remove(asset){const id=shopSelect.value;if(!id)throw new Error('Select a shop first.');if(!confirm('Remove this shop '+(asset==='logo'?'logo':'background image')+'?'))return;await request('/admin/shops/'+id+'/branding/'+asset,{method:'DELETE'});status.textContent=asset==='logo'?'Logo removed.':'Background image removed.';lastShop='';await loadSettings()}
 $('#bp-logo-upload').onclick=()=>upload('logo',$('#bp-branding-logo')).catch(e=>status.textContent=e.message);
 $('#bp-background-upload').onclick=()=>upload('background',$('#bp-branding-background')).catch(e=>status.textContent=e.message);
 $('#bp-logo-remove').onclick=()=>remove('logo').catch(e=>status.textContent=e.message);
 $('#bp-background-remove').onclick=()=>remove('background').catch(e=>status.textContent=e.message);
 $('#bp-branding-save').onclick=async()=>{
  try{const id=shopSelect.value;if(!id)throw new Error('Select a shop first.');const body={backgroundType:$('#bp-background-type').value,backgroundColor:$('#bp-background-color').value,backgroundSecondary:$('#bp-background-secondary').value,accentColor:$('#bp-accent-color').value};await request('/admin/shops/'+id+'/branding',{method:'PUT',body:JSON.stringify(body)});status.textContent='Shop appearance saved.';lastShop='';await loadSettings()}
  catch(e){status.textContent=e.message}
 };
 shopSelect.onchange=()=>loadSettings().catch(e=>status.textContent=e.message);
 loadShops();
}
function refresh(){
 addAdminEditor();
 const id=currentShopId();
 if(id&&id+':'+(currentAudience()||'shared')!==lastShop)applyForShop(id);
}
const observer=new MutationObserver(refresh);observer.observe(app,{childList:true,subtree:true});
app.addEventListener('change',event=>{if(['book','work-shop','fd-shop'].includes(event.target?.id)||event.target?.name==='shopId'){lastShop='';refresh()}});
refresh();
})();