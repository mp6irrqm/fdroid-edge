import io
import json
import os
import re
import shutil
import subprocess
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import requests
import yaml
from PIL import Image

# 工作目录为调用方仓库根目录（$GITHUB_WORKSPACE）
ROOT = Path.cwd()
FDROID_DIR = ROOT / "fdroid"
REPO_DIR = FDROID_DIR / "repo"
INDEX_OUT = ROOT / "index-out"

SELF_REPO = os.getenv("GITHUB_REPOSITORY", "")
SELF_TOKEN = os.getenv("GITHUB_TOKEN", "").strip()
PAT_TOKEN = os.getenv("RELEASES_READ_TOKEN", "").strip() or SELF_TOKEN
INCLUDE_MANUAL = os.getenv("INCLUDE_MANUAL", "1").strip() == "1"

EXCLUDE_RE = re.compile(r"(armeabi-v7a|x86_64|x86|mips|wear|tv|debug)", re.I)
PREFER_RE = re.compile(r"(arm64|v8a)", re.I)
ICON_NAME_RE = re.compile(r"res/(mipmap|drawable)[^/]*/.*(ic_launcher|app_icon).*\.(png|webp)$", re.I)
ICON_XML_RE = re.compile(r"res/(mipmap|drawable)[^/]*/.*(ic_launcher_foreground|ic_launcher|app_icon).*\.xml$", re.I)
ICON_SKIP_RE = re.compile(r"(background|monochrome|notification)", re.I)


