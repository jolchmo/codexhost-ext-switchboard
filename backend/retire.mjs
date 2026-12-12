import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
const run=promisify(execFile)

// The browser can start the review, but only the paired Mac owner can approve it.
export const confirmRetireScript=`on run argv
  set msg to item 1 of argv
  set actionName to item 2 of argv
  set response to display dialog msg with title "账号调度台 · 移出备用账号" buttons {"取消", actionName} default button "取消" cancel button "取消" with icon caution giving up after 75
  if gave up of response then return "cancel"
  if button returned of response is actionName then return "approve"
  return "cancel"
end run`

export async function confirmRetire(label,kind,row){
  const action='移出列表'
  const effect='仅从列表移出，登录文件会保留在目标设备。'
  const account=row.name+' · '+(row.email||'邮箱未确认')+' · 编号 '+row.id.slice(-6)
  const message=[label+' · '+(kind==='codex'?'Codex':'Antigravity'),account,'',effect,'设备当前账号和其他备用账号保持不变。'].join('\n')
  try{
    const {stdout}=await run('/usr/bin/osascript',['-e',confirmRetireScript,'--',message,action],{timeout:80000})
    return stdout.trim()==='approve'
  }catch(e){
    if(e.killed||e.stderr?.includes('(-128)'))return false
    throw Error('prompt')
  }
}

export async function retireBackup([file,...args],id){
  let output
  try{output=(await run(file,args,{timeout:18000,maxBuffer:16384})).stdout}
  catch(error){output=error.stdout||''}
  const line=output.trim().split('\n').at(-1)
  if(line==='RETIRED '+id)return {retired:true,notice:'已移出备用账号，登录文件仍保留在目标设备。'}
  const prefix='SB_ERROR '+id+' '
  if(line.startsWith(prefix)){
    const code=line.slice(prefix.length)
    const reasons={
      CHANGED:'备用登录已变化或目录异常，请刷新核对。',
      NODE:'目标设备身份与配对记录不符。',
      BUSY:'目标设备正在处理另一次登录操作，请稍后再试。',
      PERMISSION:'目标设备文件权限异常，请检查备用目录。'
    }
    if(Object.hasOwn(reasons,code))return {notice:reasons[code]}
  }
  return {notice:'未收到移出确认，请先核对目标设备，勿重复操作。'}
}
