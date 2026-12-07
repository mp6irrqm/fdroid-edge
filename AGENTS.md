# AGENTS.md — fdroid-edge

This guide equips any AI coding agent or maintainer to understand, modify, and safely operate **fdroid-edge** without re-introducing resolved bugs.

## 1. Project Overview

**fdroid-edge** is a zero-server, zero-R2, free-tier private F-Droid repository gateway built on **Cloudflare Workers + KV** and **GitHub Actions**.

- **Public template repo (`fdroid-edge`)**: Contains only generic Worker code and templates. Users deploy it via Cloudflare's Deploy Button (`wrangler.toml` auto-provisions `STATE_KV`).
- **Auto-created private data repo (`fdroid-edge-store`)**: Created automatically by the Worker during one-time `/setup`. Stores the user's app list, standalone private APKs, persistent signing key, and generated F-Droid index.

### Core Invariant: One-Way Idempotent Pipeline

**Always treat `fdroid-edge` (`neo-repo`) as the single source of truth.**

1. Make all fixes and features in `fdroid-edge` (including changes to `src/templates.js`).
2. Push to GitHub → Cloudflare Workers Builds automatically redeploys the Worker.
3. In the Worker web panel (`/`), click **「更新构建脚本」** (`POST /upgrade`) to idempotently push updated `scripts/build.py` and `.github/workflows/build.yml` into the user's existing `fdroid-edge-store` without touching `apps.yaml`, `fdroid/config.yml`, `manual-apks`, or `keystore-vault`.

Never instruct users to hand-edit generated files inside `fdroid-edge-store`.

---

## 2. Repository Structure

| Path | Responsibility |
| :--- | :--- |
| `wrangler.toml` | Worker config, `[build]` hook for setup token generation, and `STATE_KV` binding (omit `id` for Wrangler v4 auto-provisioning). |
| `package.json` | ESM module config; runtime dependency `uqr` (zero-dep local SVG QR generator) and dev dependency `wrangler`. |
| `scripts/gen-setup-token.mjs` | Executed by Wrangler before deploy; generates a 24-char `SETUP_TOKEN`, writes gitignored `src/setup-token.generated.js`, and prints it to Cloudflare deploy logs. |
| `src/index.js` | Worker entrypoint: `/setup-auth` & `/setup` gate, root `/` password login + HMAC cookie dashboard, `/download/*` APK redirect, `/sync` & `/upgrade` PRG actions, and `/s/<token>/fdroid/repo/*` F-Droid endpoint. |
| `src/github.js` | GitHub REST API wrapper (user check, private repo creation, UTF-8 safe `putRepoFile`, `manual-apks` Release creation, workflow dispatch, raw branch file fetch, pre-signed `302` asset redirect). |
| `src/templates.js` | Source strings injected into `fdroid-edge-store`: `apps.yaml`, `fdroid/config.yml`, `scripts/build.py` (with `backfill_missing_icons`), and `.github/workflows/build.yml`. |
| `src/ui.js` | Pure HTML/CSS renderer (zero external JS/fonts/APIs): setup gate, setup wizard with pre-filled GitHub PAT URLs, init summary, login page, and dashboard with live `index-v2.json` app list + local SVG QR code. |

---

## 3. Private Data Repo (`fdroid-edge-store`) Layout

- **`main` branch**: `apps.yaml`, `fdroid/config.yml`, `scripts/build.py`, `.github/workflows/build.yml`.
- **`manual-apks` Release**: Standalone private/modded APKs (up to 2 GiB each, never committed to Git history).
- **`keystore-vault` orphan branch**: Persistent `keystore.p12` (4096-bit RSA) and `keystore.pass`. **Never overwrite or delete this branch**, or existing mobile subscriptions will break due to fingerprint mismatch.
- **`fdroid-index` orphan branch**: Lightweight F-Droid index (`index-v2.json`, `entry.jar`, `index-v1.jar`, icons), `redirects.json` (`apkName -> GitHub Asset API URL`), and `fingerprint.txt`. **Contains zero `.apk` files.**

---

## 4. Auth & Security Model

