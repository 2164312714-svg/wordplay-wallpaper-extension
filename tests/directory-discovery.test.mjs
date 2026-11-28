import assert from 'node:assert/strict'
import test from 'node:test'
import { locateWallpaperDirectory } from '../src/core/directory-discovery.js'

function directory(name, children = {}) {
  return { name, kind: 'directory', async *values() { for (const child of Object.values(children)) if (!(child instanceof Error)) yield child }, async getDirectoryHandle(child) {
    if (!(child in children)) throw new DOMException(`${child} not found`, 'NotFoundError')
    const value = children[child]
    if (value instanceof Error) throw value
    return value
  } }
}

function file(name) { return { name, kind: 'file' } }

function steamTree() {
  const target = directory('431960')
  const content = directory('content', { '431960': target })
  const workshop = directory('workshop', { content })
  const apps = directory('steamapps', { workshop })
  return { target, content, workshop, apps, root: directory('SteamLibrary', { steamapps: apps }) }
}

test('locates Wallpaper Engine under a selected Steam library or known intermediate folder', async () => {
  const tree = steamTree()
  for (const root of [tree.root, tree.apps, tree.workshop, tree.content, tree.target]) {
    assert.equal(await locateWallpaperDirectory(root), tree.target)
  }
})

test('finds a wallpaper workshop tree when its directory is not named 431960', async () => {
  const item = directory('987654321', { 'project.json': file('project.json'), 'preview.jpg': file('preview.jpg') })
  const app = directory('98765', { '987654321': item })
  const content = directory('content', { '43210': directory('43210'), '98765': app })
  const workshop = directory('workshop', { content })
  const steamapps = directory('steamapps', { workshop })
  const library = directory('SteamLibrary', { steamapps })

  assert.equal(await locateWallpaperDirectory(library), app)
  assert.equal(await locateWallpaperDirectory(content), app)
})

test('skips an empty 431960 folder when another Workshop ID contains wallpapers', async () => {
  const item = directory('24680', { 'project.json': file('project.json') })
  const app = directory('98765', { '24680': item })
  const content = directory('content', { '431960': directory('431960'), '98765': app })
  assert.equal(await locateWallpaperDirectory(content), app)
})

test('accepts a selected individual wallpaper directory with an arbitrary workshop ID', async () => {
  const item = directory('987654321', { 'scene.jpg': file('scene.jpg') })
  assert.equal(await locateWallpaperDirectory(item), item)
})

test('returns null when the selected tree has no Wallpaper Engine workshop folder', async () => {
  for (const root of [directory('SteamLibrary'), directory('steamapps'), directory('workshop'), directory('content')]) {
    assert.equal(await locateWallpaperDirectory(root), null)
  }
})

test('does not hide permission or unexpected directory access errors', async () => {
  const denied = new DOMException('permission denied', 'NotAllowedError')
  await assert.rejects(locateWallpaperDirectory(directory('steamapps', { workshop: denied })), error => error === denied)
})
