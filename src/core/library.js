import { classifyMedia, safePath } from './path.js'

const MiB = 1024 * 1024
const projectLimit = MiB
const webResource = /\.(?:html?|css|m?js|json|png|jpe?g|gif|webp|bmp|avif|apng|ico|svg|woff2?|ttf|otf|mp4|webm|m4v|ogv|mov)$/i

function checkAbort(signal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException('操作已取消', 'AbortError')
}

function abortable(promise, signal) {
  if (!signal) return Promise.resolve(promise)
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(signal.reason ?? new DOMException('操作已取消', 'AbortError')) }
    const cleanup = () => signal.removeEventListener('abort', abort)
    signal.addEventListener('abort', abort, { once: true })
    Promise.resolve(promise).then(value => { cleanup(); resolve(value) }, error => { cleanup(); reject(error) })
    if (signal.aborted) abort()
  })
}

function folder(path) {
  return path.slice(0, path.lastIndexOf('/') + 1)
}

function defaultTitle(prefix) {
  return prefix.split('/').filter(Boolean).at(-1) || '未命名壁纸'
}

export function parseProject(text, prefix = '') {
  if (typeof text !== 'string') throw new TypeError('项目配置应为 JSON 文本')
  if (new TextEncoder().encode(text).length > projectLimit) throw new RangeError('项目配置超过 1 MiB')
  if (typeof prefix !== 'string') throw new TypeError('项目目录无效')
  const normalized = prefix.replaceAll('\\', '/')
  const base = normalized.endsWith('/') ? normalized.slice(0, -1) : normalized
  if (prefix && (!base || !safePath(base))) throw new TypeError('项目目录路径不安全')
  const data = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('项目配置应为对象')
  const resolve = value => {
    if (value === undefined || value === null || value === '') return null
    const path = safePath(value)
    if (!path) throw new TypeError('项目文件路径不安全')
    const resolved = safePath(base ? `${base}/${path}` : path)
    if (!resolved) throw new TypeError('项目文件路径不安全或超过 4096 字符')
    return resolved
  }
  const type = typeof data.type === 'string' ? data.type.trim().toLowerCase() : ''
  return {
    title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : defaultTitle(base),
    kind: ['image', 'video', 'scene', 'web'].includes(type) ? type : 'unsupported',
    assetPath: resolve(data.file),
    previewPath: resolve(data.preview),
  }
}

function fileReason(file, limit = null) {
  if (!file || !Number.isSafeInteger(file.size) || file.size < 0) return '文件缺失或大小无效'
  if (file.size === 0) return '文件为空'
  if (limit !== null && file.size > limit) return `文件超过 ${limit / MiB} MiB 上限`
  return ''
}

function mediaReason(record, kind, duplicates) {
  if (!record) return '找不到项目媒体文件'
  if (duplicates.has(safePath(record.path).toLowerCase())) return '文件路径重复'
  if (classifyMedia(record.path) !== kind) return '媒体扩展名与项目类型不匹配'
  return fileReason(record.file)
}