def gh_headers(token: str, octet: bool = False) -> dict:
    h = {"Accept": "application/octet-stream" if octet else "application/vnd.github+json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return h


def pick_asset(assets: list, custom_regex: str | None = None):
    apks = [a for a in assets if a["name"].lower().endswith(".apk")]
    if custom_regex:
        matched = [a for a in apks if re.search(custom_regex, a["name"])]
        return matched[0] if matched else None
    filtered = [a for a in apks if not EXCLUDE_RE.search(a["name"])]
    if not filtered:
        return None
    arm64 = [a for a in filtered if PREFER_RE.search(a["name"])]
    return arm64[0] if arm64 else sorted(filtered, key=lambda a: len(a["name"]))[0]


def download_asset(asset: dict, dst: Path, token: str):
    with requests.get(asset["url"], headers=gh_headers(token, octet=True), stream=True, timeout=180) as r:
        r.raise_for_status()
        with open(dst, "wb") as f:
            shutil.copyfileobj(r.raw, f)


def get_fingerprint(keystore_path: Path, password: str) -> str:
    out = subprocess.check_output(
        [
            "keytool",
            "-list",
            "-v",
            "-keystore",
            str(keystore_path),
            "-storepass",
            password,
            "-alias",
            "fdroid-repo",
        ],
        text=True,
    )
    for line in out.splitlines():
        if "SHA256:" in line:
            return line.split("SHA256:", 1)[1].strip().replace(":", "")
    return ""


def _android_attr(elem, name: str, default: str = "") -> str:
    for k, v in elem.attrib.items():
        if k == name or k.endswith("}" + name):
            return v
    return default


def _android_color(val: str) -> tuple[str | None, float]:
    if not val or not val.startswith("#"):
        return None, 1.0
    h = val[1:]
    if len(h) == 6:
        return f"#{h}", 1.0
    if len(h) == 8:
        alpha = int(h[:2], 16) / 255.0
        return f"#{h[2:]}", round(alpha, 3)
    if len(h) == 3:
        return "#" + "".join(c * 2 for c in h), 1.0
    return None, 1.0


def _vector_xml_to_svg(xml_bytes: bytes) -> str | None:
    root = ET.fromstring(xml_bytes)
    if not root.tag.endswith("vector"):
        return None
    vw = float(_android_attr(root, "viewportWidth", "108") or "108")
    vh = float(_android_attr(root, "viewportHeight", "108") or "108")
    colors_seen = []

    def render_node(node) -> str:
        tag = node.tag.split("}")[-1]
        if tag == "path":
            d = _android_attr(node, "pathData")
            if not d:
                return ""
            fill_raw = _android_attr(node, "fillColor")
            stroke_raw = _android_attr(node, "strokeColor")
            stroke_w = _android_attr(node, "strokeWidth")
            fill_col, fill_a = _android_color(fill_raw)
            stroke_col, stroke_a = _android_color(stroke_raw)
            if fill_col:
                colors_seen.append(fill_col.lower())
            elif not stroke_col:
                fill_col = "#3f51b5"
                colors_seen.append(fill_col)
            attrs = [f'd="{d}"', f'fill="{fill_col or "none"}"']
            if fill_col and fill_a < 1.0:
                attrs.append(f'fill-opacity="{fill_a}"')
            if stroke_col:
                attrs.append(f'stroke="{stroke_col}"')
                if stroke_a < 1.0:
                    attrs.append(f'stroke-opacity="{stroke_a}"')
                if stroke_w:
                    attrs.append(f'stroke-width="{stroke_w}"')
            return f'<path {" ".join(attrs)}/>'
        if tag == "group":
            tf = []
            tx = _android_attr(node, "translateX")
            ty = _android_attr(node, "translateY")
            sx = _android_attr(node, "scaleX")
            sy = _android_attr(node, "scaleY")
            rot = _android_attr(node, "rotation")
            px = _android_attr(node, "pivotX", "0")
            py = _android_attr(node, "pivotY", "0")
            if tx or ty:
                tf.append(f"translate({tx or 0} {ty or 0})")
            if rot:
                tf.append(f"rotate({rot} {px} {py})")
            if sx or sy:
                tf.append(f"scale({sx or 1} {sy or 1})")
            inner = "".join(render_node(c) for c in node)
            t_attr = f' transform="{" ".join(tf)}"' if tf else ""
            return f"<g{t_attr}>{inner}</g>"
        return "".join(render_node(c) for c in node)

    body = "".join(render_node(c) for c in root)
    if not body:
        return None
    all_white = bool(colors_seen) and all(c in ("#ffffff", "#fafafa", "#f5f5f5") for c in colors_seen)
    bg = "#3f51b5" if all_white else "#ffffff"
    rx = round(min(vw, vh) * 0.2, 2)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vw} {vh}" width="256" height="256">'
        f'<rect width="{vw}" height="{vh}" rx="{rx}" fill="{bg}"/>'
        f"{body}</svg>"
    )


def render_vector_icon_from_apk(apk_path: Path) -> bytes | None:
    axml_cls = None
    for mod_name in ("androguard.core.axml", "androguard.core.bytecodes.axml"):
        try:
            mod = __import__(mod_name, fromlist=["AXMLPrinter"])
            axml_cls = getattr(mod, "AXMLPrinter", None)
            if axml_cls:
                break
        except Exception:
            continue
    if not axml_cls:
        return None

    with zipfile.ZipFile(apk_path) as zf:
        xml_cands = [
            info.filename
            for info in zf.infolist()
            if ICON_XML_RE.search(info.filename) and not ICON_SKIP_RE.search(info.filename)
        ]
        xml_cands.sort(key=lambda n: (0 if "foreground" in n.lower() else 1, -len(n)))
        for fname in xml_cands:
            try:
                raw = zf.read(fname)
                decoded = axml_cls(raw).get_xml()
                if isinstance(decoded, str):
                    decoded = decoded.encode("utf-8")
                svg = _vector_xml_to_svg(decoded)
                if not svg:
                    continue
                proc = subprocess.run(
                    ["rsvg-convert", "-w", "256", "-h", "256", "-f", "png"],
                    input=svg.encode("utf-8"),
                    capture_output=True,
                    check=True,
                )
                if proc.stdout:
                    return proc.stdout
            except Exception:
                continue
    return None


