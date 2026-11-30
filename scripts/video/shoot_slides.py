import sys, os
D = os.path.dirname(os.path.abspath(__file__))
from playwright.sync_api import sync_playwright
from urllib.parse import quote
addr, net = sys.argv[1], sys.argv[2]
with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True)
    pg = b.new_page(viewport={"width":1920,"height":1080})
    for s in ["s01","s02","s03","s04","s08l","s09","s10","s11"]:
        pg.goto(f"file://{D}/slides.html?s={s}&addr={quote(addr)}&net={quote(net)}")
        pg.wait_for_timeout(300)
        pg.screenshot(path=f"{D}/slides/{s}.png")
    b.close()
