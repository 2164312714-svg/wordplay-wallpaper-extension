import { validateSelection } from './media.js'

const databaseName = 'wordplay-wallpaper-extension-v1'
const storeName = 'settings'
const keys = new Set(['directory', 'current', 'paused'])

function checkKey(key) {
  if (!keys.has(key)) throw new TypeError('设置键仅支持 directory、current、paused')
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(new Error('当前环境不支持 IndexedDB')); return }
    const request = globalThis.indexedDB.open(databaseName, 1)
    let rejected = false
    request.onblocked = () => {
      rejected = true
      reject(new DOMException('IndexedDB 升级被其他页面阻塞，请关闭旧页面后重试', 'InvalidStateError'))
    }
    request.onerror = () => { rejected = true; reject(request.error || new Error('IndexedDB 打开失败')) }
    request.onupgradeneeded = () => {
      if (rejected) { request.transaction.abort(); return }
      if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName)
    }
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => database.close()
      if (rejected) { database.close(); return }
      resolve(database)
    }
  })
}

async function transact(key, mode, operation) {
  checkKey(key)
  const database = await openDatabase()
  return new Promise((resolve, reject) => {
    let transaction
    let request
    try {
      transaction = database.transaction(storeName, mode)
      request = operation(transaction.objectStore(storeName))
    } catch (error) {
      if (transaction) {
        transaction.onabort = () => database.close()
        transaction.oncomplete = () => database.close()
        transaction.abort()
      } else database.close()
      reject(error)
      return
    }
    let result
    request.onsuccess = () => { result = request.result }
    transaction.oncomplete = () => { database.close(); resolve(result) }
    transaction.onabort = () => { database.close(); reject(transaction.error || request.error || new DOMException('IndexedDB 事务已中止', 'AbortError')) }
    transaction.onerror = () => { /* Native request errors abort the transaction. */ }
  })
}

export async function getValue(key) {
  return transact(key, 'readonly', store => store.get(key))
}

export async function putValue(key, value) {
  checkKey(key)
  if (key === 'current' && !validateSelection(value)) {
    throw new TypeError('当前壁纸应为有效的 version:1 本地图片或视频 Blob 记录')
  }
  return transact(key, 'readwrite', store => store.put(value, key))
}

export async function deleteValue(key) {
  return transact(key, 'readwrite', store => store.delete(key))
}

export async function commitSelection(value) {
  if (!validateSelection(value)) throw new TypeError('请选择有效的图片或视频壁纸')
  return transact('current', 'readwrite', store => {
    const request = store.put(value, 'current')
    store.put(false, 'paused')
    return request
  })
}

export async function clearSelection() {
  return transact('current', 'readwrite', store => {
    const request = store.delete('current')
    store.put(false, 'paused')
    return request
  })
}
