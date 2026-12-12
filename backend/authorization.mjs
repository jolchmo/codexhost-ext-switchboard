import {spawn} from 'node:child_process'

// Private stdin only. The script is fixed and neither the challenge nor the
// browser URL is passed in argv, copied to a pasteboard, or sent to a renderer.
export const authorizationDialog=String.raw`ObjC.import('AppKit')
function run() {
  var data=$.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  var msg=JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data,$.NSUTF8StringEncoding)))
  var app=Application.currentApplication()
  app.includeStandardAdditions=true
  var name=msg.kind==='codex'?'Codex':'Antigravity'
  var text='目标设备　'+msg.device+'\n\n'
  var opts={withTitle:'账号调度台 · '+name+' 独立授权',buttons:['取消授权'],cancelButton:'取消授权',givingUpAfter:300}
  if(msg.local){
    text+='请在浏览器中登录。完成后此窗口自动关闭。\n\n取消后不会替换已有登录。'
  }else{
    var google=msg.kind==='agy'
    var address=google?msg.challenge:'https://auth.openai.com/codex/device'
    if(!$.NSWorkspace.sharedWorkspace.openURL($.NSURL.URLWithString(address)))return 'FAILED'
    if(google){
      text+='请在 Google 官方页面完成登录，再将授权码粘贴到这里。仅发送至上述设备的 Antigravity CLI。'
      opts.buttons=['取消授权','提交授权码']
      opts.defaultAnswer=''
      opts.hiddenAnswer=true
    }else{
      text+='在 auth.openai.com/codex/device 输入设备码\n\n                '+msg.challenge+'\n\n仅在你主动登录这台设备时输入。请勿将设备码发给他人。\n\n完成后此窗口自动关闭。'
      opts.buttons=['取消授权','重新打开授权页']
    }
  }
  var end=Date.now()+300000
  try{
    while(Date.now()<end){
      opts.givingUpAfter=Math.max(1,Math.ceil((end-Date.now())/1000))
      app.activate()
      var reply=app.displayDialog(text,opts)
      if(reply.gaveUp)return 'TIMEOUT'
      if(google)return 'CODE '+reply.textReturned.trim()
      if(!msg.local)$.NSWorkspace.sharedWorkspace.openURL($.NSURL.URLWithString(address))
    }
    return 'TIMEOUT'
  }catch(e){return e.errorNumber===-128?'CANCELED':'FAILED'}
}`

export function validChallenge(kind,value){
  if(typeof value!=='string')return false
  if(kind==='codex')return /^[A-Za-z0-9-]{6,24}$/.test(value)
  if(kind!=='agy'||value.length>8300||!/^https:\/\/accounts\.google\.com\/o\/oauth2\/(?:v2\/)?auth\?[!-~]+$/.test(value))return false
  try{
    const u=new URL(value)
    return !u.hash&&!u.username&&!u.password&&u.searchParams.get('response_type')==='code'&&
      /^[\w-]+\.apps\.googleusercontent\.com$/.test(u.searchParams.get('client_id')||'')
  }catch{return false}
}

function prompt(message,done){
  const child=spawn('/usr/bin/osascript',['-l','JavaScript','-e',authorizationDialog],{stdio:['pipe','pipe','ignore']})
  let closed=false,reply=''
  child.stdin.on('error',()=>{})
  child.on('error',()=>{})
  child.stdout.setEncoding('utf8')
  child.stdout.on('data',s=>{
    if(reply.length+s.length>4100){reply='FAILED';child.kill()}
    else reply+=s
  })
  child.on('close',code=>{if(!closed)done(code===0?reply.trim():'FAILED')})
  child.stdin.end(JSON.stringify(message))
  return ()=>{
    closed=true
    if(child.exitCode!==null||child.signalCode!==null)return
    child.kill()
    const force=setTimeout(()=>child.kill('SIGKILL'),1200)
    child.once('close',()=>clearTimeout(force))
  }
}

const failures={
  FULL:'备用账号已达上限，请先移出不用的账号。',
  CHANGED:'备用账号已变化，未覆盖。请刷新登录。',
  DUPLICATE:'这台设备已有该账号，未重复添加。',
  IDENTITY:'授权邮箱与所选账号不同，未保存。请在浏览器中选择相同邮箱。',
  NODE:'设备配对已变化，未保存登录。',
  MISSING:'设备缺少官方 CLI，请检查安装。',
  TIMEOUT:'授权已超时，请重新开始。',
  CANCELED:'已取消授权，原登录未改变。',
  DEVICE:'设备码登录不可用，请检查 Codex CLI 版本和账号的设备码授权设置。',
  PERMISSION:'备用目录或登录文件权限异常，未保存。',
  BUSY:'设备正在处理其他操作，请稍后重试。',
  NETWORK:'设备网络不可用，请检查连接。',
  AUTH:'官方授权未完成，请核对账号后重试。',
  PROMPT:'无法打开 Mac 授权窗口或浏览器，已取消。',
  CLI:'设备未返回可识别的官方授权信息，已取消。'
}
const failure=code=>({saved:false,unchanged:true,notice:Object.hasOwn(failures,code)?failures[code]:'授权未完成，请检查官方 CLI 和设备连接。'})
const uncertain=()=>({saved:false,unchanged:false,notice:'未收到完整的保存回执，请刷新目标设备的登录，暂勿重复授权。'})

