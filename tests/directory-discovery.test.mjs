import assert from 'node:assert/strict'
import test from 'node:test'
import { locateWallpaperDirectory } from '../src/core/directory-discovery.js'

function directory(name, children = {}) {
  return { name, kind: 'directory', async getDirectoryHandle(child) {
    if (!(child in children)) throw new DOMException(`${child} not found`, 'NotFoundError')
    const value = children[child]
    if (value instanceof Error) throw value
    return value
  } }
}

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

test('returns null when the selected tree has no Wallpaper Engine workshop folder', async () => {
  for (const root of [directory('SteamLibrary'), directory('steamapps'), directory('workshop'), directory('content')]) {
    assert.equal(await locateWallpaperDirectory(root), null)
  }
})

test('does not hide permission or unexpected directory access errors', async () => {
  const denied = new DOMException('permission denied', 'NotAllowedError')
  await assert.rejects(locateWallpaperDirectory(directory('steamapps', { workshop: denied })), error => error === denied)
})
