// Only the renderer's placement preference is shared. Moving the shortcut never
// invalidates account data or invokes the backend.
const key='switchboard.position'
const normalize=value=>value==='side'?'side':'composer'
export function position(){
  try{return normalize(localStorage.getItem(key))}catch{return 'composer'}
}
export function watchPosition(fn){
  const change=e=>fn(normalize(e.detail))
  const storage=e=>{if(e.key===key||e.key===null)fn(position())}
  window.addEventListener(key,change)
  window.addEventListener('storage',storage)
  return ()=>{
    window.removeEventListener(key,change)
    window.removeEventListener('storage',storage)
  }
}
function positionControl(current){
  return `<div class="sb-position" role="group" aria-label="快捷入口位置"><span>入口位置</span><div>
    <button type="button" data-position="side" aria-pressed="${current==='side'}">窗口右侧</button>
    <button type="button" data-position="composer" aria-pressed="${current==='composer'}" title="显示在 AI 额度右侧">输入框下方</button>
  </div><small>回到对话后，入口显示在 AI 额度右侧</small></div>`
}
export function bindPosition(root){
  let current=position()
  function pick(e){
    const button=e.target.closest('button[data-position]')
    if(!button||button.disabled||button.dataset.position===current)return
    const value=normalize(button.dataset.position)
    try{localStorage.setItem(key,value)}catch{}
    window.dispatchEvent(new CustomEvent(key,{detail:value}))
  }
  const stop=watchPosition(value=>{
    current=value
    for(const b of root.querySelectorAll('button[data-position]'))
      b.setAttribute('aria-pressed',String(b.dataset.position===value))
  })
  root.addEventListener('click',pick)
  return {render:()=>positionControl(current),stop(){stop();root.removeEventListener('click',pick)}}
}
