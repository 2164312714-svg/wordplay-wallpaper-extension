"""Real Chromium MV3 regression with synthetic media and OPFS directory handles. No real user files or account."""
import argparse
import base64
import io
import json
import subprocess
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--out', type=Path, default=Path('output/browser'))
parser.add_argument('--headed', action='store_true')
parser.add_argument('--web-only', action='store_true', help='stop after the local Web wallpaper apply regression')
args = parser.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
root = Path(__file__).resolve().parents[1]
profile = args.out.resolve() / 'profile'
fixture = args.out.resolve() / 'fixture.webm'
subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10', '-t', '1', '-c:v', 'libvpx', '-an', '-y', str(fixture)], check=True)
buf = io.BytesIO()
Image.new('RGB', (800, 500), '#316b72').save(buf, 'PNG')
payloads = {'image': base64.b64encode(buf.getvalue()).decode(), 'video': base64.b64encode(fixture.read_bytes()).decode()}
results, errors, network = [], [], []

def record(name):
    results.append(name)
    print('PASS', name, flush=True)

def launch(p):
    context = p.chromium.launch_persistent_context(str(profile), channel='chromium', headless=not args.headed,
        args=[f'--disable-extensions-except={root}', f'--load-extension={root}'], viewport={'width': 1280, 'height': 800}, locale='zh-CN')
    def observe(page):
        page.on('pageerror', lambda error: errors.append(str(error)))
        def on_console(msg):
            if msg.type != 'error': return
            if 'example.invalid' in msg.text and 'Content Security Policy' in msg.text: return
            errors.append(msg.text); print('CONSOLE ERROR', msg.text, flush=True)
        page.on('console', on_console)
    for page in context.pages: observe(page)
    context.on('page', observe)
    context.route('http://127.0.0.1:3147/**', lambda route: route.fulfill(content_type='text/html', body='''<!doctype html><html data-edition="new"><head><title>Fixture</title></head><body data-site-appearance="true"><main id="__nuxt"><div class="layout-shell has-sidebar"><section class="app-content"><h1>WordPlay synthetic page</h1><a data-wp-wallpaper-open href="https://github.com/2164312714-svg/wordplay-wallpaper-extension/releases/latest" target="_blank">打开插件</a><div id="game" class="voyage-game">Script</div></section></div></main></body></html>'''))
    context.on('request', lambda req: network.append(req.url) if req.url.startswith(('http://', 'https://')) else None)
    workers = context.service_workers
    worker = workers[0] if workers else context.wait_for_event('serviceworker')
    extension_id = worker.url.split('/')[2]
    return context, extension_id

def seed(manager, kind, token):
    manager.evaluate('''async ({kind,token,payload}) => {
      const {putValue}=await import('./src/core/storage.js');
      const mime=kind==='image'?'image/png':'video/webm';
      const blob=new Blob([Uint8Array.from(atob(payload),c=>c.charCodeAt(0))],{type:mime});
      await putValue('current',{version:1,token,title:'Synthetic '+kind,kind,name:kind==='image'?'art.png':'loop.webm',blob});
      await putValue('paused',false);
      const response=await chrome.runtime.sendMessage({type:'WP_WALLPAPER_CHANGED',version:1});
      if(!response?.ok)throw Error('broadcast failed');
      return response;
    }''', {'kind': kind, 'token': token, 'payload': payloads[kind]})

def player(page):
    expect(page.locator('#wp-wallpaper-extension-frame')).to_have_count(1)
    return page.frame_locator('#wp-wallpaper-extension-frame')

