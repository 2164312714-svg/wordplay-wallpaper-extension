(() => {
  if (window !== top || document.querySelector('#wp-wallpaper-extension-frame')) return
  const nonce = crypto.randomUUID()
  const extensionOrigin = new URL(chrome.runtime.getURL('player.html')).origin
  const frame = document.createElement('iframe')
  frame.id = 'wp-wallpaper-extension-frame'
  frame.title = '本地壁纸背景'
  frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1; frame.allow = 'autoplay'; frame.hidden = true
  frame.src = chrome.runtime.getURL(`player.html?origin=${encodeURIComponent(location.origin)}&nonce=${nonce}`)
  document.body.append(frame)
  document.documentElement.dataset.wpWallpaperInstalled = '1'
  let active = false, hidden = true, playerReady = false
  const pendingRefreshes = new Map(), queuedRefreshes = []
  const post = (type, requestId) => {
    if (type === 'WP_WALLPAPER_REFRESH' && !playerReady) return
    frame.contentWindow?.postMessage({ type, version: 1, nonce, hidden, requestId }, extensionOrigin)
  }
  function finishRefresh(requestId, result) {
    const pending = pendingRefreshes.get(requestId)
    if (!pending) return
    pendingRefreshes.delete(requestId); clearTimeout(pending.timer)
    try { pending.sendResponse(result) } catch { /* The requesting extension page may have closed. */ }
  }
  function queueRefresh(message, sendResponse) {
    const requestId = typeof message.requestId === 'string' ? message.requestId : crypto.randomUUID()
    const pending = { sendResponse, expectedActive: message.expectedActive === true, expectedToken: message.expectedToken || '', timer: null }
    pending.timer = setTimeout(() => finishRefresh(requestId, { received: true, active, applied: false, timeout: true }), 12000)
    pendingRefreshes.set(requestId, pending)
    if (playerReady) post('WP_WALLPAPER_REFRESH', requestId)
    else queuedRefreshes.push(requestId)
  }
  function visibility() {
    const scriptBackground = Boolean(document.querySelector('.voyage-game.has-script-background'))
    const next = !active || scriptBackground || document.hidden
    frame.hidden = next
    if (active && !scriptBackground) document.body.dataset.wpExtensionBackground = '1'
    else delete document.body.dataset.wpExtensionBackground
    if (hidden !== next) { hidden = next; post('WP_WALLPAPER_VISIBILITY') }
  }
  window.addEventListener('message', event => {
    const data = event.data
    if (!event.isTrusted || event.source !== frame.contentWindow || event.origin !== extensionOrigin || data?.nonce !== nonce || data?.version !== 1 || data.type !== 'WP_WALLPAPER_READY') return
    playerReady = true
    active = data.active === true
    document.documentElement.dataset.wpWallpaperState = active ? 'active' : 'idle'
    if (typeof data.requestId === 'string') {
      const pending = pendingRefreshes.get(data.requestId)
      if (pending) finishRefresh(data.requestId, { received: true, active, applied: !data.error && active === pending.expectedActive
        && (!pending.expectedActive || data.token === pending.expectedToken), error: data.error || '' })
    }
    visibility(); post('WP_WALLPAPER_VISIBILITY')
    while (queuedRefreshes.length) {
      const requestId = queuedRefreshes.shift()
      if (pendingRefreshes.has(requestId)) post('WP_WALLPAPER_REFRESH', requestId)
    }
  })
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'WP_WALLPAPER_REFRESH' && message.version === 1) { queueRefresh(message, sendResponse); return true }
    return false
  })
  document.addEventListener('click', event => {
    if (!event.isTrusted || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const link = event.target.closest?.('[data-wp-wallpaper-open]')
    if (!link) return
    event.preventDefault()
    void chrome.runtime.sendMessage({ type: 'WP_WALLPAPER_OPEN', version: 1 }).catch(() => { window.open(link.href, '_blank', 'noopener') })
  }, true)
  document.addEventListener('wp:site-background-change', () => {
    active = false; visibility()
    void chrome.runtime.sendMessage({ type: 'WP_WALLPAPER_PAUSE', version: 1 }).catch(() => {})
  })
  const observer = new MutationObserver(visibility)
  const observe = () => observer.observe(document.querySelector('#__nuxt') || document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  observe()
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('pagehide', () => {
    observer.disconnect(); delete document.body.dataset.wpExtensionBackground
    for (const pending of pendingRefreshes.values()) clearTimeout(pending.timer)
    pendingRefreshes.clear(); queuedRefreshes.length = 0
  })
  window.addEventListener('pageshow', event => { if (event.persisted) { observe(); visibility(); post('WP_WALLPAPER_REFRESH') } })
})()
