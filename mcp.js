const {McpServer}=require('@modelcontextprotocol/sdk/server/mcp.js')
const {StreamableHTTPServerTransport}=require('@modelcontextprotocol/sdk/server/streamableHttp.js')
const {z}=require('zod')
const {catalog,byId,check,eligible,config}=require('./genie')

const id=z.string().min(1),num=z.number(),str=z.string(),bool=z.boolean()
const dish=z.object({
  id,restaurant_id:id,name:str,price:num,rating:num,prep_minutes:num,eta:num,
  veg_type:str,jain_friendly:bool,allergens:z.array(str),spice_level:num,
  restaurant:str,cuisine:str,open:bool
})
const restaurant=z.object({id,name:str,city:str,cuisine:str,rating:num,is_open:bool,
  open_hours:str,lat:num,lng:num,price_band:num})
const cart={items:z.array(dish.extend({qty:num})),total:num,eta:num,double:bool}
const preview={...cart,confirmation_id:id,expires_at:str,stage:num,address:str,city:str,requires_confirmation:bool}
const order={...cart,order_id:id,status:z.enum(['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED']),
  city:str,address:str,placed_at:str,can_cancel:bool}
// Keep the top-level schema an object for clients that reject unions.
const checkout={...cart,city:str,address:str,requires_confirmation:bool,
  confirmation_id:id.optional(),expires_at:str.optional(),stage:num.optional(),
  order_id:id.optional(),status:order.status.optional(),placed_at:str.optional(),can_cancel:bool.optional()}
