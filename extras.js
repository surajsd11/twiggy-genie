const {randomUUID,createHash}=require('node:crypto')
const {check,catalog,eligible}=require('./genie')
const digest=x=>createHash('sha256').update(x).digest('hex')

function groupService(users,api,now){
  const links=new Map()
  return (id,action,b)=>{
    const viewer=users.change(id,s=>s.profile)
    for(const [key,link] of links)if(link.until<=now())links.delete(key)
    if(action==='group/create'||action==='group/stop'){
      const restaurant=users.change(id,s=>api(s,'state',{}).cart.items[0]?.restaurant_id)
      if(action==='group/create')check(restaurant,'Add a dish before starting a group')
      for(const [key,v] of links)if(v.id===id)links.delete(key)
      if(action==='group/stop')return {closed:true}
      const token=randomUUID()
      const group={id,restaurant,until:now()+30*60000}
      users.change(id,s=>{s.group=digest(token)})
      links.set(digest(token),group)
      return {token,until:group.until}
    }
    check(typeof b.token==='string','Missing invitation')
    const link=links.get(digest(b.token))
    check(link,'This invitation has expired or was closed')
    return users.change(link.id,s=>{
      check(s.group===digest(b.token),'This bag is closed')
      const before=api(s,'state',{}).cart
      check(before.items[0]?.restaurant_id===link.restaurant&&before.items[0].open,'This bag is closed')
      const items=catalog(s.profile,{restaurant:link.restaurant}).filter(d=>eligible(d,viewer))
      let cart=before
      if(action==='group/add'){
        check(items.some(d=>d.id===b.dish_id),'Dish unavailable for this group')
        cart=api(s,'add_to_cart',{dish_id:b.dish_id,qty:1}).cart
      }else check(action==='group/view','Invalid group action')
      return {restaurant:cart.items[0].restaurant,items,total:cart.total,until:link.until,
        bag:cart.items.map(({name,qty,price})=>({name,qty,price}))}
    })
  }
}
function stream(req,res,read){
  res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no','Cache-Control':'no-store'})
  let last='',ticks=0
  function push(){
    const state=read()
    const current=JSON.stringify({cart:state.cart,orders:state.orders.slice(0,4).map(({id,status})=>({id,status}))})
    if(current!==last){res.write('data: '+current+'\n\n');last=current}
    else if(ticks%6===0)res.write(': heartbeat\n\n')
    if(++ticks>=120)res.end()
  }
  const timer=setInterval(()=>{try{push()}catch{res.end()}},2500)
  res.once('close',()=>clearInterval(timer))
  push()
}
function translate(text){
 return text.replace(/(?:₹|rs\.?\s*)?(\d+)\s*(?:rupaye|rupees|rs|रुपये)?\s*(?:ke andar|ke neeche|se kam|के अंदर)/gi,'under $1')
   .replace(/(?:bina|बिना)\s+(?:moongfali|mungfali|मूंगफली)/gi,'no peanuts')
   .replace(/(?:moongfali|mungfali|peanut[s]?)\s*(?:nahi|mat dalna)/gi,'no peanuts')
   .replace(/(?:kam teekha|kam tikha|कम तीखा)/gi,'mild')
   .replace(/(?:teekha|tikha|teekhi|तीखा)/gi,'spicy')
   .replace(/(?:shakahari|शाकाहारी)/gi,'vegetarian')
   .replace(/(?:pehla|pehla wala|पहला|dusra|doosra|दूसरा|teesra|तीसरा|chautha)\s*(?:wala\s*)?(?:add kar(?:o| do)|daal do|जोड़ो)/gi,
    x=>'add the '+(/pehla|पहला/i.test(x)?'first':/dusra|doosra|दूसरा/i.test(x)?'second':/chautha/i.test(x)?'fourth':'third')+' one')
   .replace(/^do (?:kar do|karo)$/i,'make it two')
   .replace(/^(?:cart|bag) dikhao$/i,'show my cart')
   .replace(/^order (?:kahan hai|track karo)\??$/i,'track my order')
   .replace(/^order (?:karo|kar do)$/i,'check out')
   .replace(/^(nahi|नहीं)$/i,'no').replace(/^हाँ$/,'yes')
}
module.exports={groupService,stream,translate}
