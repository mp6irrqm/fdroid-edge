import { renderSVG } from "uqr";

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatSize(bytes = 0) {
  if (!bytes || bytes <= 0) return "-";
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${(bytes / 1024).toFixed(0)} KB`;
}

const BASE_CSS = `
:root { color-scheme: light dark; --bg:#f6f8fa; --card:#ffffff; --fg:#1f2328; --muted:#59636e; --border:#d0d7de; --accent:#0969da; --ok:#1a7f37; --err:#cf222e; }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1117; --card:#161b22; --fg:#e6edf3; --muted:#8b949e; --border:#30363d; --accent:#4493f8; --ok:#3fb950; --err:#f85149; } }
* { box-sizing: border-box; }
body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--fg); line-height:1.6; padding:24px 16px; }
.wrap { max-width:740px; margin:0 auto; }
.wrap.narrow { max-width:400px; margin-top:10vh; }
.card { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:24px; margin-bottom:16px; }
h1 { margin:0 0 8px; font-size:22px; }
h2 { margin:0 0 12px; font-size:17px; }
p { margin:0 0 14px; color:var(--muted); font-size:14px; }
label { display:block; font-size:14px; font-weight:600; margin:14px 0 6px; }
input { width:100%; padding:10px 12px; border:1px solid var(--border); border-radius:8px; background:var(--bg); color:var(--fg); font-size:14px; }
button, .btn { display:inline-block; padding:9px 15px; border:none; border-radius:8px; background:var(--accent); color:#fff; font-size:13px; font-weight:600; cursor:pointer; text-decoration:none; }
button.secondary, .btn.secondary { background:transparent; color:var(--fg); border:1px solid var(--border); }
.row { display:flex; gap:8px; align-items:center; margin-bottom:10px; }
.row input { flex:1; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; }
.badge { display:inline-block; padding:2px 10px; border-radius:999px; font-size:12px; font-weight:600; }
.badge.ok { background:color-mix(in srgb, var(--ok) 15%, transparent); color:var(--ok); }
.badge.wait { background:color-mix(in srgb, var(--accent) 15%, transparent); color:var(--accent); }
.badge.tag { background:color-mix(in srgb, var(--muted) 15%, transparent); color:var(--muted); font-weight:500; }
.err { padding:12px; border-radius:8px; background:color-mix(in srgb, var(--err) 12%, transparent); color:var(--err); margin-bottom:14px; font-size:14px; }
.links { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }
.topbar { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:8px; }
.sub-grid { display:flex; gap:20px; align-items:flex-start; flex-wrap:wrap; margin-top:12px; }
.sub-fields { flex:1; min-width:260px; }
.qr-box { width:188px; flex-shrink:0; text-align:center; }
.qr-frame { background:#ffffff; padding:10px; border-radius:10px; border:1px solid var(--border); line-height:0; }
.qr-frame svg { width:100%; height:auto; display:block; }
.qr-tip { font-size:12px; color:var(--muted); margin-top:6px; }
.app-list { display:flex; flex-direction:column; gap:10px; }
.app-item { display:flex; justify-content:space-between; align-items:center; gap:12px; padding:12px 14px; border:1px solid var(--border); border-radius:10px; background:var(--bg); }
.app-info { min-width:0; }
.app-name { font-weight:600; font-size:15px; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.app-meta { font-size:12px; color:var(--muted); font-family:ui-monospace,SFMono-Regular,Menlo,monospace; margin-top:2px; word-break:break-all; }
`;

export function renderLoginPage(errorMsg = "") {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign In</title><style>${BASE_CSS}</style></head>
<body>
<div class="wrap narrow">
  <div class="card">
    <h1>访问验证</h1>
    <p>请输入访问密码以查看应用列表与订阅信息。</p>
    ${errorMsg ? `<div class="err">${escapeHtml(errorMsg)}</div>` : ""}
    <form method="POST" action="/">
      <label for="password">访问密码</label>
      <input id="password" name="password" type="password" required autofocus autocomplete="current-password" placeholder="输入 Basic Auth 密码">
      <div style="margin-top:16px">
        <button type="submit" style="width:100%">进入</button>
      </div>
    </form>
  </div>
</div>
</body>
</html>`;
}

export function renderSetupPage(origin, errorMsg = "") {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>初始化私有 F-Droid 仓库</title><style>${BASE_CSS}</style></head>
<body>
<div class="wrap">
  <div class="card">
    <h1>初始化你的私有 F-Droid 订阅源</h1>
    <p>填写一枚具备 repo 与 workflow 权限的 GitHub Token 后，本 Worker 将自动在你的账号下新建私有应用仓库、生成随机访问路径与鉴权密码，并在完成后永久关闭此页面。</p>
    ${errorMsg ? `<div class="err">${escapeHtml(errorMsg)}</div>` : ""}
    <form method="POST" action="/setup">
      <label for="token">GitHub Personal Access Token</label>
      <input id="token" name="token" type="password" required placeholder="输入你的 GitHub Token" autocomplete="off">

      <label for="repoName">新建的私有仓库名称</label>
      <input id="repoName" name="repoName" type="text" value="fdroid-edge-store" required pattern="[A-Za-z0-9._-]+">

      <label for="repoTitle">商店显示名称</label>
      <input id="repoTitle" name="repoTitle" type="text" value="My Private Apps" required>

      <label for="baseUrl">对外访问域名（默认当前 Worker 地址）</label>
      <input id="baseUrl" name="baseUrl" type="url" value="${escapeHtml(origin)}" required>

      <div style="margin-top:20px">
        <button type="submit">一键创建私有仓库并初始化</button>
      </div>
    </form>
  </div>
</div>
</body>
</html>`;
}

export function renderInitDonePage(config) {
  const repoUrl = `${config.baseUrl}${config.secretPrefix}/fdroid/repo`;
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>初始化完成</title><style>${BASE_CSS}</style></head>
<body>
<div class="wrap">
  <div class="card">
    <span class="badge ok">初始化成功 · /setup 已永久锁定</span>
    <h1 style="margin-top:10px">私有仓库已自动创建并开始首次构建</h1>
    <p>请保存下方自动生成的访问密码。日后直接访问根地址 <code>${escapeHtml(config.baseUrl)}</code> 输入此密码即可查看应用列表与订阅二维码。</p>

    <label>订阅仓库地址</label>
    <div class="row"><input readonly value="${escapeHtml(repoUrl)}"></div>

    <label>Basic Auth 用户名</label>
    <div class="row"><input readonly value="${escapeHtml(config.authUser)}"></div>

    <label>访问密码（用于网页登录与 Neo Store 鉴权）</label>
    <div class="row"><input readonly value="${escapeHtml(config.authPass)}"></div>

    <div class="links">
      <a class="btn" href="/">进入应用列表与订阅面板</a>
      <a class="btn secondary" href="https://github.com/${escapeHtml(config.owner)}/${escapeHtml(config.repo)}/actions" target="_blank" rel="noopener">查看首次构建进度</a>
    </div>
  </div>
</div>
</body>
</html>`;
}

export function renderPanelPage(config, fingerprint, apps = [], syncMessage = "", useRootRoutes = true) {
  const repoUrl = `${config.baseUrl}${config.secretPrefix}/fdroid/repo`;
  const fullSubscribeUrl = fingerprint ? `${repoUrl}?fingerprint=${fingerprint}` : repoUrl;
  const hostAndPath = repoUrl.replace(/^https?:\/\//, "");
  const deepLink = fingerprint
    ? `fdroidrepos://${encodeURIComponent(config.authUser)}:${encodeURIComponent(config.authPass)}@${hostAndPath}?fingerprint=${fingerprint}`
    : "";
  const qrSvg = deepLink ? renderSVG(deepLink, { ecc: "M", border: 2 }) : "";

  const ghBase = `https://github.com/${config.owner}/${config.repo}`;
  const syncAction = useRootRoutes ? "/sync" : `${config.secretPrefix}/panel/sync`;
  const dlPrefix = useRootRoutes ? "/download/" : `${config.secretPrefix}/fdroid/repo/`;

  const appsHtml =
    apps.length > 0
      ? `<div class="app-list">${apps
          .map(
            (app) => `
          <div class="app-item">
            <div class="app-info">
              <div class="app-name">
                <span>${escapeHtml(app.name)}</span>
                <span class="badge tag">${escapeHtml(app.versionName)}</span>
                <span class="badge tag">${app.isManual ? "散装私有" : "GitHub"}</span>
              </div>
              <div class="app-meta">${escapeHtml(app.packageName)} · ${formatSize(app.size)}</div>
            </div>
            <a class="btn secondary" href="${escapeHtml(dlPrefix + encodeURIComponent(app.fileName))}">下载 APK</a>
          </div>`
          )
          .join("")}</div>`
      : `<p style="margin-bottom:0">${
          fingerprint ? "当前列表为空，请编辑 apps.yaml 或上传散装 APK。" : "正在等待首次 GitHub Actions 构建索引..."
        }</p>`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  ${!fingerprint ? '<meta http-equiv="refresh" content="15">' : ""}
  <title>${escapeHtml(config.repoTitle)} - 应用商店面板</title>
  <style>${BASE_CSS}</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <div class="topbar">
      <div>
        ${
          fingerprint
            ? '<span class="badge ok">仓库索引已就绪</span>'
            : '<span class="badge wait">首次构建进行中（每 15 秒自动刷新）</span>'
        }
      </div>
      ${
        useRootRoutes
          ? '<form method="POST" action="/logout" style="margin:0"><button type="submit" class="secondary">退出登录</button></form>'
          : ""
      }
    </div>
    <h1>${escapeHtml(config.repoTitle)}</h1>
    <p>电脑端打开可直接用手机 <strong>Neo Store / Droid-ify</strong> 扫码导入；手机浏览器打开可直接点击下方按钮一键拉起。</p>
    ${syncMessage ? `<div class="badge ok" style="margin-bottom:12px">${escapeHtml(syncMessage)}</div>` : ""}

    <div class="sub-grid">
      <div class="sub-fields">
        <label style="margin-top:0">完整订阅链接（含指纹）</label>
        <div class="row"><input readonly value="${escapeHtml(fullSubscribeUrl)}"></div>

        <label>Basic Auth 用户名 / 密码</label>
        <div class="row">
          <input readonly value="${escapeHtml(config.authUser)}">
          <input readonly value="${escapeHtml(config.authPass)}">
        </div>

        <div class="links">
          ${
            deepLink
              ? `<a class="btn" href="${escapeHtml(deepLink)}">一键导入 Neo Store</a>`
              : ""
          }
          <a class="btn secondary" href="${escapeHtml(ghBase)}/edit/main/apps.yaml" target="_blank" rel="noopener">编辑应用清单</a>
          <a class="btn secondary" href="${escapeHtml(ghBase)}/releases/tag/manual-apks" target="_blank" rel="noopener">上传散装 APK</a>
          <a class="btn secondary" href="${escapeHtml(ghBase)}/actions" target="_blank" rel="noopener">构建日志</a>
          <form method="POST" action="${escapeHtml(syncAction)}" style="display:inline;margin:0">
            <button type="submit" class="secondary">立即触发同步</button>
          </form>
        </div>
      </div>

      ${
        qrSvg
          ? `<div class="qr-box">
               <div class="qr-frame">${qrSvg}</div>
               <div class="qr-tip">Neo Store / Droid-ify 扫码订阅</div>
             </div>`
          : ""
      }
    </div>
  </div>

  <div class="card">
    <h2>已收录应用（${apps.length}）</h2>
    ${appsHtml}
  </div>
</div>
</body>
</html>`;
}
