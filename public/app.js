const $=s=>document.querySelector(s)
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const labels={nonveg:'All diets',veg:'Vegetarian',egg:'Veg + egg',jain:'Jain'}
let state,rows=[],category='',limit=12,answer,request='',review,timer,version=0
const modal=$('dialog')
function notify(message){
  clearTimeout(timer)
  $('#toast').textContent=message
  $('#toast').hidden=false
  timer=setTimeout(()=>$('#toast').hidden=true,4000)
  if(modal.open)modal.append($('#toast'))
  else document.body.append($('#toast'))
}
function panel(html){
  $('#toast').hidden=true
  $('#panel').innerHTML=html
  if(!modal.open)modal.showModal()
  modal.scrollTop=0
}
async function api(action,body={}){
  const res=await fetch('/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const data=await res.json()
  if(!res.ok)throw Error(data.error)
  return data
}
function guard(fn){
  return async event=>{try{await fn(event)}catch(e){notify(e.message)}}
}
function summary(p){
  return [labels[p.diet],...p.allergens.map(a=>'No '+a.replace('_',' ')),p.budget?'Up to ₹'+p.budget:''].filter(Boolean).join(' · ')
}
function update(next){
  state=next
  const {profile:p,cart,config}=state
  liveBag(cart)
  $('#city').textContent=p.city
  $('#accountLabel').textContent=state.email?'Account':'Sign in'
  $('#count').textContent=cart.items.reduce((n,d)=>n+d.qty,0)
  $('#filters').innerHTML=summary(p)==='All diets'?'':'<button data-action="preferences">'+summary(p)+' · Edit</button>'
  $('#categories').innerHTML=['',...config.cuisines].map(c=>`<button data-category="${c}" aria-pressed="${c===category}"><span style="background:${palette[c]||'#efedff'}">${c?food(c):icon('star')}</span>${c||'All dishes'}</button>`).join('')
}
function card(d,fromChat=false){
 const qty=fromChat?answer.qty:1
 return `<article><button class="picture" style="background:${palette[d.cuisine]}" data-action="detail" data-id="${d.id}" aria-label="View ${d.name}">
 ${food(d.cuisine,d.name)}<span class="diet ${d.veg_type}">● ${d.veg_type==='nonveg'?'Non-veg':d.veg_type}</span><span class="eta">${d.eta} min</span></button>
 <div class="info"><div class="meta"><button data-shop="${d.restaurant}">${d.restaurant}</button><strong>★ ${d.rating.toFixed(1)}</strong></div>
 <button class="name" data-action="detail" data-id="${d.id}">${d.name}</button>
 <div class="line"><b>₹${d.price}</b><button class="add" data-action="add" data-id="${d.id}" data-chat="${fromChat}">Add ${qty>1?qty:''} ＋</button></div></div></article>`
}
function render(){
 $('#title').textContent=$('#search').value?'Search results':category||'Top picks near you'
 $('#grid').innerHTML=rows.slice(0,limit).map(d=>card(d)).join('')||'<p class="empty">No open kitchens match. Try another cuisine or change your preferences.</p>'
 $('#more').hidden=rows.length<=limit
}
async function refresh(){
 const id=++version
 const data=await api('search',{q:$('#search').value.trim(),cuisine:category,sort:$('#sort').value})
 if(id!==version)return
 rows=data
 limit=12
 render()
}
function reset(){
 sessionId=null
 $('#turns').replaceChildren()
 $('#conversation').hidden=true
 answer=null
 $('#response').hidden=true
 $('#response').innerHTML=''
}
function account(signup=false){
 if(state.email){
  panel(`<h2>Your account</h2><p>${esc(state.email)}</p>
    <button class="wide primary" data-action="preferences">Edit delivery preferences</button>
    <h3>Connect an MCP assistant</h3>
    <p>Endpoint · ${esc(location.origin)}/mcp</p>
    <small>A private bearer token gives access to your cart, address and orders for 24 hours. Generating a new one revokes the previous token.</small>
    <button class="wide" data-action="issue">Generate new token</button>
    <div id="credential"></div>
    <button class="wide" data-action="logout">Sign out</button>`)
  return
 }
 panel(`<h2>${signup?'Create your account':'Sign in'}</h2>
 <p>${signup?'Keep this bag, your preferences and order history.':'Access your saved bag, orders and delivery address.'}</p>
 <form id="auth"><label>Email<input type="email" required name="email" autocomplete="email" maxlength="254"></label>
 <label>Password<input name="password" type="password" autocomplete="${signup?'new-password':'current-password'}" required minlength="10" maxlength="128" placeholder="At least 10 characters"></label>
 <button class="primary wide">${signup?'Create account':'Sign in'}</button></form>
 <button class="wide" data-action="${signup?'account':'signup'}">${signup?'Already registered? Sign in':'Create an account'}</button>`)
 $('#auth').onsubmit=guard(async e=>{
  e.preventDefault()
  const button=e.target.querySelector('button')
  button.disabled=true
  try{
   await api(signup?'signup':'login',Object.fromEntries(new FormData(e.target)))
   location.reload()
  }finally{button.disabled=false}
 })
}
modal.addEventListener('close',()=>{if(!modal.open)$('#panel').replaceChildren()})
function preferences(){
 const {profile:p,config:c}=state
 const options=(values,v)=>values.map(x=>`<option value="${x}" ${x===v?'selected':''}>${labels[x]||x}</option>`).join('')
 panel(`<h2>Your preferences</h2><form id="settings">
 <label>Delivery city<select name="city">${options(Object.keys(c.centers),p.city)}</select></label>
 <label>Default address<input name="address" maxlength="200" minlength="5" placeholder="Street, house number and area" value="${esc(p.address||'')}"></label>
 <label>Diet<select name="diet">${options(c.diets,p.diet)}</select></label>
 <label>Order budget (₹)<input name="budget" type="number" min="1" value="${p.budget||''}" placeholder="No limit"></label>
 <b>Exclude listed allergens</b><div class="checks">${c.allergens.map(a=>`<label><input type="checkbox" name="avoid" value="${a}" ${p.allergens.includes(a)?'checked':''}>${a.replace('_',' ')}</label>`).join('')}</div>
 <small>Menu labels can be incomplete. Check with the kitchen about ingredients and cross-contact.</small>
 <details><summary>Delivery coordinates</summary><p>Estimates use the city centre unless you supply your delivery point.</p><div class="line">${['Latitude','Longitude'].map((v,i)=>`<label>${v}<input name="point" required type="number" step="any" value="${p.point[i]}"></label>`).join('')}</div></details>
 ${state.cart.total?'<label><input type="checkbox" name="clear"> Clear bag when saving</label>':''}
 <button class="primary wide">Save preferences</button></form>`)
 $('#settings select').onchange=e=>{
   $('#settings [name=address]').value=''
   document.querySelectorAll('[name=point]').forEach((el,i)=>el.value=c.centers[e.target.value][i])
 }
 $('#settings').onsubmit=guard(async e=>{
   e.preventDefault()
   const f=new FormData(e.target)
   update(await api('profile',{profile:{city:f.get('city'),address:f.get('address'),diet:f.get('diet'),budget:Number(f.get('budget'))||null,allergens:f.getAll('avoid'),point:f.getAll('point').map(Number)},clear:f.has('clear')}))
   reset()
   modal.close()
   await refresh()
 })
}
const lines=(cart,edit=false)=>cart.items.map(d=>`<div class="line item"><div>${d.name}<small>${d.qty} × ₹${d.price}</small></div>${edit?`<div class="step"><button data-id="${d.id}" data-qty="${d.qty-1}" aria-label="Decrease">−</button>${d.qty}<button data-id="${d.id}" data-qty="${d.qty+1}" aria-label="Increase">+</button></div>`:''}<b>₹${d.price*d.qty}</b></div>`).join('')+`<div class="line total"><b>Total</b><b>₹${cart.total}</b></div>`
function bag(){
 const c=state.cart
 if(!c.total)return panel('<h2>Your bag is empty</h2><p>Choose a dish to get started.</p><button class="primary wide" data-action="close">Explore menu</button>')
 panel(`<h2>Your bag</h2><div class="line"><b>${c.items[0].restaurant}</b><button data-action="clear">Clear bag</button></div>${lines(c,true)}
 <p>${summary(state.profile)}</p>
 <div class="line"><button class="add" data-action="share">Start group order</button><button data-action="stop-group">Stop sharing</button></div>
 <form id="checkout"><label>Delivery address in ${state.profile.city}<input required minlength="5" maxlength="200" name="address" value="${esc(state.profile.address||state.orders.find(o=>o.city===state.profile.city)?.address||'')}" placeholder="House number, street and area"></label>
 <small>About ${c.eta} min · Based on ${state.profile.point.join(', ')}. <button type="button" data-action="preferences">Edit location</button></small>
 <button class="primary wide">Review order</button></form>`)
 $('#checkout').onsubmit=guard(async e=>{
  e.preventDefault()
  confirmPanel(await api('review',{address:new FormData(e.target).get('address')}))
 })
}
function confirmPanel(data){
 review=data
 panel(`<h2>${data.stage===2?'Confirm high-value order':'Review your order'}</h2><b>${data.items[0].restaurant}</b>${lines(data)}
 <p>${esc(data.address)}, ${data.city} · ${data.eta} min</p>
 <p>${data.double?'Orders above ₹2,000 require two confirmations. ':''}This is a simulation. No charge or real delivery.</p>
 <button class="primary wide" data-action="confirm">${data.double&&data.stage===1?'Continue to final confirmation':'Confirm order · ₹'+data.total}</button>
 <button class="wide" data-action="bag">Back to bag</button>`)
}
function orders(placed=false){
 panel(`<h2>${placed?'Demo order placed!':'Your orders'}</h2>`+(state.orders.map(o=>`<section class="order">
 <div class="line"><b>${o.items[0].restaurant}</b><strong class="status">${o.status.replaceAll('_',' ')}</strong></div>
 <small>#${o.id.slice(0,8)} · ${new Date(o.time).toLocaleString()} · Demo</small>
 ${lines(o)}<p>${esc(o.address)}, ${o.city} · ${o.eta} min estimate</p>
 ${o.can_cancel?'<button class="add" data-action="cancel" data-id="'+o.id+'">Cancel order</button>':''}</section>`).join('')||'<p>No orders yet.</p>'))
}
setInterval(guard(async()=>{
 if(!modal.open||!$('.order')||!state.orders.some(o=>!['CANCELLED','DELIVERED'].includes(o.status)))return
 const next=await api('state')
 if(!modal.open||!$('.order')||JSON.stringify(next.orders)===JSON.stringify(state.orders))return
 update(next)
 const offset=modal.scrollTop
 orders()
 modal.scrollTop=offset
}),5000)
$('#prompt').onsubmit=guard(async e=>{
 e.preventDefault()
 const text=$('#query').value
 const submit=$('#prompt button')
 if(submit.disabled)return
 $('#query').value=''
 submit.disabled=true
 $('#followup button').disabled=true
 submit.textContent='…'
 $('#prompt').setAttribute('aria-busy','true')
 let data
 try{
   data=await converse(text)
 }catch(error){
   const status=$('#turns .turn:last-child small')
   if(status)status.textContent='Unable to complete this turn.'
   throw error
 }finally{
   submit.disabled=false
   $('#followup button').disabled=false
   submit.innerHTML=icon('arrow')
   $('#prompt').removeAttribute('aria-busy')
 }
 answer=data
 request=data.request
 if(!data.items.length){
   $('#response').replaceChildren()
   return refresh()
 }
 $('#response').hidden=false
 $('#response').innerHTML=`<h2>Genie’s picks</h2>
 ${data.items.length?'<small>Adding a pick applies these preferences to your bag and menu · '+summary(data.profile)+'</small>':''}
 <div class="grid">${data.items.map(d=>card(d,true)).join('')}</div>`
 $('#conversation').scrollIntoView({behavior:'smooth',block:'nearest'})
})
$('#search').oninput=guard(refresh)
$('#sort').onchange=guard(refresh)
document.addEventListener('click',guard(async e=>{
 const b=e.target.closest('button')
 if(!b)return
 const {action,id,qty,category:c,shop,prompt,chat}=b.dataset
 if($('#prompt button').disabled&&(prompt||['reset','preferences','add','confirm','clear'].includes(action)||qty!==undefined)){
   notify('Wait for Genie to finish this turn.')
   return
 }
 if(prompt){$('#query').value=prompt;$('#prompt').requestSubmit();return}
 if(c!==undefined||shop){
  category=c||''
  $('#search').value=shop||''
  update(state)
  await refresh()
  if(shop)$('.tools').scrollIntoView()
  return
 }
 if(qty!==undefined){update(await api('quantity',{dish_id:id,qty:Number(qty)}));bag();return}
 switch(action){
  case 'share':await shareBag();break
  case 'copy-link':await navigator.clipboard.writeText($('#invite').value);notify('Link copied');break
  case 'stop-group':await api('group/stop');bag();notify('Sharing stopped');break
  case 'account':account();break
  case 'signup':account(true);break
  case 'logout':await api('logout');location.reload();break
  case 'issue':{
   const target=$('#credential')
   const {token}=await api('mcp/token')
   target.innerHTML='<label>Private token<input readonly></label>'
   target.querySelector('input').value=token
   target.querySelector('input').select()
   break
  }
  case 'cancel':
   if(window.confirm('Cancel this simulated order?')){
     await api('cancel_order',{order_id:id})
     update(await api('state'))
     orders()
   }
   break
  case 'more':limit+=12;render();break
  case 'preferences':preferences();break
  case 'close':modal.close();break
  case 'orders':update(await api('state'));orders();break
  case 'bag':update(await api('state'));bag();break
  case 'reset':reset();$('#query').value='';break
  case 'detail':{
    const d=[...rows,...answer?.items||[]].find(row=>row.id===id)
    panel(`<h2>${d.name}</h2><b>${d.restaurant} · ₹${d.price}</b><p>${d.cuisine} · ${d.veg_type} ${d.jain_friendly?'· Jain friendly':''}</p><p>Spice level ${d.spice_level}/5 · ${d.prep_minutes} min prep · ${d.eta} min delivery</p><p>Listed allergens · ${d.allergens.join(', ')||'None listed'}</p><small>Check ingredients and cross-contact with the restaurant.</small><button class="primary wide" data-action="add" data-id="${id}" data-chat="${!!b.closest('#response')}">Add to bag ${b.closest('#response')?'× '+answer.qty:''}</button>`)
    break
  }
  case 'add':{
   if(chat==='true'){
     const index=answer.items.findIndex(d=>d.id===id)
     if(index<0)throw Error('Ask for fresh recommendations.')
     modal.close()
     $('#query').value='Add option '+(index+1)
     $('#prompt').requestSubmit()
     break
   }
   update(await api('add_to_cart',{dish_id:id,qty:1}))
   modal.close()
   notify('Added to bag · ₹'+state.cart.total)
   break
  }
  case 'clear':update(await api('clear'));bag();break
  case 'confirm':{
   b.disabled=true
   const data=await api('confirm',{token:review.token,confirm:true})
   if(data.stage)confirmPanel(data)
   else {update(data);orders(true)}
   break
  }
 }
}))
guard(async()=>{update(await api('state'));startExtras();await refresh()})()
