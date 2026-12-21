"""Run with python test/smoke.py. Uses local Foundry files without loading a world."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

scripts = Path(os.getenv("FOUNDRY_SCRIPTS", "/opt/FoundryVTT/resources/app/public/scripts"))
module = Path(__file__).resolve().parents[1] / "module"
source = (scripts / "foundry.mjs").read_text()
start = source.index("class DetachedWindowManager {")
manager = source[start:source.index("\n}", start) + 2]

def run(sheet):
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "detached").mkdir()
        (root / "detached/index.html").write_text("<!doctype html><body></body>")
        shutil.copytree(scripts / "detached", root / "scripts/detached")
        page = root / "test.html"
        page.write_text(f"""<!doctype html><head><style>body{{margin:0}} .window-app{{position:absolute}} {(module / 'sheet.css').read_text()}</style></head>
        <body><output>WAIT</output><script>
        {manager}
        {(Path(__file__).with_name('fixture.js')).read_text()}
        </script><script type="module">
        {(module / 'scripts/main.js').read_text()}
        run({sheet}).catch(error => document.querySelector('output').textContent = error.stack);
        </script></body>""")
        result = subprocess.run([
            os.getenv("CHROME", "google-chrome"), "--headless", "--disable-popup-blocking",
            "--allow-file-access-from-files", f"--user-data-dir={root / 'profile'}",
            "--virtual-time-budget=15000", "--dump-dom", page.as_uri()
        ], capture_output=True, text=True, timeout=30)
        outcome = result.stdout.partition("<output>")[2].partition("</output>")[0]
        if outcome != "PASS":
            raise SystemExit(outcome or result.stderr[-1000:])
        print(sheet, "PASS")


for sheet in ("CharacterSheetPF2e", "NPCSheetPF2e", "WeaponSheetPF2e"):
    run(sheet)
