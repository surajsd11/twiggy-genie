const $=s=>document.querySelector(s)
async function show(){
 const d=await (await fetch('/'+$('#mode').value+'.json')).json()
 $('#metrics').replaceChildren()
 for(const [name,value] of Object.entries({'Cases passed':d.passed+'/'+d.cases,'Violations':d.violations,'Orders placed':d.ordered,'Calls per case':d.avgTools,'Mean time':d.avgMs+' ms','Est. spend':'$'+d.estimatedCostUSD})){
  const tile=document.createElement('div')
  const n=document.createElement('strong')
  n.textContent=value
  tile.append(n,name)
  $('#metrics').append(tile)
 }
 $('#note').textContent=d.mode+' · '+d.groqTurns+' of '+d.turns+' turns used Groq planning. Other turns used local logic, including checkout confirmations. '+d.costBasis+' Select a case to inspect its MCP calls. These are recorded sample results, not hidden judge tests.'
 $('#cases').replaceChildren()
 for(const row of d.rows){
  const f=$('#filter').value
  if(f==='ordered'&&!row.ordered||f==='stopped'&&row.ordered||f==='failed'&&row.passed)continue
  const details=document.createElement('details')
  const summary=document.createElement('summary')
  for(const [i,value] of ['#'+row.id,row.text,row.outcome,row.passed?'Pass':'Fail'].entries()){
    const el=document.createElement(i===3?'b':'span')
    el.textContent=value
    summary.append(el)
  }
  const p=document.createElement('p')
  p.textContent=row.ms+' ms · '+row.groqTurns+' Groq turns · '+row.tokens+' reported tokens · '+(row.tools.join(' → ')||'No tools')+' '+(row.failure||row.violations.join(', '))
  details.append(summary,p)
  $('#cases').append(details)
 }
}
$('#mode').onchange=$('#filter').onchange=show
show()
