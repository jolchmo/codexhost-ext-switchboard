const reasons={
  platform:'账号调度台 0.9.1 需要 macOS 主机。请在 Mac 上运行 CodexHost。',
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
export async function request(api,method,params){
  let result=await invoke(api,{method,params})
  const end=Date.now()+210000
  for(let delay=100;result?.key;delay=Math.min(800,delay*1.5)){
    if(Date.now()>end)throw Object.assign(Error(),{notice:'后台仍未返回结果，请先刷新目标设备核对，避免重复操作。'})
    await new Promise(resolve=>setTimeout(resolve,delay))
    result=await invoke(api,{key:result.key})
  }
  if(!result||result.error)throw Object.assign(Error(),{notice:reasons[result?.error]||reasons.failed})
  return result.value
}
