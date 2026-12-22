const {JSDOM}=require('jsdom')
const assert=require('node:assert/strict')
const createServer=require('./server')
const server=createServer(':memory:')
async function run(){
 const url='http://127.0.0.1:'+server.address().port
 let cookie=''
 const dom=await JSDOM.fromURL(url,{
  resources:'usable',runScripts:'dangerously',
  beforeParse(w){
   w.TextDecoder=TextDecoder
   w.fetch=async(path,opts)=>{
    const res=await fetch(url+path,{...opts,headers:{...opts.headers,cookie}})
    cookie=res.headers.get('set-cookie')?.split(';')[0]||cookie
    return res
   }
   w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
   w.HTMLDialogElement.prototype.close=function(){this.open=false}
   w.HTMLElement.prototype.scrollIntoView=function(){}
  }
 })
 const doc=dom.window.document
 const $=s=>doc.querySelector(s)
 async function wait(test){
  for(let n=0;n<150;n++){
   if(test())return
   await new Promise(resolve=>setTimeout(resolve,20))
  }
  throw Error('Failed '+test+' '+$('#toast')?.textContent)
 }
 try{
  await wait(()=>$('#grid .add'))
  $('button[data-action=account]').click()
  $('button[data-action=signup]').click()
  assert.equal($('#auth [name=password]').autocomplete,'new-password')
  $('dialog .close').click()
  $('button[data-action=preferences]').click()
  $('#settings select[name=diet]').value='veg'
  $('#settings [name=address]').value='123 Demo street'
  $('#settings .primary').click()
  await wait(()=>$('#filters button'))
  $('#query').value='Something spicy under ₹900'
  $('#prompt button').click()
  await wait(()=>$('#response .add'))
  $('#followup input').value='Make it two'
  $('#followup button').click()
  await wait(()=>$('#response .add').textContent.includes('2'))
  $('#response .picture').click()
  assert.match($('#panel').textContent,/Spice level/)
  $('#panel [data-action=add]').click()
  await wait(()=>$('#count').textContent==='2')
  assert.match($('#turns').textContent,/add_to_cart/)
  assert.match($('#turns').textContent,/preview_order/)
  assert.match($('#liveBag').textContent,/2 ×/)
  $('button[data-action=bag]').click()
  await wait(()=>$('#checkout input'))
  assert.equal($('#checkout input').value,'123 Demo street')
  $('#checkout button.primary').click()
  await wait(()=>$('#panel [data-action=confirm]'))
  $('#panel [data-action=confirm]').click()
  await wait(()=>$('#panel .order'))
  assert.equal($('#count').textContent,'0')
  assert.match($('#panel').textContent,/123 Demo street/)
  assert.equal($('.status').textContent,'PLACED')
  dom.window.confirm=()=>true
  $('#panel [data-action=cancel]').click()
  await wait(()=>$('.status')?.textContent==='CANCELLED')
  console.log('UI flow passed')
 }finally{dom.window.close()}
}
server.listen(0,'127.0.0.1',()=>run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close()))
