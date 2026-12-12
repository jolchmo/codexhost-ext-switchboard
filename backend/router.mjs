const pct = n => Math.max(0,Math.min(100,n))
const resetTime = n => Number.isFinite(n)&&Math.abs(n)<=8.64e15?n:null
export function codexQuota(r) {
  const bucket = r?.rateLimitsByLimitId?.codex ?? r?.rateLimits
  const plan=typeof bucket?.planType==='string'?bucket.planType.replaceAll('_',' '):''
  const windows = [bucket?.primary,bucket?.secondary].filter(v=>Number.isFinite(v?.usedPercent))
    .map(v=>({label:v.windowDurationMins===10080?'周':v.windowDurationMins===300?'5 小时':'额度',left:pct(100-v.usedPercent),reset:Number.isFinite(v.resetsAt)?resetTime(v.resetsAt*1000):null}))
  if (r?.ordinaryUsageAllowed === false || bucket?.spendControlReached || bucket?.rateLimitReachedType)
    return {status:'empty',left:0,windows,plan}
  if (r?.ordinaryUsageAllowed!==true || !windows.length) return {status:'unknown',windows,plan}
  return {...result(windows),plan}
}
function result(windows) {
  const left = Math.min(...windows.map(w=>w.left))
  return {status:left>0?'ready':'empty',left,windows}
}
export function agyQuota(r, group) {
  const g=r?.command?.data?.groups?.find(g=>group==='gemini'?/^gemini/i.test(g.name):/claude|gpt/i.test(g.name))
  const windows=(g?.buckets||[]).filter(b=>Number.isFinite(b?.remaining_fraction)).map(b=>({
    label:b.window==='weekly'?'周':['5h','five_hour'].includes(b.window)?'5 小时':typeof b.window==='string'&&b.window?b.window:'额度',
    left:pct(b.remaining_fraction*100),reset:resetTime(Date.parse(b.reset_time))
  }))
  return windows.length?result(windows):{status:'unknown'}
}
export {choose} from '../shared/quota.mjs'
