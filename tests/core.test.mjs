import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyMedia, safePath } from '../src/core/path.js'
import { collectDirectory, parseProject, scanRecords, selectPage } from '../src/core/library.js'
import { validateSelection } from '../src/core/media.js'
import { deleteValue, getValue, putValue } from '../src/core/storage.js'

const MiB = 1024 * 1024
const record = (path, content = 'media') => ({ path, file: new File([content], path.split('/').at(-1)) })
const project = (path, data) => record(path, JSON.stringify(data))
const directory = (name, children = [], permission = 'granted') => ({
  kind: 'directory', name,
  async queryPermission() { return permission },
  async *values() { yield* children },
})
const fileHandle = (name, content = 'media') => ({
  kind: 'file', name,
  async getFile() { return new File([content], name) },
})

test('safePath rejects traversal, absolute paths and control characters', () => {
  assert.equal(safePath('folder/image.png'), 'folder/image.png')
  assert.equal(safePath('../image.png'), null)
  assert.equal(safePath('/tmp/image.png'), null)
  assert.equal(safePath('C:/image.png'), null)
  assert.equal(safePath('folder/\u0000image.png'), null)
})

test('classifyMedia only treats supported image and video extensions as playable', () => {
  assert.equal(classifyMedia('preview.webp'), 'image')
  assert.equal(classifyMedia('loop.webm'), 'video')
  assert.equal(classifyMedia('scene.pkg'), 'unsupported')
  assert.equal(classifyMedia('index.html'), 'unsupported')
})

test('parseProject resolves a safe title and asset path', () => {
  assert.deepEqual(parseProject('{"title":"灯塔","type":"image","file":"art.png"}', 'demo/'), {
    title: '灯塔', kind: 'image', assetPath: 'demo/art.png', previewPath: null,
  })
})

test('scanRecords returns playable standalone media and project entries', async () => {
  const image = new File(['image'], 'art.png', { type: 'image/png' })
  const metadata = new File(['{"title":"剧本壁纸","type":"image","file":"art.png"}'], 'project.json', { type: 'application/json' })
  const records = [
    { path: 'demo/project.json', file: metadata },
    { path: 'demo/art.png', file: image },
    { path: 'loose.png', file: image },
  ]
  const result = await scanRecords(records)
  assert.deepEqual(result.items.map(item => item.title), ['剧本壁纸', 'loose.png'])
  assert.equal(result.items[0].playable, true)
})

test('selectPage clamps page and uses the configured page size', () => {
  const items = Array.from({ length: 121 }, (_, index) => ({ id: String(index) }))
  assert.equal(selectPage(items, 1, 60).length, 60)
  assert.equal(selectPage(items, 3, 60).length, 1)
  assert.equal(selectPage(items, 100, 60)[0].id, '120')
})

test('safePath normalizes backslashes and preserves Unicode filenames', () => {
  assert.equal(safePath('灯塔\\作品\\图像.PNG'), '灯塔/作品/图像.PNG')
  assert.equal(safePath('my art/a b.png'), 'my art/a b.png')
})

test('safePath rejects empty segments, schemes, controls and encoded traversal', () => {
  for (const path of [null, undefined, 3, {}, '', '/a', '\\a', '//host/a', 'C:\\a',
    'https://example.test/a', 'a:b', 'a//b', 'a/', './a', 'a/./b', 'a/../b',
    'a\\..\\b', 'a/\n.png', 'a/\u007f.png', 'a/\u0085.png', '%2e%2e/a',
    'a/%2E%2e/b', '%252e%252e/a', '%25252e%25252e/a', 'a%2fb.png',
    'a%5cb.png', '%2fa.png', 'C%3aa.png', 'a/%00.png', 'a/%2500.png', 'bad%zz.png']) {
    assert.equal(safePath(path), null, String(path))
  }
})

