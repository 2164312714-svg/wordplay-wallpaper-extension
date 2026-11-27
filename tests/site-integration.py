"""Built WordPlay site + real unpacked extension integration; synthetic API/image, no login or writes."""
import argparse
import base64
import io
import json
import re
from pathlib import Path
from urllib.parse import urlsplit
from PIL import Image
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--base', default='http://127.0.0.1:3147')
parser.add_argument('--out', type=Path, default=Path('output/site-integration'))
args = parser.parse_args(); args.out.mkdir(parents=True, exist_ok=True)
root = Path(__file__).resolve().parents[1]
buffer=io.BytesIO();Image.new('RGB',(1200,750),'#52725c').save(buffer,'PNG')
png=buffer.getvalue(); errors=[]; writes=[]; results=[]
with sync_playwright() as p:
    context=p.chromium.launch_persistent_context(str(args.out.resolve()/'profile'),channel='chromium',headless=True,
        args=[f'--disable-extensions-except={root}',f'--load-extension={root}'],locale='zh-CN')
    context.route_web_socket('**/*',lambda ws:None)
    def intercept(route):
        req=route.request;url=urlsplit(req.url)
        if url.netloc!=urlsplit(args.base).netloc:return route.abort()
        if url.path.startswith(('/api/','/v1/')):
            if req.method not in ('GET','HEAD') and not url.path.endswith(('/banner/list','/category/list','/script/page','/news/type','/news/page')):writes.append(url.path)
            return route.fulfill(json={'code':1,'data':[],'total':0})
        route.continue_()
    context.route(re.compile(r'^https?://'),intercept)
    worker=context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
    extension_id=worker.url.split('/')[2]
    manager=context.new_page();manager.goto(f'chrome-extension://{extension_id}/manager.html',wait_until='networkidle')
    for width,height in [(390,844),(1440,940)]:
        site=context.new_page();site.set_viewport_size({'width':width,'height':height})
        site.on('pageerror',lambda error:errors.append(str(error)))
        site.on('console',lambda msg:errors.append(msg.text) if msg.type=='error' else None)
        site.goto(args.base+'/scripts',wait_until='networkidle')
        expect(site.locator('html')).to_have_attribute('data-wp-wallpaper-installed','1')
        manager.evaluate('''async payload=>{const s=await import('./src/core/storage.js');await s.commitSelection({version:1,token:crypto.randomUUID(),title:'Synthetic green',kind:'image',name:'green.png',blob:new Blob([Uint8Array.from(atob(payload),c=>c.charCodeAt(0))],{type:'image/png'})});await chrome.runtime.sendMessage({type:'WP_WALLPAPER_CHANGED',version:1})}''',base64.b64encode(png).decode())
        expect(site.locator('body')).to_have_attribute('data-wp-extension-background','1')
        expect(site.frame_locator('#wp-wallpaper-extension-frame').locator('img')).to_be_visible()
        site.get_by_role('button',name='切换外观',exact=True).click()
        sheet=site.get_by_role('dialog',name='外观',exact=True)
        entry=sheet.locator('[data-wp-wallpaper-open]')
        expect(entry).to_have_accessible_name('打开插件')
        before=len(context.pages);entry.click();assert len(context.pages)==before
        site.bring_to_front()
        sheet.locator('.ap-background input[type=file]').set_input_files({'name':'synthetic-image.png','mimeType':'image/png','buffer':png})
        crop=site.get_by_role('dialog',name='裁切背景',exact=True)
        crop.get_by_role('button',name='保存背景',exact=True).click()
        expect(crop).to_be_hidden()
        expect(site.locator('#wp-wallpaper-extension-frame')).to_be_hidden()
        expect(site.locator('body')).to_have_attribute('data-background-source','cropped-image')
        assert site.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        site.screenshot(path=args.out/f'site-{width}.png')
        results.append({'width':width,'installed_link':'PASS','open_manager':'PASS','plugin_image':'PASS','site_image_handoff':'PASS'})
        site.close()
    context.close()
assert not errors,errors
assert not writes,writes
summary={'results':results,'errors':errors,'unexpected_writes':writes,'scope':'Built site, real Chromium extension, synthetic APIs/media; no login/payment/AI'}
(args.out/'verification.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(summary,ensure_ascii=False,indent=2))
