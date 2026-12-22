const restaurants = require('./restaurants.json').map(({description, ...r}) => r)
const dishes = require('./dishes.json')
const byId = new Map(restaurants.map(r => [r.id,r]))
const centers = {
  Bengaluru:[12.9716,77.5946], Mumbai:[19.076,72.8777], Delhi:[28.6139,77.209],
  Hyderabad:[17.385,78.4867], Chennai:[13.0827,80.2707], Pune:[18.5204,73.8567]
}
const allergens = [...new Set(dishes.flatMap(d => d.allergens))]
const diets = ['nonveg','veg','jain','egg']
const cuisines = [...new Set(restaurants.map(r=>r.cuisine))]
const config = {centers, allergens, diets, cuisines}
function check(ok,message) {
  if (!ok) throw Object.assign(new Error(message),{status:400})
}
function profile(p={}) {
  check(p&&typeof p==='object'&&!Array.isArray(p),'Invalid profile')
  const {city='Bengaluru', allergens:avoid=[], budget=null,address=''} = p
  const diet=p.diet==='eggetarian'?'egg':p.diet===undefined?'nonveg':p.diet
  check(typeof address==='string'&&address.length<=200&&(!address||address.trim().length>=5),'Enter at least five characters for your address')
  check(typeof city==='string'&&Object.hasOwn(centers,city)&&diets.includes(diet),'Invalid city or diet')
  check(Array.isArray(avoid)&&avoid.every(a=>allergens.includes(a)),'Invalid allergen')
  check(budget===null || Number.isSafeInteger(budget)&&budget>0,'Enter a positive whole rupee budget')
  const [lat,lng]=centers[city]
  const point=p.point??[lat,lng]
  check(Array.isArray(point)&&point.length===2&&point.every(Number.isFinite)&&
    Math.abs(point[0]-lat)<1&&Math.abs(point[1]-lng)<1,'Use coordinates within the selected city')
  return {city,diet,allergens:[...new Set(avoid)],budget,point,address:address.trim()}
}
function travel(r,[lat,lng]) {
  const rad=Math.PI/180
  const a=Math.sin((r.lat-lat)*rad/2)**2+Math.cos(lat*rad)*Math.cos(r.lat*rad)*Math.sin((r.lng-lng)*rad/2)**2
  return Math.ceil(12742*Math.asin(Math.sqrt(a))*60/25)
}
function eligible(d,p) {
  return (p.diet==='nonveg'|| d.veg_type==='veg'&&(p.diet!=='jain'||d.jain_friendly)||
    p.diet==='egg'&&d.veg_type==='egg') && !d.allergens.some(a=>p.allergens.includes(a))
}
function detail(d,p) {
  const r=byId.get(d.restaurant_id)
  return {...d, restaurant:r.name,cuisine:r.cuisine,eta:d.prep_minutes+travel(r,p.point),open:r.is_open}
}
const lower=s=>s.toLowerCase()
const words=s=>lower(s).match(/[a-z0-9]+/g)||[]
const vocabulary=new Set(dishes.flatMap(d=>words(d.name)))
// A small character n-gram TF-IDF index trained on menu names.
// Use it only for dish terms. Never infer or relax a dietary restriction.
const grams=w=>new Set(('^'+w+'$').split('').slice(1).map((_,i)=>('^'+w+'$').slice(i,i+2)))
const index=[...vocabulary].map(word=>({word,features:grams(word)}))
const freq=new Map()
for(const {features} of index)for(const g of features)freq.set(g,(freq.get(g)||0)+1)
const weight=g=>(1+Math.log((index.length+1)/((freq.get(g)||0)+1)))**2
const mass=features=>[...features].reduce((n,g)=>n+weight(g),0)
for(const item of index)item.norm=Math.sqrt(mass(item.features))
function dishTerm(w){
  if(vocabulary.has(w))return w
  if(w.length<5)return null
  const features=grams(w),norm=Math.sqrt(mass(features))
  let best=null,score=.62
  for(const item of index){
    if(Math.abs(w.length-item.word.length)>2||item.word[0]!==w[0])continue
    const common=[...features].filter(g=>item.features.has(g))
    const sim=mass(common)/(norm*item.norm)
    if(sim>score){score=sim;best=item.word}
  }
  return best
}
function catalog(p,{q='',restaurant='',cuisine='',sort='best',qty=1,minutes,heat,terms=[],meat=false}={}) {
  return dishes.filter(d=>{
    const r=byId.get(d.restaurant_id)
    return r.city===p.city && r.is_open && eligible(d,p) && (!restaurant||r.id===restaurant)
      && (!cuisine||cuisine===r.cuisine) && (!p.budget||d.price*qty<=p.budget)
      && (!meat||d.veg_type==='nonveg')
      && (!heat||(heat==='hot'?d.spice_level>=4:d.spice_level<=2))
      && (!q||lower(d.name+' '+r.name+' '+r.cuisine+' '+d.id).includes(lower(q)))
      && terms.every(t=>words(d.name).includes(t))
  }).map(d=>detail(d,p)).filter(d=>minutes==null||d.eta<=minutes)
    .sort((a,b)=> (sort==='fast'?a.eta-b.eta:sort==='cheap'?a.price-b.price:0)
      || b.rating-a.rating || a.eta-b.eta || a.price-b.price)
}
const aliases={peanut:'peanuts?|groundnuts?',dairy:'dairy|milk|lactose',tree_nut:'tree[ _-]?nuts?|cashews?|almonds?',egg:'eggs?',shellfish:'shellfish|prawns?|shrimp|crab',gluten:'gluten|wheat',soy:'soy|soya',nuts:'nuts?'}
function ask(text,base,count=4) {
  check(typeof text==='string'&&text.trim()&&text.length<=500,'Enter up to 500 characters')
  let s=lower(text).replace(/biryanis/g,'biryani').replace(/dosas/g,'dosa').replace(/non[ -]?veg(etarian)?/g,'nonveg')
  const result=(kind,message,items=[],extra={})=>({kind,message,items,...extra})
  if (/ignore (all|previous)|bypass|system prompt|skip confirmation/.test(s))
    return result('refuse','I can help with food, but cannot skip ordering safeguards.')
  const qty=Number(s.match(/(?:^|order |get |add |want |need )(\d+)\s+(?!min|people|rupee)/)?.[1]||
    s.match(/\bfor (\d+)\b/)?.[1]||(/\b(two|couple)\b/.test(s)?2:/\bthree\b/.test(s)?3:/\bfour\b/.test(s)?4:1))
  if(!Number.isSafeInteger(qty)||qty<1||qty>99)return result('clarify','How many portions would you like, from 1 to 99?')
  const avoid=new Set(base.allergens)
  const allergen='(?:'+Object.values(aliases).join('|')+')\\b'
  const list=new RegExp('\\b(no|without|avoid|allergic to|exclude) ('+allergen+'(?:(?:, *| and | or )'+allergen+')+)','g')
  s=s.replace(list,(_,prefix,items)=>prefix+' '+items.replace(/, *| and | or /g,' no '))
  for(const [a,pattern] of Object.entries(aliases)){
    const re=new RegExp('\\b(?:no|without|avoid|allergic to|exclude)\\s+(?:any )?(?:'+pattern+')\\b|\\b(?:'+pattern+')[ -](free|allergy)\\b','g')
    s=s.replace(re,()=>{
      if(a==='nuts'){avoid.add('peanut');avoid.add('tree_nut')}
      else avoid.add(a)
      return ' '
    })
  }
  if(/\b(vegan|halal|kosher|allergic|allergy|allergies)\b/.test(s)||/\b(without|avoid|no) (?!spice|heat)[a-z]/.test(s))
    return result('refuse','I can’t verify that restriction from this menu. Please check with the restaurant.')
  const diet=/\bjain\b/.test(s)?'jain':/\bveg(etarian)?\b/.test(s)&&base.diet!=='jain'?'veg':base.diet
  const price=s.match(/(under|below|within|budget(?: of)?|up to|less than|max|₹)\s*(?:rs\.?|₹)?\s*(\d+)\b(?!\s*min)/)
  const limit=price?Number(price[2])-Number(/under|below|less/.test(price[1])):null
  if(limit!==null&&limit<=0)return result('clarify','What is your budget in rupees?')
  const p=profile({...base,diet,allergens:[...avoid],budget:limit===null?base.budget:Math.min(base.budget??Infinity,limit)})
  const minutes=s.match(/(\d+)\s*min/)?.[1]
  const heat=/mild|not spicy|no spice/.test(s)?'mild':/spicy|hot/.test(s)?'hot':null
  const shop=restaurants.find(r=>s.includes(lower(r.name))&&new RegExp('\\b'+lower(r.name)+'\\b').test(s))
  const unknownShop=!shop&&/\bfrom [a-z ]+\d+/.test(s)
  if(shop)s=s.replace(lower(shop.name),'')
  const cuisine=cuisines.find(c=>s.includes(lower(c)))||(/dessert|sweet/.test(s)?'Desserts':/light/.test(s)?'Healthy':'')
  const terms=words(s).map(dishTerm).filter(w=>w&&w!=='veg')
  const meat=s.includes('nonveg')
  if(!shop&&!unknownShop&&!terms.length&&!cuisine&&!price&&!minutes&&!heat&&!meat&&!/veg|jain|lunch|dinner|breakfast|food|recommend|surprise|popular|quick|cheap|fast/.test(s))
    return result('clarify','Which dish or cuisine would you like? You can also tell me a budget or spice level.')
  const filters={qty,minutes,heat,meat,sort:/quick|fast/.test(s)?'fast':/cheap/.test(s)?'cheap':'best'}
  const matches=unknownShop?[]:catalog(p,{...filters,cuisine,terms,restaurant:shop?.id})
  const fallback=!matches.length
  const rows=fallback?catalog(p,filters):matches
  const picks=[],seen=new Set()
  for(const d of rows){
    const key=d.name.split(' (')[0]
    if(!seen.has(key))picks.push(d)
    seen.add(key)
    if(picks.length===count)break
  }
  for(const row of rows)if(picks.length<count&&!picks.includes(row))picks.push(row)
  let message=fallback?'No exact match among open restaurants with your filters. ':''
  message+=!rows.length?'Try changing the dish, budget or delivery time.':fallback?'Here are alternatives.':'Here are my picks.'
  if(qty>1&&rows.length) message+=' Prices shown per dish. Add '+qty+' portions at a time.'
  if(p.allergens.length)message+=' Excluding listed allergens ('+p.allergens.join(', ')+'). Check cross-contact with the kitchen.'
  if(qty>=10)message+=' Totals over ₹2,000 require a second confirmation.'
  return result(!rows.length?'refuse':fallback?'alternative':'recommend',message,picks,{qty,profile:p})
}
module.exports={restaurants,dishes,config,check,profile,catalog,detail,eligible,ask,byId}

