import { safePath } from './path.js'

const maxWebFiles = 20000
const mimeTypes = new Map([
  ['css', 'text/css'], ['js', 'text/javascript'], ['mjs', 'text/javascript'], ['json', 'application/json'],
  ['html', 'text/html'], ['htm', 'text/html'], ['svg', 'image/svg+xml'], ['woff', 'font/woff'], ['woff2', 'font/woff2'],
  ['ttf', 'font/ttf'], ['otf', 'font/otf'], ['mp4', 'video/mp4'], ['webm', 'video/webm'], ['m4v', 'video/mp4'],
  ['mov', 'video/quicktime'], ['ogv', 'video/ogg'], ['mp3', 'audio/mpeg'], ['ogg', 'audio/ogg'],
])
const safeDataAsset = /^data:(?:image\/(?:png|jpeg|gif|webp|avif)|font\/(?:woff2?|ttf|otf)|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+);/i

function isBlob(value) {
  return typeof Blob !== 'undefined' && value instanceof Blob && Number.isSafeInteger(value.size) && value.size > 0
}

export function validateWebSelection(value) {
  if (!value || value.version !== 2 || value.kind !== 'web' || typeof value.entryPath !== 'string'
    || safePath(value.entryPath) !== value.entryPath || !/\.html?$/i.test(value.entryPath)
    || !Array.isArray(value.files) || value.files.length === 0 || value.files.length > maxWebFiles) return false
  const root = value.entryPath.slice(0, value.entryPath.lastIndexOf('/') + 1).toLowerCase()
  const files = new Map()
  for (const file of value.files) {
    if (!file || typeof file.path !== 'string' || safePath(file.path) !== file.path || !file.path.toLowerCase().startsWith(root) || !isBlob(file.blob)) return false
    const key = file.path.toLowerCase()
    if (files.has(key)) return false
    files.set(key, file)
  }
  return files.has(value.entryPath.toLowerCase())
}

