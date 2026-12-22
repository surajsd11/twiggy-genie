const paths={
 account:'M16 7a4 4 0 11-8 0 4 4 0 018 0M4 21a8 7 0 0116 0',
 pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1116 0M15 10a3 3 0 11-6 0 3 3 0 016 0',
 orders:'M5 22V3l3 2 4-2 4 2 3-2v19l-3-2-4 2-4-2zM9 10h6M9 15h4',
 prefs:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 11-4 0 2 2 0 014 0M17 17a2 2 0 11-4 0 2 2 0 014 0',
 bag:'M4 8h16l1 13H3zM8 10V6a4 4 0 018 0v4',
 star:'M10 3Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 3M19 2v6M16 5h6',
 arrow:'M4 12h16m-7-7 7 7-7 7',
 search:'M17 10a7 7 0 11-14 0 7 7 0 0114 0m-2 5 6 6'
}
const icon=k=>`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k]}"/></svg>`
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon))
const face=`<g fill="#242037"><ellipse cx="-24" cy="0" rx="5" ry="9"/><ellipse cx="24" cy="0" rx="5" ry="9"/><path d="M-9 6Q0 19 9 6" fill="none"/><g stroke="none" fill="#ff926f"><ellipse cx="-37" cy="11" rx="9" ry="5"/><ellipse cx="37" cy="11" rx="9" ry="5"/></g></g>`
document.querySelector('#logo').innerHTML=`<svg width="42" height="42" viewBox="-60 -60 120 120" stroke="#272339" stroke-width="6" stroke-linecap="round"><path fill="#ff762d" d="M-52 0Q-52-44-8-44L10-56 8-43Q52-41 52 0T0 47T-52 0Z"/>${face}</svg>`
const sparkle=(x,y,k)=>`<path transform="translate(${x} ${y}) scale(${k})" d="M0-20Q1 0 16 0Q1 1 0 20Q-2 1-16 0Q-2-1 0-20Z" fill="#ffd556" stroke-width="3"/>`
document.querySelector('#mascot').innerHTML=`<svg viewBox="0 0 400 290" stroke="#262138" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
<circle cx="215" cy="168" r="134" fill="#ffc28b" stroke="none"/>
<ellipse cx="201" cy="264" rx="111" ry="11" stroke="none" fill="#f4af78"/>
${sparkle(62,114,1.2)}${sparkle(126,54,.7)}${sparkle(322,80,1.2)}${sparkle(355,186,.8)}${sparkle(73,216,.6)}
<path d="M135 171L52 42M150 170L80 35" stroke-width="8"/><path d="M135 171L52 42M150 170L80 35" stroke="#de7141" stroke-width="3"/>
<ellipse cx="195" cy="187" rx="104" ry="26" fill="#ffebc9"/>
<ellipse cx="195" cy="188" rx="93" ry="18" fill="#ef8036"/>
<g transform="translate(202 114) rotate(-9)">
<path fill="#fffcf2" d="M-60 49C-108-12-60-61-23-63Q-3-64-6-90Q46-88 39-55C102-27 84 40 52 58Q21 75 36 92Q2 94-20 69Z"/>
<path d="M-54 50Q-88 44-94 7C-126-1-111 72-67 76M62 43Q104 49 106 16C137 12 123 82 52 76" fill="#fffcf2"/>
<path d="M-32-37Q-17-51 7-49" stroke="#ffd4b5" stroke-width="8" fill="none"/>
${face}</g>
<path d="M161 243v15q34 10 68 0v-15" fill="#ffe9c2"/>
<path d="M91 188Q195 222 299 188Q284 253 195 253T91 188" fill="#ff612e"/>
<path d="M105 210Q195 236 285 210" fill="none" stroke="#ffda88" stroke-width="7"/>
<path d="M101 134q-13-10-9-21m219 11 13-13m-9 26 18-4" fill="none"/>
</svg>`
const palette={'South Indian':'#ffe5b7',Chinese:'#ffdbcc',Biryani:'#f8d8b1','Street Food':'#fbd4c2',Healthy:'#dcebbe',Desserts:'#f6d7e6','North Indian':'#ffdfac',Seafood:'#c7e9ec'}
const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('')
function food(c,name=''){
 const sugar=c==='Desserts',rice=/Rice|Biryani|Khichdi/.test(name)||c==='Biryani'
 const noodle=/Noodle/.test(name)||(!name&&c==='Chinese')
 const base=sugar?'#ffdb8d':rice?'#ffbd54':c==='Healthy'?'#669642':'#c9491c'
 const disc=(x,y,r,color)=>`<circle cx="${x}" cy="${y+3}" r="${r}" fill="#7c351d" opacity=".4"/><circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/><path d="M${x-r*.67} ${y-r*.3}q${r*.22} ${-r*.5} ${r*.72} ${-r*.44}" fill="none" stroke="#fff4bd" stroke-width="3" opacity=".7" stroke-linecap="round"/>`
 let top=repeat(10,i=>`<g transform="rotate(${i*137}) translate(${Math.sqrt(i)*15} 0) rotate(${i*56})"><rect x="-15" y="-13" width="31" height="29" rx="7" fill="#92371f"/><rect x="-15" y="-16" width="30" height="25" rx="6" fill="${i%3?'#f19335':'#ffca61'}"/><path d="M-11 1v-10h12" fill="none" stroke="#ffe798" stroke-width="3"/></g>`)
 if(sugar||/Puri|Chaat|Vada|Idli/.test(name)||c==='Street Food')top=repeat(6,i=>`<g transform="rotate(${60*i})">${disc(0,-42,20,/Idli|Rasmalai/.test(name)?'#fff8d9':sugar?'#ad491f':'#e29330')}${/Medu/.test(name)?'<circle cy="-42" r="7" fill="#8c3c13"/>':''}</g>`)+disc(0,0,20,sugar?'#fff2be':'#ffcf5d')
 if(rice||noodle||c==='Healthy')top=repeat(noodle?23:165,i=>`<g transform="rotate(${137.5*i}) translate(${Math.sqrt(i/(noodle?23:165))*54} 0) rotate(${i*32})"><path d="${noodle?'M-15 8q-18-33 10-12t14-6':'M-5 0q4 2 9-1'}" stroke="${['#fff1bc','#f28b19','#ffdc70','#fff9db'][i%4]}" fill="none" stroke-width="${c==='Healthy'?9:4}" stroke-linecap="round"/></g>`)
 if(/Dosa/.test(name)||(!name&&c==='South Indian'))top=`<g transform="rotate(-30)">${disc(20,-39,19,'#f9e7ab')}${disc(-24,-39,19,'#69a241')}<rect x="-76" y="-14" width="150" height="52" rx="13" fill="#af541c"/><rect x="-76" y="-19" width="150" height="48" rx="13" fill="#eca037"/><path d="M-67-9h128" stroke="#ffdd7d" stroke-width="8"/><ellipse cx="68" cy="8" rx="10" ry="24" fill="#8f421b" stroke="#ffd475" stroke-width="5"/></g>`
 if(c==='Seafood')top='<path d="M-62 0Q-18-63 41-6L65-26V26L41 6Q-18 63-62 0" fill="#ffad46"/><circle cx="-40" r="5"/><path d="M-12-19l-9 29M8-19L-2 15M26-10L17 12" stroke="#ab3e19" stroke-width="5"/>'
 return `<svg class="food" viewBox="-110 -96 220 200"><ellipse cy="13" rx="87" ry="84" opacity=".13" fill="#7f351c"/><circle r="86" cy="5" fill="#d19b79"/><circle r="86" fill="#fffcf2"/><circle r="74" fill="none" stroke="#eadfcd" stroke-width="2"/><circle r="65" fill="${base}"/>${top}${repeat(18,i=>`<g transform="rotate(${i*137}) translate(${14+(i*19)%47} 0) rotate(${i*40})"><ellipse rx="6" ry="2.6" fill="${i%3===0?sugar?'#faead7':'#ef4824':i%2?'#98bc40':'#397336'}"/></g>`)}</svg>`
}