test('classifyMedia rejects unsafe paths, scripts, SVG and disguised extensions', () => {
  for (const path of ['a.PNG', 'a.JPEG', 'a.avif', 'a.gif', 'a.bmp']) assert.equal(classifyMedia(path), 'image')
  for (const path of ['a.MP4', 'a.webm', 'a.m4v', 'a.ogv']) assert.equal(classifyMedia(path), 'video')
  for (const path of ['../a.png', 'a.svg', 'a.html', 'a.js', 'a.exe', 'a.pkg', 'a.png.exe', 'a.mp4?x', 'png', 'mp4', null]) {
    assert.equal(classifyMedia(path), 'unsupported')
  }
})

test('selection validation keeps supported image and video files free of extension size caps', () => {
  for (const [kind, name, size] of [['image', 'large.png', 400 * MiB], ['video', 'large.mp4', 3 * 1024 * MiB]]) {
    const blob = new Blob(['x'])
    Object.defineProperty(blob, 'size', { value: size })
    assert.equal(validateSelection({ version: 1, token: 'large', title: 'Large', kind, name, blob }), true)
  }
})

test('selection validation accepts only bounded, safe local Web project records', () => {
  const valid = { version: 2, token: 'web', title: 'Web', kind: 'web', entryPath: 'wallpaper/index.html', files: [
    { path: 'wallpaper/index.html', blob: new Blob(['<main>ok</main>'], { type: 'text/html' }) },
    { path: 'wallpaper/assets/theme.css', blob: new Blob(['body{}'], { type: 'text/css' }) },
  ] }
  assert.equal(validateSelection(valid), true)
  for (const value of [
    { ...valid, entryPath: '../index.html' },
    { ...valid, entryPath: 'wallpaper/missing.html' },
    { ...valid, files: [...valid.files, valid.files[0]] },
    { ...valid, files: [{ path: 'wallpaper/index.html', blob: {} }] },
    { ...valid, files: [] },
    { ...valid, files: Array(20001).fill(valid.files[0]) },
  ]) assert.equal(validateSelection(value), false)
})

test('parseProject supports root projects, optional preview and normalized types', () => {
  assert.deepEqual(parseProject(JSON.stringify({ title: '  海边  ', type: 'Video', file: 'clips\\sea.mp4', preview: 'cover.jpg' }), ''), {
    title: '海边', kind: 'video', assetPath: 'clips/sea.mp4', previewPath: 'cover.jpg',
  })
  assert.deepEqual(parseProject('{"type":"scene","file":"scene.pkg"}', 'scenes/demo/'), {
    title: 'demo', kind: 'scene', assetPath: 'scenes/demo/scene.pkg', previewPath: null,
  })
  assert.equal(parseProject('{"type":"application","file":"run.exe"}', '').kind, 'unsupported')
})

test('parseProject rejects malformed metadata and unsafe prefixes or references', () => {
  for (const text of ['', '{', 'null', '[]', '4', '"title"']) assert.throws(() => parseProject(text, ''))
  for (const path of ['../art.png', '/art.png', 'C:/art.png', '%252e%252e/art.png', 'https://x/a.png', 'a//b.png']) {
    assert.throws(() => parseProject(JSON.stringify({ type: 'image', file: path }), 'demo/'))
    assert.throws(() => parseProject(JSON.stringify({ type: 'image', file: 'a.png', preview: path }), 'demo/'))
    assert.throws(() => parseProject('{"type":"image","file":"a.png"}', path))
  }
  assert.throws(() => parseProject('{"type":"image","file":42}', ''))
})

test('parseProject enforces its UTF-8 byte limit rather than character count', () => {
  const overhead = '{"title":"","type":"image","file":"a.png"}'
  const exact = JSON.stringify({ title: 'a'.repeat(MiB - overhead.length), type: 'image', file: 'a.png' })
  assert.equal(new TextEncoder().encode(exact).length, MiB)
  assert.equal(parseProject(exact, '').kind, 'image')
  assert.throws(() => parseProject(exact + ' ', ''))
  assert.throws(() => parseProject(JSON.stringify({ title: '图'.repeat(MiB / 2), type: 'image', file: 'a.png' }), ''))
})