function projectPath(fromPath, reference, root) {
  const value = String(reference).trim()
  if (!value || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value)) return null
  if (value.startsWith('#')) return value
  if (/^data:/i.test(value)) return safeDataAsset.test(value) ? value : null
  if (value.startsWith('/')) return safePath(`${root}${value.slice(1).split(/[?#]/, 1)[0]}`)
  let decoded
  try { decoded = decodeURIComponent(value.split(/[?#]/, 1)[0]) } catch { return null }
  if (!decoded || decoded.includes('\\') || decoded.startsWith('/')) return null
  const rootParts = root.split('/').filter(Boolean)
  const base = fromPath.slice(0, fromPath.lastIndexOf('/')).split('/').filter(Boolean)
  const parts = decoded.split('/')
  const target = decoded.startsWith('./') || decoded.startsWith('../') ? base : base
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (target.length <= rootParts.length) return null
      target.pop()
    } else target.push(part)
  }
  const result = safePath(target.join('/'))
  return result && result.toLowerCase().startsWith(root.toLowerCase()) ? result : null
}

function mimeFor(path, blob) {
  if (blob.type) return blob.type
  return mimeTypes.get(path.split('.').at(-1).toLowerCase()) || 'application/octet-stream'
}

export async function renderWebWallpaper(record, { document: doc = globalThis.document } = {}) {
  if (!validateWebSelection(record)) throw new TypeError('网页壁纸入口或本地文件列表无效')
  const Parser = doc.defaultView?.DOMParser || globalThis.DOMParser
  if (!Parser) throw new Error('当前浏览器不支持本地网页壁纸预览')

  const files = new Map(record.files.map(file => [file.path.toLowerCase(), file]))
  const root = record.entryPath.slice(0, record.entryPath.lastIndexOf('/') + 1)
  const urls = new Set()
  const cssUrls = new Map()
  const urlFor = (path, blob = null, type = '') => {
    if (path.startsWith('data:') || path.startsWith('#')) return path
    const key = path.toLowerCase()
    const existing = [...urls].find(entry => entry.path === key)
    if (existing) return existing.url
    const file = files.get(key)
    if (!file) return null
    const source = blob || file.blob
    const contentType = type || mimeFor(path, file.blob)
    const resource = source.type === contentType ? source : new Blob([source], { type: contentType })
    const url = URL.createObjectURL(resource)
    urls.add({ path: key, url })
    return url
  }
  const lookup = (from, reference) => {
    const path = projectPath(from, reference, root)
    if (!path) return null
    return path.startsWith('#') || path.startsWith('data:') ? path : urlFor(path)
  }
  const rewriteCss = (css, from) => css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (_all, _quote, reference) => {
    const url = lookup(from, reference)
    return url ? `url("${url}")` : 'url("")'
  })
  const cssText = async (path, chain = new Set()) => {
    const key = path.toLowerCase()
    if (chain.has(key)) return ''
    const file = files.get(key)
    if (!file) return ''
    const nextChain = new Set(chain).add(key)
    let css = await file.blob.text()
    const imports = [...css.matchAll(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"]\s*\)?\s*;/gi)]
    for (const match of imports) {
      const reference = match[1]
      const imported = projectPath(path, reference, root)
      if (!imported || imported.startsWith('#') || imported.startsWith('data:')) { css = css.replace(match[0], ''); continue }
      const importedFile = files.get(imported.toLowerCase())
      if (!importedFile || !/\.css$/i.test(imported)) { css = css.replace(match[0], ''); continue }
      const url = await cssUrl(imported, nextChain)
      css = css.replace(match[0], url ? `@import url("${url}");` : '')
    }
    return rewriteCss(css, path)
  }
  const cssUrl = async (path, chain = new Set()) => {
    const key = path.toLowerCase()
    if (chain.has(key) || !files.has(key)) return ''
    if (!cssUrls.has(key)) {
      const nextChain = new Set(chain).add(key)
      cssUrls.set(key, cssText(path, nextChain).then(text => {
        const url = URL.createObjectURL(new Blob([text], { type: 'text/css' }))
        urls.add({ path: `css:${key}`, url })
        return url
      }))
    }
    return cssUrls.get(key)
  }

  const entry = files.get(record.entryPath.toLowerCase())
  const html = await entry.blob.text()
  const parsed = new Parser().parseFromString(html, 'text/html')
  parsed.querySelectorAll('base, iframe, frame, frameset, object, embed, portal, meta[http-equiv="refresh" i]').forEach(node => node.remove())
  const inlineStyleRules = []
  let inlineStyleIndex = 0
  for (const node of parsed.querySelectorAll('*')) {
    for (const attribute of [...node.attributes]) if (/^on/i.test(attribute.name) || ['srcdoc', 'nonce', 'integrity'].includes(attribute.name.toLowerCase())) node.removeAttribute(attribute.name)
    if (node.hasAttribute('style')) {
      const className = `wp-inline-${inlineStyleIndex++}`
      const declarations = rewriteCss(node.getAttribute('style'), record.entryPath)
      node.classList.add(className); node.removeAttribute('style')
      inlineStyleRules.push(`.${className}{${declarations}}`)
    }
    if (node.tagName === 'SCRIPT') {
      if (node.type && node.type !== 'text/javascript' && node.type !== 'application/javascript') { node.remove(); continue }
      const source = node.getAttribute('src')
      if (source) {
        const url = lookup(record.entryPath, source)
        if (!url || url.startsWith('data:') || url.startsWith('#')) node.remove()
        else { node.src = url; node.removeAttribute('type') }
      } else {
        const script = new Blob([node.textContent], { type: 'text/javascript' })
        node.src = URL.createObjectURL(script)
        urls.add({ path: `inline-script:${urls.size}`, url: node.src })
        node.textContent = ''
        node.removeAttribute('type')
      }
    } else if (node.tagName === 'STYLE') {
      const url = URL.createObjectURL(new Blob([rewriteCss(node.textContent, record.entryPath)], { type: 'text/css' }))
      urls.add({ path: `inline-css:${urls.size}`, url })
      const link = parsed.createElement('link')
      link.rel = 'stylesheet'; link.href = url; node.replaceWith(link)
    } else {
      for (const attribute of ['src', 'poster', 'data']) {
        if (!node.hasAttribute(attribute)) continue
        const url = lookup(record.entryPath, node.getAttribute(attribute))
        if (url) node.setAttribute(attribute, url)
        else node.removeAttribute(attribute)
      }
      if (node.tagName === 'LINK') {
        const rel = node.rel.toLowerCase()
        if (rel === 'stylesheet' && node.hasAttribute('href')) {
          const path = projectPath(record.entryPath, node.getAttribute('href'), root)
          if (!path || path.startsWith('#') || path.startsWith('data:') || !/\.css$/i.test(path)) node.remove()
          else {
            const url = await cssUrl(path)
            if (url) node.href = url
            else node.remove()
          }
        } else if (node.hasAttribute('href')) {
          const url = lookup(record.entryPath, node.getAttribute('href'))
          if (url && !url.startsWith('#')) node.href = url
          else node.removeAttribute('href')
        }
      } else if (node.tagName === 'A' || node.tagName === 'AREA') {
        const href = node.getAttribute('href')
        if (href && href.startsWith('#')) continue
        node.removeAttribute('href'); node.removeAttribute('target')
      }
      if (node.hasAttribute('srcset')) node.removeAttribute('srcset')
    }
  }

  if (inlineStyleRules.length) {
    const url = URL.createObjectURL(new Blob([inlineStyleRules.join('\n')], { type: 'text/css' }))
    urls.add({ path: `style-attributes:${urls.size}`, url })
    const link = parsed.createElement('link')
    link.rel = 'stylesheet'; link.href = url; parsed.head.append(link)
  }

  const policy = "default-src 'none'; script-src blob:; style-src blob:; img-src blob: data:; media-src blob: data:; font-src blob: data:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'; manifest-src 'none'"
  const csp = parsed.createElement('meta')
  csp.httpEquiv = 'Content-Security-Policy'; csp.content = policy
  parsed.head.prepend(csp)
  const win = doc.defaultView
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    for (const entry of urls) URL.revokeObjectURL(entry.url)
    urls.clear()
  }
  try {
    for (const attribute of [...doc.documentElement.attributes]) doc.documentElement.removeAttribute(attribute.name)
    for (const attribute of [...parsed.documentElement.attributes]) doc.documentElement.setAttribute(attribute.name, attribute.value)
    for (const attribute of [...doc.body.attributes]) doc.body.removeAttribute(attribute.name)
    for (const attribute of [...parsed.body.attributes]) doc.body.setAttribute(attribute.name, attribute.value)

    const pendingScripts = []
    const appendNode = (parent, source) => {
      if (source.nodeType === 1 && source.tagName === 'SCRIPT') {
        if (source.namespaceURI !== 'http://www.w3.org/1999/xhtml') return
        const script = doc.createElement('script')
        for (const attribute of [...source.attributes]) script.setAttribute(attribute.name, attribute.value)
        script.async = source.hasAttribute('async')
        const loaded = new Promise((resolve, reject) => {
          script.addEventListener('load', resolve, { once: true })
          script.addEventListener('error', () => reject(new Error('网页壁纸本地脚本加载失败')), { once: true })
        })
        parent.append(script)
        pendingScripts.push(loaded)
        return
      }
      const copy = doc.importNode(source, false)
      parent.append(copy)
      for (const child of [...source.childNodes]) appendNode(copy, child)
    }

    doc.head.replaceChildren()
    for (const child of [...parsed.head.childNodes]) appendNode(doc.head, child)
    doc.body.replaceChildren()
    for (const child of [...parsed.body.childNodes]) appendNode(doc.body, child)

    let timer
    try {
      await Promise.race([
        Promise.all(pendingScripts),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('网页壁纸加载超时')), 20000) }),
      ])
    } finally { clearTimeout(timer) }
    await Promise.all([...doc.images].map(image => {
      if ((!image.getAttribute('src') && !image.getAttribute('srcset')) || image.complete) return Promise.resolve()
      return new Promise(resolve => {
        let timer
        const finish = () => {
          clearTimeout(timer); image.removeEventListener('load', finish); image.removeEventListener('error', finish); resolve()
        }
        image.addEventListener('load', finish, { once: true }); image.addEventListener('error', finish, { once: true })
        timer = setTimeout(finish, 5000)
      })
    }))
    return { kind: 'web', dispose }
  } catch (error) { dispose(); throw error }
}

