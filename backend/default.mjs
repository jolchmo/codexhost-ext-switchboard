import {homedir} from 'node:os'
import {join,dirname} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {open,realpath} from 'node:fs/promises'
import {constants} from 'node:fs'
import {accountEmail,codexEmail} from './identity.mjs'

const run=promisify(execFile)
// macOS renamex_np(RENAME_SWAP) exchanges both entries atomically on one volume.
// No login contents are passed in arguments, written to temporary files or logged.
const exchangeScript=`
import ctypes,os,sys,stat
lib=ctypes.CDLL(None,use_errno=True)
for i,p in enumerate(sys.argv[1:3]):
    s=os.lstat(p)
    if not stat.S_ISREG(s.st_mode) or s.st_uid!=os.getuid() or s.st_nlink!=1 or s.st_mode&0o077 or str(s.st_ino)!=sys.argv[3+i] or str(s.st_dev)!=sys.argv[5+i]:
        sys.exit(2)
if lib.renamex_np(os.fsencode(sys.argv[1]),os.fsencode(sys.argv[2]),2):
    sys.exit(3)
`
async function exchange(left,right){
  await run('/usr/bin/python3',['-I','-S','-c',exchangeScript,left.path,right.path,left.ino,right.ino,String(left.device),String(right.device)],
    {env:{PATH:'/usr/bin:/bin'},timeout:8000})
}
async function inspect(path,kind,expected){
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
    .catch(error=>{if(error.code==='ELOOP')throw Error('unsafe file');throw error})
  try{
    const st=await file.stat({bigint:true})
    if(!st.isFile()||st.nlink!==1n||st.size>262144n||st.uid!==BigInt(process.getuid())||(st.mode&0o077n))throw Error('unsafe file')
    const obj=JSON.parse(await file.readFile('utf8'))
    const email=kind==='codex'?codexEmail(obj):obj.token?.refresh_token&&accountEmail(obj.id_token_email)
    if(!email||email.toLowerCase()!==expected.toLowerCase())throw Error('identity mismatch')
    return {path,ino:String(st.ino),device:st.dev}
  }finally{await file.close()}
}
export async function switchFiles(d,kind,targetId,from,to,base=homedir()){
  if(!['codex','agy'].includes(kind)||!/^[a-f0-9-]{36}$/.test(targetId)||!from||!to||from.toLowerCase()===to.toLowerCase())throw Error('ineligible')
  const rel=kind==='codex'?'.codex/auth.json':'.gemini/antigravity-cli/antigravity-oauth-token'
  const live=kind==='codex'&&base===homedir()&&process.env.CODEX_HOME?join(process.env.CODEX_HOME,'auth.json'):join(base,rel)
  const other=join(d,'profiles',targetId,rel)
  if(await realpath(dirname(other))!==join(await realpath(d),'profiles',targetId,dirname(rel)))throw Error('profile path')
  const [left,right]=await Promise.all([inspect(live,kind,from),inspect(other,kind,to)])
  if(left.device!==right.device)throw Error('different volumes')
  await exchange(left,right)
  return ()=>exchange({...left,ino:right.ino},{...right,ino:left.ino})
}

// Keep names and priority with the person. IDs refer to storage locations.
export function exchangeSlots(primary,other){
  const slot=other.id
  other.id=primary.id
  other.primary=true
  primary.id=slot
  delete primary.primary
  if(primary.name==='本机主账号')primary.name='原主账号'
}
