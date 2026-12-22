let sessionId=null
function liveBag(cart){
 const area=$('#liveBag')
 area.innerHTML='<div class="line"><h3>Live bag</h3><button data-action="bag">Edit</button></div>'+
   (cart.items.length?lines(cart)+'<button class="primary wide" data-prompt="Review my order">Review order</button>':'<p>Your bag is empty.</p>')
}
async function converse(text){
 const turns=$('#turns')
 $('#conversation').hidden=false
 $('#response').hidden=true
 turns.querySelectorAll('.replies').forEach(el=>el.remove())
 const div=document.createElement('section')
 div.className='turn'
 div.innerHTML='<div class="bubble">'+esc(text)+'</div><div class="trace"></div><small>Genie is checking your bag…</small><p></p><div class="replies"></div>'
 turns.append(div)
 while(turns.children.length>12)turns.firstElementChild.remove()
 const trace=div.querySelector('.trace'),note=div.querySelector('small'),reply=div.querySelector('p')
 const scroll=()=>{turns.scrollTop=turns.scrollHeight}
 scroll()
 const response=await fetch('/api/agent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,session:sessionId})})
 if(!response.ok)throw Error('Could not reach Genie')
 const decoder=new TextDecoder(),reader=response.body.getReader()
 let buffer='',data
 while(true){
   const chunk=await reader.read()
   if(chunk.done)break
   buffer+=decoder.decode(chunk.value,{stream:true})
   const rows=buffer.split('\n')
   buffer=rows.pop()
   for(const line of rows){
     const event=JSON.parse(line)
     if(event.type==='error')throw Error(event.message)
     if(event.type==='thinking')note.textContent='Choosing a tool…'
     if(event.type==='ranking')note.textContent='Comparing eligible dishes…'
     if(event.type==='plan')note.textContent=event.engine
     if(event.type==='tool'){
       if(event.status==='running')trace.append(document.createElement('span'))
       trace.lastElementChild.textContent=(event.status==='running'?'… ':event.status==='ok'?'✓ ':'! ')+event.name+(event.detail?' · '+event.detail:'')
     }
     if(event.type==='cart')liveBag(event)
     if(event.type==='delta')reply.append(event.text)
     if(event.type==='done')data=event
     scroll()
   }
 }
 if(!data)throw Error('Connection interrupted. Check your bag before retrying.')
 note.textContent=data.engine
 readReply(reply.textContent)
 sessionId=data.session
 const actions=div.querySelector('.replies')
 if(data.confirm)actions.innerHTML='<button class="primary" data-prompt="Yes">Yes, confirm</button><button data-prompt="No">No, go back</button>'
 if(data.action==='checkout')actions.innerHTML='<button class="add" data-prompt="Review my order">Review bag</button>'
 if(data.action==='preferences')actions.innerHTML='<button class="add" data-action="preferences">Set address</button>'
 if(data.action==='orders')actions.innerHTML='<button class="add" data-action="orders">View orders</button>'
 scroll()
 update(await api('state'))
 $('#followup input').value=''
 return data
}
document.addEventListener('DOMContentLoaded',()=>{
 $('#followup').onsubmit=e=>{
   e.preventDefault()
   if($('#prompt button').disabled)return
   $('#query').value=$('#followup input').value
   $('#prompt').requestSubmit()
 }
})