def backfill_missing_icons(repo_map: dict) -> bool:
    idx_path = REPO_DIR / "index-v2.json"
    if not idx_path.exists():
        return False
    idx = json.loads(idx_path.read_text(encoding="utf-8"))
    added = False

    for pkg_name, pkg in (idx.get("packages") or {}).items():
        if pkg.get("metadata", {}).get("icon"):
            continue
        icon_dst = FDROID_DIR / "metadata" / pkg_name / "en-US" / "icon.png"
        if icon_dst.exists():
            continue

        versions = list((pkg.get("versions") or {}).values())
        if not versions:
            continue
        apk_name = str(versions[0].get("file", {}).get("name", "")).lstrip("/")
        apk_path = REPO_DIR / apk_name
        raw_bytes = None

        # 1. 优先从 APK 内部提取最高分辨率 PNG/WebP 图标
        if apk_path.exists():
            try:
                with zipfile.ZipFile(apk_path) as zf:
                    cands = [
                        info
                        for info in zf.infolist()
                        if ICON_NAME_RE.search(info.filename) and not ICON_SKIP_RE.search(info.filename)
                    ]
                    if cands:
                        best = max(cands, key=lambda i: i.file_size)
                        raw_bytes = zf.read(best.filename)
            except Exception as exc:
                print(f"[ICON] APK inspect failed for {pkg_name}: {exc}")

        # 2. 若 APK 内无位图，离线解码 Android VectorDrawable XML 并用 rsvg-convert 渲染为 PNG
        if not raw_bytes and apk_path.exists():
            try:
                raw_bytes = render_vector_icon_from_apk(apk_path)
                if raw_bytes:
                    print(f"[ICON] Rendered VectorDrawable offline for {pkg_name}")
            except Exception as exc:
                print(f"[ICON] Vector render failed for {pkg_name}: {exc}")

        # 3. 若仍未命中，按多级兜底拉取图标（仅公开库对外查询，不泄露私有包名）
        meta = repo_map.get(apk_name) or {}
        gh_repo = meta.get("repo")
        custom_icon = meta.get("icon")

        if not raw_bytes and custom_icon:
            try:
                r = requests.get(custom_icon, timeout=15)
                if r.status_code == 200:
                    raw_bytes = r.content
            except Exception:
                pass

        if not raw_bytes and gh_repo and not INCLUDE_MANUAL:
            owner = gh_repo.split("/", 1)[0]
            cand_urls = [
                f"https://raw.githubusercontent.com/{gh_repo}/HEAD/fastlane/metadata/android/en-US/images/icon.png",
                f"https://raw.githubusercontent.com/{gh_repo}/HEAD/metadata/en-US/images/icon.png",
                f"https://raw.githubusercontent.com/{gh_repo}/HEAD/app/src/main/ic_launcher-playstore.png",
                f"https://raw.githubusercontent.com/{gh_repo}/HEAD/manager/src/main/ic_launcher-playstore.png",
                f"https://apt.izzysoft.de/fdroid/repo/{pkg_name}/en-US/icon.png",
                f"https://f-droid.org/repo/{pkg_name}/en-US/icon.png",
                f"https://github.com/{owner}.png?size=256",
            ]
            for u in cand_urls:
                try:
                    r = requests.get(u, timeout=15)
                    if r.status_code == 200 and r.content:
                        raw_bytes = r.content
                        break
                except Exception:
                    continue

        if raw_bytes:
            try:
                icon_dst.parent.mkdir(parents=True, exist_ok=True)
                Image.open(io.BytesIO(raw_bytes)).convert("RGBA").save(icon_dst, "PNG")
                print(f"[ICON] Backfilled icon for {pkg_name}")
                added = True
            except Exception as exc:
                print(f"[ICON] Save failed for {pkg_name}: {exc}")

    return added


