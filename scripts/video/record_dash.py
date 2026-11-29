"""Record the live Tollgate dashboard, clicking real buttons on a schedule.
usage: python3 record_dash.py <schedule.json> <outdir>
schedule: {"total": seconds, "actions": [{"at": s, "do": "buy", "id": "rwa/discounts"} | {"at": s, "do": "pause"} | {"at": s, "do": "scroll"}]}
Writes <outdir>/dash.webm and <outdir>/t0.txt (seconds into the recording where the timeline starts).
"""
import json, sys, time, os, glob
from playwright.sync_api import sync_playwright

sched = json.load(open(sys.argv[1])); out = sys.argv[2]; os.makedirs(out, exist_ok=True)
token = next(l.split("=", 1)[1].split("#")[0].strip() for l in open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".env")) if l.startswith("BUYER_ADMIN_TOKEN="))
URL = "http://localhost:18788/"

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True)
    ctx = b.new_context(viewport={"width": 1920, "height": 1080}, record_video_dir=out, record_video_size={"width": 1920, "height": 1080})
    t_start = time.monotonic()
    ctx.add_init_script(f"sessionStorage.setItem('tollgate-admin', {json.dumps(token)});")
    pg = ctx.new_page()
    def open_page(path, sel):
        pg.goto(URL + path, wait_until="load")
        pg.add_style_tag(content="html{zoom:1.3}")
        pg.wait_for_selector(sel)
    if sched.get("start") == "rfq": open_page("rfq", "#send")
    else: open_page("", "[data-buy]")
    pg.wait_for_timeout(1500)
    t0 = time.monotonic() - t_start
    for a in sched["actions"]:
        wait = a["at"] - (time.monotonic() - t_start - t0)
        if wait > 0: pg.wait_for_timeout(wait * 1000)
        if a["do"] == "buy":
            pg.click(f"[data-buy='{a['id']}']")
            pg.wait_for_timeout(250)
            pg.evaluate("window.scrollTo({top:0,behavior:'smooth'})")
        elif a["do"] == "rfq":
            pg.click("#send")
        elif a["do"] == "accept":
            pg.click("tr.best button")
            pg.wait_for_timeout(400)
            pg.evaluate("window.scrollTo({top:document.body.scrollHeight,behavior:'smooth'})")
        elif a["do"] == "goto":
            open_page("", "[data-buy]")
        elif a["do"] == "pause":
            pg.click("#pause")
        elif a["do"] == "hover":
            pg.hover(a["sel"])
        print(f"{time.monotonic() - t_start - t0:6.2f}s {a['do']} {a.get('id', '')}", flush=True)
    rest = sched["total"] - (time.monotonic() - t_start - t0)
    if rest > 0: pg.wait_for_timeout(rest * 1000 + 500)
    pg.screenshot(path=f"{out}/final.png")
    vid = pg.video.path()
    ctx.close(); b.close()
    os.replace(vid, f"{out}/dash.webm")
    open(f"{out}/t0.txt", "w").write(f"{t0:.3f}\n")
    print("t0", round(t0, 2))
