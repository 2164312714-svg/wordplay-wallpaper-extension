const params = new URL(location.href).searchParams
const nonce = params.get('nonce') || ''
const extensionOrigin = params.get('origin') || ''
const host = document.querySelector('#media')
const contentUrl = new URL('../web-content.html', import.meta.url)
let current

function respond(data) {
  if (extensionOrigin) parent.postMessage({ ...data, nonce }, extensionOrigin)
}

function discardCurrent() {
  if (!current) return
  clearTimeout(current.timer)
  current.frame.remove()
  current = null
}

function startContent(record, requestId) {
  discardCurrent()
  host.replaceChildren()
  const frame = document.createElement('iframe')
  frame.className = 'wallpaper-media wallpaper-web'
  frame.title = record.title
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('referrerpolicy', 'no-referrer')
  const pending = { frame, requestId, record, timer: null }
  pending.timer = setTimeout(() => {
    if (current !== pending) return
    respond({ type: 'WP_WEB_SANDBOX_RESULT', requestId, ok: false, error: '网页壁纸加载超时' })
    discardCurrent()
  }, 25000)
  current = pending
  host.append(frame)
  frame.src = contentUrl.href
}

window.addEventListener('message', event => {
  const data = event.data
  if (event.source === parent && event.origin === extensionOrigin && event.isTrusted && data?.nonce === nonce) {
    if (data.type === 'WP_WEB_VISIBILITY') {
      if (current) {
        current.frame.hidden = data.visible !== true
        current.frame.contentWindow?.postMessage({ type: 'WP_WEB_VISIBILITY', visible: data.visible === true }, '*')
      }
      return
    }
    if (data.type === 'WP_WEB_LOAD' && data.version === 1) startContent(data.record, data.requestId)
    return
  }

  if (!current || event.source !== current.frame.contentWindow || event.origin !== 'null' || !event.isTrusted) return
  if (data?.type === 'WP_WEB_CONTENT_READY') {
    current.frame.contentWindow.postMessage({ type: 'WP_WEB_CONTENT_LOAD', version: 1, nonce,
      requestId: current.requestId, record: current.record }, '*')
  } else if (data?.type === 'WP_WEB_CONTENT_RESULT' && data.requestId === current.requestId && data.nonce === nonce) {
    const requestId = current.requestId
    clearTimeout(current.timer)
    if (data.ok) respond({ type: 'WP_WEB_SANDBOX_RESULT', requestId, ok: true })
    else respond({ type: 'WP_WEB_SANDBOX_RESULT', requestId, ok: false, error: data.error || '网页壁纸加载失败' })
  }
})

window.addEventListener('pagehide', discardCurrent)
if (nonce && extensionOrigin) respond({ type: 'WP_WEB_SANDBOX_READY' })