test('scanRecords scans root and nested projects, suppressing all project descendants', async () => {
  const records = [project('outer/project.json', { title: 'outer', type: 'image', file: 'a.png' }),
    record('outer/a.png'), record('outer/extra.png'),
    project('outer/nested/project.json', { title: 'nested', type: 'video', file: 'v.webm' }),
    record('outer/nested/v.webm'), record('outside/loose.jpg')]
  const result = await scanRecords(records)
  assert.deepEqual(result.items.map(item => item.title), ['loose.jpg', 'nested', 'outer'])
  assert.deepEqual(result.items.map(item => item.id), ['outside/loose.jpg', 'outer/nested/project.json', 'outer/project.json'])
  const root = await scanRecords([project('project.json', { type: 'image', file: 'a.png' }), record('a.png'), record('nested/b.png')])
  assert.equal(root.items.length, 1)
  assert.equal(root.items[0].asset.path, 'a.png')
  assert.equal(root.items[0].reason, '')
})

test('web projects require a local HTML entry while scene and mismatched projects stay view-only', async () => {
  for (const [type, file] of [['scene', 'a.png'], ['web', 'a.png'], ['application', 'a.mp4'], ['image', 'a.mp4'], ['video', 'a.png']]) {
    const { items } = await scanRecords([project('demo/project.json', { title: type, type, file }), record(`demo/${file}`), record('demo/extra.jpg')])
    assert.equal(items.length, 1)
    assert.equal(items[0].playable, false)
    assert.ok(items[0].reason.length > 0)
  }
  const missing = await scanRecords([project('demo/project.json', { type: 'web', file: 'missing.html' })])
  assert.equal(missing.items[0].playable, false)
  const { items } = await scanRecords([project('demo/project.json', { title: 'Web scene', type: 'web', file: 'index.html' }),
    record('demo/index.html', '<main>offline wallpaper</main>'), record('demo/theme.css', 'body{color:white}'), record('demo/preview.jpg')])
  assert.equal(items[0].kind, 'web')
  assert.equal(items[0].playable, true)
  assert.equal(items[0].asset.path, 'demo/index.html')
  assert.deepEqual(items[0].webFiles.map(({ path }) => path), ['demo/index.html', 'demo/theme.css', 'demo/preview.jpg'])
  assert.equal(items[0].preview.path, 'demo/preview.jpg')
})

test('broken projects remain visible and keep their descendants out of standalone results', async () => {
  for (const metadata of ['{', 'null', '{"type":"image","file":"../a.png"}']) {
    const { items, warnings } = await scanRecords([record('bad/project.json', metadata), record('bad/a.png'), record('ok.png')])
    assert.equal(items.length, 2)
    assert.equal(items[0].playable, false)
    assert.ok(items[0].reason)
    assert.ok(warnings.length)
    assert.equal(items[1].id, 'ok.png')
  }
})

test('scanRecords validates empty files without imposing image/video byte ceilings', async () => {
  const records = [['empty.png', 0], ['max.png', 32 * MiB], ['large.png', 32 * MiB + 1],
    ['max.mp4', 256 * MiB], ['large.mp4', 256 * MiB + 1]].map(([path, size]) => ({
    path, file: { name: path, size, text() { throw Error('media content must stay unread') } },
  }))
  const { items } = await scanRecords(records)
  assert.deepEqual(records.map(record => items.find(item => item.id === record.path).playable), [false, true, true, true, true])
  for (const item of items.filter(item => !item.playable)) assert.ok(item.reason)
})

