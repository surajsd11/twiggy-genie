const http=require('node:http')
const fs=require('node:fs')
const {randomUUID}=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const {restaurants,dishes,config,check,profile,catalog,detail,eligible,ask,byId}=require('./genie')
const menu=new Map(dishes.map(d=>[d.id,d]))
const files={'/':'index.html','/app.js':'app.js','/style.css':'style.css','/art.js':'art.js','/chat.js':'chat.js','/extras.js':'extras.js'}
const {runtimeRanker}=require('./groq')
const {handleMcp,filters,search}=require('./mcp')
const {z}=require('zod')
const {groupService,stream}=require('./extras')
const stages=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED']
files['/results.html']='results.html'
files['/results.js']='results.js'
function createServer(path=__dirname+'/twiggy.db',rank=null,now=Date.now){
  const db=new DatabaseSync(path)
  db.exec('CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, data TEXT NOT NULL)')
  const users=require('./accounts')(db)
  const agent=require('./agent').createAgent(rank)
  const groups=groupService(users,api,now)
  function track(o){
    const index=Math.min(4,Math.max(0,Math.floor((now()-o.time)/30000)))
    const status=o.cancelled?'CANCELLED':stages[index]
    return {...o,status,can_cancel:!o.cancelled&&index<2}
  }
  function cart(s){
    const items=Object.entries(s.lines).map(([id,qty])=>{
      const d=menu.get(id)
      check(d&&Number.isInteger(qty)&&qty>0&&qty<=99,'Select 1 to 99 portions of a valid dish')
      const r=byId.get(d.restaurant_id)
      check(r.is_open,'This restaurant is closed')
      check(r.city===s.profile.city&&eligible(d,s.profile),'Dish conflicts with your city, diet or allergens')
      return {...detail(d,s.profile),qty}
    })
    check(new Set(items.map(d=>d.restaurant_id)).size<=1,'One kitchen per order. Clear your bag before switching restaurants.')
    const total=items.reduce((sum,d)=>sum+d.price*d.qty,0)
    check(!s.profile.budget||total<=s.profile.budget,'This would exceed your ₹'+s.profile.budget+' budget.')
    return {items,total,eta:Math.max(0,...items.map(d=>d.eta)),double:total>2000}
  }
  function api(s,action,b,email){
    const state=()=>({email,profile:s.profile,cart:cart(s),orders:s.orders.map(track),config})
    switch(action){
      case 'state':return state()
      case 'search_restaurants':{
        const input=z.strictObject(filters).safeParse(b)
        check(input.success,'Invalid search filters')
        return search(s.profile,input.data)
      }
      case 'track_order':
      case 'cancel_order':{
        const order=s.orders.find(o=>o.id===b.order_id)
        check(order,'Order not found')
        if(action==='cancel_order'){
          check(track(order).can_cancel,'Order cannot be cancelled now')
          order.cancelled=true
        }
        return track(order)
      }
      case 'restaurants':return restaurants.filter(r=>r.city===s.profile.city)
      case 'get_menu':
        check(byId.has(b.restaurant_id),'Unknown restaurant')
        return dishes.filter(d=>d.restaurant_id===b.restaurant_id).map(d=>detail(d,s.profile))
      case 'search':return catalog(s.profile,{q:String(b.q||''),restaurant:b.restaurant,cuisine:b.cuisine,sort:b.sort})
      case 'chat':{
        let text=b.text
        if(typeof text==='string'&&typeof b.previous==='string'&&b.previous.trim()){
          const change=text.trim().match(/^(?:make (?:it|that)|for)\s+(one|two|three|four|\d+)[.!]?$/i)
          if(change){
            const n=({one:1,two:2,three:3,four:4})[change[1].toLowerCase()]??Number(change[1])
            text=n+' '+b.previous.replace(/^\d+\s+/,'')
          }else if(/^(?:under|within|without|no |avoid |also |make it (?:mild|spicy)|cheaper|faster)/i.test(text.trim())){
            text=text+' '+b.previous
          }
        }
        return {...ask(text,s.profile,20),request:text}
      }
      case 'profile':
        s.profile=profile(b.profile)
        if(b.clear===true){s.lines={};s.group=null}
        break
      case 'clear':s.lines={};s.group=null;break
      case 'add_to_cart':
      case 'quantity':{
        check(menu.has(b.dish_id)&&Number.isInteger(b.qty??1),'Invalid dish or quantity')
        if(action==='quantity'){
          check(Object.hasOwn(s.lines,b.dish_id)&&Number.isInteger(b.qty),'Select an item in your bag')
          if(b.qty===0)delete s.lines[b.dish_id]
          else s.lines[b.dish_id]=b.qty
        }else{
          check((b.qty??1)>0,'Enter a positive quantity')
          s.lines[b.dish_id]=(s.lines[b.dish_id]||0)+(b.qty??1)
          if(b.request){
            const a=ask(b.request,s.profile,20)
            check(a.items.some(d=>d.id===b.dish_id),'Refresh your recommendations')
            s.profile=a.profile
          }
        }
        break
      }
      case 'review':{
        const summary=cart(s)
        check(summary.items.length,'Your bag is empty')
        check(typeof b.address==='string'&&b.address.trim().length>=5&&b.address.length<=200,'Enter a delivery address')
        s.pending={token:randomUUID(),address:b.address.trim(),expires:now()+300000,stage:1}
        return {...summary,...s.pending,city:s.profile.city}
      }
      case 'confirm':{
        const p=s.pending
        check(p&&p.token===b.token&&p.expires>now()&&b.confirm===true,'Review your bag again to confirm')
        const summary=cart(s)
        if(summary.double&&p.stage===1){
          p.stage=2
          p.token=randomUUID()
          return {...summary,...p,city:s.profile.city}
        }
        const order={...summary,id:randomUUID(),time:now(),address:p.address,city:s.profile.city}
        s.orders.unshift(order)
        s.group=null
        s.lines={}
        s.pending=null
        return {...state(),order:track(order)}
      }
      default:check(false,'Unknown action')
    }
    s.pending=null
    return state()
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
    try{
      const origin=process.env.PUBLIC_ORIGIN||process.env.RENDER_EXTERNAL_URL
      const remote=origin&&new URL(origin).host===req.headers.host
      check(remote||/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host),'Invalid host')
      const url=new URL(req.url,'http://localhost')
      if(req.method==='GET'&&['/evaluation.json','/evaluation-live.json'].includes(url.pathname)){
        res.setHeader('Content-Type','application/json')
        return res.end(fs.readFileSync(__dirname+url.pathname))
      }
      if(req.method==='GET'&&Object.hasOwn(files,url.pathname)){
        const file=files[url.pathname]
        res.setHeader('Content-Type',({'html':'text/html','css':'text/css','js':'text/javascript'})[file.split('.')[1]]+'; charset=utf-8')
        return res.end(fs.readFileSync(__dirname+'/public/'+file))
      }
      const mcp=url.pathname==='/mcp'
      if(!mcp&&!url.pathname.startsWith('/api/')){res.writeHead(404);return res.end()}
      res.setHeader('Content-Type','application/json')
      check(!req.headers.origin||req.headers.origin===(remote?origin:'http://'+req.headers.host),'Invalid origin')
      const owner=mcp?users.bearer(req):null
      if(req.method==='GET'&&url.pathname==='/api/events'){
        const current=users.current(req)
        return stream(req,res,()=>{
          check(users.current(req)===current,'Session ended')
          return users.change(current,s=>api(s,'state',{}))
        })
      }
      if(mcp&&req.method!=='POST'){res.writeHead(405,{Allow:'POST'});return res.end()}
      check(req.method==='POST'&&req.headers['content-type']?.split(';')[0]==='application/json','POST JSON required')
      let raw=''
      req.setEncoding('utf8')
      for await(const chunk of req){raw+=chunk;check(raw.length<=8192,'Request too large')}
      const b=JSON.parse(raw||'{}')
      check(b&&typeof b==='object'&&b.profile!==null,'Invalid input')
      if(mcp){
        const run=fn=>users.change(owner,s=>fn(s,(action,args)=>api(s,action,args)))
        return await handleMcp(req,res,run,b)
      }
      let action=url.pathname.slice(5)
      if(action==='eval/token'){
        check(b.city&&b.diet&&Array.isArray(b.allergens),'Provide city, diet and allergens')
        return res.end(JSON.stringify({token:users.evaluation({...b,address:b.address||'Demo address, '+b.city})}))
      }
      const id=await users.browser(req,res,remote&&origin.startsWith('https:'))(action,b)
      if(action.startsWith('group/'))return res.end(JSON.stringify(groups(id,action,b)))
      if(action==='agent'){
        const state=users.change(id,(s,email)=>api(s,'state',{},email))
        const run=fn=>users.change(id,s=>fn(s,(name,args)=>api(s,name,args)))
        res.setHeader('Content-Type','application/x-ndjson; charset=utf-8')
        res.setHeader('X-Accel-Buffering','no')
        const emit=(type,data)=>res.write(JSON.stringify({type,...data})+'\n')
        try{await agent(id,run,state,b,emit)}
        catch(e){emit('error',{message:e.status?e.message:'Could not complete chat turn'})}
        return res.end()
      }
      if(action==='mcp/token')return res.end(JSON.stringify({token:users.connect(id)}))
      if(['signup','login','logout'].includes(action))action='state'
      let response=users.change(id,(s,email)=>api(s,action,b,email))
      if(action==='chat'){
        if(rank&&response.items.length)response=await rank(response)
        response.items=response.items.slice(0,4)
        response.engine??='Local'
      }
      res.end(JSON.stringify(response))
    }catch(e){
      res.statusCode=e.status||(e instanceof SyntaxError?400:500)
      if(res.statusCode===401&&req.url==='/mcp')res.setHeader('WWW-Authenticate','Bearer')
      if(res.statusCode===500)console.error(e.name,e.code)
      res.end(JSON.stringify({error:e.status?e.message:'Request failed'}))
    }
  })
  server.on('close',()=>db.close())
  return server
}
if(require.main===module){
  const port=Number(process.env.PORT||4173)
  createServer(process.env.DB_PATH||undefined,runtimeRanker()).listen(port,process.env.HOST||'127.0.0.1',()=>console.log('Twiggy Genie listening on port '+port))
}
module.exports=createServer
