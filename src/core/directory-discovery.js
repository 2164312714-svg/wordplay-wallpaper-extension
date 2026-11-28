const workshopPath = ['steamapps', 'workshop', 'content', '431960']
const knownFolderIndex = new Map(workshopPath.map((name, index) => [name, index]))

export async function locateWallpaperDirectory(selected) {
  if (!selected || selected.kind !== 'directory' || typeof selected.getDirectoryHandle !== 'function') {
    throw new TypeError('请选择可读取的 Steam 文件夹')
  }
  const start = knownFolderIndex.get(String(selected.name).toLowerCase())
  if (String(selected.name).toLowerCase() === '431960') return selected
  const path = workshopPath.slice(start === undefined ? 0 : start + 1)
  let current = selected
  for (const segment of path) {
    try { current = await current.getDirectoryHandle(segment) }
    catch (error) {
      if (error?.name === 'NotFoundError') return null
      throw error
    }
  }
  return current
}
