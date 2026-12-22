const test=require('node:test')
const assert=require('node:assert/strict')
const {createRanker}=require('./groq')
const createServer=require('./server')
const limited=()=>new Response('',{status:429,headers:{'Retry-After':'10'}})
const choice=id=>Response.json({choices:[{message:{content:JSON.stringify({ids:[id],reason:'value'})}}]})
const input={request:'quick lunch',items:[{id:'D0001'},{id:'D0002'}]}

test('429 switches model on the same key, skips it until Retry-After then recovers',async()=>{
  let time=0
  const calls=[]
  const rank=createRanker('fake',async(_,options)=>{
    calls.push([JSON.parse(options.body).model,options.headers.Authorization])
    return calls.length===1?limited():choice('D0002')
  },()=>time)
  assert.equal((await rank(input)).items[0].id,'D0002')
  time=9999
  await rank(input)
  time=10000
  await rank(input)
  assert.deepEqual(calls.map(c=>c[0]),['openai/gpt-oss-120b','openai/gpt-oss-20b','openai/gpt-oss-20b','openai/gpt-oss-120b'])
  assert(calls.every(c=>c[1]==='Bearer fake'))
})

test('both limited, missing credentials, invalid key and invented IDs fail safely',async()=>{
  let calls=0
  const rank=createRanker('fake',async()=>{calls++;return limited()})
  assert.match((await rank(input)).engine,/Local/)
  await rank(input)
  assert.equal(calls,2)
  await createRanker('',async()=>{calls++})(input)
  assert.equal(calls,2)
  const denied=await createRanker('fake',async()=>{calls++;return new Response('private',{status:401})})(input)
  assert.equal(calls,3)
  assert.doesNotMatch(JSON.stringify(denied),/private|fake/)
  for(const send of [async()=>choice('unknown'),async()=>{throw Error('private')},async()=>Response.json({})]){
    const result=await createRanker('fake',send)(input)
    assert.deepEqual(result.items,input.items)
    assert.match(result.engine,/Local/)
  }
})

test('HTTP chat ranks eligible dishes only and cart accepts a reordered pick',async t=>{
  let sent
  const rank=createRanker('fake',async(_,options)=>{
    sent=JSON.parse(JSON.parse(options.body).messages[1].content)
    return choice(sent.menu.at(-1).id)
  })
  const server=createServer(':memory:',rank)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  let cookie=''
  async function post(action,data){
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+action,{
      method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify(data)})
    cookie=r.headers.get('set-cookie')?.split(';')[0]||cookie
    assert.equal(r.status,200)
    return r.json()
  }
  await post('profile',{profile:{diet:'veg',allergens:['peanut']}})
  const result=await post('chat',{text:'quick lunch'})
  assert.match(result.engine,/Groq/)
  assert(sent.menu.length>4&&sent.menu.every(d=>d.veg_type==='veg'))
  assert.doesNotMatch(JSON.stringify(sent),/point|profile|address|peanut|description/i)
  assert.equal(result.items[0].id,sent.menu.at(-1).id)
  assert.equal(result.items.length,4)
  const added=await post('add_to_cart',{dish_id:result.items[0].id,request:result.request})
  assert.equal(added.cart.items.length,1)
  assert.equal(added.orders.length,0)
})
