import { getValue } from './core/storage.js'
import { loadMedia, validateSelection } from './core/media.js'
import { isAllowedSite } from './core/policy.js'

const params = new URL(location.href).searchParams
const origin = params.get('origin'), nonce = params.get('nonce')
const validParent = isAllowedSite(origin) && nonce && nonce.length <= 100 && window.parent !== window
const host = document.querySelector('#media')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
let current, token, ticket = 0, suspended = false, pending

function notify(active, error = '', requestId) {
  if (validParent) parent.postMessage({ type: 'WP_WALLPAPER_READY', version: 1, nonce, active, error,
    token: token || '', ...(requestId ? { requestId } : {}) }, origin)
}
function syncVideo() {
  const hidden = suspended || document.hidden || motion.matches
  if (current?.kind === 'web') { current.setVisible?.(!hidden); return }
  const node = current?.node
  if (node?.tagName !== 'VIDEO') return
  if (hidden) node.pause()
  else if (node.paused) void node.play().catch(() => {})
}
async function refresh(requestId) {
  const id = ++ticket
  pending?.abort(); pending = new AbortController()
  try {
    const [record, paused] = await Promise.all([getValue('current'), getValue('paused')])
    if (id !== ticket) return
    if (!validateSelection(record) || paused) { current?.dispose(); current = null; token = null; notify(false, '', requestId); return }
    if (token === record.token) { notify(true, '', requestId); syncVideo(); return }
    const candidate = await loadMedia(host, record, { signal: pending.signal })
    if (id !== ticket) { candidate.dispose(); return }
    current?.dispose(); current = candidate; token = record.token
    syncVideo(); notify(true, '', requestId)
  } catch (error) { if (id === ticket) notify(Boolean(current), error.message || '本地壁纸读取失败', requestId) }
}
if (validParent) {
  window.addEventListener('message', event => {
    if (!event.isTrusted || event.source !== parent || event.origin !== origin || event.data?.nonce !== nonce || event.data?.version !== 1) return
    if (event.data.type === 'WP_WALLPAPER_REFRESH') void refresh(event.data.requestId)
    if (event.data.type === 'WP_WALLPAPER_VISIBILITY') { suspended = event.data.hidden === true; syncVideo() }
  })
  document.addEventListener('visibilitychange', syncVideo)
  motion.addEventListener('change', syncVideo)
  window.addEventListener('pagehide', () => { ++ticket; pending?.abort(); current?.dispose(); current = null; token = null })
  window.addEventListener('pageshow', event => { if (event.persisted) void refresh() })
  void refresh()
}
