const HOSTS = new Set(['www.wordplay.chat', 'clovenb.xq0.cn', '156.238.252.144', '127.0.0.1', 'localhost'])

export function isAllowedSite(value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && HOSTS.has(url.hostname) && !url.username && !url.password
  } catch { return false }
}

export function permittedMessage(message, sender, extensionId) {
  if (!message || message.version !== 1 || sender?.id !== extensionId) return false
  let url
  try { url = new URL(sender.url) } catch { return false }
  const ownPage = url.protocol === 'chrome-extension:' && url.hostname === extensionId
  if (ownPage) {
    if (url.pathname === '/manager.html') return ['WP_WALLPAPER_GET', 'WP_WALLPAPER_CHANGED'].includes(message.type)
    return url.pathname === '/player.html' && message.type === 'WP_WALLPAPER_GET'
  }
  return isAllowedSite(sender.url) && sender.tab?.id >= 0 && sender.frameId === 0
    && ['WP_WALLPAPER_GET', 'WP_WALLPAPER_OPEN', 'WP_WALLPAPER_PAUSE'].includes(message.type)
}