test('scanRecords validates project assets and accepts large previews', async () => {
  const metadata = project('demo/project.json', { type: 'image', file: 'a.png', preview: 'cover.png' })
  for (const size of [0]) {
    const { items } = await scanRecords([metadata, { path: 'demo/a.png', file: { size } }])
    assert.equal(items[0].playable, false)
    assert.ok(items[0].reason)
  }
  const missing = await scanRecords([metadata])
  assert.equal(missing.items[0].playable, false)
  assert.ok(missing.items[0].reason)
  const valid = await scanRecords([metadata, record('demo/a.png'), record('demo/cover.png')])
  assert.equal(valid.items[0].preview.path, 'demo/cover.png')
  for (const preview of [record('demo/cover.png', '')]) {
    const { items, warnings } = await scanRecords([metadata, record('demo/a.png'), preview])
    assert.equal(items[0].playable, true)
    assert.equal(items[0].preview, undefined)
    assert.ok(warnings.length)
  }
  const largePreview = await scanRecords([metadata, record('demo/a.png'), { path: 'demo/cover.png', file: { size: 100 * MiB } }])
  assert.ok(largePreview.items[0].preview)
  const videoPreview = await scanRecords([project('demo/project.json', { type: 'image', file: 'a.png', preview: 'v.mp4' }), record('demo/a.png'), record('demo/v.mp4')])
  assert.equal(videoPreview.items[0].preview, undefined)
})

test('scanRecords rejects oversized metadata before text(), catches read failures and continues', async () => {
  let reads = 0
  for (const size of [0, MiB + 1]) {
    const { items, warnings } = await scanRecords([{ path: 'bad/project.json', file: { size, async text() { reads++; return '{}' } } }, record('loose.png')])
    assert.equal(items[0].playable, false)
    assert.equal(items[1].playable, true)
    assert.ok(warnings.length)
  }
  assert.equal(reads, 0)
  const denied = new DOMException('read denied', 'NotAllowedError')
  const result = await scanRecords([{ path: 'bad/project.json', file: { size: 8, async text() { throw denied } } }, record('loose.png')])
  assert.equal(result.items[0].playable, false)
  assert.ok(result.warnings.length)
  assert.equal(result.items[1].playable, true)
})

test('scanRecords rejects unsafe records, invalid file sizes and ambiguous duplicates', async () => {
  const { items, warnings } = await scanRecords([record('../a.png'), record('bad//a.png'), null,
    { path: 'missing.png' }, { path: 'nan.png', file: { size: NaN } },
    { path: 'negative.mp4', file: { size: -1 } }, record('a.png'), record('a.png'), record('index.html')])
  assert.equal(items.some(item => item.id === '../a.png'), false)
  assert.equal(items.filter(item => item.id === 'a.png').length, 1)
  assert.equal(items.find(item => item.id === 'a.png').playable, false)
  assert.equal(items.some(item => item.id === 'index.html'), false)
  assert.ok(items.every(item => !item.playable))
  assert.ok(warnings.length >= 4)
})

test('scanRecords returns the original record and handle, without mutating input', async () => {
  const handle = fileHandle('a.png')
  const asset = Object.freeze({ ...record('a.png'), handle })
  const records = Object.freeze([asset])
  const { items } = await scanRecords(records)
  assert.equal(items[0].asset, asset)
  assert.equal(items[0].asset.handle, handle)
  assert.deepEqual(await scanRecords([]), { items: [], warnings: [] })
})

test('scanRecords checks abort before work and during pending metadata reads', async () => {
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(scanRecords([], { signal: aborted.signal }), { name: 'AbortError' })
  const controller = new AbortController()
  let started
  const reading = new Promise(resolve => { started = resolve })
  const pending = scanRecords([{ path: 'project.json', file: { size: 10, text() { started(); return new Promise(() => {}) } } }], { signal: controller.signal })
  await reading
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})