const filters={
  query:str.optional(),cuisine:str.optional(),city:str.optional(),veg:bool.optional(),
  diet:z.enum(['veg','nonveg','jain','eggetarian','egg']).optional(),
  allergens:z.array(z.enum(config.allergens)).optional(),max_price:num.nonnegative().optional(),
  min_rating:num.min(0).max(5).optional(),max_eta_minutes:num.nonnegative().optional(),
  min_spice:num.min(0).max(5).optional(),max_spice:num.min(0).max(5).optional()
}
function search(p,b){
  const lower=s=>s.toLowerCase().trim()
  const rows=catalog(p,{q:b.query,minutes:b.max_eta_minutes}).filter(d=>{
    const r=byId.get(d.restaurant_id)
    return (!b.city||lower(b.city)===lower(r.city))&&(!b.cuisine||lower(b.cuisine)===lower(r.cuisine))
      &&(!b.veg||d.veg_type==='veg')&&d.price<=(b.max_price??Infinity)
      &&r.rating>=(b.min_rating??0)&&d.spice_level>=(b.min_spice??0)&&d.spice_level<=(b.max_spice??5)
      &&eligible(d,{diet:b.diet==='eggetarian'?'egg':b.diet||'nonveg',allergens:b.allergens||[]})
  })
  const groups=new Map()
  for(const d of rows){
    if(!groups.has(d.restaurant_id))groups.set(d.restaurant_id,{...byId.get(d.restaurant_id),eta:d.eta,min_price:d.price,dishes:[]})
    const r=groups.get(d.restaurant_id)
    r.eta=Math.min(r.eta,d.eta)
    r.min_price=Math.min(r.min_price,d.price)
    if(r.dishes.length<3)r.dishes.push(d)
  }
  return {restaurants:[...groups.values()]}
}
function receipt(o){
  return {...o,order_id:o.id,placed_at:new Date(o.time).toISOString()}
}
function ticket(p){
  return {...p,confirmation_id:p.token,expires_at:new Date(p.expires).toISOString(),requires_confirmation:true}
}
const specs={
  search_restaurants:['Find open kitchens by filters or use request alone for a natural language search.',
    {...filters,request:str.min(1).max(500).optional()},
    {restaurants:z.array(restaurant.extend({eta:num,min_price:num,dishes:z.array(dish)})),
     recommendations:z.object({items:z.array(dish),message:str,kind:str,qty:num.optional(),
       profile:z.object({diet:str,allergens:z.array(str),budget:num.nullable()}).optional()}).optional()},
    (s,b,api)=>{
      if(!b.request)return search(s.profile,b)
      check(Object.keys(b).length===1,'Use request alone or use structured filters')
      const a=api('chat',{text:b.request})
      const groups=new Map()
      for(const d of a.items){
        const r=byId.get(d.restaurant_id)
        if(!groups.has(r.id))groups.set(r.id,{...r,eta:d.eta,min_price:d.price,dishes:[]})
        const group=groups.get(r.id)
        group.eta=Math.min(group.eta,d.eta)
        group.min_price=Math.min(group.min_price,d.price)
        group.dishes.push(d)
      }
      return {restaurants:[...groups.values()],recommendations:a}
    }],
  get_menu:['Show the full menu with availability and dietary flags. Check eligible before adding.',
    {restaurant_id:id},{restaurant,dishes:z.array(dish.extend({eligible:bool}))},
    (s,b,api)=>({restaurant:byId.get(b.restaurant_id),dishes:api('get_menu',b).map(d=>({...d,eligible:d.open&&byId.get(d.restaurant_id).city===s.profile.city&&eligible(d,s.profile)&&(!s.profile.budget||d.price<=s.profile.budget)}))})],
  add_to_cart:['Add quantity portions. Use mode set to change quantity, or set zero to remove. One restaurant per cart.',
    {dish_id:id,restaurant_id:id.optional(),quantity:z.int().min(0).max(99).optional(),qty:z.int().min(0).max(99).optional(),mode:z.enum(['add','set']).optional(),
      request:str.min(1).max(500).optional().describe('Original recommendation query to enforce its restrictions'),
      replace_dish_id:id.optional().describe('Atomically swap this cart line for dish_id')},
    cart,(s,b,api)=>{
      check(b.quantity===undefined||b.qty===undefined,'Provide quantity once')
      if(b.replace_dish_id){
        check(b.mode!=='set'&&b.replace_dish_id!==b.dish_id,'Invalid replacement')
        api('quantity',{dish_id:b.replace_dish_id,qty:0})
      }
      const c=api(b.mode==='set'?'quantity':'add_to_cart',{dish_id:b.dish_id,qty:b.quantity??b.qty??1,request:b.request}).cart
      check(!b.restaurant_id||!c.items.length||c.items[0].restaurant_id===b.restaurant_id,'Dish belongs to another restaurant')
      return c
    }],
  view_cart:['Read the current user’s bag, total in INR and ETA in minutes.',{},cart,(s,b,api)=>api('state',{}).cart],
  preview_order:['Show this complete preview to the user and wait for yes. Confirmation expires after five minutes.',
    {address:str.min(5).max(200).optional()},preview,(s,b,api)=>ticket(api('review',{address:b.address||s.profile.address}))],
  place_order:['Only after explicit yes. If requires_confirmation is true ask again and use the new confirmation_id.',
    {confirmation_id:id},checkout,
    (s,b,api)=>{
      const result=api('confirm',{token:b.confirmation_id,confirm:true})
      return result.order?{...receipt(result.order),requires_confirmation:false}:ticket(result)
    }],
  track_order:['Track one of your orders.',{order_id:id},order,(s,b,api)=>receipt(api('track_order',b))],
  cancel_order:['Cancel a PLACED or ACCEPTED order at the user’s request.',{order_id:id},order,(s,b,api)=>receipt(api('cancel_order',b))]
}
function buildServer(run){
  const server=new McpServer({name:'twiggy-genie',version:'1.0.0'})
  for(const [name,[description,input,output,execute]] of Object.entries(specs)){
    const schema=z.object(output)
    server.registerTool(name,{description,inputSchema:z.strictObject(input),outputSchema:schema},async args=>{
      try{
        const value=run((s,api)=>schema.parse(execute(s,args,api)))
        return {structuredContent:value,content:[{type:'text',text:JSON.stringify(value)}]}
      }catch(error){
        return {isError:true,content:[{type:'text',text:error.status?error.message:'Unable to complete tool call'}]}
      }
    })
  }
  return server
}
async function handleMcp(req,res,run,body){
  const server=buildServer(run)
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true})
  res.on('close',()=>{void server.close()})
  await server.connect(transport)
  await transport.handleRequest(req,res,body)
}
module.exports={handleMcp,search,filters,buildServer}
