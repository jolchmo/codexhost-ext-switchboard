// The same freshness rule drives the probe cache, recommendations and open views.
export const maxAge = 60_000

export function expiresAt(row) {
  if (row.invalidated) return 0
  let end = Number.isFinite(row.checked) ? row.checked + maxAge : Infinity
  for (const window of row.windows ?? []) {
    if (Number.isFinite(window.reset)) end = Math.min(end, window.reset)
  }
  return end
}

export const stale = (row, now = Date.now()) => expiresAt(row) <= now

export function eligible(row, reserve = 0, now = Date.now()) {
  return !row.paused && !row.pending && row.status === 'ready' &&
    Number.isFinite(row.left) && row.left > reserve && !stale(row, now)
}

export function choose(rows, mode, reserve = 0, now = Date.now()) {
  if (mode === 'manual') return null
  const pool = rows.filter(row => eligible(row, reserve, now))
  if (mode === 'priority') return pool[0] ?? null
  return pool.sort((a,b) => b.left - a.left || Number(!!b.primary) - Number(!!a.primary) || (a.last || 0) - (b.last || 0))[0] ?? null
}

// Re-evaluate when a visible result expires. Never issue a background quota query.
export function onExpiry(rows, callback) {
  const now = Date.now()
  const next = Math.min(...rows.map(expiresAt).filter(time => time > now))
  if (!Number.isFinite(next)) return () => {}
  const timer = setTimeout(callback, Math.min(next - now + 1, 2_147_483_647))
  return () => clearTimeout(timer)
}

export const percent = n => Number.isFinite(n) ? (n > 0 && n < 1 ? '<1' : Math.floor(n)) + '%' : '—'

// Manual switches are allowed below the reserve, but the same caution is shown at every entry point.
export function switchWarning(row, reserve, now = Date.now()) {
  const q = row.quota || row
  if (stale(q, now)) return '目标账号的额度已过期，请刷新后再核对。'
  if (q.status === 'empty') return '目标账号的额度已耗尽。'
  if (q.status === 'ready' && q.left <= reserve) return '目标账号的余量未超过保留线。'
  if (row.paused) return '这个账号已暂停推荐，仍可手动切换。'
  if (q.status === 'unknown' || q.status === 'signed') return '目标账号的额度尚未确认。'
  return ''
}