test('scanRecords propagates a custom abort reason instead of turning it into a warning', async () => {
  const controller = new AbortController()
  const reason = Error('stop scan')
  const metadata = { path: 'project.json', file: { size: 10, async text() { controller.abort(reason); throw reason } } }
  await assert.rejects(scanRecords([metadata], { signal: controller.signal }), error => error === reason)
})

test('collectDirectory includes root and nested files with reusable handles', async () => {
  const loose = fileHandle('a.png')
  const nested = fileHandle('v.mp4')
  const records = await collectDirectory(directory('selected', [loose, directory('sub', [nested])]))
  assert.deepEqual(records.map(entry => entry.path), ['a.png', 'sub/v.mp4'])
  assert.equal(records[0].handle, loose)
  assert.ok(records[0].file instanceof File)
})

test('collectDirectory skips only over-deep subdirectories and continues collecting siblings', async () => {
  const root = directory('root', [fileHandle('a.png'), directory('sub', [fileHandle('b.png'), directory('deep', [fileHandle('c.png')])])])
  assert.deepEqual((await collectDirectory(directory('root', [fileHandle('a.png')]), { maxDepth: 0 })).map(entry => entry.path), ['a.png'])
  const skipped = []
  const records = await collectDirectory(root, { maxDepth: 1, onDepthLimit: path => skipped.push(path) })
  assert.deepEqual(records.map(entry => entry.path), ['a.png', 'sub/b.png'])
  assert.deepEqual(skipped, ['sub/deep'])
  assert.equal((await collectDirectory(root, { maxFiles: 3 })).length, 3)
  await assert.rejects(collectDirectory(root, { maxFiles: 2 }), RangeError)
  assert.deepEqual(await collectDirectory(directory('empty'), { maxFiles: 0 }), [])
  for (const options of [{ maxFiles: -1 }, { maxFiles: Infinity }, { maxFiles: 1.5 }, { maxFiles: 20001 },
    { maxDepth: -1 }, { maxDepth: NaN }, { maxDepth: 11 }, { maxDepth: Number.MAX_SAFE_INTEGER }]) {
    await assert.rejects(collectDirectory(root, options), RangeError)
  }
})

test('collectDirectory checks permission without requesting it and propagates access errors', async () => {
  for (const permission of ['denied', 'prompt']) {
    const root = directory('root', [fileHandle('a.png')], permission)
    root.requestPermission = () => { throw Error('permission prompts belong to the UI') }
    await assert.rejects(collectDirectory(root), { name: 'NotAllowedError' })
  }
  const denied = new DOMException('revoked', 'NotAllowedError')
  await assert.rejects(collectDirectory(directory('root', [{ kind: 'file', name: 'a.png', async getFile() { throw denied } }])), error => error === denied)
  const broken = directory('root')
  broken.values = async function* () { throw denied }
  await assert.rejects(collectDirectory(broken), error => error === denied)
  await assert.rejects(collectDirectory(fileHandle('a.png')), TypeError)
})

test('collectDirectory refuses unsafe entry names and skips unknown handles', async () => {
  for (const name of ['../x.png', '/x.png', 'sub/x.png', 'sub\\x.png', '%2e%2e', 'a:b']) {
    await assert.rejects(collectDirectory(directory('root', [fileHandle(name)])))
  }
  assert.deepEqual(await collectDirectory(directory('root', [{ kind: 'unknown', name: 'x' }])), [])
})

test('collectDirectory aborts before enumeration and during a pending getFile()', async () => {
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(collectDirectory(directory('root'), { signal: aborted.signal }), { name: 'AbortError' })
  const controller = new AbortController()
  let started
  const reading = new Promise(resolve => { started = resolve })
  const pending = collectDirectory(directory('root', [{ kind: 'file', name: 'a.png', getFile() { started(); return new Promise(() => {}) } }]), { signal: controller.signal })
  await reading
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})

