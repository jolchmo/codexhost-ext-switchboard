import {percent} from '../shared/quota.mjs'
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')

function quota(w){
  const time=Number.isFinite(w.reset)?new Date(w.reset):null
  const reset=time?(time.getTime()<=Date.now()?'到期，请刷新':time.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})+' 重置'):'重置时间未知'
  const label=w.label==='周'?'每周':w.label
  const color=w.left<=10?'low':w.left<=30?'mid':'ok'
  return `<div class="sb-window ${color}"><span>${esc(label)}剩余</span><b>${esc(percent(w.left))}</b>
    <meter aria-label="${esc(label)}剩余" min="0" max="100" value="${esc(w.left)}"></meter>
    <span class="sb-time">${esc(reset)}</span></div>`
}

// When the provider omits one window, keep the other one in its own column.
// A missing percentage must not be displayed as zero.
export function quotaColumns(rows){
  const periods=['5 小时','周']
  const windows=rows.map(row=>row.windows||[])
  const paired=periods.every(label=>windows.some(ws=>ws.some(w=>w.label===label)))&&
    windows.every(ws=>ws.every(w=>periods.includes(w.label))&&new Set(ws.map(w=>w.label)).size===ws.length)
  return row=>{
    if(!row.windows?.length)return '<small>'+(row.pending?'验证后可查看额度':row.status==='login'?'登录后可查看额度':row.status==='missing'?'未找到 CLI':row.status==='signed'&&!row.quotaProblem?'尚未读取额度':row.status==='empty'?'当前额度不可用':'暂无额度数据')+'</small>'
    if(!paired)return row.windows.map(quota).join('')
    return periods.map(label=>{
      const w=row.windows.find(w=>w.label===label)
      return w?quota(w):`<div class="sb-window sb-absent"><span>${label==='周'?'每周':label}剩余</span><b>—</b><span class="sb-time">暂无数据</span></div>`
    }).join('')
  }
}
