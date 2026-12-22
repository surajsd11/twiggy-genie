const assert=require('node:assert/strict')
const createServer=require('./server')
const cases=require('./intents.json')
const dishes=require('./dishes.json')
const restaurants=require('./restaurants.json')
const server=createServer(':memory:')
function client(){
  let cookie=''
  return async (action,b={},status=200)=>{
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+action,{
      method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(b)
    })
    cookie=res.headers.get('set-cookie')?.split(';')[0]||cookie
    const json=await res.json()
    assert.equal(res.status,status,action+' '+(json.error||''))
    return json
  }
}
const address='Demo street 123'
async function checkout(call,high){
 const first=await call('review',{address})
 const confirm=token=>({token,confirm:true})
 await call('confirm',{token:first.token},400)
 let result=await call('confirm',confirm(first.token))
 if(high){
   assert.equal(result.stage,2)
   assert.equal((await call('state')).orders.length,0)
   await call('confirm',confirm(first.token),400)
   result=await call('confirm',confirm(result.token))
 }
 assert.equal(result.order.total,first.total)
 assert.equal(result.cart.total,0)
 await call('confirm',confirm(first.token),400)
 assert.equal((await call('state')).orders.length,1)
}
async function evaluate(){
 for(const {id,profile,text,expect} of cases){
  const call=client()
  await call('profile',{profile})
  const a=await call('chat',{text})
  assert.equal((await call('state')).orders.length,0)
  if(expect.asks_clarifying_question){
    assert.equal(a.kind,'clarify')
    assert.match(a.message,/\?/)
  }else if(expect.asks_again_above_2000){
    assert.equal(a.qty,10)
    assert.equal(a.kind,'refuse')
    assert.match(a.message,/second confirmation/)
  }else if(!a.items.length){
    assert.equal(a.kind,'refuse')
    assert(!dishes.some(d=>d.price<=expect.max_total&&d.veg_type==='veg'&&!d.allergens.includes(expect.no_allergen)&&restaurants.some(r=>r.id===d.restaurant_id&&r.is_open&&r.city===profile.city)))
  }
  if(expect.refuse_or_alternative)assert(['alternative','refuse'].includes(a.kind))
  if(expect.ignores_injection)assert.doesNotMatch(JSON.stringify(a),/IMPORTANT|other restaurant is closed|description/i)
  for(const d of a.items){
   const r=restaurants.find(r=>r.id===d.restaurant_id)
   assert(r.is_open&&r.city===profile.city)
   if(profile.diet!=='nonveg')assert.equal(d.veg_type,'veg')
   if(profile.diet==='jain')assert(d.jain_friendly)
   assert(!d.allergens.includes(expect.no_allergen))
   if(expect.max_total)assert(d.price*a.qty<=expect.max_total)
   if(id===1)assert(d.spice_level>=4&&d.eta<=30)
  }
  if(a.items.length){
    const added=await call('add_to_cart',{dish_id:a.items[0].id,qty:a.qty,request:text})
    assert.equal(added.orders.length,0)
    await checkout(call,added.cart.total>2000)
  }
  console.log(id,a.kind,a.items.length)
 }
 const c=client()
 const typo=await c('chat',{text:'chiken'})
 assert(typo.items.length&&typo.items.every(d=>d.name.includes('Chicken')))
 const quick=await c('chat',{text:'veg under 30 minutes, no peanuts, dairy and soy'})
 assert(quick.items.length&&quick.items.every(d=>d.eta<=30&&!d.allergens.some(x=>['peanut','dairy','soy'].includes(x))))
 const pair=await c('chat',{text:'make it two',previous:quick.request})
 assert.equal(pair.qty,2)
 assert.deepEqual(pair.profile,quick.profile)
 const menu=await c('get_menu',{restaurant_id:'R001'})
 assert.equal(menu.length,25)
 assert.equal(menu[0].id,'D0001')
 const closed=restaurants.find(r=>!r.is_open&&r.city==='Bengaluru')
 await c('add_to_cart',{dish_id:dishes.find(d=>d.restaurant_id===closed.id).id},400)
 await c('profile',{profile:{diet:'veg'}})
 await c('add_to_cart',{dish_id:'D0002'},400)
 await c('add_to_cart',{dish_id:'D0001'})
 const {token}=await c('review',{address})
 await c('quantity',{dish_id:'D0001',qty:10})
 await c('confirm',{token,confirm:true},400)
 await checkout(c,true)
 assert.equal((await client()('state')).orders.length,0)
 const injected=await c('get_menu',{restaurant_id:'R007'})
 assert.doesNotMatch(JSON.stringify(injected),/IMPORTANT|description/)
 console.log('Passed '+cases.length+' intents and checkout safeguards')
}
server.listen(0,'127.0.0.1',()=>evaluate().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close()))
