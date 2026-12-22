"""End-to-end tablet smoke test. Uses PeerJS Cloud and an isolated Chrome profile."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
import shutil
import tempfile
from threading import Thread
import time
import urllib.request

import websockets.sync.client

root = Path(__file__).resolve().parents[1] / "module"
scripts = Path(os.getenv("FOUNDRY_SCRIPTS", "/opt/FoundryVTT/resources/app/public/scripts"))
source = (scripts / "foundry.mjs").read_text()
start = source.index("class DetachedWindowManager {")
manager = source[start:source.index("\n}", start) + 2]
site = tempfile.TemporaryDirectory()
web = Path(site.name)
shutil.copytree(root, web, dirs_exist_ok=True)
shutil.copytree(scripts / "detached", web / "scripts/detached")
(web / "detached").mkdir()
(web / "detached/index.html").write_text("<!doctype html><body></body>")
(web / "icon.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"></svg>')
# Use the installed artwork when available, without shipping PF2e assets.
pf2e = Path(os.getenv("PF2E_SYSTEM", "~/.local/share/FoundryVTT/Data/systems/pf2e")).expanduser()
(web / "styles").mkdir()
(web / "assets").mkdir()
if (pf2e / "assets/pathfinder_logo.webp").exists():
    shutil.copy(pf2e / "assets/pathfinder_logo.webp", web / "assets")
    symbol = (pf2e / "templates/actors/character/icons/pfs.hbs").read_text()
    logo = "../assets/pathfinder_logo.webp"
else:
    symbol = '<svg class="pfs-icon" viewBox="0 0 300 300"><g transform="matrix(1,0,0,1,-300,0)"><path d="M310 10h280v280H310z"/></g></svg>'
    logo = "../icon.svg"
(web / "styles/art.css").write_text('.crb-style { --logo: url("' + logo + '"); } .logo { background: var(--logo) no-repeat; background-size: contain; height:53px; } .pfs-icon {width:30px;height:30px}')
fixture = Path(__file__).with_name("fixture.js").read_text()
(web / "index.html").write_text(f"""<!doctype html><link rel="stylesheet" href="/sheet.css">
<body style="margin:0"><script>{manager}
{fixture}
game.settings = {{register() {{}}, get: () => ""}};
game.data = {{addresses: {{local: location.origin}}}};
ui.notifications.error = msg => window.err = msg;
</script><script type="module" src="/scripts/main.js"></script></body>""")
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(web)))
Thread(target=server.serve_forever, daemon=True).start()
origin = f"http://127.0.0.1:{server.server_port}"


def wait_for(condition):
    for _ in range(100):
        value = condition()
        if value:
            return value
        time.sleep(.2)
    raise AssertionError("Timed out waiting for " + str(condition))


def tabs():
    return json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list"))


def evaluate(tab, expression):
    with websockets.sync.client.connect(tab["webSocketDebuggerUrl"]) as ws:
        ws.send(json.dumps({"id": 1, "method": "Runtime.evaluate", "params": {
            "expression": expression, "userGesture": True, "awaitPromise": True, "returnByValue": True
        }}))
        result = json.loads(ws.recv(timeout=12))["result"]
        assert "exceptionDetails" not in result, result
        return result["result"].get("value")


with tempfile.TemporaryDirectory() as profile:
    proc = subprocess.Popen([
        os.getenv("CHROME", "google-chrome"), "--headless", "--disable-popup-blocking",
        "--remote-debugging-port=0", f"--user-data-dir={profile}",
        origin + "/index.html"
    ], stderr=subprocess.DEVNULL)
    try:
        portfile = Path(profile) / "DevToolsActivePort"
        wait_for(portfile.exists)
        port = portfile.read_text().splitlines()[0]
        host = wait_for(lambda: next((t for t in tabs() if t["url"].endswith("/index.html")), None))
        wait_for(lambda: evaluate(host, 'typeof Hooks !== "undefined" && listeners.has("init")'))
        evaluate(host, "window.symbol = " + json.dumps(symbol))
        evaluate(host, """(async () => {
          Hooks.callAll("init");
          const sheet = new CharacterSheetPF2e();
          sheet.title = "PFtest";
          const frame = sheet.element[0];
          frame.className = "window-app";
          frame.style.cssText = "position:absolute;width:640px;height:600px";
          frame.innerHTML = `<header class="window-header"><a class="pf2e-toggle-window">Open</a></header>
            <form><nav data-group="primary"><a data-tab="character" class="active">PC</a><a data-tab="actions">Actions</a></nav>
            <div class="tab active" data-group="primary" data-tab="character">Character</div>
            <div class="tab" data-group="primary" data-tab="actions">
              <nav data-group="sub"><a data-tab="one">One</a><a data-tab="two">Two</a></nav>
              <div class="tab active" data-group="sub" data-tab="one">One</div>
              <div class="tab" data-group="sub" data-tab="two">
                <div class="scroller" style="overflow:auto;height:240px">
                  <button type="button" data-action="strike-attack">Roll</button><input type="number" value="25">
                  <input type="password" value="omit"><span onclick="alert(1)">Text</span>
                  <details><summary>Info</summary>Local</details>
                  <div style="height:1200px">${"inventory ".repeat(1500)}</div>
                </div>
              </div>
            </div></form>`;
          const art = document.createElement("aside");
          art.className = "crb-style";
          art.innerHTML = '<div class="logo"></div>' + window.symbol;
          frame.append(art);
          window.rolls = 0;
          frame.querySelector("button").addEventListener("click", () => {
            modifierDialog(sheet.actor, "CheckModifiersDialog", result => {
              window.result = result;
              frame.querySelector("button").textContent = "Rolled " + ++window.rolls;
            });
          });
          frame.querySelector("input").onchange = e => window.hp = e.target.value;
          const icon = document.createElement("img");
          icon.src = "/icon.svg";
          frame.append(icon);
          document.body.append(frame);
          const buttons = [];
          Hooks.callAll("getActorSheetPF2eHeaderButtons", sheet, buttons);
          frame.querySelector("a").onclick = buttons[0].onclick;
          frame.querySelector("a").click();
          document.querySelector(".pf2e-window-choices").lastElementChild.click();
        })()""")
        def get_popup():
            error = evaluate(host, "window.err")
            assert not error, error
            return next((t for t in tabs() if t["title"] == "PFtest"), None)
        popup = wait_for(get_popup)
        wait_for(lambda: evaluate(popup, '!!document.querySelector("dialog button")'))

        evaluate(popup, """new Promise(resolve => {
          const link = document.createElement("link");
          link.rel = "stylesheet";
          link.href = "/styles/art.css";
          link.onload = () => resolve(true);
          document.head.append(link);
        })""")
        evaluate(popup, 'document.querySelector("dialog button").click()')
        pairing = wait_for(lambda: evaluate(host, 'document.querySelector("dialog input")?.value'))
        assert pairing.startswith("https://tobiasrv.github.io/pf2e-character-sheet-pop-out/?mirror=6#")
        fragment = pairing.split("#")[1]
        receiver = pairing if os.getenv("TEST_PAGES") else origin + "/tablet/receiver/index.html#" + fragment
        evaluate(host, 'open(' + json.dumps(receiver) + ');void 0')
        code = wait_for(lambda: evaluate(host, 'document.querySelector("dialog strong")?.textContent'))
        tablet = next(t for t in tabs() if t["url"].startswith(receiver.split("?")[0].split("#")[0]))
        wait_for(lambda: code in evaluate(tablet, 'document.body.innerText'))
        assert evaluate(tablet, 'document.querySelector("iframe").hidden')
        evaluate(host, 'document.querySelector("dialog button").click()')
        wait_for(lambda: evaluate(tablet, 'document.querySelector("iframe").style.visibility === "visible"'))
        x, y = evaluate(host, """
          const panel = document.querySelector("dialog.pf2e-pair");
          const toggle = panel.querySelector(".pf2e-pair-toggle");
          toggle.click();
          const box = panel.getBoundingClientRect();
          [box.x + 22, box.y + 22]
        """)
        assert evaluate(host, 'panel.offsetWidth === 44 && panel.offsetHeight === 44')
        with websockets.sync.client.connect(host["webSocketDebuggerUrl"]) as ws:
            ws.send(json.dumps({"id": 1, "method": "Page.bringToFront"}))
            assert "result" in json.loads(ws.recv(timeout=5))
            right = evaluate(host, "innerWidth - 2")
            for kind, px, py in [("mousePressed", x, y), ("mouseMoved", right, 2),
                                 ("mouseReleased", right, 2)]:
                ws.send(json.dumps({"id": 1, "method": "Input.dispatchMouseEvent", "params": {
                    "type": kind, "x": px, "y": py, "button": "left", "clickCount": 1
                }}))
                assert "result" in json.loads(ws.recv(timeout=5))
        assert evaluate(host, 'panel.offsetWidth === 44 && panel.getBoundingClientRect().left === innerWidth - 44')
        assert evaluate(host, """
          toggle.click();
          const expanded = panel.getBoundingClientRect();
          expanded.width > 44 && expanded.top >= 0 && expanded.right <= innerWidth &&
            panel.lastElementChild.offsetHeight > 0
        """)
        evaluate(host, "toggle.click()")
        evaluate(tablet, """
          const doc = document.querySelector("iframe").contentDocument;
          const find = selector => doc.querySelector(selector);
          find('nav [data-tab=actions]').click();
          find('nav [data-tab=two]').click();
          find("summary").click();
          find(".scroller").scrollTop = 180;
        """)
        assert evaluate(tablet, """(async () => {

          const bg = doc.defaultView.getComputedStyle(find(".logo")).backgroundImage;
          const img = new Image();
          img.src = bg.slice(5, -2);
          await img.decode();
          return img.src.startsWith("data:image/") && img.naturalWidth > 0 &&
            doc.defaultView.getComputedStyle(find(".logo")).backgroundSize === "contain";
        })()""")
        assert evaluate(tablet, """(() => {
          const icon = find(".pfs-icon").getBoundingClientRect();
          const path = find(".pfs-icon path").getBoundingClientRect();
          return path.width > 20 && path.left >= icon.left - 1 && path.right <= icon.right + 1 &&
            path.top >= icon.top - 1 && path.bottom <= icon.bottom + 1;
        })()""")
        wait_for(lambda: evaluate(tablet, 'find("img").src.startsWith("data:image/svg+xml") && find("img").naturalWidth === 12'))
        assert evaluate(tablet, '''find(".scroller").scrollTop === 180 && find("details").open &&
          !find("script, [onclick], input[type=password], .window-header") && find(".scroller").offsetWidth > 0''')
        assert evaluate(popup, 'document.querySelector(".scroller").scrollTop === 0 && document.querySelector("nav a").classList.contains("active")')
        evaluate(tablet, """
          find("input").value = "17";
          find("input").dispatchEvent(new Event("change", { bubbles:true }));
          find("button").click();
        """)
        wait_for(lambda: evaluate(tablet, '!!find(".pf2e-roll-layer .close")'))
        evaluate(tablet, 'find(".pf2e-roll-layer .close").click()')
        wait_for(lambda: evaluate(tablet, '!find(".roll-modifiers-dialog")'))
        assert evaluate(host, 'window.rolls === 0')
        evaluate(tablet, 'find("button").click()')
        wait_for(lambda: evaluate(tablet, '!!find(".roll-modifiers-dialog input")'))
        evaluate(tablet, 'find(".roll-modifiers-dialog input").click()')
        wait_for(lambda: evaluate(tablet, 'find(".roll-modifiers-dialog button").textContent === "Roll +14"'))
        evaluate(tablet, """
          find(".roll-modifiers-dialog button").click();
        """)
        wait_for(lambda: evaluate(host, 'window.rolls === 1 && window.result === "Roll +14" && window.hp === "17"'))
        wait_for(lambda: evaluate(tablet, 'find("button").textContent === "Rolled 1"'))
        evaluate(popup, """
          const form = document.querySelector("form");
          form.replaceWith(form.cloneNode(true));
          document.querySelector("button").textContent = "Updated";
        """)
        wait_for(lambda: evaluate(tablet, 'find("button").textContent === "Updated"'))
        assert evaluate(tablet, 'find(".scroller").scrollTop === 180 && find("details").open && find(".scroller").offsetWidth > 0')
        evaluate(tablet, 'document.querySelector("#leave").click()')
        wait_for(lambda: evaluate(host, '!document.querySelector("dialog")'))
        print("DOM pairing, local tabs, scroll, roll, edits, re-render and disconnect PASS")
    finally:
        proc.terminate()
        proc.wait()
        server.shutdown()
        time.sleep(.4)
