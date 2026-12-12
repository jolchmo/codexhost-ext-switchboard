import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {accountEmail} from './identity.mjs'
import {knownIssue} from '../shared/restart-info.mjs'
import {hostReader} from './host-program.mjs'
const run=promisify(execFile)

// The refresh response is a report of the Host's current official account.
// Store only display fields and an opaque generation, never an RPC descriptor.
export function hostReport(raw,checked=Date.now(),remote=false){
  const state=['known','unknown','offline','unidentified'].includes(raw?.state)?raw.state:'unknown'
  const report={state,checked}
  if(state==='known'){
    const email=accountEmail(raw.email)
    if(email)report.email=email
    else report.state='unknown'
  }
  if(remote&&state!=='offline'&&typeof raw?.generation==='string'&&/^[a-f0-9]{64}$/.test(raw.generation)){
    report.generation=raw.generation
    report.supported=report.state==='known'&&raw.supported===true&&!raw.restartReason
    if(!report.supported&&report.state==='known'&&knownIssue(raw.restartReason))report.restartReason=raw.restartReason
  }
  return report
}
export async function localHost(data){
  const program=hostReader+'\ndata=Path(sys.argv[1])\nprint(json.dumps(host_view()))\n'
  try{
    const {stdout}=await run('/usr/bin/python3',['-I','-S','-c',program,data],{timeout:9000,maxBuffer:4096})
    return hostReport(JSON.parse(stdout))
  }catch{return hostReport(null)}
}

export const confirmHostScript=`on run argv
  set actionLabel to "已确认空闲，重启"
  set response to display dialog (item 1 of argv) with title "账号调度台 · 重启远端 CodexHost" buttons {"取消", actionLabel} default button "取消" cancel button "取消" with icon caution giving up after 65
  if gave up of response then return "cancel"
  if button returned of response is actionLabel then return "approve"
  return "cancel"
end run`

export async function confirmHost(label){
  const body=['目标设备　'+label,'','将重启这台设备的 CodexHost 共享后台。所有工作区可能断开，运行中的任务会被中断。','',
    '按标准目录 ~/.codex 读取登录。若使用自定义启动参数或登录目录，请取消并在目标设备上处理。','',
    '请确认这台设备没有运行中的任务。不会重启整台开发机，也不会重启本机后台。'].join('\n')
  try{
    const {stdout}=await run('/usr/bin/osascript',['-e',confirmHostScript,'--',body],{timeout:70000,maxBuffer:1024})
    return stdout.trim()==='approve'
  }catch(e){
    if(e.killed||e.stderr?.includes('(-128)'))return false
    throw Error('prompt')
  }
}

const refusals={
  BUSY:'设备正在进行其他操作，未重启。',
  UNSUPPORTED:'未能确认远端安装支持安全重启，未执行。',
  CHANGED:'远端后台或账号在确认期间已变化，未重启。请刷新登录。',
  LOGIN_CHANGED:'设备登录在确认期间已变化，未重启。请刷新登录。',
  CHECK_FAILED:'无法核对远端后台和登录，未重启。请刷新登录。'
}
export function restartReply(packet,prior,expectedEmail){
  if(typeof packet?.code==='string'&&Object.hasOwn(refusals,packet.code))
    return {outcome:'refused',notice:refusals[packet.code]}
  if(packet?.code==='ALIGNED'){
    const host=hostReport(packet.host,Date.now(),true)
    if(host.generation&&host.generation===prior.generation&&host.email?.toLowerCase()===expectedEmail.toLowerCase())
      return {outcome:'aligned',host,notice:'确认期间，后台账号已与设备登录一致。本次没有重启。'}
    return {outcome:'refused',notice:refusals.CHANGED}
  }
  if(packet?.code==='RESTARTED'){
    const host=hostReport(packet.host,Date.now(),true)
    if(host.generation&&host.generation!==prior.generation){
      const same=host.email?.toLowerCase()===expectedEmail.toLowerCase()
      const detail=!host.email?'后台账号待核对，请刷新登录。':same?'后台账号与设备登录一致。':'后台账号仍与设备登录不一致，请先检查目标设备的登录。'
      return {outcome:'restarted',host,notice:'远端 CodexHost 已重启。'+detail}
    }
  }
  if(packet?.code==='RECHECK')return {outcome:'recheck',notice:'远端 CodexHost 已重启，登录仍待核对。请刷新登录。'}
  return {outcome:'uncertain',notice:'没有收到完整的重启结果。请刷新登录核对后台，暂勿重复重启。'}
}
export async function restartRemote([command,...args],prior,expectedEmail){
  try{
    const {stdout}=await run(command,args,{timeout:148000,maxBuffer:16384})
    return restartReply(JSON.parse(stdout.trim().split('\n').at(-1)),prior,expectedEmail)
  }catch{return restartReply(null)}
}