1. **Pre-initialization (`/`, `/setup-auth`, `/setup`)**:
   - Guarded by build-time `SETUP_TOKEN` (visible only in Cloudflare deploy logs) via `timingSafeEqual` + 30-min `HttpOnly; Secure; SameSite=Strict` cookie (`fdroid_edge_setup`).
   - Permanently returns `404` once `config` is written to `STATE_KV`.
2. **Web dashboard (`/`, `/sync`, `/upgrade`, `/download/*`, `/logout`)**:
   - Protected by 24-char auto-generated `config.authPass` + 7-day HMAC-SHA256 `HttpOnly; Secure; SameSite=Strict` cookie (`fdroid_edge_sess`).
   - Unauthenticated visitors to `/` see only a neutral password form; all unknown paths return `404`.
3. **F-Droid subscription endpoint (`/s/<32-char-hex>/fdroid/repo/*`)**:
   - Authenticated by high-entropy path token (`timingSafeEqual`, 128-bit for new installs, backward-compatible with earlier 16-char tokens). **No HTTP Basic Auth** on this route so Neo Store / Droid-ify QR & `fdroidrepos://` import works with zero manual credential entry.
   - `redirects.json`, `fingerprint.txt`, and `..` paths are explicitly blocked (`404`) from external access.
   - `.apk` requests are resolved server-side to short-lived GitHub pre-signed URLs (`objects.githubusercontent.com`) and returned as `302 Found`.

---

## 5. Hard-Won Pitfalls (Do Not Regress)

- **`wrangler.toml` KV binding**: Never add a placeholder `id = "0000..."` under `[[kv_namespaces]]`. Omitting `id` is required for Wrangler v4 automatic provisioning (`code: 10041` otherwise).
- **GitHub Actions `hashFiles()`**: Only accepts paths relative to `$GITHUB_WORKSPACE` (use `.need_publish`, never `/tmp/need_publish`).
- **`fdroidserver` dependencies & permissions**:
  - Do **not** pass `--no-install-recommends` to `apt-get install fdroidserver` on Ubuntu (breaks `apksigner` / `Pillow` dependencies).
  - Always run `chmod 600 fdroid/config.yml` before `fdroid update` (`fdroidserver` rejects `0644`).
  - Ensure `fdroid/metadata` exists before running `fdroid update --create-metadata`.
- **Cache vs. remote branch desync**: Keep `FORCE_PUBLISH=1` when `origin/fdroid-index` does not exist or on `workflow_dispatch`; otherwise restored Actions cache causes `build.py` to skip publishing.
- **Missing icons on modern APKs**: Modern Android APKs use Adaptive XML icons that `fdroid update` often skips. Keep `backfill_missing_icons()` in `scripts/build.py` (extracts largest `ic_launcher*.png/webp` from APK zip via Pillow, falls back to upstream Fastlane `icon.png`, then re-runs `fdroid update`).
- **Neo Store / Droid-ify compatibility**:
  - Do **not** embed `user:pass@` in `fdroidrepos://` URIs.
  - Strip leading slashes on `relPath` (`//entry.jar` edge case) and forward `ETag`, `Last-Modified`, `Content-Length` + `304 Not Modified`.
  - Keep `Cache-Control: no-store, no-cache, must-revalidate` on `.json`, `.jar`, `.xml` index files.
- **PRG pattern**: Keep `POST /sync` and `POST /upgrade` returning `302` to `/?msg=...` so browser reloads and 15s auto-refresh never hit `GET /upgrade` (`404`).
- **Zero third-party leaks**: Never use external QR code APIs or external CDN scripts; keep QR generation local via `uqr`.

---

## 6. Operations & Maintenance

- **Deploy changes**: Commit and `git push` to `main` (preserve the repo's GitHub noreply email in git config). Never commit `src/setup-token.generated.js`.
- **Propagate template updates to an existing store**: Open Worker `/` → log in → click **「更新构建脚本」**.
- **Reset initialization**: Delete the `config` key in Cloudflare Dashboard → Storage & Databases → KV → `STATE_KV`, then redeploy to get a fresh `SETUP_TOKEN` in deploy logs.
- **Rotate GitHub Token (optional downscoping)**: Click **「生成最小权限 Token」** in the web panel (pre-filled with `contents=read&actions=write`), select `fdroid-edge-store`, and replace `githubToken` inside `STATE_KV -> config`.
