import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('bridge policy is closed to unknown sites and messages', async () => {
  const { isAllowedSite, permittedMessage } = await import('../src/core/policy.js')
  assert.equal(isAllowedSite('https://clovenb.xq0.cn/scripts'), true)
  assert.equal(isAllowedSite('https://www.wordplay.chat/scripts'), true)
  assert.equal(isAllowedSite('http://156.238.252.144:8082/game/1'), true)
  for (const value of ['https://evil.example', 'https://clovenb.xq0.cn.evil.example', 'https://www.wordplay.chat.evil.example', 'file:///x', 'data:text/html,x', 'not a url']) {
    assert.equal(isAllowedSite(value), false, value)
  }
  const id = 'test-extension'
  const manager = { id, url: `chrome-extension://${id}/manager.html` }
  const site = { id, url: 'https://clovenb.xq0.cn/scripts', tab: { id: 3 }, frameId: 0 }
  assert.equal(permittedMessage({ type: 'WP_WALLPAPER_CHANGED', version: 1 }, manager, id), true)
  assert.equal(permittedMessage({ type: 'WP_WALLPAPER_CHANGED', version: 1 }, site, id), false)
  assert.equal(permittedMessage({ type: 'WP_WALLPAPER_OPEN', version: 1 }, site, id), true)
  assert.equal(permittedMessage({ type: 'WP_WALLPAPER_GET', version: 1 }, { ...site, frameId: 2 }, id), false)
  assert.equal(permittedMessage({ type: 'RUN_SCRIPT', version: 1 }, manager, id), false)
  assert.equal(permittedMessage({ type: 'WP_WALLPAPER_GET', version: 2 }, manager, id), false)
  assert.equal(permittedMessage({ type: 'WP_WALLPAPER_GET', version: 1 }, { ...site, id: 'other' }, id), false)
})

test('manifest uses explicit sites and isolates local media in an extension frame', async () => {
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url)))
  assert.equal(manifest.manifest_version, 3)
  assert.deepEqual(manifest.permissions || [], [])
  assert.ok(!JSON.stringify(manifest).includes('<all_urls>'))
  assert.ok(!JSON.stringify(manifest).includes('nativeMessaging'))
  for (const patterns of [manifest.host_permissions, manifest.content_scripts[0].matches, manifest.web_accessible_resources[0].matches]) {
    assert.ok(patterns.includes('https://www.wordplay.chat/*'))
  }
  assert.equal(manifest.background.type, 'module')
  assert.match(manifest.content_security_policy.extension_pages, /script-src 'self'/)
  assert.doesNotMatch(manifest.content_security_policy.extension_pages, /script-src[^;]*blob:/)
  assert.match(manifest.content_security_policy.sandbox, /script-src 'self' blob:/)
  assert.ok(manifest.sandbox.pages.includes('web-content.html'))
  assert.ok(manifest.web_accessible_resources[0].resources.includes('web-content.html'))
  assert.ok(manifest.web_accessible_resources[0].resources.includes('src/core/web-wallpaper.js'))
  const content = await readFile(new URL('../src/content.js', import.meta.url), 'utf8')
  assert.match(content, /createElement\('iframe'\)/)
  assert.match(content, /has-script-background/)
  assert.match(content, /isTrusted/)
  assert.doesNotMatch(content, /atob\(|arrayBuffer\(|fetch\(/)
})

test('selection validation rejects unsupported, empty, mismatched and oversized media', async () => {
  const { validateSelection } = await import('../src/core/media.js')
  const valid = { version: 1, token: 't', kind: 'image', title: 'Test', name: 'a.png', blob: new Blob(['x'], { type: 'image/png' }) }
  assert.equal(validateSelection(valid), true)
  assert.equal(validateSelection({ ...valid, kind: 'web' }), false)
  assert.equal(validateSelection({ ...valid, name: '../a.png' }), false)
  assert.equal(validateSelection({ ...valid, name: 'a.webm' }), false)
  assert.equal(validateSelection({ ...valid, blob: new Blob([]) }), false)
  assert.equal(validateSelection({ ...valid, blob: {} }), false)
  assert.equal(validateSelection(null), false)
})

test('background lifecycle restores observers and media on back-forward cache return', async () => {
  for (const path of ['../src/player.js', '../src/content.js']) {
    const code = await readFile(new URL(path, import.meta.url), 'utf8')
    assert.match(code, /addEventListener\('pageshow'/)
  }
})
