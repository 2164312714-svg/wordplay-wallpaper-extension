import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const source = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8')
const html = await source('manager.html').catch(() => '')
const css = await source('src/manager.css').catch(() => '')
const js = await source('src/manager.js').catch(() => '')
const manifest = await source('manifest.json').catch(() => '{}')
let modulePromise
async function managerModule() {
  assert.ok(js, 'src/manager.js must exist before behavioral contracts can pass')
  modulePromise ??= import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
  return modulePromise
}

class Element {
  constructor(tag = 'div') {
    Object.assign(this, { tagName: tag.toUpperCase(), children: [], listeners: new Map(), attributes: new Map(),
      dataset: {}, style: {}, hidden: false, disabled: false, value: '', textContent: '' })
    this.classList = { add() {}, remove() {}, toggle() {} }
  }
  addEventListener(type, fn) { this.listeners.set(type, fn) }
  removeEventListener(type) { this.listeners.delete(type) }
  setAttribute(key, value) { this.attributes.set(key, String(value)) }
  removeAttribute(key) { this.attributes.delete(key) }
  append(...nodes) { this.children.push(...nodes) }
  appendChild(node) { this.append(node); return node }
  replaceChildren(...nodes) { this.children = nodes }
  remove() { this.removed = true }
  querySelectorAll() { return [] }
  focus() { this.focused = true }
  pause() { this.paused = true }
  play() { this.paused = false; return Promise.resolve() }
  load() {}
}

function directory(permission = 'granted', request) {
  return { name: 'Wallpaper', kind: 'directory', async queryPermission() { return permission },
    requestPermission: request ?? (async () => 'granted') }
}
function item(id = 'a', kind = 'image') {
  if (kind === 'web') {
    const entry = new File(['<main>wallpaper</main>'], `${id}.html`, { type: 'text/html' })
    return { id, title: `壁纸 ${id}`, kind, playable: true, asset: { path: entry.name, file: entry },
      webFiles: [{ path: entry.name, file: entry }] }
  }
  const file = new File(['media'], `${id}.${kind === 'image' ? 'png' : 'webm'}`, { type: `${kind}/${kind === 'image' ? 'png' : 'webm'}` })
  return { id, title: `壁纸 ${id}`, kind, playable: true, asset: { path: file.name, file } }
}
async function setup(options = {}) {
  const { createManager } = await managerModule()
  const elements = new Map(), entries = new Map(Object.entries(options.values ?? {})), calls = [], revoked = []
  const document = new Element('document')
  document.body = new Element('body')
  document.hidden = false
  document.createElement = tag => new Element(tag)
  document.getElementById = id => {
    if (!elements.has(id)) elements.set(id, new Element())
    return elements.get(id)
  }
  let nextURL = 0
  const deps = { document,
    storage: {
      async getValue(key) { calls.push(['get', key]); return entries.get(key) },
      async putValue(key, value) { calls.push(['put', key, value]); entries.set(key, value) },
      async deleteValue(key) { calls.push(['delete', key]); entries.delete(key) },
      async commitSelection(record) { calls.push(['commitSelection', record]); entries.set('current', record); entries.set('paused', false) },
      async clearSelection() { calls.push(['clearSelection']); entries.delete('current'); entries.set('paused', false) },
      ...options.storage,
    },
    library: {
      async collectDirectory() { calls.push(['collect']); return [] },
      async scanRecords() { return { items: options.items ?? [], warnings: [] } },
      selectPage(items, page = 1, size = 60) { return items.slice((page - 1) * size, page * size) }, ...options.library,
    },
    path: { safePath: p => p && !p.includes('..') && !p.startsWith('/') ? p : null,
      classifyMedia: name => /\.(png|jpe?g|webp|gif)$/i.test(name) ? 'image' : /\.(webm|mp4)$/i.test(name) ? 'video' : 'unsupported' },
    media: {
      validateSelection: record => record.kind === 'web'
        ? record.version === 2 && record.files?.some(file => file.path === record.entryPath && file.blob instanceof Blob)
        : record.blob instanceof Blob && record.blob.size > 0,
      async loadMedia(host, record) {
        const node = document.createElement(record.kind === 'video' ? 'video' : record.kind === 'web' ? 'iframe' : 'img')
        host.append(node)
        const url = `blob:test-${++nextURL}`
        return { node, dispose() { node.remove(); revoked.push(url) } }
      },
      ...options.media,
    },
    runtime: { async sendMessage(message) { calls.push(['message', message]); return message.type === 'WP_WALLPAPER_GET' ? { ok: true, active: false } : { ok: true, verified: true } }, ...options.runtime },
    pickDirectory: options.pickDirectory ?? (() => Promise.resolve(directory())),
    directoryDiscovery: { locateWallpaperDirectory: options.locateDirectory ?? (async root => root) },
    decode: options.decode ?? (async () => { calls.push(['decode']) }),
    objectURL: { createObjectURL() { return `blob:test-${++nextURL}` }, revokeObjectURL(url) { revoked.push(url) } },
    reducedMotion: { matches: false, addEventListener() {}, removeEventListener() {} },
  }
  const manager = createManager(deps)
  await manager.ready
  return { deps, manager, entries, calls, revoked, document, elements }
}