// The Mac releases the prompt as soon as the CLI completes. A final save
// handshake stops a lost connection from silently replacing a backup.
export function authorizeRemote([file,...args],kind,slot,device,canSave,progress=()=>{}){
  return new Promise(resolve=>{
    const child=spawn(file,args,{stdio:['pipe','pipe','ignore']})
    let pending='',phase='start',problem='',closeDialog,force,timer
    const stopDialog=()=>{closeDialog?.();closeDialog=null}
    const abort=why=>{
      if(problem||phase==='done'||phase==='closed')return
      problem=why
      stopDialog()
      child.stdin.end()
      force=setTimeout(()=>child.kill('SIGKILL'),4000)
    }
    timer=setTimeout(()=>abort('TIMEOUT'),470000)
    child.stdin.on('error',()=>{})
    child.on('error',()=>abort('NETWORK'))
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',chunk=>{
      if(problem)return
      pending+=chunk
      if(pending.length>32768)return abort('CLI')
      const lines=pending.split('\n')
      pending=lines.pop()
      for(const line of lines){
        if(problem)break
        const [type,ref,tool,value,...extra]=line.trim().split(' ')
        if(!type.startsWith('SB_'))continue
        if(ref!==slot||extra.length)return abort('CLI')
        if(type==='SB_ERROR')return abort(tool||'CLI')
        if(type==='SB_AUTH'&&phase==='start'&&kind===tool&&validChallenge(tool,value)){
          phase='waiting'
          progress('authorizing')
          closeDialog=prompt({kind,device,challenge:value},answer=>{
            if(phase!=='waiting')return
            if(kind==='agy'&&/^CODE [A-Za-z0-9./_~+=-]{6,4000}$/.test(answer))child.stdin.write(answer+'\n')
            else abort(answer==='TIMEOUT'?'TIMEOUT':answer==='CANCELED'?'CANCELED':'PROMPT')
          })
        }else if(type==='SB_SIGNED'&&phase==='waiting'){
          stopDialog()
          phase='verifying'
          progress('checking')
        }else if(type==='SB_VERIFY'&&phase==='verifying'){
          phase='checking'
          Promise.resolve().then(canSave).then(valid=>{
            if(!valid)return abort('NODE')
            if(phase!=='checking'||problem)return
            phase='saving'
            child.stdin.end('SAVE '+slot+'\n')
          }).catch(()=>abort('NODE'))
        }else if(type==='SB_SAVED'&&phase==='saving'){
          phase='done'
        }else return abort('CLI')
      }
    })
    child.once('close',()=>{
      clearTimeout(timer);clearTimeout(force)
      stopDialog()
      if(phase==='done')resolve({saved:true})
      else if(phase==='saving')resolve(uncertain())
      else resolve(failure(problem||'NETWORK'))
      phase='closed'
    })
  })
}

// The local official CLI handles its browser callback itself. Standard IO is
// private and discarded. Only a cancellable native progress dialog is shown.
// Keep a pipe to the Mac worker. If the worker is replaced during a login,
// EOF also stops this specific pending CLI instead of leaving a callback open.
export const localSupervisor=String.raw`
import sys,subprocess,time,select,os
if sys.argv[1] not in ('codex','agy'): sys.exit(2)
os.umask(0o077)
try:
    proc=subprocess.Popen([sys.argv[1],'login'],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
except FileNotFoundError: sys.exit(127)
try:
    end=time.monotonic()+310
    while proc.poll() is None:
        if time.monotonic()>=end: sys.exit(124)
        if select.select([sys.stdin],[],[],0.2)[0]: sys.exit(125)
    sys.exit(proc.returncode)
finally:
    if proc.poll() is None:
        proc.terminate()
        try: proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
`
export function localLogin(kind,options){
  return new Promise(resolve=>{
    const child=spawn('/usr/bin/python3',['-I','-S','-c',localSupervisor,kind],{...options,stdio:['pipe','ignore','ignore']})
    child.stdin.on('error',()=>{})
    let problem='',force,closeDialog
    const stop=reason=>{
      if(problem)return
      problem=reason
      closeDialog?.()
      closeDialog=null
      child.stdin.end()
      force=setTimeout(()=>child.kill('SIGKILL'),3500)
    }
    const timer=setTimeout(()=>stop('TIMEOUT'),310000)
    child.on('error',()=>{problem='MISSING'})
    child.on('spawn',()=>{
      closeDialog=prompt({kind,device:'本机 Mac',local:true},value=>stop(value==='CANCELED'?value:value==='TIMEOUT'?value:'PROMPT'))
    })
    child.once('close',code=>{
      clearTimeout(timer);clearTimeout(force)
      closeDialog?.()
      resolve(!problem&&code===0?{saved:true}:failure(problem||(code===127?'MISSING':code===124?'TIMEOUT':'AUTH')))
    })
  })
}
