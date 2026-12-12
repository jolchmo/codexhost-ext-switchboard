import {accountEmail,googleEmail} from './identity.mjs'
import {homedir} from 'node:os'
import {join,dirname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,writeFile,mkdir,realpath} from 'node:fs/promises'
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
    send('initialize',1,{clientInfo:{name:'switchboard',version:'0.9.0'}})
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
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
export async function login(a,d) {
  if(a.primary) throw Error('请在原客户端管理主登录')
  await init(a,d)
  const h=homeOf(a,d)
  const file=join(h,'Sign-in-'+randomUUID()+'.command')
  const cmd=a.kind==='codex'?'codex login':'agy login'
  const vars=Object.entries(env(a,d)).map(([k,v])=>k+'='+quote(v)).join(' ')
  await writeFile(file,'#!/bin/sh\numask 077\n/bin/unlink "$0" || exit 1\ncd '+quote(h)+' || exit 1\nexec /usr/bin/env -i '+vars+' TERM=xterm-256color '+cmd+'\n',{mode:0o700,flag:'wx'})
  await exec('/usr/bin/open',['-a','Terminal',file])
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
