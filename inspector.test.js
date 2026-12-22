const {test}=require('node:test')
const assert=require('node:assert/strict')
const exec=require('node:util').promisify(require('node:child_process').execFile)
const server=require('./server')(':memory:')
test('MCP Inspector CLI discovers eight tools and reads a fresh cart',async t=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const url='http://127.0.0.1:'+server.address().port
  const res=await fetch(url+'/api/eval/token',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({diet:'veg',allergens:[],city:'Delhi',budget:500})})
  const {token}=await res.json()
  async function inspect(...args){
    const cli='node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js'
    try{
      const {stdout}=await exec(process.execPath,[cli,'--cli',url+'/mcp','--header','Authorization: Bearer '+token,'--method',...args],{timeout:20000})
      return JSON.parse(stdout)
    }catch(e){throw Error((e.stderr||e.message).replaceAll(token,'[redacted]').slice(0,350))}
  }
  const {tools}=await inspect('tools/list')
  assert.equal(tools.length,8)
  const result=await inspect('tools/call','--tool-name','view_cart')
  assert.equal(result.structuredContent.total,0)
})