export async function loadWebWallpaper(host, record, { signal } = {}) {
  if (!validateWebSelection(record)) throw new TypeError('网页壁纸入口或本地文件列表无效')
  signal?.throwIfAborted()
  const doc = host.ownerDocument, win = doc.defaultView
  const nonce = crypto.randomUUID(), requestId = crypto.randomUUID()
  const url = new URL('../../web-sandbox.html', import.meta.url)
  url.searchParams.set('origin', win.location.origin); url.searchParams.set('nonce', nonce)
  const frame = doc.createElement('iframe')
  frame.className = 'wallpaper-media wallpaper-web'
  frame.title = record.title; frame.allow = 'autoplay'
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('referrerpolicy', 'no-referrer')
  host.append(frame)
  let timer, disposed = false, rejectPending, onMessage
  const dispose = () => {
    if (disposed) return
    disposed = true; clearTimeout(timer)
    win.removeEventListener('message', onMessage)
    signal?.removeEventListener('abort', aborted)
    frame.removeAttribute('src'); frame.remove()
  }
  const aborted = () => { dispose(); rejectPending?.(signal.reason || new DOMException('操作已取消', 'AbortError')) }
  try {
    await new Promise((resolve, reject) => {
      rejectPending = reject
      const onTimeout = () => reject(new Error('网页壁纸隔离环境启动超时'))
      onMessage = event => {
        const data = event.data
        if (event.source !== frame.contentWindow || event.origin !== 'null' || data?.nonce !== nonce) return
        if (data.type === 'WP_WEB_SANDBOX_READY') {
          frame.contentWindow.postMessage({ type: 'WP_WEB_LOAD', version: 1, nonce, requestId, record }, '*')
        } else if (data.type === 'WP_WEB_SANDBOX_RESULT' && data.requestId === requestId) {
          if (data.ok) resolve()
          else reject(new Error(data.error || '网页壁纸加载失败'))
        }
      }
      win.addEventListener('message', onMessage)
      signal?.addEventListener('abort', aborted, { once: true })
      timer = setTimeout(onTimeout, 20000)
      frame.src = url.href
    })
    signal?.throwIfAborted()
    return { node: frame, kind: 'web', dispose, setVisible(visible) {
      frame.contentWindow?.postMessage({ type: 'WP_WEB_VISIBILITY', version: 1, nonce, visible }, '*')
    } }
  } catch (error) { dispose(); throw error }
}
