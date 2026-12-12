// Changes invalidate local views only. Never send identities, tickets or account data.
const changeKey = 'switchboard.changed'
const privacyKey = 'switchboard.hideEmail'

export function hiddenEmail(fallback = false) {
  try { return localStorage.getItem(privacyKey) === '1' } catch { return fallback }
}

export function setHiddenEmail(hidden) {
  try { localStorage.setItem(privacyKey, hidden ? '1' : '0') } catch {}
  window.dispatchEvent(new CustomEvent(privacyKey, {detail: hidden}))
}

const sources = new WeakMap()
function sourceId(owner) {
  if (!sources.has(owner)) sources.set(owner, Symbol())
  return sources.get(owner)
}

export function changed(kind, source, reason='account') {
  const value = (kind || '') + '/' + reason + '/' + Date.now() + '/' + Math.random()
  try { localStorage.setItem(changeKey, value) } catch {}
  window.dispatchEvent(new CustomEvent('switchboard-changed', {detail: {kind, reason, source: sourceId(source)}}))
}

export function listen(source, onChange, onPrivacy) {
  const controller = new AbortController()
  const options = {signal: controller.signal}
  window.addEventListener('switchboard-changed', event => {
    if (event.detail?.source !== sourceId(source)) onChange(event.detail?.kind, event.detail?.reason)
  }, options)
  window.addEventListener(privacyKey, event => onPrivacy(event.detail === true), options)
  window.addEventListener('storage', event => {
    if (event.key === privacyKey || event.key === null) onPrivacy(hiddenEmail())
    if (event.key === changeKey) {
      const [kind, reason] = (event.newValue || '').split('/')
      onChange(kind,reason)
    }
  }, options)
  return () => controller.abort()
}

// Older installs assigned this name to the original login on the first switch.
// Its label must still make sense after switching back. Keep saved names intact.
export function accountAlias(row) {
  return row?.name === '原默认账号' ? '原主账号' : row?.name
}

export function accountName(row, hidden, fallback = '未登录') {
  if (!hidden && row?.email) return row.email
  if (hidden && row?.name?.includes('@')) return row.primary ? '当前账号' : '备用账号'
  return accountAlias(row) || fallback
}