with sync_playwright() as p:
    context, extension_id = launch(p)
    manager = context.new_page()
    manager.goto(f'chrome-extension://{extension_id}/manager.html', wait_until='networkidle')
    # Reusable real browser file-system handles, not a JS mock IDB.
    manager.evaluate('''async ({image,video})=>{
      const root=await navigator.storage.getDirectory();
      const content=await root.getDirectoryHandle('content',{create:true});
      const directory=await content.getDirectoryHandle('98765',{create:true});
      async function write(name,data){const parts=name.split('/');let parent=directory;for(const part of parts.slice(0,-1))parent=await parent.getDirectoryHandle(part,{create:true});const h=await parent.getFileHandle(parts.at(-1),{create:true});const stream=await h.createWritable();await stream.write(data);await stream.close();}
      await write('art.png',Uint8Array.from(atob(image),c=>c.charCodeAt(0)));
      await write('loop.webm',Uint8Array.from(atob(video),c=>c.charCodeAt(0)));
      for(let i=0;i<61;i++)await write(`photo-${String(i).padStart(2,'0')}.png`,Uint8Array.from(atob(image),c=>c.charCodeAt(0)));
      await write('empty.png','');
      for(const kind of ['scene','web']){
        const sub=await directory.getDirectoryHandle(kind,{create:true});
        const h=await sub.getFileHandle('project.json',{create:true});const stream=await h.createWritable();
        await stream.write(JSON.stringify({title:'Synthetic '+kind,type:kind,file:kind==='scene'?'scene.pkg':'index.html',preview:kind==='scene'?'preview.png':undefined}));await stream.close();
        if(kind==='web'){
          await write('web/index.html','<!doctype html><html><head><link rel="stylesheet" href="theme.css"></head><body><img id="local" src="local.png"><img id="remote" src="https://example.invalid/never.png"><script>fetch("https://example.invalid/never").catch(()=>document.documentElement.dataset.fetchBlocked="yes");document.documentElement.dataset.origin=location.origin</script><script src="local.js"></script></body></html>');
          await write('web/theme.css','body{background-image:url("local.png")}');
          await write('web/local.js','document.body.dataset.localScript="loaded"');
          await write('web/local.png',Uint8Array.from(atob(image),c=>c.charCodeAt(0)));
        }else await write('scene/preview.png',Uint8Array.from(atob(image),c=>c.charCodeAt(0)));
      }
      window.__testWallpaperDirectory=content;
      window.showDirectoryPicker=()=>new Promise(resolve=>setTimeout(()=>resolve(window.__testWallpaperDirectory),250));
    }''', payloads)
    expect(manager.locator('#locate-empty')).to_be_visible()
    manager.locator('#locate-empty').click()
    expect(manager.locator('#directory-status')).to_contain_text('正在打开文件夹选择器')
    expect(manager.locator('#directory-name')).to_have_text('98765')
    expect(manager.locator('.media-item')).to_have_count(60)
    expect(manager.locator('#directory-status')).to_contain_text('66 项')
    manager.locator('#next-page').click()
    expect(manager.locator('.media-item')).to_have_count(6)
    manager.locator('#search').fill('art.png')
    expect(manager.locator('.media-item')).to_have_count(1)
    manager.locator('.media-item').click()
    expect(manager.locator('#preview-media img')).to_be_visible()
    # Apply through the manager after the real site bridge is already mounted.
    # This catches the regression where the saved selection looks successful in
    # the manager but never becomes visible on the website.
    site = context.new_page()
    site.goto('http://127.0.0.1:3147/scripts', wait_until='networkidle')
    expect(site.locator('html')).to_have_attribute('data-wp-wallpaper-installed', '1')
    manager.locator('#apply').click()
    expect(manager.locator('#current-title')).to_have_text('art.png')
    expect(player(site).locator('img')).to_be_visible()
    # Matte surfaces must not hide the wallpaper completely after apply.
    site.evaluate("document.body.dataset.material='matte'")
    content_surface = site.locator('.app-content').evaluate('(el)=>getComputedStyle(el).backgroundColor')
    assert (' / 0.' in content_surface or content_surface.startswith('rgba(')), content_surface
    site.evaluate("delete document.body.dataset.material")
    site.screenshot(path=args.out / 'image-background.png')
    record('live manager apply was confirmed by the open WordPlay page and rendered the image')
    manager.locator('#search').fill('Synthetic web')
    expect(manager.locator('.media-item')).to_have_count(1)
    manager.locator('.media-item').click()
    expect(manager.locator('#apply')).to_be_enabled()
    sandbox_preview = manager.frame_locator('#preview-media iframe')
    web_preview = sandbox_preview.frame_locator('iframe')
    expect(web_preview.locator('#local')).to_be_visible()
    expect(web_preview.locator('body')).to_have_attribute('data-local-script', 'loaded')
    expect(web_preview.locator('html')).to_have_attribute('data-fetch-blocked', 'yes')
    assert manager.locator('#preview-media iframe').get_attribute('sandbox') == 'allow-scripts'
    assert sandbox_preview.locator('iframe').get_attribute('sandbox') == 'allow-scripts'
    assert web_preview.locator('html').evaluate('''()=>{try{void parent.document;return false}catch{return true}}''')
    assert web_preview.locator('html').evaluate("()=>typeof globalThis.chrome==='undefined'||typeof globalThis.chrome.runtime==='undefined'")
    assert web_preview.locator('#local').evaluate('(img)=>img.naturalWidth') > 0
    manager.locator('#apply').click()
    expect(manager.locator('#current-title')).to_have_text('Synthetic web')
    site_web = player(site).frame_locator('iframe').frame_locator('iframe')
    expect(site_web.locator('#local')).to_be_visible()
    expect(site_web.locator('html')).to_have_attribute('data-fetch-blocked', 'yes')
    record('local Web wallpaper preview and apply ran in an opaque sandbox; external fetch was blocked')
    if args.web_only:
        context.close()
        assert not [url for url in network if not url.startswith('http://127.0.0.1:3147/')], network
        assert not [url for url in network if 'example.invalid' in url], network
        assert not errors, errors
        summary = {'passed':len(results),'checks':results,'errors':errors,'http_requests':network,
            'scope':'Real Chromium MV3 Web wallpaper preview and live apply; synthetic files and OPFS only'}
        (args.out / 'verification.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
        print(json.dumps(summary,ensure_ascii=False,indent=2))
        raise SystemExit(0)
    manager.locator('#search').fill('Synthetic scene')
    manager.locator('.media-item').click()
    expect(manager.locator('#preview-media img')).to_be_visible()
    expect(manager.locator('#apply')).to_be_disabled()
    manager.locator('#search').fill('empty.png')
    manager.locator('.media-item').click()
    expect(manager.locator('#apply')).to_be_disabled()
    manager.locator('#search').fill('')
    record('manager paginated 60/6, searched, previewed media and kept empty/native scene items non-playable')
    record('extension loaded and real OPFS directory handle persisted')
    expect(site.locator('body')).to_have_attribute('data-wp-extension-background', '1')
    expect(player(site).locator('iframe')).to_be_visible()
    record('real content script and extension frame decoded sandboxed Web wallpaper')
    site.bring_to_front()
    site.reload(wait_until='networkidle')
    site.bring_to_front()
    restored_local = player(site).frame_locator('iframe').frame_locator('iframe').locator('#local')
    expect(restored_local).to_have_count(1)
    assert restored_local.evaluate('(img)=>img.naturalWidth') > 0
    expect(site.locator('html')).to_have_attribute('data-wp-wallpaper-state', 'active')
    record('refresh restored wallpaper without manager reapplication')
    manager.locator('#search').fill('loop.webm')
    expect(manager.locator('.media-item')).to_have_count(1)
    manager.locator('.media-item').click()
    expect(manager.locator('#preview-media video')).to_be_visible()
    expect(manager.locator('#preview-placeholder')).to_be_hidden()
    expect(manager.locator('#apply')).to_be_enabled()
    manager.locator('#apply').click()
    site.bring_to_front()
    expect(manager.locator('#current-title')).to_have_text('loop.webm')
    video = player(site).locator('video')
    expect(video).to_be_visible(timeout=20000)
    expect(video).to_have_js_property('muted', True)
    video.evaluate('(v)=>new Promise((resolve,reject)=>{let n=0;const timer=setInterval(()=>{if(v.currentTime>0&&!v.paused){clearInterval(timer);resolve(true)}else if(++n>100){clearInterval(timer);reject(Error("not playing"))}},50)})')
    record('muted looping video played from extension IndexedDB')
    site.evaluate('document.querySelector("#game").classList.add("has-script-background")')
    expect(site.locator('#wp-wallpaper-extension-frame')).to_be_hidden()
    expect(video).to_have_js_property('paused', True)
    site.evaluate('document.querySelector("#game").classList.remove("has-script-background")')
    expect(site.locator('#wp-wallpaper-extension-frame')).to_be_visible()
    expect(video).to_have_js_property('paused', False)
    record('script artwork took priority and paused/resumed video')
    site.emulate_media(reduced_motion='reduce')
    expect(video).to_have_js_property('paused', True)
    site.emulate_media(reduced_motion='no-preference')
    expect(video).to_have_js_property('paused', False)
    record('reduced-motion playback policy applied')
    site.evaluate('document.dispatchEvent(new CustomEvent("wp:site-background-change"))')
    expect(site.locator('#wp-wallpaper-extension-frame')).to_be_hidden()
    expect(video).to_have_count(0)
    record('site image action paused extension without deleting saved selection')
    seed(manager, 'image', 'image-2')
    expect(player(site).locator('img')).to_be_visible()
    # The page never receives media bytes; GET is metadata only.
    response = manager.evaluate('chrome.runtime.sendMessage({type:"WP_WALLPAPER_GET",version:1})')
    assert set(response) == {'ok', 'active', 'title'}, response
    record('worker message contains metadata only, no Blob/base64/path')
    # Genuine IndexedDB transaction rollback: fail the second write, not a mocked database.
    rollback = manager.evaluate('''async()=>{
      const s=await import('./src/core/storage.js');const previous=await s.getValue('current');
      await s.putValue('paused',true);const original=IDBObjectStore.prototype.put;
      const failure=async action=>{let failed=false;
        IDBObjectStore.prototype.put=function(value,key){if(key==='paused')throw new DOMException('synthetic quota','QuotaExceededError');return original.call(this,value,key)};
        try{await action()}catch{failed=true}finally{IDBObjectStore.prototype.put=original}
        const current=await s.getValue('current');return failed&&current?.token===previous.token&&(await s.getValue('paused'))===true;
      };
      const apply=await failure(()=>s.commitSelection({...previous,token:'should-rollback'}));
      const clear=await failure(()=>s.clearSelection());await s.putValue('paused',false);return {apply,clear};
    }''')
    assert rollback == {'apply':True,'clear':True}, rollback
    record('atomic apply and clear rolled back after second IDB write failed')
    # Real click is trusted: the content bridge opens the existing manager, not GitHub.
    before = len(context.pages)
    site.locator('[data-wp-wallpaper-open]').click()
    expect(manager).to_have_url(f'chrome-extension://{extension_id}/manager.html')
    assert len(context.pages) == before
    record('trusted website button reused plugin manager without opening a download tab')
    context.close()
    context, extension_id = launch(p)
    manager = context.new_page()
    manager.goto(f'chrome-extension://{extension_id}/manager.html', wait_until='networkidle')
    permission = manager.evaluate('''async()=>{const {getValue}=await import('./src/core/storage.js');const h=await getValue('directory');return {name:h.name,kind:h.kind,permission:await h.queryPermission({mode:'read'})}}''')
    assert permission == {'name':'98765','kind':'directory','permission':'granted'}, permission
    site = context.new_page(); site.goto('http://127.0.0.1:3147/scripts', wait_until='networkidle')
    expect(player(site).locator('img')).to_be_visible()
    record('browser restart restored directory handle and wallpaper')
    for width, height in [(375,812),(800,1024),(1366,900)]:
        manager.set_viewport_size({'width':width,'height':height})
        manager.screenshot(path=args.out / f'manager-{width}.png', full_page=True)
        assert manager.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        record(f'manager {width}x{height} no horizontal overflow')
    manager.locator('#search').fill('loop.webm')
    manager.locator('.media-item').click()
    expect(manager.locator('#preview-media video')).to_be_visible()
    manager.locator('#apply').click()
    expect(manager.locator('#current-title')).to_have_text('loop.webm')
    expect(player(site).locator('video')).to_be_visible()
    manager.locator('#pause').click()
    expect(site.locator('#wp-wallpaper-extension-frame')).to_be_hidden()
    manager.locator('#pause').click()
    expect(player(site).locator('video')).to_be_visible()
    manager.locator('#disconnect').click()
    expect(manager.locator('#connect-empty')).to_be_visible()
    expect(player(site).locator('video')).to_be_visible()
    manager.locator('#clear-current').click()
    expect(site.locator('#wp-wallpaper-extension-frame')).to_be_hidden()
    record('manager video apply, pause/resume, disconnect preserved media, clear restored website')
    context.close()

assert not [url for url in network if not url.startswith('http://127.0.0.1:3147/')], network
assert not [url for url in network if 'example.invalid' in url], network
assert not errors, errors
summary = {'passed':len(results),'checks':results,'errors':errors,'http_requests':network,'scope':'Real Chromium MV3, synthetic media and OPFS; not physical device/real Steam or OS picker proof'}
(args.out / 'verification.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(summary,ensure_ascii=False,indent=2))
