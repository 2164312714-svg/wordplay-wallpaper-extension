// The manager owns presentation and user intent; core modules own local data and decoding.
export function createManager({ document: doc, storage, library, path, media, runtime, directoryDiscovery,
  pickDirectory = options => globalThis.showDirectoryPicker(options),
  objectURL = URL, reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)'), decode } = {}) {
  const ids = ['empty', 'empty-title', 'empty-description', 'workspace', 'directory-name', 'directory-status', 'connection-dot',
    'connect-empty', 'locate-empty', 'connect', 'locate', 'reauthorize', 'disconnect', 'rescan', 'cancel-scan', 'search', 'kind-filter', 'grid',
    'item-count', 'scan-status', 'warnings', 'no-results', 'no-results-title', 'no-results-description', 'reset-filters',
    'result-count', 'previous-page', 'next-page', 'page-status', 'preview-media', 'preview-placeholder', 'selection-title',
    'selection-meta', 'selection-reason', 'apply', 'pause', 'clear-current', 'current-title', 'current-status', 'error',
    'error-text', 'retry', 'retry-notify', 'dismiss-error', 'notice']
  const ui = Object.fromEntries(ids.map(id => [id, doc.getElementById(id)]))
  const state = { directory: null, permission: 'prompt', items: [], warnings: [], skippedDirectories: [], selected: null, current: null,
    paused: false, scanning: false, connectionPhase: null, applying: false, busy: false, previewLoading: false,
    search: '', kind: 'all', page: 1, notifyPending: false, restoring: true }
  let scanController, previewController, applyController, preview, previewedItem, disposed = false, directoryRevision = 0, selectionRevision = 0
  let retryAction = null, notificationRevision = 0
  const thumbURLs = new Set(), listeners = []
  const types = { image: '图片', video: '视频', scene: '场景', web: '网页壁纸', unsupported: '其他' }
  const text = (id, value) => { ui[id].textContent = value }
  const show = (id, visible) => { ui[id].hidden = !visible }
  function on(target, event, fn) { target?.addEventListener(event, fn); listeners.push(() => target?.removeEventListener(event, fn)) }
  function announce(message) { text('notice', message) }
  function clearError() { show('error', false); retryAction = null; show('retry', false) }
  function fail(error, retry = null) {
    if (disposed || error?.name === 'AbortError') return
    text('error-text', error?.message || '操作未完成，请重试。')
    retryAction = retry; show('error', true); show('retry', Boolean(retry)); show('retry-notify', state.notifyPending)
  }
  function releaseThumbnails() { for (const url of thumbURLs) objectURL.revokeObjectURL(url); thumbURLs.clear() }
  function releasePreview() {
    previewController?.abort(); preview?.dispose(); preview = null; previewedItem = null; state.previewLoading = false
    ui['preview-media'].replaceChildren()
  }
  function filteredItems() {
    const query = state.search.trim().toLocaleLowerCase()
    return state.items.filter(item => (!query || String(item.title).toLocaleLowerCase().includes(query)) &&
      (state.kind === 'all' || (state.kind === 'unsupported' ? !['image', 'video'].includes(item.kind) : item.kind === state.kind)))
  }
  function selectionError(item) {
    if (!item || !item.playable || !['image', 'video', 'web'].includes(item.kind)) return item?.reason || '请选择可用的图片、视频或网页壁纸。'
    if (item.kind === 'web') return Array.isArray(item.webFiles) && item.asset
      && media.validateSelection(makeRecord(item)) ? '' : '网页壁纸入口或本地资源已失效，请刷新目录后重试。'
    const asset = item.asset, blob = asset?.file
    if (!asset || !path.safePath(asset.path) || path.classifyMedia(asset.path) !== item.kind || !(blob instanceof Blob) || blob.size === 0) return '文件已失效或格式有误，请刷新目录后重试。'
    return ''
  }
  function makeRecord(item) {
    if (item.kind === 'web') return { version: 2, token: crypto.randomUUID(), title: String(item.title || item.asset.file.name).slice(0, 160),
      kind: 'web', entryPath: item.asset.path, files: item.webFiles.map(({ path: filePath, file }) => ({ path: filePath, blob: file })) }
    return { version: 1, token: crypto.randomUUID(), title: String(item.title || item.asset.file.name).slice(0, 160),
      kind: item.kind, name: item.asset.path.replaceAll('\\', '/').split('/').at(-1), blob: item.asset.file }
  }
  function renderStatus() {
    const connected = Boolean(state.directory), authorized = state.permission === 'granted'
    text('directory-name', connected ? state.directory.name : '尚未连接目录')
    text('directory-status', state.restoring ? '正在恢复本地设置…' : state.connectionPhase === 'picker' ? `正在打开文件夹选择器…请选择${state.connectionMode === 'locate' ? ' Steam 库文件夹。' : ' Wallpaper Engine 壁纸目录。'}` : state.connectionPhase === 'locating' ? '正在授权目录内定位 Wallpaper Engine 壁纸…' : state.connectionPhase === 'saving' ? '文件夹已选中，正在保存目录授权…' : !connected ? '连接一次，下次自动恢复。' : !authorized ? '目录需要重新授权，当前背景仍然保留。' : state.scanning ? '正在读取本地文件…大目录可能需要一些时间。' : `${state.items.length} 项 · 只读访问`)
    ui['connection-dot'].classList.toggle('connected', connected && authorized)
    ui['connection-dot'].classList.toggle('connecting', state.connectionPhase !== null || state.scanning)
    show('connect', connected); show('locate', connected); show('locate-empty', !connected); show('disconnect', connected); show('reauthorize', connected && !authorized)
    show('rescan', connected && authorized && !state.scanning); show('cancel-scan', state.scanning)
    show('empty', !connected || !authorized); show('workspace', connected && authorized)
    show('connect-empty', !connected)
    text('empty-title', connected ? '恢复你的本地壁纸库' : '把喜欢的壁纸带进 WordPlay')
    text('empty-description', connected ? '重新授权以继续浏览，或选择另一个壁纸目录。' : '选取 Steam 库自动定位，或直接选择壁纸文件夹。可浏览图片、视频和网页壁纸。')
    for (const id of ['connect', 'locate', 'connect-empty', 'locate-empty', 'reauthorize', 'disconnect']) ui[id].disabled = state.busy || state.restoring
    ui.rescan.disabled = state.busy || state.scanning
    ui.apply.disabled = state.applying || state.busy || state.previewLoading || Boolean(selectionError(state.selected))
    text('apply', state.applying ? '正在验证并应用…' : '用作 WordPlay 背景')
    const current = Boolean(state.current)
    text('current-title', state.current?.title || 'WordPlay 默认背景')
    text('current-status', current ? state.paused ? '已暂停' : state.notifyPending ? '待网页确认' : '已启用' : '默认')
    text('pause', state.paused ? '继续背景' : '暂停背景')
    ui.pause.disabled = !current || state.busy || state.applying || state.restoring
    ui['clear-current'].disabled = !current || state.busy || state.applying || state.restoring
    show('scan-status', state.scanning)
    text('item-count', String(state.items.length))
    const warningSummary = []
    if (state.warnings.length) warningSummary.push(`${state.warnings.length} 个文件或项目存在读取提示`)
    if (state.skippedDirectories.length) {
      const firstSkipped = state.skippedDirectories[0]
      const shownPath = firstSkipped.length > 90 ? `${firstSkipped.slice(0, 87)}…` : firstSkipped
      warningSummary.push(`已跳过 ${state.skippedDirectories.length} 个过深目录（如 ${shownPath}）`)
    }
    show('warnings', warningSummary.length > 0)
    text('warnings', warningSummary.length ? `${warningSummary.join('；')}，其他壁纸可继续使用。` : '')
    show('retry-notify', state.notifyPending)
  }
  function renderGrid() {
    releaseThumbnails()
    const items = filteredItems(), pages = Math.max(1, Math.ceil(items.length / 60))
    state.page = Math.max(1, Math.min(state.page, pages))
    ui.grid.replaceChildren()
    for (const item of library.selectPage(items, state.page, 60)) {
      const button = doc.createElement('button'), thumb = doc.createElement('span')
      button.type = 'button'; button.className = 'media-item'; button.dataset.itemId = item.id
      button.setAttribute('aria-pressed', String(state.selected?.id === item.id))
      button.setAttribute('aria-label', `${item.title}，${types[item.kind] || '其他'}${!item.playable ? '，仅供查看' : ''}`)
      button.title = item.title; thumb.className = 'thumbnail'
      const record = item.preview || (item.kind === 'image' ? item.asset : null)
      if (record?.file instanceof Blob && record.file.size > 0 && path.classifyMedia(record.path) === 'image') {
        const image = doc.createElement('img'), url = objectURL.createObjectURL(record.file)
        thumbURLs.add(url); image.src = url; image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'
        image.addEventListener('error', () => { image.remove(); thumb.textContent = '预览暂不可用' }, { once: true }); thumb.append(image)
      } else { const label = doc.createElement('span'); label.className = 'thumbnail-label'; label.textContent = item.playable ? '选择后预览' : types[item.kind] || '其他'; thumb.append(label) }
      const title = doc.createElement('span'), kind = doc.createElement('span')
      title.className = 'media-item-title'; title.textContent = item.title
      kind.className = 'media-item-kind'; kind.textContent = `${types[item.kind] || '其他'}${!item.playable ? ' · 仅供查看' : ''}`
      button.append(thumb, title, kind); button.addEventListener('click', () => { void select(item) }); ui.grid.append(button)
    }
    ui.grid.setAttribute('aria-busy', String(state.scanning))
    show('no-results', !items.length && !state.scanning)
    const filtered = Boolean(state.search || state.kind !== 'all')
    text('no-results-title', filtered ? '没有匹配的壁纸' : '目录中还没有壁纸')
    text('no-results-description', filtered ? '试试其他名称或媒体类型。' : '选择包含 project.json、图片或视频的壁纸目录。')
    show('reset-filters', filtered)
    text('result-count', `共 ${items.length} 项`); text('page-status', `${state.page} / ${pages}`)
    ui['previous-page'].disabled = state.page <= 1; ui['next-page'].disabled = state.page >= pages
  }
  async function rescan() {
    if (!state.directory || disposed) return
    scanController?.abort(); const controller = new AbortController(); scanController = controller
    const handle = state.directory
    state.scanning = true; clearError(); renderStatus(); renderGrid()
    try {
      const skippedDirectories = []
      const records = await library.collectDirectory(handle, { signal: controller.signal,
        onDepthLimit: path => skippedDirectories.push(path) })
      if (controller.signal.aborted || state.directory !== handle) return
      const result = await library.scanRecords(records, { signal: controller.signal })
      if (controller.signal.aborted || disposed || state.directory !== handle) return
      state.items = result.items; state.warnings = result.warnings || []; state.skippedDirectories = skippedDirectories; state.page = 1
      if (state.selected) {
        const refreshed = state.items.find(item => item.id === state.selected.id)
        if (refreshed) void select(refreshed)
        else { state.selected = null; releasePreview(); renderSelection() }
      }
      announce(`已读取 ${state.items.length} 项壁纸。`)
    } catch (error) {
      if (!controller.signal.aborted) {
        if (['NotAllowedError', 'SecurityError'].includes(error?.name)) state.permission = 'prompt'
        fail(new Error(`目录读取未完成：${error?.message || '请重新授权或刷新目录。'}`), rescan)
      }
    } finally { if (scanController === controller && !disposed) { state.scanning = false; renderStatus(); renderGrid() } }
  }
  function cancelScan() { scanController?.abort(); state.scanning = false; renderStatus(); renderGrid(); announce('扫描已停止，可点击“刷新目录”重试。') }
  async function connect(mode = 'direct') {
    // Preserve transient user activation: invoke the picker before any async work.
    if (state.busy || state.restoring || disposed) return false
    let request
    try { request = pickDirectory({ mode: 'read', id: 'wordplay-wallpaper' }) } catch (error) { fail(error); return }
    const revision = ++directoryRevision
    state.busy = true; state.connectionMode = mode; state.connectionPhase = 'picker'; clearError(); renderStatus()
    try {
      let handle = await request
      if (disposed || revision !== directoryRevision) return
      if (mode === 'locate') {
        state.connectionPhase = 'locating'; renderStatus()
        handle = await directoryDiscovery.locateWallpaperDirectory(handle)
        if (!handle) {
          state.connectionPhase = null
          fail(new Error('没有在所选位置找到壁纸目录。请选 Steam 库 / Workshop / content 文件夹，或直接选择某个壁纸文件夹。'), () => connect('locate'))
          return false
        }
      }
      state.connectionPhase = 'saving'; renderStatus()
      await storage.putValue('directory', handle)
      if (disposed || revision !== directoryRevision) return
      scanController?.abort(); releasePreview(); state.selected = null; state.items = []; state.warnings = []; state.skippedDirectories = []
      state.directory = handle; state.permission = 'granted'; state.connectionPhase = null; state.search = ''; state.kind = 'all'; state.page = 1
      ui.search.value = ''; ui['kind-filter'].value = 'all'; renderSelection(); await rescan()
    } catch (error) {
      if (!disposed && revision === directoryRevision) {
        state.connectionPhase = null
        if (error?.name === 'AbortError') announce('已取消目录选择，现有设置保持不变。')
        else fail(error, connect)
      }
    }
    finally { if (!disposed && revision === directoryRevision) { state.connectionPhase = null; state.connectionMode = null; state.busy = false; renderStatus() } }
  }
  async function reauthorize() {
    const handle = state.directory
    if (!handle) return
    let request
    try { request = handle.requestPermission({ mode: 'read' }) } catch (error) { fail(error); return }
    const revision = ++directoryRevision
    state.busy = true; clearError(); renderStatus()
    try {
      const permission = await request
      if (disposed || revision !== directoryRevision || state.directory !== handle) return
      state.permission = permission
      if (permission === 'granted') await rescan()
      else fail(new Error('目录授权未开启。点击“重新授权”继续，或选择其他目录。'))
    } catch (error) { fail(error) }
    finally { if (!disposed && revision === directoryRevision) { state.busy = false; renderStatus() } }
  }
  async function disconnect() {
    ++directoryRevision; scanController?.abort(); state.scanning = false; state.connectionPhase = null; state.busy = true; renderStatus()
    try {
      await storage.deleteValue('directory')
      state.directory = null; state.permission = 'prompt'; state.items = []; state.warnings = []; state.skippedDirectories = []; state.selected = null
      releasePreview(); renderSelection(); clearError(); announce('目录已断开。当前背景仍保留在本机。')
    } catch (error) { fail(error, disconnect) }
    finally { state.busy = false; renderStatus(); renderGrid() }
  }
  function renderSelection() {
    text('selection-title', state.selected?.title || '尚未选择壁纸')
    const selected = state.selected, size = selected?.kind === 'web' ? selected.webFiles?.reduce((total, file) => total + file.file.size, 0) : selected?.asset?.file?.size
    text('selection-meta', selected ? `${types[selected.kind] || '其他'}${size ? ` · ${(size / 1024 / 1024).toFixed(1)} MiB` : ''}` : '')
    text('selection-reason', selected ? selectionError(selected) || selected.notice || '预览仅在此页播放，应用后自动保存。' : '支持图片、浏览器可解码的视频和本地网页壁纸。')
    show('preview-placeholder', !preview)
    text('preview-placeholder', selected ? selected.playable ? '正在加载预览…' : '该类型仅供查看' : '选择一张壁纸预览')
    renderStatus()
  }
  function updatePlayback() {
    if (preview?.kind === 'web') { preview.setVisible?.(!doc.hidden && !reducedMotion?.matches); return }
    if (preview?.node?.tagName !== 'VIDEO') return
    if (doc.hidden || reducedMotion?.matches) preview.node.pause()
    else preview.node.play()?.catch(() => { /* Browsers may defer autoplay until another user gesture. */ })
  }
  async function select(item) {
    const revision = ++selectionRevision
    releasePreview(); state.selected = item
    state.previewLoading = Boolean(item?.playable || (item?.kind === 'scene' && item.preview?.file instanceof Blob && item.preview.file.size > 0))
    renderSelection()
    for (const button of ui.grid.children) button.setAttribute('aria-pressed', String(button.dataset.itemId === item?.id))
    if (item?.kind === 'scene' && item.preview?.file instanceof Blob && item.preview.file.size > 0) {
      const record = { version: 1, token: crypto.randomUUID(), title: `${item.title} 预览`, kind: 'image',
        name: item.preview.path.split('/').at(-1), blob: item.preview.file }
      const controller = new AbortController(); previewController = controller
      try {
        const result = await media.loadMedia(ui['preview-media'], record, { signal: controller.signal })
        if (disposed || controller.signal.aborted || revision !== selectionRevision) { result.dispose(); return }
        preview = result; previewedItem = item; state.previewLoading = false; renderStatus(); show('preview-placeholder', false); updatePlayback()
      } catch (error) {
        if (controller.signal.aborted || revision !== selectionRevision || disposed) return
        state.previewLoading = false; renderStatus(); text('preview-placeholder', '预览加载失败'); fail(error)
      }
      return
    }
    if (selectionError(item)) {
      state.previewLoading = false; renderStatus()
      text('preview-placeholder', item?.playable ? '文件暂不支持预览' : '该类型仅供查看'); return
    }
    const controller = new AbortController(); previewController = controller
    try {
      const result = await media.loadMedia(ui['preview-media'], makeRecord(item), { signal: controller.signal })
      if (disposed || controller.signal.aborted || revision !== selectionRevision) { result.dispose(); return }
      preview = result; previewedItem = item; state.previewLoading = false; renderStatus(); show('preview-placeholder', false); updatePlayback()
    } catch (error) {
      if (controller.signal.aborted || revision !== selectionRevision || disposed) return
      state.previewLoading = false; renderStatus()
      text('preview-placeholder', '预览加载失败'); text('selection-reason', error?.message || '请换一张壁纸。')
      fail(error)
    }
  }
  async function decodeCandidate(record, signal) {
    if (decode) return decode(record, { signal })
    const host = doc.createElement('div'); host.className = 'decode-candidate'; host.setAttribute('aria-hidden', 'true'); doc.body.append(host)
    let candidate
    try { candidate = await media.loadMedia(host, record, { signal }) }
    finally { candidate?.dispose(); host.remove() }
  }
  async function notifyChange() {
    const revision = ++notificationRevision
    try {
      const result = await runtime.sendMessage({ type: 'WP_WALLPAPER_CHANGED', version: 1 })
      if (!result?.ok) throw new Error('后台暂未响应')
      if (revision !== notificationRevision || disposed) return false
      if (result.verified !== true) {
        state.notifyPending = true
        fail(new Error(result.targets === 0
          ? '背景已保存在本机，但当前没有打开的 WordPlay 页面可确认生效。打开或刷新网站后，点击“重试同步”。'
          : '背景已保存在本机，但网页端还没有确认切换。请刷新 WordPlay 页面后点击“重试同步”。'))
        renderStatus()
        return false
      }
      state.notifyPending = false; clearError(); renderStatus(); return true
    } catch (error) {
      if (revision !== notificationRevision || disposed) return false
      state.notifyPending = true; fail(new Error(`设置已保存在本机，同步未完成：${error?.message || '请重试同步。'}`)); renderStatus(); return false
    }
  }
  async function apply() {
    if (state.applying || state.busy || state.previewLoading || disposed) return false
    const selected = state.selected, issue = selectionError(selected)
    if (issue) { fail(new Error(issue)); return false }
    state.applying = true; clearError(); renderStatus()
    const controller = new AbortController(); applyController = controller
    try {
      const record = makeRecord(selected)
      if (!media.validateSelection(record)) throw new Error('壁纸文件有误，请刷新目录后重新选择。')
      if (previewedItem !== selected) await decodeCandidate(record, controller.signal)
      controller.signal.throwIfAborted()
      if (disposed || selected !== state.selected) return false
      await storage.commitSelection(record)
      state.current = record
      state.paused = false
      state.notifyPending = true
      renderStatus()
      const applied = await notifyChange()
      announce(applied ? `已将“${record.title}”设为 WordPlay 背景。` : '背景已保存在本机，正在等待 WordPlay 页面确认生效。')
      return true
    } catch (error) { fail(error); return false }
    finally { state.applying = false; if (!disposed) renderStatus() }
  }
  async function setPaused(paused) {
    if (!state.current || state.busy || state.applying) return false
    state.busy = true; clearError(); renderStatus()
    try { await storage.putValue('paused', Boolean(paused)); state.paused = Boolean(paused); const applied = await notifyChange(); announce(applied ? paused ? '背景已暂停。' : '背景已继续。' : '状态已保存在本机，网页端尚未确认同步。'); return true }
    catch (error) { fail(error); return false }
    finally { state.busy = false; renderStatus() }
  }
  async function clearCurrent() {
    if (state.busy || state.applying) return false
    state.busy = true; clearError(); renderStatus()
    try {
      await storage.clearSelection()
      state.current = null; state.paused = false
      const applied = await notifyChange(); announce(applied ? '已恢复 WordPlay 默认背景。' : '默认背景设置已保存，网页端尚未确认同步。'); return true
    }
    catch (error) { fail(error, clearCurrent); return false }
    finally { state.busy = false; renderStatus() }
  }
  function filter(search = '', kind = 'all') { state.search = search; state.kind = kind; state.page = 1; renderGrid() }
  function setPage(page) { state.page = page; renderGrid() }
  async function restore() {
    try {
      const [directory, current, paused] = await Promise.all(['directory', 'current', 'paused'].map(key => storage.getValue(key)))
      if (disposed) return
      state.directory = directory || null; state.current = current || null; state.paused = paused === true
      if (state.directory) {
        try { state.permission = await state.directory.queryPermission({ mode: 'read' }) } catch { state.permission = 'prompt' }
      }
      if (disposed) return
      if (state.directory && state.permission === 'granted') await rescan()
    } catch (error) { fail(new Error(`本地设置读取未完成：${error?.message || '请重试。'}`), restore) }
    finally { if (!disposed) { state.restoring = false; renderStatus(); renderGrid() } }
  }
  function dispose() { if (disposed) return; disposed = true; ++directoryRevision; scanController?.abort(); applyController?.abort(); releasePreview(); releaseThumbnails(); listeners.forEach(remove => remove()) }
  on(ui['connect-empty'], 'click', () => connect('direct')); on(ui['locate-empty'], 'click', () => connect('locate'))
  on(ui.connect, 'click', () => connect('direct')); on(ui.locate, 'click', () => connect('locate')); on(ui.reauthorize, 'click', reauthorize)
  on(ui.disconnect, 'click', disconnect); on(ui.rescan, 'click', rescan); on(ui['cancel-scan'], 'click', cancelScan)
  on(ui.apply, 'click', apply); on(ui.pause, 'click', () => setPaused(!state.paused)); on(ui['clear-current'], 'click', clearCurrent)
  on(ui.search, 'input', () => filter(ui.search.value, ui['kind-filter'].value)); on(ui['kind-filter'], 'change', () => filter(ui.search.value, ui['kind-filter'].value))
  on(ui['reset-filters'], 'click', () => { ui.search.value = ''; ui['kind-filter'].value = 'all'; filter(); ui.search.focus() })
  on(ui['previous-page'], 'click', () => setPage(state.page - 1)); on(ui['next-page'], 'click', () => setPage(state.page + 1))
  on(ui['dismiss-error'], 'click', clearError); on(ui.retry, 'click', () => retryAction?.()); on(ui['retry-notify'], 'click', notifyChange)
  on(doc, 'visibilitychange', updatePlayback); on(reducedMotion, 'change', updatePlayback)
  renderSelection(); renderGrid()
  return { state, ready: restore(), connect, reauthorize, rescan, cancelScan, disconnect, select, apply,
    setPaused, clearCurrent, notifyChange, filter, setPage, dispose }
}

if (typeof document !== 'undefined') {
  Promise.all([import('./core/storage.js'), import('./core/library.js'), import('./core/path.js'), import('./core/media.js'), import('./core/directory-discovery.js')])
    .then(([storage, library, path, media, directoryDiscovery]) => {
      const manager = createManager({ document, storage, library, path, media, directoryDiscovery, runtime: chrome.runtime })
      window.addEventListener('pagehide', () => manager.dispose(), { once: true })
    }).catch(error => {
      document.getElementById('error').hidden = false
      document.getElementById('error-text').textContent = `管理页启动未完成：${error.message}。请重新加载扩展后重试。`
    })
}