test('manager exposes the first-run and recovery controls', () => {
  for (const label of ['自动定位壁纸目录', '直接选择壁纸目录', '每页 60 项', '用作 WordPlay 背景', '重新授权', '断开目录']) {
    assert.ok(html.includes(label), `missing control: ${label}`)
  }
})

test('manager is a local MV3 module with no uploads, network calls or remote code', () => {
  assert.doesNotMatch(manifest, /<all_urls>/)
  assert.doesNotMatch(html, /type=["']file["'][^>]+multiple/i)
  assert.doesNotMatch(js, /\bfetch\s*\(|XMLHttpRequest|\.innerHTML\s*=/)
  assert.match(html, /type="module"\s+src="\.\/src\/manager\.js"/)
  assert.doesNotMatch(html, /<(?:script|link)[^>]+(?:src|href)="https?:/)
})

test('page has accessible search, live errors, focus, themes and 44px controls', () => {
  for (const expression of [/<main\b/, /aria-live="polite"/, /role="alert"/, /type="search"/, /<label[^>]+for="search"/]) assert.match(html, expression)
  for (const expression of [/:focus-visible/, /prefers-color-scheme:\s*dark/, /prefers-reduced-motion:\s*reduce/, /min-(?:block-size|height):\s*44px/]) assert.match(css, expression)
})

test('startup scans a granted directory without requesting permission', async () => {
  let requested = 0
  const f = await setup({ values: { directory: directory('granted', () => { requested++; return Promise.resolve('granted') }) }, items: [item()] })
  assert.equal(requested, 0)
  assert.equal(f.manager.state.items.length, 1)
  f.manager.dispose()
})

test('rescan reports skipped deep directories without blocking other wallpapers', async () => {
  const f = await setup({ values: { directory: directory() }, items: [item()], library: {
    async collectDirectory(_handle, { onDepthLimit }) { onDepthLimit('Workshop/design-references/node_modules'); return [] },
  } })
  assert.equal(f.manager.state.items.length, 1)
  assert.deepEqual(f.manager.state.skippedDirectories, ['Workshop/design-references/node_modules'])
  assert.match(f.elements.get('warnings').textContent, /已跳过 1 个过深目录/)
  assert.match(f.elements.get('warnings').textContent, /其他壁纸可继续使用/)
  f.manager.dispose()
})

test('permission recovery stays idle until a click and requests synchronously', async () => {
  let requested = 0
  const f = await setup({ values: { directory: directory('prompt', () => { requested++; return Promise.resolve('granted') }) } })
  assert.equal(requested, 0)
  assert.equal(f.calls.some(call => call[0] === 'collect'), false)
  assert.equal(f.elements.get('reauthorize').hidden, false)
  const pending = f.manager.reauthorize()
  assert.equal(requested, 1, 'permission must be requested before the first await')
  await pending
  assert.equal(f.calls.filter(call => call[0] === 'collect').length, 1)
  f.manager.dispose()
})

test('read-only directory picker is the first connect side effect', async () => {
  let picked, f
  f = await setup({ pickDirectory(options) { picked = options; assert.equal(f.calls.length, 0); return Promise.resolve(directory()) } })
  f.calls.length = 0
  const connectButton = f.elements.get('connect-empty')
  const connectHandler = connectButton.listeners.get('click')
  assert.equal(typeof connectHandler, 'function', 'the visible first-run button must start the directory flow')
  const pending = connectHandler()
  assert.deepEqual(picked, { mode: 'read', id: 'wordplay-wallpaper' })
  await pending
  assert.ok(f.entries.has('directory'))
  f.manager.dispose()
})

test('automatic location resolves before saving and preserves the same read-only picker contract', async () => {
  const target = directory()
  let picked, located, f
  f = await setup({
    pickDirectory(options) { picked = options; assert.equal(f.calls.length, 0); const root = directory(); root.name = 'SteamLibrary'; return Promise.resolve(root) },
    locateDirectory: async selected => { located = selected.name; return target },
  })
  f.calls.length = 0
  const pending = f.elements.get('locate-empty').listeners.get('click')()
  assert.deepEqual(picked, { mode: 'read', id: 'wordplay-wallpaper' })
  await pending
  assert.equal(located, 'SteamLibrary')
  assert.equal(f.entries.get('directory'), target)
  f.manager.dispose()
})

test('automatic location failure keeps existing folder and current wallpaper unchanged', async () => {
  const oldDirectory = directory(); oldDirectory.name = 'old-library'
  const oldCurrent = { title: '已有背景' }
  const f = await setup({ values: { directory: oldDirectory, current: oldCurrent }, locateDirectory: async () => null })
  await f.manager.connect('locate')
  assert.equal(f.entries.get('directory'), oldDirectory)
  assert.equal(f.entries.get('current'), oldCurrent)
  assert.match(f.elements.get('error-text').textContent, /找不到|直接选择/)
  f.manager.dispose()
})

test('directory connection reports picker and save progress instead of appearing idle', async () => {
  let resolvePicker, resolveSave
  const f = await setup({
    pickDirectory() { return new Promise(resolve => { resolvePicker = resolve }) },
    storage: { putValue() { return new Promise(resolve => { resolveSave = resolve }) } },
  })
  const pending = f.elements.get('connect-empty').listeners.get('click')()
  assert.match(f.elements.get('directory-status').textContent, /正在打开文件夹选择器/)
  assert.equal(f.elements.get('connect-empty').disabled, true)

  resolvePicker(directory())
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.match(f.elements.get('directory-status').textContent, /正在保存目录授权/)

  resolveSave()
  await pending
  assert.match(f.elements.get('directory-status').textContent, /\d+ 项/)
  f.manager.dispose()
})

test('canceling the picker preserves directory and current background', async () => {
  const old = directory()
  const f = await setup({ values: { directory: old, current: { title: '旧背景' } }, pickDirectory() { return Promise.reject(new DOMException('cancel', 'AbortError')) } })
  await f.manager.connect()
  assert.equal(f.entries.get('directory'), old)
  assert.equal(f.entries.get('current').title, '旧背景')
  assert.match(f.elements.get('notice').textContent, /已取消目录选择/)
  f.manager.dispose()
})

test('disconnect removes only directory and keeps current and pause state', async () => {
  const f = await setup({ values: { directory: directory(), current: { title: '旧背景' }, paused: true } })
  await f.manager.disconnect()
  assert.equal(f.entries.has('directory'), false)
  assert.equal(f.entries.get('current').title, '旧背景')
  assert.equal(f.entries.get('paused'), true)
  assert.deepEqual(f.calls.filter(call => call[0] === 'delete').map(call => call[1]), ['directory'])
  assert.equal(f.manager.state.items.length, 0)
  f.manager.dispose()
})

test('aborted scan cannot repopulate a disconnected directory', async () => {
  let release, signal
  const f = await setup({ library: { collectDirectory(_handle, options) { signal = options.signal; return new Promise(resolve => { release = resolve }) } } })
  f.manager.state.directory = directory()
  const pending = f.manager.rescan()
  await f.manager.disconnect()
  assert.equal(signal.aborted, true)
  release([])
  await pending
  assert.equal(f.manager.state.items.length, 0)
  assert.equal(f.manager.state.scanning, false)
  f.manager.dispose()
})

test('search and type filter reset pagination with sixty items per page', async () => {
  const items = Array.from({ length: 121 }, (_, i) => item(String(i), i % 2 ? 'video' : 'image'))
  const f = await setup({ values: { directory: directory() }, items })
  assert.equal(f.elements.get('grid').children.length, 60)
  f.manager.setPage(3)
  assert.equal(f.elements.get('grid').children.length, 1)
  f.manager.filter('', 'image')
  assert.equal(f.manager.state.page, 1)
  assert.equal(f.elements.get('grid').children.length, 60)
  f.manager.filter('壁纸 120', 'all')
  assert.equal(f.elements.get('grid').children.length, 1)
  f.manager.dispose()
})

test('rescan replaces a same-id selected File and reloads its preview before apply', async () => {
  const original = item('same-id')
  let items = [original]
  const f = await setup({ values: { directory: directory() }, library: { async scanRecords() { return { items, warnings: [] } } } })
  await f.manager.select(original)
  const oldPreview = f.elements.get('preview-media').children[0]
  const replacement = { ...original, asset: { ...original.asset, file: new File(['replacement content'], 'same-id.png', { type: 'image/png' }) } }
  items = [replacement]
  await f.manager.rescan()
  assert.equal(f.manager.state.selected, replacement)
  assert.equal(oldPreview.removed, true)
  assert.notEqual(f.elements.get('preview-media').children[0], oldPreview)
  assert.equal(await f.manager.apply(), true)
  assert.equal(f.entries.get('current').blob, replacement.asset.file)
  assert.equal(await f.entries.get('current').blob.text(), 'replacement content')
  f.manager.dispose()
})

test('rescan clears selection when its id disappears', async () => {
  const original = item('removed')
  let items = [original]
  const f = await setup({ values: { directory: directory() }, library: { async scanRecords() { return { items, warnings: [] } } } })
  await f.manager.select(original)
  const oldPreview = f.elements.get('preview-media').children[0]
  items = []
  await f.manager.rescan()
  assert.equal(f.manager.state.selected, null)
  assert.equal(oldPreview.removed, true)
  assert.equal(f.elements.get('apply').disabled, true)
  f.manager.dispose()
})

test('apply reuses a successfully decoded preview, resets pause and broadcasts version one', async () => {
  const f = await setup({ values: { paused: true } })
  await f.manager.select(item())
  f.calls.length = 0
  assert.equal(await f.manager.apply(), true)
  const saved = f.entries.get('current')
  assert.equal(saved.version, 1)
  assert.match(saved.token, /^[\da-f-]{36}$/)
  assert.equal(saved.kind, 'image')
  assert.equal(saved.name, 'a.png')
  assert.equal(saved.title, '壁纸 a')
  assert.ok(saved.blob instanceof Blob)
  assert.equal(saved.asset, undefined)
  assert.equal(f.entries.get('paused'), false)
  assert.equal(f.manager.state.current, saved)
  assert.equal(f.manager.state.paused, false)
  assert.deepEqual(f.calls, [['commitSelection', saved], ['message', { type: 'WP_WALLPAPER_CHANGED', version: 1 }]])
  f.manager.dispose()
})

test('apply stays unavailable until the selected preview finishes loading', async () => {
  let resolvePreview
  const f = await setup({ media: { loadMedia(host, record) {
    return new Promise(resolve => { resolvePreview = () => {
      const node = f.document.createElement(record.kind === 'video' ? 'video' : 'img')
      host.append(node)
      resolve({ node, dispose() { node.remove() } })
    } })
  } } })
  const selection = f.manager.select(item())
  assert.equal(f.elements.get('apply').disabled, true)
  assert.equal(await f.manager.apply(), false)
  assert.equal(f.entries.has('current'), false)
  resolvePreview()
  await selection
  assert.equal(f.elements.get('apply').disabled, false)
  assert.equal(await f.manager.apply(), true)
  assert.equal(f.calls.filter(call => call[0] === 'decode').length, 0)
  f.manager.dispose()
})

test('decoder failure preserves old background and does not broadcast', async () => {
  const old = { title: '旧背景' }
  const f = await setup({ values: { current: old },
    media: { async loadMedia() { throw new Error('预览解码失败') } },
    decode: async () => { throw new Error('格式不受支持') } })
  await f.manager.select(item())
  const before = f.calls.filter(call => call[0] === 'message').length
  assert.equal(await f.manager.apply(), false)
  assert.equal(f.entries.get('current'), old)
  assert.equal(f.calls.filter(call => call[0] === 'message').length, before)
  assert.match(f.elements.get('error-text').textContent, /格式不受支持/)
  f.manager.dispose()
})

test('native scene packages stay inspectable while local Web projects can be applied', async () => {
  const f = await setup()
  await f.manager.select({ id: 'scene', title: 'scene', kind: 'scene', playable: false, reason: '需要 Wallpaper Engine' })
  assert.equal(f.elements.get('apply').disabled, true)
  assert.equal(await f.manager.apply(), false)
  await f.manager.select(item('web', 'web'))
  assert.equal(f.elements.get('preview-media').children[0].tagName, 'IFRAME')
  assert.equal(await f.manager.apply(), true)
  assert.equal(f.entries.get('current').version, 2)
  assert.equal(f.entries.get('current').entryPath, 'web.html')
  f.manager.dispose()
})

test('large image and video selections are not rejected by a plugin size gate', async () => {
  const f = await setup()
  for (const [kind, size] of [['image', 32 * 1024 * 1024 + 1], ['video', 256 * 1024 * 1024 + 1]]) {
    const selected = item(kind, kind)
    Object.defineProperty(selected.asset.file, 'size', { value: size })
    await f.manager.select(selected)
    assert.equal(await f.manager.apply(), true)
  }
  assert.equal(f.calls.filter(call => call[0] === 'decode').length, 0)
  assert.equal(f.entries.has('current'), true)
  f.manager.dispose()
})

test('apply reports when no live WordPlay page confirms the wallpaper change', async () => {
  const f = await setup({ runtime: { async sendMessage() { return { ok: true, verified: false } } } })
  await f.manager.select(item())
  assert.equal(await f.manager.apply(), true)
  assert.equal(f.manager.state.notifyPending, true)
  assert.match(f.elements.get('error-text').textContent, /未确认|刷新/)
  assert.equal(f.entries.get('current').kind, 'image')
  f.manager.dispose()
})

test('invalid paths, mismatched extensions and empty files never persist', async () => {
  const f = await setup()
  for (const selected of [
    { ...item(), asset: { path: '../a.png', file: item().asset.file } },
    { ...item(), asset: { path: 'a.png', file: new File([], 'a.png', { type: 'image/png' }) } },
    { ...item(), asset: { path: 'a.webm', file: item('a', 'video').asset.file } },
  ]) { await f.manager.select(selected); assert.equal(await f.manager.apply(), false) }
  assert.equal(f.entries.has('current'), false)
  f.manager.dispose()
})

test('atomic apply failure preserves stored and displayed current and paused state without broadcasting', async () => {
  const old = { title: '旧背景' }
  const f = await setup({ values: { current: old, paused: true }, storage: {
    async commitSelection() { throw new DOMException('空间不足', 'QuotaExceededError') },
  } })
  await f.manager.select(item())
  f.calls.length = 0
  assert.equal(await f.manager.apply(), false)
  assert.equal(f.entries.get('current'), old)
  assert.equal(f.entries.get('paused'), true)
  assert.equal(f.manager.state.current, old)
  assert.equal(f.manager.state.paused, true)
  assert.equal(f.elements.get('current-title').textContent, '旧背景')
  assert.equal(f.elements.get('current-status').textContent, '已暂停')
  assert.equal(f.calls.some(call => ['put', 'delete', 'message'].includes(call[0])), false)
  assert.match(f.elements.get('error-text').textContent, /空间不足/)
  assert.equal(f.manager.state.applying, false)
  assert.equal(f.elements.get('apply').disabled, false)
  f.manager.dispose()
})

test('pause and resume persist before notifying', async () => {
  const f = await setup({ values: { current: { title: '当前背景' } } })
  f.calls.length = 0
  await f.manager.setPaused(true)
  assert.deepEqual(f.calls, [['put', 'paused', true], ['message', { type: 'WP_WALLPAPER_CHANGED', version: 1 }]])
  await f.manager.setPaused(false)
  assert.equal(f.entries.get('paused'), false)
  f.manager.dispose()
})

test('restore default deletes current, resets pause, notifies and retains directory', async () => {
  const f = await setup({ values: { current: { title: '当前背景' }, paused: true, directory: directory() } })
  f.calls.length = 0
  assert.equal(await f.manager.clearCurrent(), true)
  assert.deepEqual(f.calls, [['clearSelection'], ['message', { type: 'WP_WALLPAPER_CHANGED', version: 1 }]])
  assert.ok(f.entries.has('directory'))
  assert.equal(f.entries.has('current'), false)
  assert.equal(f.entries.get('paused'), false)
  assert.equal(f.manager.state.current, null)
  assert.equal(f.manager.state.paused, false)
  f.manager.dispose()
})

test('atomic clear failure preserves stored and displayed current and paused state without broadcasting', async () => {
  const old = { title: '旧背景' }
  const f = await setup({ values: { current: old, paused: true }, storage: {
    async clearSelection() { throw new DOMException('事务已中止', 'AbortError') },
  } })
  f.calls.length = 0
  assert.equal(await f.manager.clearCurrent(), false)
  assert.equal(f.entries.get('current'), old)
  assert.equal(f.entries.get('paused'), true)
  assert.equal(f.manager.state.current, old)
  assert.equal(f.manager.state.paused, true)
  assert.equal(f.elements.get('current-title').textContent, '旧背景')
  assert.equal(f.elements.get('current-status').textContent, '已暂停')
  assert.deepEqual(f.calls, [])
  assert.equal(f.manager.state.busy, false)
  assert.equal(f.elements.get('clear-current').disabled, false)
  f.manager.dispose()
})

test('failed broadcast can retry without copying selected media again', async () => {
  let changes = 0
  const f = await setup({ runtime: { async sendMessage(message) { if (message.type === 'WP_WALLPAPER_CHANGED' && ++changes === 1) throw new Error('后台暂未响应'); return { ok: true, verified: true } } } })
  await f.manager.select(item())
  await f.manager.apply()
  assert.ok(f.entries.has('current'))
  assert.equal(f.manager.state.notifyPending, true)
  const commits = f.calls.filter(call => call[0] === 'commitSelection').length
  await f.manager.notifyChange()
  assert.equal(f.manager.state.notifyPending, false)
  assert.equal(commits, 1)
  assert.equal(f.calls.filter(call => call[0] === 'commitSelection').length, commits)
  f.manager.dispose()
})

test('selection and dispose release preview object URLs exactly once', async () => {
  const f = await setup({ values: { directory: directory() }, items: [item('one'), item('two')] })
  await f.manager.select(f.manager.state.items[0])
  await f.manager.select(f.manager.state.items[1])
  assert.ok(f.revoked.length > 0)
  f.manager.dispose()
  assert.equal(new Set(f.revoked).size, f.revoked.length)
})

test('hidden documents and reduced motion pause video preview', async () => {
  const f = await setup()
  await f.manager.select(item('loop', 'video'))
  const node = f.elements.get('preview-media').children[0]
  assert.equal(node.tagName, 'VIDEO')
  f.document.hidden = true
  f.document.listeners.get('visibilitychange')()
  assert.equal(node.paused, true)
  f.document.hidden = false
  f.deps.reducedMotion.matches = true
  f.document.listeners.get('visibilitychange')()
  assert.equal(node.paused, true)
  f.manager.dispose()
})
