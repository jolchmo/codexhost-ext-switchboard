const esc=v=>String(v??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')

export function recoveryReview(panel,row,device,tool,name,button){
  const login=panel.op==='reauth'
  const title=login?'重新授权':'移出备用账号'
  const target=[device,tool,name(row),'编号 '+esc(row.id.slice(-6))].join(' · ')
  const body=login?
    '在 Mac 终端完成目标设备的独立登录。原邮箱无法确认，请核对授权时选择的账号。验证成功后只更新这条备用登录，当前账号不变。':
    '只从这台设备的备用列表移出，保留登录文件和历史。当前账号不变。要再次使用，请重新添加。'
  return `<div class="sb-review sb-recovery" role="region" aria-label="${title}">
    <section><h3>${title}</h3>${button('cancel','取消')}</section>
    <small>${target}</small><p class="sb-impact">${body}</p>
    ${button('confirm',login?'打开 Mac 终端':'在 Mac 上确认移出','',login?'primary':'')}</div>`
}