test('selectPage handles empty lists, invalid numbers and fractional pages without mutating input', () => {
  const items = Object.freeze(Array.from({ length: 121 }, (_, id) => ({ id })))
  assert.deepEqual(selectPage([]), [])
  assert.equal(selectPage(items, 0)[0].id, 0)
  assert.equal(selectPage(items, -2)[0].id, 0)
  assert.equal(selectPage(items, NaN)[0].id, 0)
  assert.equal(selectPage(items, Infinity)[0].id, 0)
  assert.equal(selectPage(items, 2.9, 10)[0].id, 10)
  for (const size of [0, -1, NaN, Infinity, '20', 1.5]) assert.equal(selectPage(items, 1, size).length, 60)
  assert.notEqual(selectPage(items), items)
})

test('storage rejects keys outside directory/current/paused before touching IndexedDB', async () => {
  for (const key of ['', 'token', '__proto__', 'constructor', null, 3]) {
    await assert.rejects(getValue(key), TypeError)
    await assert.rejects(putValue(key, true), TypeError)
    await assert.rejects(deleteValue(key), TypeError)
  }
})

test('storage validates versioned current Blob records before opening a database', async () => {
  const current = { version: 1, token: 'a.png', title: 'A', kind: 'image', name: 'a.png', blob: new Blob(['a'], { type: 'image/png' }) }
  for (const value of [null, {}, { ...current, version: 2 }, { ...current, token: '' },
    { ...current, kind: 'web' }, { ...current, name: '../a.png' }, { ...current, name: 'a.html' },
    { ...current, name: 'a.mp4' }, { ...current, blob: 'text' }, { ...current, blob: new Blob() }]) {
    await assert.rejects(putValue('current', value), TypeError)
  }
  // No fake IndexedDB: main's browser tests exercise native transactions and handles.
  if (!globalThis.indexedDB) {
    await assert.rejects(putValue('current', current), /IndexedDB/)
    const large = new Blob(['x'])
    Object.defineProperty(large, 'size', { value: 300 * MiB })
    await assert.rejects(putValue('current', { ...current, blob: large }), /IndexedDB/)
    await assert.rejects(getValue('directory'), /IndexedDB/)
    await assert.rejects(deleteValue('paused'), /IndexedDB/)
  }
})

test('storage matches player token, title and basename validation', async () => {
  const current = { version: 1, token: 'a.png', title: 'A', kind: 'image', name: 'a.png', blob: new Blob(['a'], { type: 'image/png' }) }
  for (const value of [{ ...current, token: 'x'.repeat(101) }, { ...current, title: '图'.repeat(161) },
    { ...current, name: 'folder/a.png' }, { ...current, name: 'folder\\a.png' }]) {
    await assert.rejects(putValue('current', value), TypeError)
  }
  if (!globalThis.indexedDB) {
    for (const value of [{ ...current, token: 'x'.repeat(100) }, { ...current, title: '图'.repeat(160) }]) {
      // Valid boundary values reach native IDB access, rather than fail validation.
      await assert.rejects(putValue('current', value), /IndexedDB/)
    }
  }
})

test('safePath enforces the 4096-character path limit', () => {
  assert.equal(safePath('a'.repeat(4096)), 'a'.repeat(4096))
  assert.equal(safePath('a'.repeat(4097)), null)
  assert.throws(() => parseProject(JSON.stringify({ type: 'image', file: 'a'.repeat(4097) }), ''))
  assert.throws(() => parseProject(JSON.stringify({ type: 'image', file: 'art.png' }), 'a'.repeat(4096)))
})

test('scanRecords sorts titles stably and limits project and standalone titles to 160 characters', async () => {
  const { items } = await scanRecords([
    project('last/project.json', { title: 'Zulu', type: 'image', file: 'a.png' }), record('last/a.png'),
    project('first/project.json', { title: 'alpha', type: 'image', file: 'a.png' }), record('first/a.png'),
    project('equal/project.json', { title: 'Alpha', type: 'image', file: 'a.png' }), record('equal/a.png'),
    record('middle.png'),
  ])
  assert.deepEqual(items.map(item => item.id), ['first/project.json', 'equal/project.json', 'middle.png', 'last/project.json'])
  const long = await scanRecords([project('long/project.json', { title: '长'.repeat(161), type: 'image', file: 'a.png' }),
    record('long/a.png'), record(`${'z'.repeat(161)}.png`)])
  assert.ok(long.items.every(item => item.title.length === 160))
})