export async function scanRecords(records, { signal } = {}) {
  checkAbort(signal)
  if (!Array.isArray(records)) throw new TypeError('文件记录应为数组')
  const warnings = []
  const files = new Map()
  const duplicates = new Set()
  for (const record of records) {
    checkAbort(signal)
    const path = safePath(record?.path)
    if (!path) { warnings.push('跳过不安全的文件路径'); continue }
    const key = path.toLowerCase()
    if (files.has(key)) { duplicates.add(key); warnings.push(`${path}：文件路径重复`); continue }
    files.set(key, { path, record })
  }
  const projects = [...files.values()].filter(({ path }) => path.split('/').at(-1).toLowerCase() === 'project.json')
  const roots = new Set(projects.map(({ path }) => folder(path).toLowerCase()))
  const belongsToProject = path => {
    if (roots.has('')) return true
    const key = path.toLowerCase()
    for (let slash = key.indexOf('/'); slash >= 0; slash = key.indexOf('/', slash + 1)) {
      if (roots.has(key.slice(0, slash + 1))) return true
    }
    return false
  }
  const items = []
  for (const { path, record } of projects) {
    checkAbort(signal)
    const item = { id: path, title: defaultTitle(folder(path)), kind: 'unsupported', playable: false, reason: '' }
    try {
      const reason = duplicates.has(path.toLowerCase()) ? '项目配置路径重复' : fileReason(record.file, projectLimit)
      if (reason) throw new Error(reason)
      if (typeof record.file.text !== 'function') throw new TypeError('项目配置不可读取')
      const text = await abortable(record.file.text(), signal)
      checkAbort(signal)
      const metadata = parseProject(text, folder(path))
      item.title = metadata.title
      item.kind = metadata.kind
      const asset = metadata.assetPath && files.get(metadata.assetPath.toLowerCase())?.record
      if (asset) item.asset = asset
      const previews = [metadata.previewPath, ...['jpg', 'png', 'gif'].map(extension => `${folder(path)}preview.${extension}`)]
      for (const candidate of new Set(previews.filter(Boolean).map(value => value.toLowerCase()))) {
        const preview = files.get(candidate)?.record
        if (!preview && candidate !== metadata.previewPath?.toLowerCase()) continue
        if (classifyMedia(candidate) === 'image' && !mediaReason(preview, 'image', duplicates)) {
          item.preview = preview
          break
        }
        warnings.push(`${path}：预览图片缺失或无效`)
      }
      if (item.kind === 'scene') item.reason = 'scene.pkg 是 Wallpaper Engine 原生场景包；此处可显示预览，但由 Wallpaper Engine 渲染播放'
      else if (item.kind === 'web') {
        const projectRoot = folder(path).toLowerCase()
        item.webFiles = [...files.values()]
          .filter(entry => entry.path.toLowerCase().startsWith(projectRoot)
            && entry.path.toLowerCase() !== path.toLowerCase() && webResource.test(entry.path))
          .map(({ path: assetPath, record: assetRecord }) => ({ path: assetPath, file: assetRecord.file }))
        const entry = metadata.assetPath && item.webFiles.find(file => file.path.toLowerCase() === metadata.assetPath.toLowerCase())
        item.asset = entry
        if (!metadata.assetPath || !/\.html?$/i.test(metadata.assetPath)) item.reason = '网页壁纸需要项目目录内的 HTML 入口文件'
        else item.reason = fileReason(entry?.file) || (!entry ? '找不到网页壁纸的本地入口文件' : '')
        if (!item.reason && duplicates.has(metadata.assetPath.toLowerCase())) item.reason = '网页壁纸入口路径重复'
        if (!item.reason) item.notice = '网页壁纸仅使用本地资源；在线服务、模块脚本和部分浏览器 API 不可用。'
      }
      else if (item.kind === 'unsupported') item.reason = '项目类型不受支持'
      else item.reason = mediaReason(item.asset, item.kind, duplicates)
      item.playable = !item.reason
    } catch (error) {
      checkAbort(signal)
      item.reason = `项目配置无效：${error.message || String(error)}`
      warnings.push(`${path}：${item.reason}`)
    }
    items.push(item)
  }
  for (const { path, record } of files.values()) {
    checkAbort(signal)
    if (belongsToProject(path)) continue
    const kind = classifyMedia(path)
    if (kind === 'unsupported') continue
    const reason = mediaReason(record, kind, duplicates)
    items.push({ id: path, title: path.split('/').at(-1), kind, asset: record, playable: !reason, reason })
    if (reason) warnings.push(`${path}：${reason}`)
  }
  checkAbort(signal)
  for (const item of items) item.title = item.title.slice(0, 160)
  items.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN', { numeric: true, sensitivity: 'base' }))
  return { items, warnings }
}

export async function collectDirectory(handle, { signal, maxFiles = 20000, maxDepth = 10 } = {}) {
  checkAbort(signal)
  if (!handle || handle.kind !== 'directory' || typeof handle.values !== 'function') throw new TypeError('请选择目录句柄')
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 0 || maxFiles > 20000
    || !Number.isSafeInteger(maxDepth) || maxDepth < 0 || maxDepth > 10) {
    throw new RangeError('文件数量上限应为 0–20000，目录深度上限应为 0–10 的整数')
  }
  const records = []
  async function visit(directory, prefix, depth) {
    checkAbort(signal)
    if (typeof directory.queryPermission === 'function') {
      const permission = await abortable(directory.queryPermission({ mode: 'read' }), signal)
      checkAbort(signal)
      if (permission !== 'granted') throw new DOMException('目录读取权限尚未授予或已被撤销', 'NotAllowedError')
    }
    const iterator = directory.values()
    try {
      while (true) {
        checkAbort(signal)
        const entry = await abortable(iterator.next(), signal)
        checkAbort(signal)
        if (entry.done) break
        const child = entry.value
        if (!child || !['file', 'directory'].includes(child.kind)) continue
        const name = safePath(child.name)
        if (!name || name.includes('/')) throw new TypeError('目录包含不安全的文件名')
        const path = `${prefix}${name}`
        if (!safePath(path)) throw new TypeError('文件路径不安全或超过 4096 字符')
        if (child.kind === 'directory') {
          if (depth >= maxDepth) throw new RangeError(`目录深度超过 ${maxDepth} 层上限：${path}`)
          await visit(child, `${path}/`, depth + 1)
        } else {
          if (records.length >= maxFiles) throw new RangeError(`目录文件数量超过 ${maxFiles} 个上限`)
          const file = await abortable(child.getFile(), signal)
          checkAbort(signal)
          records.push({ path, file, handle: child })
        }
      }
    } finally {
      // A pending native iterator must not delay cancellation.
      if (typeof iterator.return === 'function') Promise.resolve(iterator.return()).catch(() => {})
    }
  }
  await visit(handle, '', 0)
  checkAbort(signal)
  return records
}

export function selectPage(items, page = 1, pageSize = 60) {
  const size = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : 60
  const requested = typeof page === 'number' && Number.isFinite(page) ? Math.floor(page) : 1
  const count = Math.max(1, Math.ceil(items.length / size))
  const selected = Math.max(1, Math.min(count, requested))
  return items.slice((selected - 1) * size, selected * size)
}
