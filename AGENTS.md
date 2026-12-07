# AGENTS.md — fdroid-edge

This guide equips any AI coding agent or maintainer to understand, modify, and safely operate **fdroid-edge** without re-introducing resolved bugs.

## 1. Project Overview

**fdroid-edge** is a zero-server, zero-R2, free-tier private F-Droid repository gateway built on **Cloudflare Workers + KV** and **GitHub Actions**.

- **Public template repo (`fdroid-edge`)**: Generic Worker code and templates deployed via Cloudflare's Deploy Button (`wrangler.toml` auto-provisions `STATE_KV`).
- **Dual-repo backend** (auto-created on `/setup`, or upgraded via `POST /migrate-dual`):
  1. **Public open-source repo (`fdroid-edge-public`, `private: false`)**: Holds `apps.yaml` for public GitHub apps; runs 6-hour scheduled Actions for **unlimited free minutes**. Its `keystore.p12` is stored **AES-256-CBC encrypted** (`keystore.p12.enc`) in `keystore-vault` and unlocked via GitHub Actions Secret `KEYSTORE_PASSPHRASE` (provisioned automatically using `tweetnacl` + `blakejs` sealed-box encryption).
  2. **Private APK repo (`fdroid-edge-private`, `private: true`)**: Holds standalone private APKs (in `manual-apks` Release, uploaded/deleted directly from the Worker web UI!) and optional private repo list. Runs **event-driven only** (no cron schedule) to minimize private Actions minutes.

### Core Invariant: One-Way Idempotent Pipeline

**Always treat `fdroid-edge` (`neo-repo`) as the single source of truth.**

1. Edit `fdroid-edge` (`src/templates.js`, `src/index.js`, `src/ui.js`, `src/github.js`).
2. `git push` → Cloudflare Workers Builds redeploys automatically.
3. In the Worker web panel (`/`), click **「更新构建脚本」** (`POST /upgrade`) to idempotently push updated `scripts/build.py` and `.github/workflows/build.yml` to both `publicRepo` and `privateRepo` without touching `apps.yaml`, `fdroid/config.yml`, `manual-apks`, or `keystore-vault`.

---

## 2. Repository Structure

| Path | Responsibility |
| :--- | :--- |
| `wrangler.toml` | Worker config, `[build]` hook (`node scripts/gen-setup-token.mjs`), and `STATE_KV` binding (omit `id` for Wrangler v4 auto-provisioning). |
| `package.json` | ESM module config; runtime deps: `uqr` (local SVG QR), `tweetnacl` + `blakejs` (GitHub Actions Secret sealed-box encryption). |
| `scripts/gen-setup-token.mjs` | Generates random 24-char `SETUP_TOKEN` at deploy time, writes gitignored `src/setup-token.generated.js`, and logs it to Cloudflare build logs. |
| `src/index.js` | Worker entrypoint: `/setup-auth` & `/setup`, root `/` password + HMAC cookie dashboard, streaming `POST /upload-apk` & `POST /delete-apk`, `/migrate-dual`, `/sync`, `/upgrade`, `/download/{public,private}/*`, and `/s/<32-hex>/fdroid/repo/*`. |
| `src/github.js` | GitHub REST API wrapper: repo creation, sealed-box `setRepoSecret`, `putRepoFile`, `getOrCreateManualRelease`, streaming `uploadReleaseAsset`, `deleteReleaseAsset`, raw branch file fetch, and pre-signed `302` asset redirect. |
| `src/templates.js` | Injected repo files: `getPublicAppsYaml`, `getPrivateAppsYaml`, `getFdroidConfigYaml`, `getBuildPyScript` (with 4-tier `backfill_missing_icons`), and `getBuildWorkflowYaml({ isPublic })`. |
| `src/ui.js` | Pure HTML/CSS + minimal upload fetch script (zero external scripts/fonts/QR APIs): dual-repo QR subscription cards, direct APK upload box, unified app list with download/delete, and legacy single-repo upgrade banner. |

---

## 3. Auth, Upload & Security Model

1. **Setup Gate**: `/setup` requires `SETUP_TOKEN` from Cloudflare deploy logs; permanently returns `404` once `config` is saved to `STATE_KV`.
2. **Web Dashboard (`/`, `/upload-apk`, `/delete-apk`, `/sync`, `/upgrade`, `/migrate-dual`, `/download/*`)**: Protected by 24-char `config.authPass` + 7-day `HttpOnly; Secure; SameSite=Strict` HMAC-SHA256 cookie.
3. **Streaming APK Upload**: `POST /upload-apk?name=foo.apk` streams raw `request.body` directly to `uploads.github.com` (no multipart RAM buffering; up to 100 MB on Cloudflare Free plan) and triggers `build.yml` on `privateRepo`.
4. **F-Droid Endpoints**: Both `publicPrefix` and `privatePrefix` use 32-char high-entropy path tokens (`timingSafeEqual`, no Basic Auth) for zero-config Neo Store / Droid-ify QR import. `redirects.json`, `fingerprint.txt`, and `..` are blocked (`404`).

---

## 4. Hard-Won Pitfalls (Do Not Regress)

- **Never put plaintext `keystore.p12` in a public repo**: `fdroid-edge-public` MUST encrypt `keystore.p12` as `keystore.p12.enc` using `secrets.KEYSTORE_PASSPHRASE`.
- **Never add placeholder `id = "0000..."`** under `[[kv_namespaces]]` in `wrangler.toml`.
- **GitHub Actions `hashFiles()`**: Use workspace-relative `.need_publish`, never `/tmp/need_publish`.
- **`fdroidserver` on Ubuntu**: Never pass `--no-install-recommends`; always `chmod 600 fdroid/config.yml`; always create `fdroid/metadata`.
- **Cache desync**: Keep `FORCE_PUBLISH=1` when `origin/fdroid-index` is missing or on `workflow_dispatch`.
- **Vector-only APKs (e.g., Shizuku)**: Keep 4-tier `backfill_missing_icons()` (APK bitmap → GitHub Fastlane/PlayStore paths → IzzyOnDroid/F-Droid by package name → GitHub owner avatar; never leak standalone private APK package names to external services).
- **Neo Store / Droid-ify**: Keep `fdroidrepos://` free of `user:pass@`, strip leading slashes on `relPath`, forward `ETag`/`Last-Modified`/`Content-Length` + `304`, and set `Cache-Control: no-store, no-cache, must-revalidate` on index files.
- **PRG pattern**: Keep `POST /sync`, `POST /upgrade`, `POST /delete-apk`, and `POST /migrate-dual` returning `302` to `/?msg=...`.
