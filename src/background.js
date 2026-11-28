import { getValue, putValue } from './core/storage.js'
import { validateSelection } from './core/media.js'
import { permittedMessage } from './core/policy.js'

async function openManager() {
  const url = chrome.runtime.getURL('manager.html')
  const existing = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] })
  if (existing.length) {
    await chrome.tabs.update(existing[0].tabId, { active: true })
    if (existing[0].windowId != null) await chrome.windows.update(existing[0].windowId, { focused: true })
  } else await chrome.tabs.create({ url })
}

async function broadcast() {
  const [record, paused] = await Promise.all([getValue('current'), getValue('paused')])
  const expectedActive = validateSelection(record) && !paused
  const tabs = await chrome.tabs.query({ url: chrome.runtime.getManifest().host_permissions })
  const requestId = crypto.randomUUID()
  const replies = await Promise.all(tabs.map(tab => chrome.tabs.sendMessage(tab.id, {
    type: 'WP_WALLPAPER_REFRESH', version: 1, requestId, expectedActive, expectedToken: expectedActive ? record.token : '',
  }).catch(() => null)))
  return { ok: true, targets: tabs.length, delivered: replies.filter(reply => reply?.received).length,
    verified: replies.some(reply => reply?.applied === true) }
}

chrome.action.onClicked.addListener(() => { void openManager().catch(() => {}) })
chrome.runtime.onInstalled.addListener(({ reason }) => { if (reason === 'install') void openManager().catch(() => {}) })
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!permittedMessage(message, sender, chrome.runtime.id)) return false
  void (async () => {
    if (message.type === 'WP_WALLPAPER_OPEN') await openManager()
    if (message.type === 'WP_WALLPAPER_PAUSE') { await putValue('paused', true); return await broadcast() }
    if (message.type === 'WP_WALLPAPER_CHANGED') return await broadcast()
    if (message.type === 'WP_WALLPAPER_GET') {
      const [record, paused] = await Promise.all([getValue('current'), getValue('paused')])
      return { ok: true, active: validateSelection(record) && !paused, title: validateSelection(record) ? record.title : '' }
    }
    return { ok: true }
  })().then(sendResponse, () => sendResponse({ ok: false, error: '本地壁纸状态读取失败，请重新打开插件。' }))
  return true
})
