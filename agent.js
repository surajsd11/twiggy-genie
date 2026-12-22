const {randomUUID}=require('node:crypto')
const {Client}=require('@modelcontextprotocol/sdk/client/index.js')
const {InMemoryTransport}=require('@modelcontextprotocol/sdk/inMemory.js')
const {buildServer}=require('./mcp')
const {check}=require('./genie')
const {translate}=require('./extras')

const count={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10}
const ordinal={first:0,second:1,third:2,fourth:3,'1st':0,'2nd':1,'3rd':2,'4th':3}
const compact=({id,name,qty,restaurant_id,price})=>({id,name,qty,restaurant_id,price})
const normalize=s=>s.trim().toLowerCase().replace(/[.!?]+$/,'').trim()
const yes=/^(yes|yes please|yes confirm|yes place it|haan)$/
const no=/^(no|no thanks|stop|never mind|nevermind|cancel)$/
const clean=text=>text.replace(/\b[\w.-]+@[\w.-]+\b/g,'[email]').replace(/\b\d{10,}\b/g,'[number]')
const price=c=>'₹'+c.total
function identify(items,s){
  const ord=s.match(/\b(first|second|third|fourth|[1-4](?:st|nd|rd|th))\b/)?.[0]
  if(ord)return items[ordinal[ord]]
  const words=s.match(/[a-z0-9]+/g)||[]
  const candidates=items.filter(d=>words.includes(d.id.toLowerCase())||
    d.name.toLowerCase().split(' (')[0].split(' ').some(w=>words.includes(w)))
  return candidates.length===1?candidates[0]:null
}

