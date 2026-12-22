const {randomUUID,randomBytes,scrypt,timingSafeEqual,createHash}=require('node:crypto')
const derive=require('node:util').promisify(scrypt)
const {check,profile}=require('./genie')
const hash=value=>createHash('sha256').update(value).digest('hex')
const fresh=p=>({profile:profile(p),lines:{},orders:[]})
const day=86400000
function unauthorized(message='Sign in again'){
  throw Object.assign(new Error(message),{status:401})
}
function accounts(db){
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;'+
    'CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,salt TEXT,password BLOB,data TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS credentials(digest TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),kind TEXT,expires INTEGER)')
  const byEmail=db.prepare('SELECT id,salt,password FROM users WHERE email=?')
  const insert=db.prepare('INSERT INTO users(id,email,salt,password,data) VALUES(?,?,?,?,?)')
  const issue=db.prepare('INSERT INTO credentials VALUES(?,?,?,?)')
  const find=db.prepare('SELECT user_id FROM credentials WHERE digest=? AND kind=? AND expires>?')
  const revoke=db.prepare('DELETE FROM credentials WHERE digest=?')
  const get=db.prepare('SELECT email,data FROM users WHERE id=?')
  const put=db.prepare('UPDATE users SET data=? WHERE id=?')
  const attempts=new Map()
  function token(id,kind){
    const value=randomBytes(32).toString('hex')
    issue.run(hash(value),id,kind,Date.now()+(kind==='web'?30*day:day))
    return value
  }
  function create(data,email=null,salt=null,key=null){
    const id=randomUUID()
    insert.run(id,email,salt,key,JSON.stringify(data))
    return id
  }
  function change(id,action){
    db.exec('BEGIN IMMEDIATE')
    try{
      const row=get.get(id)
      if(!row)unauthorized()
      const s=JSON.parse(row.data)
      const result=action(s,row.email)
      const data=JSON.stringify(s)
      if(data!==row.data)put.run(data,id)
      db.exec('COMMIT')
      return result
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  function browser(req,res,secure){
    const old=req.headers.cookie?.match(/(?:^|; *)twiggy=([a-f0-9-]{36,64})(?:;|$)/)?.[1]
    const digest=hash(old||'')
    let id=find.get(digest,'web',Date.now())?.user_id
    const set=user=>{
      revoke.run(digest)
      id=user
      res.setHeader('Set-Cookie','twiggy='+token(id,'web')+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000'+(secure?'; Secure':''))
    }
    if(!id){
      // Upgrade cookies issued by the original guest-only app once.
      const previous=old?.length===36?db.prepare('SELECT data FROM sessions WHERE id=?').get(old):null
      set(create(previous?JSON.parse(previous.data):fresh()))
      if(previous)db.prepare('DELETE FROM sessions WHERE id=?').run(old)
    }
    return async(action,b)=>{
      if(action==='logout')set(create(fresh()))
      if(action==='signup'||action==='login'){
        const email=typeof b.email==='string'?b.email.trim().toLowerCase():''
        check(email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'Enter a valid email')
        check(typeof b.password==='string'&&b.password.length>=10&&b.password.length<=128,'Use 10 to 128 characters')
        const now=Date.now()
        for(const [k,v] of attempts)if(v.until<=now)attempts.delete(k)
        const bucket=attempts.get(email)||{count:0,until:now+60000}
        attempts.set(email,bucket)
        if(++bucket.count>8)throw Object.assign(new Error('Try again in a minute'),{status:429})
        const row=byEmail.get(email)
        const salt=row?.salt||randomBytes(16).toString('hex')
        const key=await derive(b.password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024})
        if(action==='login'){
          if(!row||!timingSafeEqual(key,row.password))unauthorized('Invalid email or password')
          set(row.id)
        }else{
          check(!byEmail.get(email),'Email already registered')
          const guest=get.get(id)
          const data=guest.email?fresh():JSON.parse(guest.data)
          data.pending=null
          set(create(data,email,salt,key))
        }
      }
      return id
    }
  }
  function bearer(req){
    const value=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1]
    const match=value&&find.get(hash(value),'mcp',Date.now())
    if(!match)unauthorized('Valid MCP bearer token required')
    return match.user_id
  }
  return {browser,bearer,change,
    current:req=>{
      const cookie=req.headers.cookie?.match(/(?:^|; *)twiggy=([a-f0-9]{64})(?:;|$)/)?.[1]
      const row=cookie&&find.get(hash(cookie),'web',Date.now())
      if(!row)unauthorized()
      return row.user_id
    },
    evaluation:p=>token(create(fresh(p)),'mcp'),
    connect:id=>{
      if(!get.get(id).email)unauthorized()
      db.prepare("DELETE FROM credentials WHERE user_id=? AND kind='mcp'").run(id)
      return token(id,'mcp')
    }}
}
module.exports=accounts