test('scanRecords resolves project and preview references case-insensitively', async () => {
  const records = [project('Demo/PROJECT.JSON', { title: 'Demo', type: 'Image', file: 'ART.PNG', preview: 'COVER.JPG' }),
    record('Demo/art.png'), record('Demo/cover.jpg'), record('Demo/extra.jpg'), record('DemoSibling/loose.png')]
  const { items } = await scanRecords(records)
  assert.equal(items.length, 2)
  const item = items.find(item => item.id === 'Demo/PROJECT.JSON')
  assert.equal(item.playable, true)
  assert.equal(item.asset, records[1])
  assert.equal(item.preview, records[2])
  assert.ok(items.some(item => item.id === 'DemoSibling/loose.png'))
})

test('scanRecords rejects case-insensitive duplicate asset references', async () => {
  const { items, warnings } = await scanRecords([project('Demo/project.json', { type: 'image', file: 'A.PNG' }),
    record('Demo/a.png'), record('DEMO/A.PNG')])
  assert.equal(items.length, 1)
  assert.equal(items[0].playable, false)
  assert.match(items[0].reason, /重复/)
  assert.ok(warnings.length)
})

test('scanRecords falls back to valid default jpg, png and gif previews in that order', async () => {
  for (const extension of ['jpg', 'png', 'gif']) {
    const { items } = await scanRecords([project('Demo/project.json', { type: 'video', file: 'loop.webm' }),
      record('Demo/loop.webm'), record(`Demo/PREVIEW.${extension.toUpperCase()}`)])
    assert.equal(items[0].preview?.path, `Demo/PREVIEW.${extension.toUpperCase()}`)
  }
  const { items } = await scanRecords([project('Demo/project.json', { type: 'image', file: 'art.png', preview: 'missing.jpg' }),
    record('Demo/art.png'), record('Demo/preview.jpg', ''), record('Demo/preview.png'), record('Demo/preview.gif')])
  assert.equal(items[0].preview?.path, 'Demo/preview.png')
  const explicit = await scanRecords([project('Demo/project.json', { type: 'image', file: 'art.png', preview: 'cover.jpg' }),
    record('Demo/art.png'), record('Demo/cover.jpg'), record('Demo/preview.jpg')])
  assert.equal(explicit.items[0].preview?.path, 'Demo/cover.jpg')
})

test('collectDirectory applies default hard limits of 20000 files and 10 nested directories', async () => {
  let reads = 0
  const root = directory('root')
  root.values = async function* () {
    for (let index = 0; index < 20001; index++) {
      yield { kind: 'file', name: `${index}.png`, async getFile() { reads++; return new File(['a'], `${index}.png`) } }
    }
  }
  await assert.rejects(collectDirectory(root), { name: 'RangeError', message: /20000/ })
  assert.equal(reads, 20000)
  let nested = directory('d10', [fileHandle('a.png')])
  for (let depth = 9; depth >= 1; depth--) nested = directory(`d${depth}`, [nested])
  assert.equal((await collectDirectory(directory('root', [nested]))).length, 1)
  const skipped = []
  const overDeep = await collectDirectory(directory('root', [fileHandle('sibling.png'), directory('extra', [nested])]), {
    onDepthLimit: path => skipped.push(path),
  })
  assert.deepEqual(overDeep.map(entry => entry.path), ['sibling.png'])
  assert.deepEqual(skipped, ['extra/d1/d2/d3/d4/d5/d6/d7/d8/d9/d10'])
})
