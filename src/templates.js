export function getStarterAppsYaml() {
  return `# 应用订阅清单（修改并保存后会自动触发重建）
# 支持公开 GitHub 仓库与个人私有仓库，默认自动跳过预发布版并优先保留 arm64-v8a / 通用包
# 散装私有 APK 请直接上传到本仓库右侧 Releases -> manual-apks 附件中

apps:
  - repo: NeoApplications/Neo-Store
  - repo: Droid-ify/client
  - repo: RikkaApps/Shizuku

  # 如需精确匹配文件名，可添加 regex 字段：
  # - repo: owner/your-private-app
  #   regex: "arm64.*\\\\.apk$"
`;
}

export function getFdroidConfigYaml(repoUrl, repoName) {
  return `repo_url: "${repoUrl}"
repo_name: "${repoName}"
repo_description: "Personal Private F-Droid Repository"

keystore: "keystore.p12"
repo_keyalias: "fdroid-repo"
keystorepass: { env: FDROID_KEYSTORE_PASS }
keypass: { env: FDROID_KEYSTORE_PASS }

archive_older: 0
`;
}

export function getBuildPyScript() {
  return `import io
import json
import os
import re
import shutil
import subprocess
import zipfile
from pathlib import Path

import requests
import yaml
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
FDROID_DIR = ROOT / "fdroid"
REPO_DIR = FDROID_DIR / "repo"
INDEX_OUT = ROOT / "index-out"

SELF_REPO = os.getenv("GITHUB_REPOSITORY", "")
SELF_TOKEN = os.getenv("GITHUB_TOKEN", "").strip()
PAT_TOKEN = os.getenv("RELEASES_READ_TOKEN", "").strip() or SELF_TOKEN

EXCLUDE_RE = re.compile(r"(armeabi-v7a|x86_64|x86|mips|wear|tv|debug)", re.I)
PREFER_RE = re.compile(r"(arm64|v8a)", re.I)
ICON_NAME_RE = re.compile(r"res/(mipmap|drawable)[^/]*/.*(ic_launcher|app_icon).*\\.(png|webp)$", re.I)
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

        # 2. 若 APK 内纯矢量无位图，按多级兜底拉取图标（不对外暴露散装私有包名）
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

        if not raw_bytes and gh_repo:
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
    cfg = yaml.safe_load((ROOT / "apps.yaml").read_text(encoding="utf-8")) or {}
    redirects = {}
    repo_map = {}
    changed = False

    # 1. 拉取公开与私有 GitHub 仓库最新正式版
    for item in cfg.get("apps", []):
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

    # 2. 拉取本仓库 manual-apks Release 中的散装私有 APK
    if SELF_REPO:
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

    # 3. 自动清理已被替换的旧版本或已从清单移除的 APK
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
`;
}

export function getBuildWorkflowYaml() {
  return `name: Build F-Droid Index

on:
  schedule:
    - cron: "0 */6 * * *"
  push:
    branches: ["main"]
    paths: ["apps.yaml", "fdroid/config.yml", "scripts/build.py"]
  release:
    types: [published, edited, deleted]
  workflow_dispatch:

permissions:
  contents: write

concurrency:
  group: fdroid-build
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4

      - name: Install fdroidserver
        run: |
          sudo apt-get update
          sudo apt-get install -y fdroidserver apksigner python3-yaml python3-requests

      - name: Restore or initialize persistent keystore (keystore-vault branch)
        run: |
          git config user.name "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          if git ls-remote --exit-code --heads origin keystore-vault >/dev/null 2>&1; then
            git fetch origin keystore-vault --depth=1
            git show origin/keystore-vault:keystore.p12 > fdroid/keystore.p12
            PASS=$(git show origin/keystore-vault:keystore.pass)
          else
            PASS=$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 24)
            keytool -genkeypair -keystore fdroid/keystore.p12 -storetype PKCS12 \\
              -alias fdroid-repo -keyalg RSA -keysize 4096 -validity 10000 \\
              -storepass "$PASS" -keypass "$PASS" \\
              -dname "CN=Private F-Droid Repo"
            TMP_VAULT=$(mktemp -d)
            cp fdroid/keystore.p12 "$TMP_VAULT/keystore.p12"
            printf "%s" "$PASS" > "$TMP_VAULT/keystore.pass"
            (
              cd "$TMP_VAULT"
              git init -b keystore-vault
              git config user.name "github-actions[bot]"
              git config user.email "github-actions[bot]@users.noreply.github.com"
              git add keystore.p12 keystore.pass
              git commit -m "init: persistent keystore"
              git remote add origin "https://x-access-token:\${GITHUB_TOKEN}@github.com/\${GITHUB_REPOSITORY}.git"
              git push -u origin keystore-vault
            )
          fi
          echo "::add-mask::$PASS"
          echo "FDROID_KEYSTORE_PASS=$PASS" >> "$GITHUB_ENV"
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}

      - name: Restore APK & metadata cache
        uses: actions/cache@v4
        with:
          path: |
            fdroid/repo
            fdroid/metadata
          key: fdroid-apks-\${{ github.run_id }}
          restore-keys: |
            fdroid-apks-

      - name: Build F-Droid index & redirect map
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          RELEASES_READ_TOKEN: \${{ secrets.RELEASES_READ_TOKEN }}
          FORCE_PUBLISH: \${{ github.event_name == 'workflow_dispatch' && '1' || '' }}
        run: |
          chmod 600 fdroid/config.yml
          if ! git ls-remote --exit-code --heads origin fdroid-index >/dev/null 2>&1; then
            export FORCE_PUBLISH=1
          fi
          python3 scripts/build.py

      - name: Publish index to fdroid-index branch (no APKs)
        if: hashFiles('.need_publish') != ''
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: |
          cd index-out
          git init -b fdroid-index
          git config user.name "github-actions[bot]"
          git config user.email "github-actions[bot]@users.noreply.github.com"
          git add -A
          git commit -m "chore: update fdroid index"
          git remote add origin "https://x-access-token:\${GITHUB_TOKEN}@github.com/\${GITHUB_REPOSITORY}.git"
          git push --force origin fdroid-index
`;
}
