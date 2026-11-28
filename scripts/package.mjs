import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

export const releaseFiles = [
  'manifest.json', 'manager.html', 'player.html', 'web-sandbox.html', 'web-content.html', 'README.md', 'LICENSE', 'CHANGELOG.md',
  'icons/16.png', 'icons/32.png', 'icons/48.png', 'icons/128.png',
  'src/manager.js', 'src/manager.css', 'src/background.js', 'src/content.js', 'src/content.css',
  'src/player.js', 'src/player.css', 'src/web-sandbox.js', 'src/web-content.js', 'src/core/path.js', 'src/core/library.js',
  'src/core/storage.js', 'src/core/policy.js', 'src/core/media.js', 'src/core/web-wallpaper.js', 'src/core/directory-discovery.js',
].sort()

function crc32(data) {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

// Stored ZIP entries keep packaging dependency-free and byte-reproducible.
export function createZip(files) {
  const chunks = [], central = []
  let offset = 0
  for (const { name, data } of [...files].sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const encoded = Buffer.from(name), crc = crc32(data)
    const local = Buffer.alloc(30), directory = Buffer.alloc(46)
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(33, 12); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(encoded.length, 26)
    directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x800, 8)
    directory.writeUInt16LE(33, 14); directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(data.length, 20); directory.writeUInt32LE(data.length, 24); directory.writeUInt16LE(encoded.length, 28); directory.writeUInt32LE(offset, 42)
    chunks.push(local, encoded, data); central.push(directory, encoded)
    offset += local.length + encoded.length + data.length
  }
  const index = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(index.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, index, end])
}

async function main() {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const files = await Promise.all(releaseFiles.map(async name => ({ name, data: await readFile(resolve(root, name)) })))
  const zip = createZip(files), hash = createHash('sha256').update(zip).digest('hex')
  const name = 'wordplay-wallpaper-extension.zip', target = resolve(root, 'dist')
  await mkdir(target, { recursive: true }); await writeFile(resolve(target, name), zip)
  await writeFile(resolve(target, `${name}.sha256`), `${hash}  ${name}\n`)
  console.log(JSON.stringify({ file: name, bytes: zip.length, sha256: hash, files: files.length }))
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
