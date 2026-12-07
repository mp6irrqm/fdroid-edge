# AGENTS.md — fdroid-edge

This guide equips any AI coding agent or maintainer to understand, modify, and safely operate **fdroid-edge** without re-introducing resolved bugs.

## 1. Project Overview

**fdroid-edge** is a zero-server, zero-R2, free-tier private F-Droid repository gateway built on **Cloudflare Workers + KV** and **GitHub Reusable Workflows**.

- **Single code repo (`fdroid-edge`)**: Holds 100% of the code—the Cloudflare Worker gateway (`src/`), the centralized Python builder (`scripts/build.py`), and the centralized GitHub Reusable Workflow (`.github/workflows/reusable-build.yml`).
- **Two pure data repos** (zero business code, only a ~15-line `uses: .../reusable-build.yml@main` caller):
  1. **Public open-source repo (`fdroid-edge-public`, `private: false`)**: Holds `apps.yaml` for public GitHub apps; runs 6-hour scheduled Actions for **unlimited free minutes**. Its `keystore.p12` is stored **AES-256-CBC encrypted** (`keystore.p12.enc`) in `keystore-vault` and unlocked via GitHub Actions Secret `KEYSTORE_PASSPHRASE`.
  2. **Private APK repo (`fdroid-edge-private`, `private: true`)**: Holds standalone private APKs (in `manual-apks` Release, uploaded/deleted directly from the Worker web UI) and optional `apps.yaml`. Runs **event-driven only** (no cron schedule) inside its own private Actions context so logs never leak.

### Core Invariant: True Single Source of Truth

- All code lives **only** in `fdroid-edge`.
- Updating `scripts/build.py` or `.github/workflows/reusable-build.yml` and pushing to `fdroid-edge@main` takes effect immediately on the next build of both `fdroid-edge-public` and `fdroid-edge-private`—no script copying required.
- For legacy data repos that still contain an older `scripts/build.py`, clicking **「更新构建脚本」** (`POST /upgrade`) in the Worker panel idempotently deletes `scripts/build.py` and installs the thin Reusable Workflow caller.

---

## 2. Repository Structure

| Path | Responsibility |
| :--- | :--- |
| `wrangler.toml` | Worker config, `[build]` hook (`node scripts/gen-setup-token.mjs`), and `STATE_KV` binding (omit `id` for Wrangler v4 auto-provisioning). |
| `package.json` | ESM config; runtime deps: `uqr` (local SVG QR), `tweetnacl` + `blakejs` (GitHub Actions Secret sealed-box encryption). |
| `scripts/gen-setup-token.mjs` | Generates random 24-char `SETUP_TOKEN` at deploy time, writes gitignored `src/setup-token.generated.js`, and prints it to Cloudflare build logs. |
| `scripts/build.py` | Centralized F-Droid index builder (`ROOT = Path.cwd()`): fetches GitHub releases + `manual-apks`, prunes old APKs, runs `fdroid update`, backfills missing icons (APK bitmap → offline `VectorDrawable` XML via `androguard` + `rsvg-convert` → public fallbacks), outputs `index-out/` without APKs. |
| `.github/workflows/reusable-build.yml` | Centralized `workflow_call` workflow invoked by both `fdroid-edge-public` and `fdroid-edge-private`. |
| `src/index.js` | Worker entrypoint: `/setup-auth` & `/setup`, root `/` password + HMAC cookie dashboard, streaming `POST /upload-apk` & `POST /delete-apk`, `/migrate-dual`, `/sync`, `/upgrade`, `/download/{public,private}/*`, and `/s/<32-hex>/fdroid/repo/*`. |
| `src/github.js` | GitHub REST API wrapper: repo creation, sealed-box `setRepoSecret`, `putRepoFile`, `deleteRepoFile`, `getOrCreateManualRelease`, streaming `uploadReleaseAsset`, `deleteReleaseAsset`, raw branch fetch, and pre-signed `302` redirect. |
| `src/templates.js` | Minimal templates injected into data repos: `apps.yaml`, `fdroid/config.yml`, and the 15-line `getCallerWorkflowYaml`. |
| `src/ui.js` | Pure HTML/CSS + minimal upload fetch script (zero external scripts/fonts/QR APIs): dual-repo QR subscription cards, direct APK upload box, unified app list with download/delete. |

---

## 3. Hard-Won Pitfalls (Do Not Regress)

- **`scripts/build.py` working dir**: Must use `ROOT = Path.cwd()` (caller repo workspace), never `Path(__file__).resolve().parent.parent` (which points into `.fdroid-edge-engine/`).
- **Never put plaintext `keystore.p12` in a public repo**: `fdroid-edge-public` encrypts `keystore.p12` as `keystore.p12.enc` using `secrets.KEYSTORE_PASSPHRASE` (guarded against empty secret).
- **Never add placeholder `id = "0000..."`** under `[[kv_namespaces]]` in `wrangler.toml`.
- **GitHub Actions `hashFiles()`**: Use workspace-relative `.need_publish`, never `/tmp/need_publish`.
- **`fdroidserver` on Ubuntu**: Install `fdroidserver apksigner librsvg2-bin python3-yaml python3-requests` (never `--no-install-recommends`); always `chmod 600 fdroid/config.yml`; always create `fdroid/metadata`.
- **Cache desync**: Keep `FORCE_PUBLISH=1` when `origin/fdroid-index` is missing or on `workflow_dispatch`.
- **Icon extraction & privacy**: Offline `render_vector_icon_from_apk()` handles pure-vector APKs (including private >100 MB APKs) with zero network calls; external IzzyOnDroid/F-Droid fallbacks are strictly disabled when `INCLUDE_MANUAL=1`.
- **Neo Store / Droid-ify**: Keep `fdroidrepos://` free of `user:pass@`, strip leading slashes on `relPath`, forward `ETag`/`Last-Modified`/`Content-Length` + `304`, and set `Cache-Control: no-store, no-cache, must-revalidate` on index files.
- **PRG pattern**: Keep `POST /sync`, `POST /upgrade`, `POST /delete-apk`, and `POST /migrate-dual` returning `302` to `/?msg=...`.
