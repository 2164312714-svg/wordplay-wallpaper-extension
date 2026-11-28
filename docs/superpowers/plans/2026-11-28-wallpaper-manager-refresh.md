# Wallpaper manager refresh and compatibility expansion Implementation Plan

> **For agentic workers:** Implement inline in this checkout. Work in small TDD steps and keep the release version at `0.1.0` so the existing download URL remains stable.

**Goal:** Give the Wallpaper Engine manager a cohesive NewAPI-inspired UI, find the Workshop folder after one user-approved folder selection, and remove arbitrary per-file caps while adding isolated support for local Web wallpapers.

**Architecture:** Keep directory discovery as a small pure helper over the user-granted File System Access handle. Keep image/video records backward-compatible; represent Web wallpapers as version-2 records containing a validated entry path and project-local Blob files, then render them only in an opaque-origin sandbox iframe with network access blocked. Native `scene.pkg` remains view-only because it needs Wallpaper Engine's renderer.

**Tech Stack:** Chrome/Edge MV3, plain HTML/CSS/ES modules, IndexedDB, File System Access API, Node's built-in test runner, Python Playwright browser regression.

---

## File map

- Create `src/core/directory-discovery.js`: resolve `steamapps/workshop/content/431960` from a user-selected Steam library or an intermediate folder.
- Modify `src/manager.js`: wire the new location action; keep current connection state unchanged until the found target is saved; allow Web selections.
- Modify `manager.html` and `src/manager.css`: new first-run hierarchy and a consistent NewAPI-inspired surface, control, card, dark, and responsive system.
- Modify `src/core/library.js`: remove arbitrary image/video byte limits; keep project JSON and traversal safety limits; collect a Web project's local files and validate its HTML entry.
- Modify `src/core/media.js`, `src/core/storage.js`, `src/player.js`, and `src/player.css`: support unbounded-by-extension-size image/video Blobs plus version-2 sandboxed Web records; preserve version-1 reads.
- Modify `tests/core.test.mjs`, `tests/manager-contract.test.mjs`, `tests/storage-atomic.test.mjs`, and `tests/browser.py`: add red/green tests for folder resolution, cancellation, large media, Web isolation, URL rejection, and responsive UI.
- Modify `README.md` and `CHANGELOG.md`: document the real format/size boundaries and unchanged release version.

## Task 1: Directory discovery helper

**Files:** Create `src/core/directory-discovery.js`; create `tests/directory-discovery.test.mjs`.

- [ ] Write tests first for a direct `431960` selection; a Steam library root with all four nested folders; each intermediate selection (`steamapps`, `workshop`, `content`); missing folders returning `null`; and access errors propagating unchanged.
- [ ] Run `node --test tests/directory-discovery.test.mjs`; confirm it fails because the helper is absent.
- [ ] Implement `locateWallpaperDirectory(root)` by starting at the segment after the selected handle's recognized name, traversing only `steamapps`, `workshop`, `content`, `431960` with `getDirectoryHandle(segment)` and no `create` option; return `null` only for `NotFoundError`; throw other errors.
- [ ] Re-run the focused test and `npm test`; expected: the new tests and all prior tests pass.
- [ ] Commit only the helper and its tests with `feat: locate Wallpaper Engine library folders`.

## Task 2: User-facing locate action and manager visual refresh

**Files:** Modify `manager.html`, `src/manager.js`, `src/manager.css`, and `tests/manager-contract.test.mjs`.

- [ ] Add failing contract tests asserting that first-run UI exposes distinct “自动定位壁纸目录” and “直接选择壁纸目录” actions, the picker is called synchronously with `{ mode: 'read', id: 'wordplay-wallpaper' }`, a missing target leaves the old stored handle/current background untouched, and `AbortError` preserves prior state.
- [ ] Run `node --test tests/manager-contract.test.mjs`; confirm failures identify the missing action/handler.
- [ ] Add a shared `connect` flow parameterized by direct vs locate mode. Call the picker before any `await`; for locate mode call `locateWallpaperDirectory` before persisting; on `null`, show a message explaining that the selected folder should be a Steam library and offer direct selection; only after a valid handle is found call `storage.putValue('directory', handle)`.
- [ ] Replace the generic black square header with a compact icon/title lockup; group directory state, first-run action, library, preview, and current background into consistent card surfaces; use existing blue accent tokens, moderate radii, readable contrast, and adjacent progress/error messages. Keep the 375/800/1366px layouts and light/dark themes.
- [ ] Run focused tests and visually inspect manager at 375px, 800px, and 1366px in light/dark modes; expected: no horizontal overflow, visible actions, and status does not jump when connecting.
- [ ] Commit the UI/flow and tests with `feat: add guided wallpaper folder discovery`.

## Task 3: Remove arbitrary image/video size gates

**Files:** Modify `src/core/library.js`, `src/core/media.js`, `src/manager.js`, `tests/core.test.mjs`, `tests/storage-atomic.test.mjs`, and `README.md`.

