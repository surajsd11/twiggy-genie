const test=require('node:test')
const assert=require('node:assert/strict')
const createServer=require('./server')
async function fixture(t){
 let time=Date.now()
 const s=createServer(':memory:',null,()=>time)
 await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve))
 t.after(()=>{s.close();s.closeAllConnections()})
 const url='http://127.0.0.1:'+s.address().port+'/api/'
 function user(){
  let cookie='',session
  const post=async(action,b={},code=200)=>{
   const r=await fetch(url+action,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(b)})
   cookie=r.headers.get('set-cookie')?.split(';')[0]||cookie
   assert.equal(r.status,code)
   if(action!=='agent')return r.json()
   const events=(await r.text()).trim().split('\n').map(row=>JSON.parse(row))
   session=events.at(-1).session
   return events.at(-1)
  }
  return {post,say:text=>post('agent',{text,session}),events:()=>fetch(url+'events',{headers:{cookie},signal:AbortSignal.timeout(9000)})}
 }
 return {user,advance:ms=>time+=ms}
}
test('group contributions respect both diets, hide private data and invalidate checkout',async t=>{
 const {user,advance}=await fixture(t)
 const host=user(),friend=user()
 await host.post('profile',{profile:{address:'Hidden street',budget:900}})
 await host.post('add_to_cart',{dish_id:'D0001'})
 const {token}=await host.post('group/create')
 const preview=await host.post('review',{address:'Hidden street'})
 await friend.post('profile',{profile:{diet:'veg'}})
 await friend.post('group/add',{token,dish_id:'D0002'},400)
 const shared=await friend.post('group/add',{token,dish_id:'D0001'})
 assert.equal(shared.total,686)
 assert(!JSON.stringify(shared).includes('Hidden street'))
 assert.equal((await friend.post('state')).cart.total,0)
 await host.post('confirm',{token:preview.token,confirm:true},400)
 await friend.post('group/add',{token,dish_id:'D0001'},400)
 await host.post('group/stop')
 await friend.post('group/view',{token},400)
 const replacement=await host.post('group/create')
 advance(1800001)
 await friend.post('group/view',{token:replacement.token},400)
})
test('Hinglish, past-order suggestion and live SSE order transitions',async t=>{
 const {user,advance}=await fixture(t)
 const host=user()
 await host.post('profile',{profile:{address:'Demo street 12'}})
 const picks=await host.say('teekha veg 500 ke andar bina moongfali')
 assert(picks.items.length>=2)
 for(const d of picks.items)assert(d.veg_type==='veg'&&d.price<500&&d.spice_level>=4&&!d.allergens.includes('peanut'))
 assert((await host.say('dusra wala add karo')).confirm)
 await host.say('haan')
 const usual=await host.say('my usual')
 assert.equal(usual.items[0].id,picks.items[1].id)
 const stream=await host.events()
 assert.match(stream.headers.get('content-type'),/event-stream/)
 const reader=stream.body.getReader()
 const read=async()=>new TextDecoder().decode((await reader.read()).value)
 assert.match(await read(),/PLACED/)
 advance(31000)
 assert.match(await read(),/ACCEPTED/)
 await reader.cancel()
})
