import { classifyMedia, safePath } from './path.js'

export function validateSelection(value) {
  return Boolean(value && value.version === 1 && typeof value.token === 'string' && value.token.length > 0 && value.token.length <= 100
    && ['image', 'video'].includes(value.kind) && typeof value.title === 'string' && value.title.length <= 160
    && safePath(value.name) === value.name && !/[\\/]/.test(value.name) && classifyMedia(value.name) === value.kind
    && value.blob instanceof Blob && value.blob.size > 0 && value.blob.size <= (value.kind === 'image' ? 32 : 256) * 1024 * 1024)
}

export async function loadMedia(host, record, { signal } = {}) {
  if (!validateSelection(record)) throw new Error('壁纸文件有误，请选择有效的图片或视频。')
  signal?.throwIfAborted()
  const node = host.ownerDocument.createElement(record.kind === 'video' ? 'video' : 'img')
  const url = URL.createObjectURL(record.blob)
  node.className = 'wallpaper-media'
  if (record.kind === 'video') {
    node.muted = true; node.defaultMuted = true; node.loop = true; node.playsInline = true; node.preload = 'auto'
    node.setAttribute('muted', ''); node.setAttribute('playsinline', '')
  } else { node.alt = ''; node.decoding = 'async' }
  host.append(node)
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    if (record.kind === 'video') { node.pause(); node.removeAttribute('src'); node.load() }
    else node.removeAttribute('src')
    node.remove(); URL.revokeObjectURL(url)
  }
  try {
    await new Promise((resolve, reject) => {
      const event = record.kind === 'video' ? 'loadeddata' : 'load'
      const done = (error) => {
        clearTimeout(timer); node.removeEventListener(event, loaded); node.removeEventListener('error', failed); signal?.removeEventListener('abort', aborted)
        error ? reject(error) : resolve()
      }
      const loaded = () => done(record.kind === 'image' && node.naturalWidth * node.naturalHeight > 64 * 1024 * 1024
        ? new Error('图片分辨率过大，请缩小后重试。') : null)
      const failed = () => done(new Error('这张壁纸的格式或视频编码暂不受浏览器支持，请换一张。'))
      const aborted = () => done(signal.reason)
      const timer = setTimeout(failed, 15000)
      node.addEventListener(event, loaded); node.addEventListener('error', failed); signal?.addEventListener('abort', aborted, { once: true })
      node.src = url
    })
    signal?.throwIfAborted()
    return { node, dispose }
  } catch (error) { dispose(); throw error }
}