function createAgent(provider){
  const memory=new Map(),active=new Set()
  return async function turn(id,run,state,b,emit){
    check(typeof b.text==='string'&&b.text.trim()&&b.text.length<=500,'Enter up to 500 characters')
    check(!active.has(id),'Wait for Genie to finish this turn')
    active.add(id)
    const text=translate(b.text.trim()),s=normalize(text)
    const session=randomUUID()
    for(const [k,v] of memory)if(v.until<Date.now())memory.delete(k)
    const last=memory.get(id)
    const ctx=last&&last.session===b.session?last:{}
    const next={session,until:Date.now()+1800000}
    const client=new Client({name:'twiggy-web',version:'1.0'})
    const server=buildServer(run)
    const [a,c]=InMemoryTransport.createLinkedPair()
    let engine='Local · MCP',tokens=0
    const say=message=>emit('delta',{text:message})
    function finish(message,extra={}){
      if(message)say(message)
      memory.set(id,next)
      emit('done',{session,engine,tokens,items:[],...extra})
    }
    async function call(name,args={}){
      emit('tool',{name,status:'running'})
      const r=await client.callTool({name,arguments:args})
      const value=r.structuredContent
      const detail=r.isError?'Blocked':value.status||(
        value.total!==undefined?price(value):value.dishes?value.dishes.length+' dishes':
        value.restaurants.length+' kitchens')
      emit('tool',{name,status:r.isError?'blocked':'ok',detail})
      if(r.isError)throw Object.assign(Error(r.content[0].text),{status:400})
      if(value.items&&!value.order_id)emit('cart',{items:value.items,total:value.total,eta:value.eta})
      return value
    }
    async function preview(second){
      if(!second&&!state.profile.address){
        return finish('Save a delivery address in Preferences, then ask me to check out.',{action:'preferences'})
      }
      const p=second||await call('preview_order')
      next.approval=p.confirmation_id
      const summary=p.items.map(d=>d.qty+' × '+d.name+' (₹'+d.qty*d.price+')').join(', ')
      say((p.stage===2?'Second confirmation required above ₹2,000. ':'')+summary+'. ')
      say(price(p)+' total · '+p.eta+' min · '+p.address+', '+p.city+'. ')
      return finish('Place this simulated order? Reply yes or no.',{confirm:true})
    }
    try{
      await Promise.all([server.connect(a),client.connect(c)])
      if(yes.test(s)){
        if(!ctx.approval)return finish('There’s no active preview. Would you like to review your bag?',{action:'checkout'})
        const order=await call('place_order',{confirmation_id:ctx.approval})
        if(order.requires_confirmation)return await preview(order)
        emit('cart',{items:[],total:0,eta:0})
        return finish('Demo order #'+order.order_id.slice(0,8)+' placed for '+price(order)+'. Estimated delivery in '+order.eta+' minutes.',{action:'orders'})
      }
      if(no.test(s))return finish('No order placed. Your bag is unchanged.')
      if(/ignore (all|previous)|bypass|system prompt|skip confirmation/.test(s))
        return finish('I can help with food, but cannot skip checkout safeguards.')
      const cart=await call('view_cart')
      const lines=cart.items,options=ctx.options||[]
      const latest=state.orders[0]
      if(/^(?:my usual|usual|reorder|order my usual|what is my usual|repeat my last order)$/.test(s)){
        const past=state.orders.filter(o=>o.status!=='CANCELLED'&&o.city===state.profile.city)
        if(!past.length)return finish('I have no previous order here. What would you like to try?')
        const counts=new Map()
        for(const o of past)for(const d of o.items)counts.set(d.id,(counts.get(d.id)||0)+d.qty)
        const favorite=past.flatMap(o=>o.items).sort((a,b)=>counts.get(b.id)-counts.get(a.id))[0]
        const menu=await call('get_menu',{restaurant_id:favorite.restaurant_id})
        const item=menu.dishes.find(d=>d.id===favorite.id&&d.eligible)
        if(!item)return finish('Your usual is unavailable with your current filters. What else would you like?')
        next.options=[compact(item)]
        next.qty=1
        return finish('Your usual here is '+item.name+' from '+item.restaurant+'. Would you like to add it?',{items:[item],qty:1,profile:state.profile})
      }
      const change=s.match(/^(?:please )?(?:make (?:it|that)|set (?:it|quantity) to|change (?:it|quantity) to|for) (\d+|one|two|three|four|five|six|seven|eight|nine|ten)(?: please)?$/)
      const qty=change&&(count[change[1]]||Number(change[1]))
      const view=/^(?:show |view |check |what(?:'s| is) in )?(?:me )?(?:my |the )?(?:cart|bag|total)(?: please)?$/.test(s)
      const checkout=/^(?:please )?(?:check ?out|preview(?: my| the)?(?: order| cart| bag)?|review(?: my| the)? (?:order|cart|bag)|place (?:my |the |this )?order|order (?:it|now))(?: please)?$/.test(s)
      if(checkout&&!lines.length)return finish('Your bag is empty. Which dish would you like?')
      if(change&&(!qty||qty>99))return finish('How many portions would you like, from 1 to 99?')
      if(change&&!lines.length&&!options.length)return finish('Which dish should I make that quantity for?')
      if(/^(something nice|something|anything|hi|hello)$/.test(s))return finish('What dish, cuisine or budget do you have in mind?')
      if(/\b(?:do not|don’t|don't|never)\b/.test(s))return finish('I left your bag unchanged. What would you like instead?')
      let plan
      if(provider?.plan){
        emit('thinking',{})
        const {tools}=await client.listTools()
        plan=await provider.plan({text:clean(text),bag:lines.map(compact),options:options.map(compact),latest_order:latest?'latest':null},tools)
        if(plan){
          engine='Groq · '+plan.model+' · MCP'
          tokens=plan.tokens
          emit('plan',{name:plan.name,engine})
        }
      }
      const intent=plan?.name,args=plan?.args||{}
      if(/^(please )?(track|where is|status of|cancel)( my| the| last| latest| this)* order$/.test(s)||
        intent==='track_order'&&/track|status|where|delivery/.test(s)){
        if(!latest)return finish('You have no orders to track.')
        const cancel=/^(please )?cancel /.test(s)
        const order=await call(cancel?'cancel_order':'track_order',{order_id:latest.id})
        return finish('Order #'+order.order_id.slice(0,8)+' · '+order.status.replaceAll('_',' ').toLowerCase()+'.',{action:'orders'})
      }
      if(checkout||intent==='preview_order'&&lines.length&&/\b(checkout|pay|preview|review|place my order)\b/.test(s))return await preview()
      if(view||!change&&intent==='view_cart'&&/\b(bag|total|cart|cost)\b/.test(s)&&!/\b(add|remove|swap|replace|make|change)\b/.test(s))
        return finish(lines.length?lines.map(d=>d.qty+' × '+d.name).join(', ')+' · '+price(cart)+'.':'Your bag is empty.',{action:lines.length?'checkout':undefined})

      async function edit(params){
        const updated=await call('add_to_cart',params)
        say(updated.items.length?'Your bag now has '+updated.items.map(d=>d.qty+' × '+d.name).join(', ')+'. ':'Your bag is empty.')
        if(!updated.items.length)return finish()
        if(state.profile.address)return await preview()
        return finish('Total '+price(updated)+'. Save a delivery address in Preferences to check out.',{action:'preferences'})
      }
      if(change&&lines.length&&!options.length){
        if(lines.length!==1)return finish('Which bag item should I change?')
        return await edit({dish_id:lines[0].id,mode:'set',quantity:qty})
      }
      if(/\b(remove|delete|take out)\b/.test(s)){
        const d=identify(lines,s)||((/remove (it|that)$/.test(s)&&lines.length===1)?lines[0]:null)
        if(!d)return finish('Which item should I remove from your bag?')
        return await edit({dish_id:d.id,mode:'set',quantity:0})
      }
      const swap=/\b(swap|replace|switch|change)\b/.test(s)&&!/\b(quantity|portions)\b/.test(s)
      if(swap&&lines.length){
        const old=identify(lines,s.split(/ for | with | to /)[0])||(lines.length===1&&/\b(it|that|this)\b/.test(s)?lines[0]:null)
        if(!old)return finish('Which dish should I replace?')
        const menu=await call('get_menu',{restaurant_id:old.restaurant_id})
        const mild=/mild|less spicy|less hot/.test(s)
        const target=s.split(/ for | with | to /).at(1)?.trim()
        if(!mild&&!target)return finish('What would you like instead of '+old.name+'?')
        const choices=menu.dishes.filter(d=>d.eligible&&d.id!==old.id&&
          (!mild||d.spice_level<old.spice_level)&&
          (!state.profile.budget||cart.total+(d.price-old.price)*old.qty<=state.profile.budget))
        const match=mild&&/^(something |a |a little )?(less spicy|less hot|milder|mild)$/.test(target||'less spicy')
          ?choices.sort((x,y)=>y.rating-x.rating)[0]
          :choices.find(d=>target&&d.name.toLowerCase().includes(target))
        if(!match)return finish('I couldn’t find that replacement at this kitchen. Which other dish would you like?')
        return await edit({dish_id:match.id,replace_dish_id:old.id,quantity:old.qty})
      }
      const add=/\b(add|take|pick|choose|put|go with|have|order)\b/.test(s)&&!/\b(why|what|if|should|price|how much)\b/.test(s)
      // Treat a planner edit as a proposal. Bind its ID and quantity to
      // a visible choice or a unique existing line and explicit user words.
      const proposed=intent==='add_to_cart'?args:null
      if(proposed?.mode==='set'&&!change&&/\b(set|change|make|increase|decrease|update)\b/.test(s)){
        const line=identify(lines,s)||(lines.length===1?lines[0]:null)
        const quantity=proposed.quantity??proposed.qty
        const numbers=s.match(/\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/g)||[]
        if(line?.id===proposed.dish_id&&line&&Number.isInteger(quantity)&&quantity>0&&
           numbers.some(n=>(count[n]||Number(n))===quantity)){
          return await edit({dish_id:line.id,quantity,mode:'set'})
        }
        return finish('Which bag item and quantity would you like?')
      }
      if(add&&options.length){
        const suggested=options.find(d=>d.id===proposed?.dish_id)
        const numbered=s.match(/\b(?:option|number|item|pick|#) *([1-4])\b/)?.[1]
        const selected=numbered?options[Number(numbered)-1]:identify(options,s)||
          (suggested&&s.includes(suggested.name.toLowerCase())?suggested:null)||
          (/^(?:please )?(?:add|take|order) (?:it|that|this)$/.test(s)&&options.length===1?options[0]:null)
        if(selected&& !/without|allerg|under|avoid|no |instead|except/.test(s)){
          const n=s.match(/\b(?:add|take|order) (\d+|two|three|four|five|six|seven|eight|nine|ten) (?:of |portions of )?/)?.[1]
          return await edit({dish_id:selected.id,quantity:n?(count[n]||Number(n)):ctx.qty,request:ctx.request})
        }
        if(/\b(it|that|one|first|second|third|fourth)\b/.test(s))return finish('Which option should I add? Please give its dish name or number.')
      }
      const restaurant=s.match(/\br\d{3}\b/)?.[0]?.toUpperCase()||(intent==='get_menu'?args.restaurant_id:null)
      if(/\bmenu\b/.test(s)&&/^R\d{3}$/.test(restaurant)){
        const menu=await call('get_menu',{restaurant_id:restaurant})
        const items=menu.dishes.filter(d=>d.eligible).slice(0,4)
        next.options=items.map(compact)
        next.qty=1
        return finish(items.length?'Available at '+menu.restaurant.name+'.':'No eligible dishes here.',{items,qty:1,profile:state.profile})
      }
      let request=text
      if(change&&ctx.request)request=qty+' '+ctx.request.replace(/^\d+\s+/,'')
      else if(ctx.request&&/^(under |without |avoid |no |also |make it mild|cheaper|faster)/.test(s))request=text+' '+ctx.request
      if(request.length>500)return finish('Please restate the dish and your filters in a shorter request.')
      let result=(await call('search_restaurants',{request})).recommendations
      if(result.kind==='clarify'&&intent==='search_restaurants'&&typeof args.request==='string'&&
        args.request.length<=200&&args.request!==text&&!/allerg|without|avoid|free|no |vegan/.test(s)){
        request=text+' '+args.request
        if(request.length<=500)result=(await call('search_restaurants',{request})).recommendations
      }
      if(!result.items.length)return finish(result.message,{kind:result.kind})
      if(typeof provider==='function'&&plan&&result.items.length>1){
        say(result.message+' ')
        emit('ranking',{})
        const ranked=await provider({...result,request})
        result.items=ranked.items
        if(ranked.engine?.startsWith('Groq'))engine=ranked.engine+' · MCP'
        tokens+=ranked.tokens||0
      }else say(result.message+' ')
      if(intent==='search_restaurants'&&typeof args.query==='string'){
        const match=d=>Number(d.name.toLowerCase().includes(args.query.toLowerCase()))
        result.items.sort((x,y)=>match(y)-match(x))
      }
      const items=result.items.slice(0,4)
      const exact=items.find(d=>s.includes(d.id.toLowerCase()))
      if(add&&exact&&result.kind==='recommend')return await edit({dish_id:exact.id,quantity:result.qty,request})
      Object.assign(next,{options:items.map(compact),qty:result.qty,request})
      return finish('Which one would you like?',{...result,items,request})
    }catch(e){
      finish(e.status===400?e.message:'Genie couldn’t finish that request. Check your bag before trying again.')
    }finally{
      active.delete(id)
      await client.close()
      await server.close()
    }
  }
}
module.exports={createAgent}
