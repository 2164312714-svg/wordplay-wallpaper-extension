const steamWorkshopPath = ['steamapps', 'workshop', 'content']
const knownSteamFolderIndex = new Map(steamWorkshopPath.map((name, index) => [name, index]))
const wallpaperFile = /\.(?:apng|avif|bmp|gif|ico|jpe?g|mp4|m4v|mov|ogv|pkg|png|webm|webp|html?)$/i
const maxEntriesToInspect = 256

async function entries(directory, limit = maxEntriesToInspect) {
  if (typeof directory?.values !== 'function') return []
  const result = []
  for await (const entry of directory.values()) {
    if (entry?.kind === 'file' || entry?.kind === 'directory') result.push(entry)
    if (result.length >= limit) break
  }
  return result
}

async function looksLikeWallpaperDirectory(directory) {
  const children = await entries(directory)
  if (children.some(entry => entry.kind === 'file' && (entry.name.toLowerCase() === 'project.json' || wallpaperFile.test(entry.name)))) return true

  // Steam stores each workshop item in a child folder; inspect only one bounded level.
  for (const child of children.filter(entry => entry.kind === 'directory').slice(0, 32)) {
    const files = await entries(child, 64)
    if (files.some(entry => entry.kind === 'file' && (entry.name.toLowerCase() === 'project.json' || wallpaperFile.test(entry.name)))) return true
  }
  return false
}

async function findWorkshopContent(content) {
  const candidates = (await entries(content)).filter(entry => entry.kind === 'directory')
  const standard = candidates.find(entry => entry.name.toLowerCase() === '431960')
  if (standard && (candidates.length === 1 || await looksLikeWallpaperDirectory(standard))) return standard
  for (const candidate of candidates) {
    if (candidate === standard) continue
    if (await looksLikeWallpaperDirectory(candidate)) return candidate
  }
  if (standard) return standard
  return candidates.length === 1 ? candidates[0] : null
}

async function tryGetDirectory(parent, name) {
  try { return await parent.getDirectoryHandle(name) }
  catch (error) { if (error?.name === 'NotFoundError') return null; throw error }
}

export async function locateWallpaperDirectory(selected) {
  if (!selected || selected.kind !== 'directory' || typeof selected.getDirectoryHandle !== 'function') {
    throw new TypeError('请选择可读取的壁纸文件夹')
  }

  const selectedName = String(selected.name).toLowerCase()
  if (selectedName === '431960') return selected

  const start = knownSteamFolderIndex.get(selectedName)
  let current = selected
  const path = steamWorkshopPath.slice(start === undefined ? 0 : start + 1)
  for (const segment of path) {
    current = await tryGetDirectory(current, segment)
    if (!current) break
    if (segment === 'content') return await findWorkshopContent(current)
  }

  if (selectedName === 'content') return await findWorkshopContent(selected)
  if (await looksLikeWallpaperDirectory(selected)) return selected
  return null
}
