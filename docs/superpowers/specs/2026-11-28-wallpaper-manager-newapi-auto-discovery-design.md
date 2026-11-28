# Wallpaper manager refresh and directory discovery

## Goal

Refresh the extension manager so its hierarchy, cards, controls, and feedback feel closer to the local NewAPI UI reference, while keeping the interface lightweight and responsive. Make finding the Wallpaper Engine workshop directory easier without implying that a browser extension can silently read every drive.

## Reference and boundaries

- Use the NewAPI source in `E:/deponiaNEWAPI/official-new-api/web/src/styles/` as a visual reference for tokenized surfaces, spacing, border radii, restrained accent color, and clear form hierarchy. Do not copy source CSS or introduce a dependency on the NewAPI project.
- Preserve the extension's current local-only data flow, existing directory permissions, theme behavior, media library, and application controls.
- Do not add network access, uploads, native messaging, an installer, or a helper process in this change.
- Do not add an application-enforced byte-size or pixel-count ceiling for user-selected image/video media. Browser, codec, device memory, project metadata, and file-count safety limits still apply.

## UI design

- Replace the generic square-letter header treatment with a compact brand lockup, a clear title/subtitle hierarchy, and a quiet local-only status indicator.
- Use a consistent surface system for the directory status, empty state, library, preview, and current-background sections: neutral canvas, distinct white/dark surfaces, fine borders, moderate rounded corners, and subtle depth. Keep one restrained blue accent for primary actions and selected states.
- Make the first-run state explain the next action and distinguish automatic location from manual folder selection. Present status, progress, cancellation, and errors next to the relevant directory action.
- Keep library and preview as separate readable cards on desktop; stack them cleanly on narrower screens. Preserve keyboard focus visibility, screen-reader status announcements, reduced-motion behavior, and existing dark-mode support.

## Directory discovery behavior

- Add an “自动定位壁纸目录” action that must be initiated by a user click and requests read-only directory access.
- Ask the user to select a Steam library folder (rather than requiring the exact `431960` folder). Within that granted folder, resolve the known relative path `steamapps/workshop/content/431960`; also accept a selected folder that is already `431960` or one of the known path's intermediate folders (`steamapps`, `workshop`, or `content`).
- If the known folder is missing or unreadable, keep the current selection unchanged and show a concise, actionable message with a manual-selection fallback. A cancelled picker is not an error and must not clear an already connected library.
- Keep the current “直接选择壁纸目录” flow available for non-standard Steam layouts.
- Do not recursively walk all drives or parse absolute Steam library paths: browser file handles only grant access to the user-selected tree, and extra Steam libraries outside that tree cannot be opened from discovered path strings alone. Full cross-drive discovery is explicitly out of scope unless a separately installed native companion is approved.

## Media compatibility

- Accept supported image/video files without the extension's current 32 MiB / 256 MiB caps or 64-megapixel image cap. Playback still depends on the browser's decoder and available system resources; do not label this as literally unlimited.
- Add playable support for Web-type projects only inside a dedicated extension sandbox page with a unique origin, no extension API access, no parent DOM access, and network connections blocked. Expose only project-local files as Blob URLs and revoke them when the player is disposed. Reject unresolved remote URLs rather than loading them from the network.
- Keep Wallpaper Engine `scene.pkg` as a visible, non-playable item with a clear explanation. The package is an engine-specific format and is not a browser image/video; implementing a scene renderer is outside this change. Web wallpapers may execute their own scripts only inside the restricted sandbox.
- Continue enforcing safe relative paths, the project metadata byte cap, bounded directory enumeration, supported MIME/file extensions, and cleanup of object URLs. These protect parsing and resource use without imposing arbitrary size limits on the media files themselves.

## Test plan

- Add focused unit/contract tests first for resolving the selected root, each supported intermediate folder, the direct `431960` folder, missing path, denied child access, and cancellation preserving the current directory.
- Add media tests proving large image/video Blobs pass validation, unsupported codecs still fail with a browser-specific message, local Web project paths resolve to sandbox Blob URLs, and remote references are rejected.
- Update the Chromium extension regression to exercise the new button, sandboxed Web playback, and progress/error copy with synthetic files and directory handles; retain existing apply/pause/disconnect coverage.
- Run the full Node test suite and browser regression at 375px, 800px, and 1366px; inspect the manager visually in both light and dark themes.
- Confirm the release ZIP contains only the existing allowlisted files plus the updated UI/logic; keep the package version unchanged unless separately requested.

## Self-review

- Scope includes manager UI, directory discovery, and a narrowly isolated Web-project player; no server or Wallpaper Engine `scene.pkg` renderer changes are required.
- The automatic-location wording is constrained to a user-selected Steam library folder, so it does not promise silent full-disk access.
- “No file-size limit” means no arbitrary extension cap, not an assurance that every device/browser can decode any size.
- The existing direct-folder flow remains available for custom library layouts and recovery.
