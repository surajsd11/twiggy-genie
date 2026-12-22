function startExtras(){
 const hour=new Date().getHours()
 const meal=hour<6?'Late-night snack':hour<11?'Breakfast':hour<16?'Lunch':hour<19?'Evening snack':'Dinner'
 const suggestion=$('.suggestions button')
 suggestion.textContent=meal+' under ₹250'
 suggestion.dataset.prompt=(hour<11?'Quick dosa':hour<16?'Quick lunch':hour<19?'Street food':'Mild dinner')+' under ₹250'
 const recognition=window.SpeechRecognition||window.webkitSpeechRecognition
 const voice=$('#voice'),speak=$('#speak')
 speak.disabled=!window.speechSynthesis
 voice.onclick=()=>{
   if(!recognition)return notify('Voice input requires a supported browser such as Chrome.')
   const mic=new recognition()
   mic.lang='en-IN'
   mic.onresult=e=>{$('#query').value=e.results[0][0].transcript;$('#query').focus()}
   mic.onerror=()=>notify('Could not hear you. Check microphone permissions or type your request.')
   mic.onend=()=>{voice.textContent='Dictate'}
   mic.start()
   voice.textContent='Listening…'
 }
 speak.onclick=()=>{
   const enable=speak.getAttribute('aria-pressed')!=='true'
   speak.setAttribute('aria-pressed',String(enable))
   speak.textContent=enable?'Read aloud on':'Read aloud off'
   if(!enable)window.speechSynthesis.cancel()
 }
 if(window.EventSource){
   const source=new EventSource('/api/events')
   let previous=''
   source.onmessage=guard(async event=>{
     const data=JSON.parse(event.data)
     if(JSON.stringify(data.cart)!==JSON.stringify(state.cart)){
       update({...state,cart:data.cart})
       if(modal.open&&$('#checkout')){
         const address=$('#checkout input').value
         bag()
         if($('#checkout input'))$('#checkout input').value=address
       }
     }
     const order=data.orders[0]
     const current=order?.id+order?.status
     if(order&&current!==previous){
       const message='Order #'+order.id.slice(0,8)+' · '+order.status.replaceAll('_',' ')
       $('#orderUpdate').textContent=message
       $('#orderUpdate').hidden=false
       if(previous&&modal.open&&$('.order')){
         update(await api('state'))
         orders()
       }
     }
     previous=current
   })
   window.addEventListener('pagehide',()=>source.close())
 }
 if(/^#group=[a-f0-9-]{36}$/.test(location.hash)){
   const token=location.hash.slice(7)
   history.replaceState(null,'',location.pathname)
   guard(async()=>showGroup(token))()
 }
}
function readReply(text){
 if($('#speak').getAttribute('aria-pressed')!=='true')return
 const msg=new SpeechSynthesisUtterance(text)
 msg.lang='en-IN'
 window.speechSynthesis.cancel()
 window.speechSynthesis.speak(msg)
}
async function shareBag(){
 const {token}=await api('group/create')
 panel('<h2>Invite friends</h2><p>Anyone with this link can see your bag and add dishes for 30 minutes. Only you can check out. A new link replaces this one.</p><label>Group link<input id="invite" readonly></label><button class="primary wide" data-action="copy-link">Copy link</button><button class="wide" data-action="stop-group">Stop sharing</button>')
 $('#invite').value=location.origin+'/#group='+token
 $('#invite').select()
}
async function showGroup(token,id){
 const result=await api(id?'group/add':'group/view',{token,dish_id:id})
 const offset=id?modal.scrollTop:0
 panel('<h2>Group bag</h2><b>'+esc(result.restaurant)+'</b><p>Only the host can place this order. Check the listed allergens before adding.</p>'+
   lines({items:result.bag,total:result.total})+'<button id="reloadGroup" class="wide">Refresh bag</button>'+
   result.items.map(d=>'<div class="line item"><div>'+esc(d.name)+' · ₹'+d.price+'<small>'+d.veg_type+' · '+(d.allergens.join(', ')||'No allergens listed')+'</small></div><button class="add" data-group="'+d.id+'">Add</button></div>').join(''))
 $('#reloadGroup').onclick=guard(()=>showGroup(token))
 document.querySelectorAll('[data-group]').forEach(btn=>btn.onclick=guard(async()=>{
   btn.disabled=true
   try{await showGroup(token,btn.dataset.group);notify('Added to group bag')}finally{btn.disabled=false}
 }))
 modal.scrollTop=offset
}
