const reasons={
  platform:'账号调度台 0.9.2 需要 macOS 主机。请在 Mac 上运行 CodexHost。',
  expired:'操作已过期或插件刚刚重载，请刷新账号列表后重试。',
  invalid:'请求格式无效，请重新打开调度台。',
  busy:'正在处理其他操作，请稍后重试。',
  unsupported:'此账号或设备暂不支持该操作，请刷新登录状态。',
  'network config':'设备的调度台网络设置无效，未继续操作。',
  'invalid target':'设备配对已变化，请重新打开调度台选择设备。',
  failed:'操作未完成，请核对设备状态及登录方式。'
}
async function invoke(api,params){
  try{return await api.backend.invoke('task',params)}
  catch{throw Object.assign(Error('host unavailable'),{transport:true})}
}
const stages={
  connecting:'正在连接目标设备，核对备用登录…',
  authorizing:'请在 Mac 上完成浏览器授权。可在授权窗口取消，完成后窗口会自动关闭。',
  checking:'已收到登录结果，正在核对邮箱和重复账号…',
  saved:'备用登录已保存，正在更新目标设备的账号列表…',
  switching:'已确认。正在核对原账号和目标账号，再切换设备登录…',
  swapped:'设备登录已切换，正在核对结果…',
  reloading:'设备登录已切换。正在核对远端后台，需要时会重启…'
}
export async function request(api,method,params,onProgress){
  let result=await invoke(api,{method,params})
  const end=Date.now()+(params.op==='switch'?350000:params.op==='reloadHost'?245000:['link','add','login','reauth'].includes(params.op)?560000:210000)
  let stage=''
  for(let delay=100;result?.key;delay=Math.min(800,delay*1.5)){
    if(Date.now()>end)throw Object.assign(Error(),{notice:'后台仍未返回结果，请先刷新目标设备核对，避免重复操作。'})
    await new Promise(resolve=>setTimeout(resolve,delay))
    try{result=await invoke(api,{key:result.key})}
    catch(error){
      if(stage==='reloading'||stage==='swapped')error.notice='设备登录已切换，连接中断。请刷新登录核对后台，暂勿重复操作。'
      if(stage==='saved')error.notice='授权已保存。请刷新目标设备的登录核对，暂勿重复授权。'
      throw error
    }
    if(result?.key&&stage!==result.stage&&Object.hasOwn(stages,result.stage)){
      stage=result.stage
      onProgress?.(stages[stage])
    }
  }
  if(!result||result.error)throw Object.assign(Error(),{notice:reasons[result?.error]||reasons.failed})
  return result.value
}