- [ ] Add tests that construct small `File` objects then override their `.size` to `32 MiB + 1`, `256 MiB + 1`, and above 64 megapixels; assert the scanner, selection validation, and persistence accept them without allocating large test buffers.
- [ ] Run the affected test files; confirm they fail because current byte/pixel guards reject the fixtures.
- [ ] Remove the 32 MiB/256 MiB file ceilings from scanner and selection validation, remove the 64-megapixel check from image load, and remove the thumbnail 32 MiB filter. Retain non-empty-file checks, extension/MIME classification, safe paths, bounded file count/depth, project JSON's 1 MiB limit, and decoder timeouts.
- [ ] Keep version-1 image/video IndexedDB records valid; ensure error copy states that browser codecs/device memory may still prevent playback rather than inventing an extension size cap.
- [ ] Run focused tests and `npm test`; expected: all legacy and large-fixture cases pass.
- [ ] Commit the implementation and tests with `fix: remove arbitrary wallpaper media size caps`.

## Task 4: Isolated local Web wallpaper playback

**Files:** Modify `src/core/library.js`, `src/core/media.js`, `src/core/storage.js`, `src/manager.js`, `src/player.js`, `src/player.css`, `tests/core.test.mjs`, `tests/storage-atomic.test.mjs`, `tests/manager-contract.test.mjs`, and `tests/browser.py`.

- [ ] Add failing scanner tests for a `type: "web"` project whose `file` names a local `.html` entry, a missing/non-HTML entry, a valid preview, and a Web project with no external files. Assert native `scene` projects remain non-playable with their preview still visible.
- [ ] Add failing storage/media tests for a valid version-2 `{ kind: 'web', entryPath, files: [{ path, blob }] }` record, unsafe paths, missing entry, non-Blob files, and backward-compatible version-1 image/video records.
- [ ] Run the focused tests and confirm expected failures before implementation.
- [ ] Extend `scanRecords` to attach only files below the Web project's root and mark it playable only when `project.json` references a safe local HTML entry. Do not execute `scene.pkg`, `scene.json`, or arbitrary application binaries.
- [ ] Extend `validateSelection` and persistence with version-2 Web records while retaining version-1 validation. On apply, persist the local entry and project files atomically; let IndexedDB quota errors surface next to the apply control.
- [ ] In `loadMedia`, create Blob URLs for project-local files, resolve HTML/CSS references only against the project file map, reject external HTTP(S), `file:`, and traversal references, prepend a restrictive CSP, and render through an iframe with `sandbox="allow-scripts"` but no `allow-same-origin`, popups, forms, or top navigation. Set `connect-src 'none'`, `frame-src 'none'`, `object-src 'none'`, `worker-src 'none'`, and revoke every URL on replacement/disposal.
- [ ] Keep Web local-only; show a warning that features requiring remote services, unsupported runtime APIs, or missing local assets may not work. Keep `scene.pkg` explicitly view-only and state that it requires Wallpaper Engine.
- [ ] Add Chromium coverage that confirms a local Web fixture renders, the iframe lacks `allow-same-origin`, network requests are absent, remote asset references do not load, and disposal removes frames/URLs. Preserve prior image/video/background lifecycle coverage.
- [ ] Run `npm test`, `python tests/browser.py`, and visual checks at 375px, 800px, and 1366px. Expected: all automated checks pass; any browser-engine/codec limitation is reported rather than masked.
- [ ] Commit the Web support and tests with `feat: sandbox local Web wallpaper projects`.

## Task 5: Package and stable release link

**Files:** `CHANGELOG.md`; generated ignored files under `dist/`.

- [ ] Update `CHANGELOG.md` under `0.1.0` with the UI, guided location, media-size, and sandboxed-Web changes; retain the version string in `package.json` and `manifest.json`.
- [ ] Run `npm test`, `python tests/browser.py`, and `npm run package`; confirm the package allowlist remains closed and the SHA-256 sidecar matches the ZIP.
- [ ] Verify `git status` contains only intended source/docs changes and `dist/` remains ignored.
- [ ] Push `main`, replace the existing v0.1.0 ZIP and checksum assets with the generated files, then download through the existing `/releases/download/v0.1.0/wordplay-wallpaper-extension.zip` URL and verify its SHA-256.

## Plan self-review

- Every design requirement maps to Tasks 1–5: NewAPI-inspired visual hierarchy (Task 2), user-selected Steam path discovery (Tasks 1–2), no arbitrary media byte/pixel caps (Task 3), isolated Web type (Task 4), explicit native scene limitation (Task 4), and stable package URL (Task 5).
- Tests are added before production code in every behavior-changing task.
- Existing version-1 image/video records remain supported; version-2 is only introduced for Web project records.
- Full silent cross-drive scanning, a native helper, Wallpaper Engine's scene renderer, and external network access are explicitly excluded.
