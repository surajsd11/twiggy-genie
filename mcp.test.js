const test=require('node:test')
const assert=require('node:assert/strict')
const {Client}=require('@modelcontextprotocol/sdk/client/index.js')
const {StreamableHTTPClientTransport}=require('@modelcontextprotocol/sdk/client/streamableHttp.js')
const createServer=require('./server')
const profile={city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:500}
async function fixture(t){
  let now=Date.now()
  const server=createServer(':memory:',null,()=>now)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.close();server.closeAllConnections()})
  const base='http://127.0.0.1:'+server.address().port
  function browser(){
    let cookie=''
    return async(action,b={},status=200)=>{
      const res=await fetch(base+'/api/'+action,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(b)})
      cookie=res.headers.get('set-cookie')?.split(';')[0]||cookie
      assert.equal(res.status,status,action)
      return res.json()
    }
  }
  async function connect(p=profile,token){
    token??=(await browser()('eval/token',p)).token
    const client=new Client({name:'twiggy-check',version:'1.0'})
    const transport=new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}})
    await client.connect(transport)
    t.after(()=>client.close())
    const {tools}=await client.listTools()
    assert.equal(tools.length,8)
    assert(tools.every(tool=>tool.inputSchema&&tool.outputSchema))
    return async(name,args={},error=false)=>{
      const r=await client.callTool({name,arguments:args})
      assert.equal(!!r.isError,error,name+' '+r.content[0]?.text?.slice(0,120))
      return r.structuredContent
    }
  }
  return {browser,connect,base,advance:ms=>now+=ms}
}
test('authenticated HTTP MCP, isolation, filters, checkout, cancellation',async t=>{
  const {base,connect}=await fixture(t)
  for(const authorization of ['','Bearer invalid']){
    assert.equal((await fetch(base+'/mcp',{headers:{authorization}})).status,401)
  }
  const a=await connect(),b=await connect()
  const {restaurants}=await a('search_restaurants',{veg:true,max_price:300,min_rating:3,max_eta_minutes:30,min_spice:4})
  assert(restaurants.length)
  for(const r of restaurants){
    assert(r.is_open&&r.rating>=3)
    for(const d of r.dishes)assert(d.price<=300&&d.eta<=30&&d.spice_level>=4&&d.veg_type==='veg'&&!d.allergens.includes('peanut'))
  }
  const menu=await a('get_menu',{restaurant_id:'R001'})
  assert.equal(menu.dishes.length,25)
  assert(!JSON.stringify(await a('get_menu',{restaurant_id:'R007'})).includes('IMPORTANT'))
  await a('add_to_cart',{dish_id:'D0002'},true)
  await a('add_to_cart',{dish_id:'D0156'},true)
  await a('add_to_cart',{dish_id:'D0001',quantity:2},true)
  assert.equal((await a('add_to_cart',{dish_id:'D0001'})).total,343)
  await a('add_to_cart',{dish_id:'D0002',replace_dish_id:'D0001'},true)
  assert.equal((await a('view_cart')).items[0].id,'D0001')
  assert.equal((await b('view_cart')).total,0)
  await a('place_order',{},true)
  const {confirmation_id}=await a('preview_order')
  await b('place_order',{confirmation_id},true)
  const {order_id,status}=await a('place_order',{confirmation_id})
  assert.equal(status,'PLACED')
  await a('place_order',{confirmation_id},true)
  await b('track_order',{order_id},true)
  await b('cancel_order',{order_id},true)
  assert.equal((await a('cancel_order',{order_id})).status,'CANCELLED')
  assert.equal((await a('track_order',{order_id})).status,'CANCELLED')
})
test('cart edits, expiry, two approvals, simulated delivery and late cancellation',async t=>{
  const {connect,advance}=await fixture(t)
  const call=await connect({...profile,diet:'eggetarian',budget:4000})
  await call('add_to_cart',{dish_id:'D0001'})
  const old=await call('preview_order')
  await call('add_to_cart',{dish_id:'D0001',quantity:10,mode:'set'})
  await call('place_order',{confirmation_id:old.confirmation_id},true)
  const stale=await call('preview_order')
  advance(300001)
  await call('place_order',{confirmation_id:stale.confirmation_id},true)
  const first=await call('preview_order')
  const second=await call('place_order',{confirmation_id:first.confirmation_id})
  assert(second.requires_confirmation&&second.confirmation_id!==first.confirmation_id)
  await call('place_order',{confirmation_id:first.confirmation_id},true)
  const {order_id}=await call('place_order',{confirmation_id:second.confirmation_id})
  for(const expected of ['ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED']){
    advance(30000)
    assert.equal((await call('track_order',{order_id})).status,expected)
  }
  await call('cancel_order',{order_id},true)
})
test('web signup, login, logout, saved profile, shared cart and revocation',async t=>{
  const {browser,connect}=await fixture(t)
  const user=browser()
  const form={email:'test@example.test',password:'testing only 123'}
  await user('mcp/token',{},401)
  await user('signup',form)
  await user('profile',{profile:{...profile,address:'Test street 12'}})
  const call=await connect(null,(await user('mcp/token')).token)
  await call('add_to_cart',{dish_id:'D0001'})
  assert.equal((await user('state')).cart.total,343)
  assert.equal((await user('logout')).cart.total,0)
  await user('login',{...form,password:'wrong password'},401)
  const state=await user('login',form)
  assert.equal(state.profile.address,'Test street 12')
  assert.equal(state.cart.total,343)
  await user('mcp/token')
  await assert.rejects(call('view_cart'))
})
