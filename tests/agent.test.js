const test=require('node:test')
const assert=require('node:assert/strict')
const launch=require('./client.cjs')

async function chat(t){
 const {url}=await launch(t)
 let cookie='',session
 async function post(action,b={}){
  const res=await fetch(url+'/api/'+action,{
    method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify(b)})
  cookie=res.headers.get('set-cookie')?.split(';')[0]||cookie
  assert.equal(res.status,200)
  if(action!=='agent')return res.json()
  const events=(await res.text()).trim().split('\n').map(line=>JSON.parse(line))
  const done=events.at(-1)
  assert.equal(done.type,'done')
  assert(!JSON.stringify(events).includes('confirmation_id'))
  session=done.session
  const message=events.filter(e=>e.type==='delta').map(e=>e.text).join('')
  const tools=events.filter(e=>e.type==='tool'&&e.status==='ok').map(e=>e.name)
  assert(!message.includes('couldn’t finish'),message)
  return {...done,message,tools}
 }
 await post('profile',{profile:{city:'Bengaluru',diet:'veg',address:'Sample street 12'}})
 return {post,say:text=>post('agent',{text,session})}
}
test('MCP conversation edits the second pick, swaps for milder food, previews and confirms',async t=>{
 const {post,say}=await chat(t)
 assert.match((await say('make it two')).message,/\?/)
 const options=await say('spicy paneer')
 assert(options.tools.includes('search_restaurants'))
 const added=await say('add the second one')
 assert(added.confirm)
 assert.equal((await post('state')).cart.items[0].id,options.items[1].id)
 await say('make it two')
 assert.equal((await post('state')).cart.items[0].qty,2)
 const swap=await say('swap the paneer for something less spicy')
 assert(swap.tools.includes('get_menu')&&swap.tools.includes('add_to_cart'),swap.message)
 const current=(await post('state')).cart.items[0]
 assert(current.spice_level<options.items[1].spice_level)
 assert.equal(current.qty,2)
 await say('no')
 await say('yes')
 assert.equal((await post('state')).orders.length,0)
 assert((await say('review my order')).confirm)
 assert((await say('yes')).tools.includes('place_order'))
 await say('yes')
 assert.equal((await post('state')).orders.length,1)
 assert.match((await say('track my order')).message,/placed/)
 assert.match((await say('cancel my order')).message,/cancelled/)
})
test('chat approval is bound to the preview and high totals require a second yes',async t=>{
 const {post,say}=await chat(t)
 await post('add_to_cart',{dish_id:'D0001',qty:10})
 await say('check out')
 await post('quantity',{dish_id:'D0001',qty:9})
 await say('yes')
 assert.equal((await post('state')).orders.length,0)
 await say('checkout')
 const second=await say('yes')
 assert(second.confirm)
 assert.equal((await post('state')).orders.length,0)
 await say('yes')
 assert.equal((await post('state')).orders.length,1)
})
