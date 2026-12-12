import {accountEmail,googleEmail} from './identity.mjs'
import {homedir} from 'node:os'
import {join,dirname} from 'node:path'
import {localLogin} from './authorization.mjs'
import {randomUUID,createHash} from 'node:crypto'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,writeFile,mkdir,realpath,lstat,rename,rm} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {codexQuota,agyQuota} from './router.mjs'
const exec=promisify(execFile)
const base=homedir()
const path=[join(base,'.local/bin'),join(base,'.npm-global/bin'),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin',dirname(process.execPath)].join(':')
export const homeOf=(account,dir)=>account.primary?base:join(dir,'profiles',account.id)
const data=(a,dir)=>a.primary?dirname(dirname(dir)):join(homeOf(a,dir),'.codexhost')
function env(a,dir) {
  const HOME=homeOf(a,dir)
  return {HOME,PATH:path,LANG:'en_US.UTF-8',USER:process.env.USER||'',TMPDIR:process.env.TMPDIR||'/tmp',
    CODEX_HOME:a.primary && process.env.CODEX_HOME || join(HOME,'.codex'),CODEXHOST_DATA_DIR:data(a,dir)}
}
const run=(a,d,file,args,timeout=18000)=>exec(file,args,{env:env(a,d),cwd:homeOf(a,d),timeout,maxBuffer:1024*1024})
export async function init(a,dir) {
  if(a.primary || !/^[a-f0-9-]{36}$/.test(a.id)) throw Error('无效的账号目录')
  const h=homeOf(a,dir)
  const profiles=join(dir,'profiles')
  const root=await realpath(dir)
  for(const path of [profiles,h,join(h,'.codex')]){
    await mkdir(path,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e})
    if(await realpath(path)!==join(root,path.slice(dir.length)))throw Error('账号路径异常')
  }
  if(a.kind==='codex') await writeFile(join(h,'.codex/config.toml'),'cli_auth_credentials_store = "file"\n',{mode:0o600,flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e})
}
function limits(a,d,identityOnly) {
  return new Promise(resolve=>{
    const p=spawn('codex',['app-server'],{env:env(a,d),cwd:homeOf(a,d),stdio:['pipe','pipe','ignore']})
    let email=""
    const timer=setTimeout(()=>done({status:'unknown'}),14000)
    function done(r){clearTimeout(timer);resolve({...r,email});p.stdin.end();p.kill()}
    p.on('error',()=>done({status:'missing'}))
    p.stdin.on('error',()=>{})
    p.on('exit',()=>{clearTimeout(timer);resolve({status:'unknown'})})
    const send=(method,id,params)=>p.stdin.write(JSON.stringify({method,id,params})+'\n')
    send('initialize',1,{clientInfo:{name:'switchboard',version:'0.9.2'}})
    createInterface({input:p.stdout}).on('line',line=>{
      try {
        const {id,result,error}=JSON.parse(line)
        if(error && id!==3) return done({status:'unknown'})
        if(id===1){send('initialized');send('account/read',3,{refreshToken:false})}
        if(id===3){
          email=accountEmail(result?.account?.email)
          if(identityOnly)return done({status:email?'signed':'unknown'})
          send('account/rateLimits/read',2,{excludeResetCreditDetails:true})
        }
        if(id===2) done(codexQuota(result))
      } catch {done({status:'unknown'})}
    })
  })
}
export async function probe(a,d,group,identityOnly=false) {
  try {
    if(a.kind==='codex'){
      if(identityOnly)return await limits(a,d,true)
      try {await run(a,d,'codex',['login','status'],5000)}
      catch(e){return {status:e.code==='ENOENT'?'missing':/not logged in/i.test(e.stderr)?'login':'unknown'}}
      return await limits(a,d,identityOnly)
    }
    const email=await run(a,d,'agy',['login','--status'],5000)
      .then(({stdout,stderr})=>googleEmail(stdout+'\n'+stderr)).catch(()=>'')
    if(identityOnly)return {email,status:email?'signed':'login'}
    try {
      const usage=JSON.parse((await run(a,d,'agy',['usage','--json'])).stdout)
      return {...agyQuota(usage,group),email}
    }catch(e){
      if(!email || /please sign in|not logged in/i.test(e.stderr))throw e
      return {status:'unknown',email}
    }
  }catch(e){return {status:e.code==='ENOENT'?'missing':/please sign in|not logged in/i.test(e.stderr)?'login':'unknown'}}
}
async function fileRevision(file){
  try{
    const s=await lstat(file,{bigint:true})
    if(!s.isFile()||s.nlink!==1n||s.uid!==BigInt(process.getuid())||s.mode&0o077n)throw Error('unsafe file')
    return [s.dev,s.ino,s.ctimeNs,s.size].join('-')
  }catch(e){if(e.code==='ENOENT')return '';throw e}
}
export async function login(a,d,newProfile=false){
  if(a.primary||!['codex','agy'].includes(a.kind))throw Error('unsupported')
  const temp={kind:a.kind,id:randomUUID()},dir=homeOf(temp,d)
  // A new cross-device profile has no permanent directory until its identity
  // has been checked. Cancellation must leave neither a row nor an empty slot.
  if(!newProfile)await init(a,d)
  else{
    if(!/^[a-f0-9-]{36}$/.test(a.id))throw Error('invalid profile')
    await mkdir(join(d,'profiles'),{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e})
    if(await realpath(join(d,'profiles'))!==join(await realpath(d),'profiles'))throw Error('profile path')
  }
  const parent=a.kind==='codex'?['.codex']:['.gemini','antigravity-cli']
  const leaf=a.kind==='codex'?'auth.json':'antigravity-oauth-token'
  const root=join(await realpath(d),'profiles')
  let folder=join(root,a.id)
  for(const part of newProfile?[]:parent){
    folder=join(folder,part)
    await mkdir(folder,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e})
    if(await realpath(folder)!==folder)throw Error('profile path')
  }
  const dest=join(folder,leaf),before=newProfile?'':await fileRevision(dest)
  await mkdir(dir,{mode:0o700})
  try{
    await init(temp,d)
    const result=await localLogin(a.kind,{cwd:dir,env:env(temp,d)})
    if(!result.saved)return result
    const {email}=await probe(temp,d,'gemini',true)
    if(!email)return {notice:'未能核对授权账号，原登录未改变。'}
    if(a.expectedHash&&createHash('sha256').update(email.trim().toLowerCase()).digest('hex')!==a.expectedHash)
      return {notice:'授权邮箱与所选账号不同，未保存。请选择相同邮箱。'}
    const from=join(root,temp.id,...parent,leaf)
    if(await realpath(from)!==from||!await fileRevision(from)||await ready(a,d))throw Error('account changed')
    if(newProfile){
      if(await lstat(folder).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e}))throw Error('account changed')
      await rename(dir,folder)
    }else{
      if(await realpath(folder)!==folder||await fileRevision(dest)!==before)throw Error('account changed')
      await rename(from,dest)
    }
    return {saved:true,email,notice:'备用登录已更新并核对，当前登录不变。'}
  }finally{await rm(dir,{recursive:true,force:true})}
}
// A signal-zero check only blocks switching while a legacy instance is alive.
export async function ready(a,d){
  if(a.primary)return null
  try{
    const f=JSON.parse(await readFile(join(data(a,d),'web-service-ready.json'),'utf8'))
    if(!Number.isInteger(f.pid)||f.pid<2)return null
    if(!Number.isInteger(f.web_pid)||f.web_pid<2)return null
    process.kill(f.web_pid,0)
    return {pid:f.web_pid,supervisor:f.pid}
  }catch{return null}
}
