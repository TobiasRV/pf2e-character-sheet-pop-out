"""Build a Foundry ZIP and matching manifest for manual or hosted installs."""
import argparse
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parent
source = root / "module"
manifest = json.loads((source / "module.json").read_text(encoding="utf-8"))
version = manifest["version"]
filename = manifest["id"] + ".zip"

parser = argparse.ArgumentParser(description=__doc__)
hosting = parser.add_mutually_exclusive_group()
hosting.add_argument("--github", metavar="OWNER/REPO")
hosting.add_argument("--base-url", help="Public HTTPS directory containing both files")
parser.add_argument("--tag", help="Require a release tag matching the module version")
parser.add_argument("--output", type=Path, default=root / "dist")
args = parser.parse_args()

if args.tag is not None and args.tag != f"v{version}":
    parser.error(f"Expected tag v{version}, got {args.tag}")
if args.github:
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", args.github):
        parser.error("Expected OWNER/REPO")
    repo = f"https://github.com/{args.github}"
    manifest.update(
        url=repo,
        manifest=f"{repo}/releases/latest/download/module.json",
        download=f"{repo}/releases/download/v{version}/{filename}",
    )
elif args.base_url:
    base = args.base_url.rstrip("/")
    url = urlsplit(base)
    if url.scheme != "https" or not url.hostname or url.username or url.query or url.fragment:
        parser.error("Use a public HTTPS directory URL without credentials, query or fragment")
    manifest.update(manifest=f"{base}/module.json", download=f"{base}/{filename}")

files = [*manifest["esmodules"], *manifest["styles"], *(lang["path"] for lang in manifest["languages"])]
files.extend(path.relative_to(source).as_posix() for path in sorted((source / "tablet").rglob("*"))
             if path.suffix in {".js", ".html", ".txt"})
for path in files:
    if not (source / path).is_file():
        parser.error(f"Missing module file: {path}")

args.output.mkdir(parents=True, exist_ok=True)
data = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
with ZipFile(args.output / filename, "w", compression=ZIP_DEFLATED) as archive:
    archive.writestr("module.json", data)
    for path in files:
        archive.write(source / path, path)
(args.output / "module.json").write_bytes(data)
print(f"Built {filename} v{version} in {args.output}")
if "manifest" in manifest:
    print(manifest["manifest"])
