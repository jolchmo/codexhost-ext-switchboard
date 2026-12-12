import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {hostReport,restartReply} from './host.mjs'

const run=promisify(execFile)
export const confirmSwitchScript=`on run argv
  set actionLabel to item 2 of argv
  set response to display dialog (item 1 of argv) with title "账号调度台 · 切换远端账号" buttons {"取消", actionLabel} default button "取消" cancel button "取消" with icon caution giving up after 65
  if gave up of response then return "cancel"
  if button returned of response is actionLabel then return "approve"
  return "cancel"
end run`

export async function confirmSwitch(label,kind,account,restart){
  const title=restart?'已确认空闲，切换并重启':'确认切换登录'
  const body=['目标设备　'+label,'切换到　'+(kind==='codex'?'Codex':'Antigravity')+' · '+account.name+'（编号 '+account.id.slice(-6)+'）',
    '', '原账号保留为备用。共用该登录的应用也会受影响。',
    restart?'核对登录后，将重启这台设备的 CodexHost 共享后台。所有工作区会短暂断开，运行中的任务会中断。\n\n使用标准目录 ~/.codex。若有自定义目录或启动参数，请取消。':
      kind==='codex'?'仅更新设备登录，不重启共享后台。新任务仍可能消耗原账号的额度。':'请先结束相关任务。正在运行的应用可能仍使用原账号。'].join('\n')
  try{
    const {stdout}=await run('/usr/bin/osascript',['-e',confirmSwitchScript,'--',body,title],{timeout:70000,maxBuffer:1024})
    return stdout.trim()==='approve'
  }catch(e){
    if(e.killed||e.stderr?.includes('(-128)'))return false
    throw Error('prompt')
  }
}

const declined={
  CHANGED:'设备登录已变化，未切换。请刷新登录。',
  HOST_CHANGED:'远端后台已变化，未切换也未重启。请刷新登录。',
  NODE:'设备配对不匹配，未切换。',
  BUSY:'设备正在进行其他操作，未切换。',
  RESTORED:'切换核对失败，已恢复原登录并核对，未重启。',
  PERMISSION:'登录文件路径或权限异常，未切换。',
  UNSUPPORTED:'设备不支持安全交换，未切换。'
}

export function switchReply(stdout,kind,account,prior,restart){
  const lines=String(stdout||'').trim().split(/\r?\n/)
  const slot=account.id
  const marker=lines.indexOf('SWITCHED '+slot)
  if(marker<0){
    const [type,ref,code]=lines.at(-1).split(' ')
    if(type==='SB_ERROR'&&ref===slot&&Object.hasOwn(declined,code))return {outcome:'refused',notice:declined[code]}
    return {outcome:'uncertain',notice:'未能核对切换结果。请先刷新登录，暂勿重复操作。'}
  }
  const prefix='设备登录已切换，原账号已保留。'
  const uncertain={outcome:'uncertain',swapped:true,notice:prefix+(restart?'未收到完整的重启结果。':'未收到完整回执。')+'请先刷新登录，暂勿重复操作。'}
  let packet
  try{packet=JSON.parse(lines[marker+1])}catch{return uncertain}
  if(packet?.slot!==slot||typeof packet.revision!=='string'||!/^[a-f0-9]{64}$/.test(packet.revision))return uncertain
  const result={swapped:true,revision:packet.revision}
  if(restart){
    const response=restartReply(packet,prior,account.email)
    const confirmed=!!response.host?.email&&response.host.email.toLowerCase()===account.email.toLowerCase()
    return {...result,...response,confirmed,notice:prefix+response.notice}
  }
  if(packet.code!=='LOGIN')return uncertain
  if(kind==='agy')return {...result,confirmed:true,outcome:'login',notice:prefix+'请核对 Antigravity 账号。'}
  const host=hostReport(packet.host,Date.now(),true)
  const aligned=host.email?.toLowerCase()===account.email.toLowerCase()
  const detail=aligned?'后台账号与设备登录一致。':host.email?'后台仍使用其他账号。':'后台账号待核对，请先刷新登录。'
  return {...result,confirmed:true,outcome:'login',host,notice:prefix+'未重启后台。'+detail}
}

export async function switchRemote([file,...args],kind,account,prior,approval,progress=()=>{}){
  let stdout
  try{
    const task=run(file,args,{timeout:approval.mode==='restart'?245000:120000,maxBuffer:16384})
    let fragment=''
    task.child.stdout.on('data',chunk=>{
      fragment+=chunk
      const lines=fragment.split('\n')
      fragment=lines.pop()
      if(lines.includes('SWITCHED '+account.id))progress(approval.mode==='restart'?'reloading':'swapped')
    })
    task.child.stdin.on('error',()=>{})
    task.child.stdin.end(JSON.stringify(approval)+'\n')
    stdout=(await task).stdout
  }catch(e){stdout=e.stdout}
  return switchReply(stdout,kind,account,prior,approval.mode==='restart')
}
