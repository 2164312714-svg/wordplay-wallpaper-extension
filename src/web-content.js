import { renderWebWallpaper } from './core/web-wallpaper.js'

let nonce = '', requestId = '', current

function report(data) {
  if (nonce) parent.postMessage({ ...data, nonce, requestId }, '*')
}

function setVisible(visible) {
  for (const media of document.querySelectorAll('video, audio')) {
    if (!visible) media.pause()
    else if (media instanceof HTMLVideoElement) void media.play().catch(() => {})
  }
}

async function onMessage(event) {
  const data = event.data
  if (event.source !== parent || event.origin !== 'null' || !event.isTrusted) return
  if (data?.type === 'WP_WEB_VISIBILITY') { setVisible(data.visible === true); return }
  if (data?.type !== 'WP_WEB_CONTENT_LOAD' || data.version !== 1 || typeof data.nonce !== 'string') return
  nonce = data.nonce; requestId = data.requestId
  window.removeEventListener('message', onMessage)
  try {
    current = await renderWebWallpaper(data.record)
    window.addEventListener('message', onMessage)
    window.addEventListener('pagehide', () => current?.dispose(), { once: true })
    report({ type: 'WP_WEB_CONTENT_RESULT', ok: true })
  } catch (error) {
    window.addEventListener('message', onMessage)
    report({ type: 'WP_WEB_CONTENT_RESULT', ok: false, error: error?.message || '网页壁纸加载失败' })
  }
}

window.addEventListener('message', onMessage)
parent.postMessage({ type: 'WP_WEB_CONTENT_READY' }, '*')
