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
  let active = false, hidden = true
  const post = type => frame.contentWindow?.postMessage({ type, version: 1, nonce, hidden }, extensionOrigin)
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
    active = data.active === true
    document.documentElement.dataset.wpWallpaperState = active ? 'active' : 'idle'
    visibility(); post('WP_WALLPAPER_VISIBILITY')
  })
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'WP_WALLPAPER_REFRESH' && message.version === 1) post('WP_WALLPAPER_REFRESH')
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
  window.addEventListener('pagehide', () => { observer.disconnect(); delete document.body.dataset.wpExtensionBackground })
  window.addEventListener('pageshow', event => { if (event.persisted) { observe(); visibility(); post('WP_WALLPAPER_REFRESH') } })
})()
