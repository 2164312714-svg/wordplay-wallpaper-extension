const controls = /[\u0000-\u001f\u007f-\u009f:]/

function invalid(path) {
  return controls.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')
}

export function safePath(value) {
  if (typeof value !== 'string' || !value || value.length > 4096) return null
  const path = value.replaceAll('\\', '/')
  if (invalid(path)) return null

  // Keep literal filenames, but reject ambiguous separators and nested escapes.
  let decoded = path
  for (let depth = 0; depth < 8; depth++) {
    if (/%(?:2f|5c)/i.test(decoded)) return null
    let next
    try { next = decodeURIComponent(decoded) } catch { return null }
    if (invalid(next)) return null
    if (next === decoded) return path
    decoded = next
  }
  return null
}

export function classifyMedia(value) {
  const path = safePath(value)
  if (!path) return 'unsupported'
  const name = path.split('/').at(-1)
  const dot = name.lastIndexOf('.')
  if (dot < 0) return 'unsupported'
  const extension = name.slice(dot + 1).toLowerCase()
  if (/^(png|jpe?g|gif|webp|bmp|avif|apng|ico)$/.test(extension)) return 'image'
  if (/^(mp4|webm|m4v|ogv|mov)$/.test(extension)) return 'video'
  return 'unsupported'
}