def main():
    REPO_DIR.mkdir(parents=True, exist_ok=True)
    (FDROID_DIR / "metadata").mkdir(parents=True, exist_ok=True)
    apps_file = ROOT / "apps.yaml"
    cfg = yaml.safe_load(apps_file.read_text(encoding="utf-8")) if apps_file.exists() else {}
    cfg = cfg or {}
    redirects = {}
    repo_map = {}
    changed = False

    # 1. 拉取 apps.yaml 中的 GitHub 仓库最新正式版
    for item in cfg.get("apps") or []:
        repo = item["repo"] if isinstance(item, dict) else item
        regex = item.get("regex") if isinstance(item, dict) else None
        custom_icon = item.get("icon") if isinstance(item, dict) else None
        r = requests.get(
            f"https://api.github.com/repos/{repo}/releases/latest",
            headers=gh_headers(PAT_TOKEN),
            timeout=20,
        )
        if r.status_code != 200:
            print(f"[SKIP] {repo}: HTTP {r.status_code}")
            continue
        rel = r.json()
        asset = pick_asset(rel.get("assets", []), regex)
        if not asset:
            print(f"[SKIP] {repo}: no matching APK found")
            continue
        tag = re.sub(r"[^a-zA-Z0-9._-]", "_", rel["tag_name"])
        fname = f"gh_{repo.replace('/', '_')}_{tag}_{asset['name']}"
        redirects[fname] = asset["url"]
        repo_map[fname] = {"repo": repo, "icon": custom_icon}
        dst = REPO_DIR / fname
        if not dst.exists():
            print(f"[DL] {repo} -> {fname}")
            download_asset(asset, dst, PAT_TOKEN)
            changed = True

    # 2. 私有仓库：拉取 manual-apks Release 中的散装私有 APK
    if INCLUDE_MANUAL and SELF_REPO:
        r = requests.get(
            f"https://api.github.com/repos/{SELF_REPO}/releases/tags/manual-apks",
            headers=gh_headers(SELF_TOKEN),
            timeout=20,
        )
        if r.status_code == 200:
            for asset in r.json().get("assets", []):
                if not asset["name"].lower().endswith(".apk"):
                    continue
                fname = f"manual_{asset['id']}_{asset['name']}"
                redirects[fname] = asset["url"]
                dst = REPO_DIR / fname
                if not dst.exists():
                    print(f"[MANUAL] {asset['name']}")
                    download_asset(asset, dst, SELF_TOKEN)
                    changed = True

    # 3. 自动清理已被替换的旧版本或已移除的 APK
    for existing in REPO_DIR.glob("*.apk"):
        if existing.name not in redirects:
            print(f"[CLEAN] {existing.name}")
            existing.unlink(missing_ok=True)
            changed = True

    # 4. 生成签名索引（index-v2.json / entry.jar）并剥离 APK 体积
    index_file = REPO_DIR / "index-v2.json"
    force_publish = os.getenv("FORCE_PUBLISH", "").strip() == "1"
    if force_publish or changed or not index_file.exists():
        print("[UPDATE] Running fdroid update...")
        subprocess.run(["fdroid", "update", "--create-metadata"], cwd=FDROID_DIR, check=True)
        if backfill_missing_icons(repo_map):
            subprocess.run(["fdroid", "update"], cwd=FDROID_DIR, check=True)
        if INDEX_OUT.exists():
            shutil.rmtree(INDEX_OUT)
        shutil.copytree(REPO_DIR, INDEX_OUT, ignore=shutil.ignore_patterns("*.apk"))
        (INDEX_OUT / "redirects.json").write_text(
            json.dumps(redirects, indent=2, ensure_ascii=False), encoding="utf-8"
        )
        fp = get_fingerprint(FDROID_DIR / "keystore.p12", os.environ["FDROID_KEYSTORE_PASS"])
        (INDEX_OUT / "fingerprint.txt").write_text(fp, encoding="utf-8")
        (ROOT / ".need_publish").write_text("1", encoding="utf-8")
        print(f"[DONE] Index built. Fingerprint: {fp}")
    else:
        print("[OK] No updates detected.")


if __name__ == "__main__":
    main()
