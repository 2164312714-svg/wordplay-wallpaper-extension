import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'

test('release ZIP has a closed public-file allowlist and reproducible hash output', async () => {
  const { createZip, releaseFiles } = await import('../scripts/package.mjs')
  const zip1 = createZip([{ name: 'hello.txt', data: Buffer.from('hello') }])
  const zip2 = createZip([{ name: 'hello.txt', data: Buffer.from('hello') }])
  assert.deepEqual(zip1, zip2)
  assert.equal(zip1.readUInt32LE(), 0x04034b50)
  assert.equal(zip1.readUInt32LE(zip1.length - 22), 0x06054b50)
  assert.ok(releaseFiles.includes('manifest.json'))
  assert.ok(releaseFiles.includes('README.md'))
  assert.ok(releaseFiles.includes('LICENSE'))
  assert.ok(releaseFiles.includes('src/core/directory-discovery.js'))
  assert.ok(releaseFiles.includes('src/core/web-wallpaper.js'))
  assert.ok(releaseFiles.includes('web-content.html'))
  assert.ok(releaseFiles.includes('src/web-content.js'))
  for (const file of releaseFiles) assert.ok(!/(?:\.env|tests\/|output\/|node_modules|\.git\/)/.test(file))
})

test('distribution honestly describes first install and directory permission', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')
  assert.match(readme, /开发者模式/)
  assert.match(readme, /加载已解压/)
  assert.match(readme, /首次/)
  assert.match(readme, /不上传/)
  assert.match(readme, /场景/)
})
