// Test-only client fixture. Python owns every API and all application state.
const {spawn}=require('node:child_process')
const {existsSync}=require('node:fs')
const {once}=require('node:events')
const {createInterface}=require('node:readline')
const local=process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python'
const python=existsSync(local)?local:'python'
async function launch(t){
  const child=spawn(python,['-m','tests.serve'],{stdio:['ignore','pipe','inherit']})
  const close=()=>{if(child.exitCode===null)child.kill()}
  process.once('exit',close)
  if(t)t.after(close)
  const lines=createInterface({input:child.stdout})
  const [port]=await Promise.race([once(lines,'line'),once(child,'exit').then(()=>{throw Error('Python failed to start')})])
  const url='http://127.0.0.1:'+Number(port)
  return {url,close,advance:ms=>fetch(url+'/_test/advance/'+ms,{method:'POST'})}
}
module.exports=launch
