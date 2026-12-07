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

function buildClassicTokenUrl() {
  const u = new URL("https://github.com/settings/tokens/new");
  u.searchParams.set("description", "fdroid-edge");
  u.searchParams.set("scopes", "repo,workflow");
  return u.toString();
}

function buildFineGrainedTokenUrl(owner, repo) {
  const u = new URL("https://github.com/settings/personal-access-tokens/new");
  u.searchParams.set("name", "fdroid-edge-runtime");
  u.searchParams.set("description", `Minimal runtime token for ${owner}/${repo}`);
  u.searchParams.set("expires_in", "365");
  u.searchParams.set("contents", "read");
  u.searchParams.set("actions", "write");
  return u.toString();
}

const BASE_CSS = `
:root { color-scheme: light dark; --bg:#f6f8fa; --card:#ffffff; --fg:#1f2328; --muted:#59636e; --border:#d0d7de; --accent:#0969da; --ok:#1a7f37; --err:#cf222e; }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1117; --card:#161b22; --fg:#e6edf3; --muted:#8b949e; --border:#30363d; --accent:#4493f8; --ok:#3fb950; --err:#f85149; } }
* { box-sizing: border-box; }
body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--fg); line-height:1.6; padding:24px 16px; }
.wrap { max-width:820px; margin:0 auto; }
.wrap.narrow { max-width:420px; margin-top:10vh; }
.card { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:22px; margin-bottom:16px; }
h1 { margin:0 0 8px; font-size:22px; }
h2 { margin:0 0 12px; font-size:17px; }
h3 { margin:0 0 8px; font-size:15px; }
p { margin:0 0 12px; color:var(--muted); font-size:14px; }
label { display:block; font-size:13px; font-weight:600; margin:12px 0 6px; }
input { width:100%; padding:10px 12px; border:1px solid var(--border); border-radius:8px; background:var(--bg); color:var(--fg); font-size:14px; }
button, .btn { display:inline-block; padding:8px 14px; border:none; border-radius:8px; background:var(--accent); color:#fff; font-size:13px; font-weight:600; cursor:pointer; text-decoration:none; }
button.secondary, .btn.secondary { background:transparent; color:var(--fg); border:1px solid var(--border); }
button.danger, .btn.danger { background:transparent; color:var(--err); border:1px solid color-mix(in srgb, var(--err) 40%, transparent); }
.row { display:flex; gap:8px; align-items:center; margin-bottom:10px; }
.row input { flex:1; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; }
.badge { display:inline-block; padding:2px 10px; border-radius:999px; font-size:12px; font-weight:600; }
.badge.ok { background:color-mix(in srgb, var(--ok) 15%, transparent); color:var(--ok); }
.badge.wait { background:color-mix(in srgb, var(--accent) 15%, transparent); color:var(--accent); }
.badge.tag { background:color-mix(in srgb, var(--muted) 15%, transparent); color:var(--muted); font-weight:500; }
.err { padding:12px; border-radius:8px; background:color-mix(in srgb, var(--err) 12%, transparent); color:var(--err); margin-bottom:14px; font-size:14px; }
.banner { padding:14px 16px; border-radius:10px; background:color-mix(in srgb, var(--accent) 10%, transparent); border:1px solid color-mix(in srgb, var(--accent) 30%, transparent); margin-bottom:16px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; }
.links { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
.topbar { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:8px; }
.dual-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:14px; margin-top:12px; }
.sub-box { border:1px solid var(--border); border-radius:10px; padding:16px; background:var(--bg); display:flex; flex-direction:column; gap:10px; }
.sub-top { display:flex; gap:14px; align-items:flex-start; }
.sub-meta { flex:1; min-width:0; }
.qr-box { width:136px; flex-shrink:0; text-align:center; }
.qr-frame { background:#ffffff; padding:8px; border-radius:8px; border:1px solid var(--border); line-height:0; }
.qr-frame svg { width:100%; height:auto; display:block; }
.qr-tip { font-size:11px; color:var(--muted); margin-top:4px; }
.upload-bar { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.upload-bar input[type="file"] { flex:1; min-width:220px; padding:8px; }
.app-list { display:flex; flex-direction:column; gap:10px; }
.app-item { display:flex; justify-content:space-between; align-items:center; gap:12px; padding:12px 14px; border:1px solid var(--border); border-radius:10px; background:var(--bg); flex-wrap:wrap; }
.app-info { min-width:0; flex:1; }
.app-name { font-weight:600; font-size:15px; display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.app-meta { font-size:12px; color:var(--muted); font-family:ui-monospace,SFMono-Regular,Menlo,monospace; margin-top:2px; word-break:break-all; }
.app-actions { display:flex; gap:6px; align-items:center; }
.hint { font-size:12px; color:var(--muted); margin-top:6px; }
`;

export function renderSetupGatePage(errorMsg = "") {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Setup Verification</title><style>${BASE_CSS}</style></head>
<body>
<div class="wrap narrow">
  <div class="card">
    <h1>初始化口令验证</h1>
    <p>请输入 Cloudflare 部署日志中打印的 <strong>Setup Token</strong> 以进入首次初始化页面。</p>
    ${errorMsg ? `<div class="err">${escapeHtml(errorMsg)}</div>` : ""}
    <form method="POST" action="/setup-auth">
      <label for="setupToken">Setup Token（见部署日志）</label>
      <input id="setupToken" name="setupToken" type="password" required autofocus autocomplete="off" placeholder="粘贴部署日志中的 24 位初始化口令">
      <div style="margin-top:16px">
        <button type="submit" style="width:100%">验证并继续</button>
      </div>
    </form>
  </div>
</div>
</body>
</html>`;
}

export function renderLoginPage(errorMsg = "") {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign In</title><style>${BASE_CSS}</style></head>
<body>
<div class="wrap narrow">
  <div class="card">
    <h1>访问验证</h1>
    <p>请输入管理密码以查看应用列表、上传私有 APK 与获取订阅链接。</p>
    ${errorMsg ? `<div class="err">${escapeHtml(errorMsg)}</div>` : ""}
    <form method="POST" action="/">
      <label for="password">访问密码</label>
      <input id="password" name="password" type="password" required autofocus autocomplete="current-password" placeholder="输入初始化时生成的访问密码">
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
  const tokenUrl = buildClassicTokenUrl();
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>初始化 fdroid-edge 双仓架构</title><style>${BASE_CSS}</style></head>
<body>
<div class="wrap">
  <div class="card">
    <h1>初始化你的私有 F-Droid 双仓订阅源</h1>
    <p>点击下方按钮在 GitHub 生成授权 Token，提交后本 Worker 将自动新建 <strong>1 个公开开源订阅库</strong>（免费无限跑定时更新）与 <strong>1 个私有 APK 库</strong>（专存你在网页直接上传的私有包），并永久关闭此页面。</p>
    ${errorMsg ? `<div class="err">${escapeHtml(errorMsg)}</div>` : ""}

    <div style="margin-bottom:14px">
      <a class="btn secondary" href="${escapeHtml(tokenUrl)}" target="_blank" rel="noopener">① 前往 GitHub 一键生成授权 Token（已预选 repo + workflow）→</a>
    </div>

    <form method="POST" action="/setup">
      <label for="token">② 粘贴刚才生成的 GitHub Token</label>
      <input id="token" name="token" type="password" required placeholder="粘贴你的 GitHub Token" autocomplete="off">

      <label for="publicRepo">公开开源订阅仓库名称（Public，自动定时巡检）</label>
      <input id="publicRepo" name="publicRepo" type="text" value="fdroid-edge-public" required pattern="[A-Za-z0-9._-]+">

      <label for="privateRepo">私有 APK 仓库名称（Private，网页直传私有包）</label>
      <input id="privateRepo" name="privateRepo" type="text" value="fdroid-edge-private" required pattern="[A-Za-z0-9._-]+">

      <label for="repoTitle">商店显示名称</label>
      <input id="repoTitle" name="repoTitle" type="text" value="My Private Apps" required>

      <label for="baseUrl">对外访问域名（默认当前 Worker 地址）</label>
      <input id="baseUrl" name="baseUrl" type="url" value="${escapeHtml(origin)}" required>

      <div style="margin-top:20px">
        <button type="submit">③ 一键创建双仓库并初始化</button>
      </div>
    </form>
  </div>
</div>
</body>
</html>`;
}

export function renderInitDonePage(config) {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>初始化完成</title><style>${BASE_CSS}</style></head>
<body>
<div class="wrap">
  <div class="card">
    <span class="badge ok">初始化成功 · /setup 已永久锁定</span>
    <h1 style="margin-top:10px">公开库与私有库已创建并开始首次构建</h1>
    <p>请保存下方自动生成的网页管理密码。日后直接访问 <code>${escapeHtml(config.baseUrl)}</code> 输入此密码即可上传 APK、查看应用列表与扫码订阅。</p>

    <label>网页管理密码</label>
    <div class="row"><input readonly value="${escapeHtml(config.authPass)}"></div>

    <div class="links">
      <a class="btn" href="/">进入应用管理面板</a>
      <a class="btn secondary" href="https://github.com/${escapeHtml(config.owner)}/${escapeHtml(config.publicRepo)}/actions" target="_blank" rel="noopener">查看公开库构建</a>
      <a class="btn secondary" href="https://github.com/${escapeHtml(config.owner)}/${escapeHtml(config.privateRepo)}/actions" target="_blank" rel="noopener">查看私有库构建</a>
    </div>
  </div>
</div>
</body>
</html>`;
}

function renderSubCard(title, badgeText, repoUrl, fingerprint, ghEditUrl, ghActionsUrl) {
  const fullUrl = fingerprint ? `${repoUrl}?fingerprint=${fingerprint}` : repoUrl;
  const deepLink = fingerprint
    ? `fdroidrepos://${repoUrl.replace(/^https?:\/\//, "")}?fingerprint=${fingerprint}`
    : "";
  const qrSvg = deepLink ? renderSVG(deepLink, { ecc: "M", border: 2 }) : "";

  return `
  <div class="sub-box">
    <div class="sub-top">
      <div class="sub-meta">
        <h3>${escapeHtml(title)} <span class="badge ${fingerprint ? "ok" : "wait"}">${escapeHtml(badgeText)}</span></h3>
        <div class="row" style="margin-top:8px"><input readonly value="${escapeHtml(fullUrl)}"></div>
        <div class="links">
          ${deepLink ? `<a class="btn" href="${escapeHtml(deepLink)}">一键导入 Neo Store</a>` : ""}
          ${ghEditUrl ? `<a class="btn secondary" href="${escapeHtml(ghEditUrl)}" target="_blank" rel="noopener">编辑清单</a>` : ""}
          <a class="btn secondary" href="${escapeHtml(ghActionsUrl)}" target="_blank" rel="noopener">构建日志</a>
        </div>
      </div>
      ${
        qrSvg
          ? `<div class="qr-box"><div class="qr-frame">${qrSvg}</div><div class="qr-tip">扫码即用</div></div>`
          : ""
      }
    </div>
  </div>`;
}

export function renderPanelPage(config, state, syncMessage = "") {
  const isDual = config.mode === "dual";
  const privateRepo = isDual ? config.privateRepo : config.repo;
  const fineGrainedUrl = buildFineGrainedTokenUrl(config.owner, privateRepo);

  const subCards = isDual
    ? renderSubCard(
        "公开开源源",
        state.publicFp ? "已就绪" : "构建中",
        `${config.baseUrl}${config.publicPrefix}/fdroid/repo`,
        state.publicFp,
        `https://github.com/${config.owner}/${config.publicRepo}/edit/main/apps.yaml`,
        `https://github.com/${config.owner}/${config.publicRepo}/actions`
      ) +
      renderSubCard(
        "私有 APK 源",
        state.privateFp ? "已就绪" : "构建中",
        `${config.baseUrl}${config.privatePrefix}/fdroid/repo`,
        state.privateFp,
        null,
        `https://github.com/${config.owner}/${config.privateRepo}/actions`
      )
    : renderSubCard(
        "私有订阅源（单仓）",
        state.privateFp ? "已就绪" : "构建中",
        `${config.baseUrl}${config.secretPrefix}/fdroid/repo`,
        state.privateFp,
        `https://github.com/${config.owner}/${config.repo}/edit/main/apps.yaml`,
        `https://github.com/${config.owner}/${config.repo}/actions`
      );

  const waiting = isDual ? !state.publicFp && !state.privateFp : !state.privateFp;
  const apps = state.apps || [];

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
                <span class="badge tag">${app.source === "public" ? "公开开源" : "私有 APK"}</span>
              </div>
              <div class="app-meta">${escapeHtml(app.packageName)} · ${formatSize(app.size)}</div>
            </div>
            <div class="app-actions">
              <a class="btn secondary" href="/download/${escapeHtml(app.source)}/${escapeHtml(encodeURIComponent(app.fileName))}">下载</a>
              ${
                app.assetId
                  ? `<form method="POST" action="/delete-apk" style="margin:0" onsubmit="return confirm('确定从私有源删除此 APK 吗？')">
                       <input type="hidden" name="assetId" value="${escapeHtml(app.assetId)}">
                       <button type="submit" class="danger">删除</button>
                     </form>`
                  : ""
              }
            </div>
          </div>`
          )
          .join("")}</div>`
      : `<p style="margin-bottom:0">${
          waiting ? "正在等待首次构建完成..." : "当前列表为空，可编辑公开清单或直接在上方上传私有 APK。"
        }</p>`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  ${waiting ? '<meta http-equiv="refresh" content="15">' : ""}
  <title>${escapeHtml(config.repoTitle)} - 应用商店面板</title>
  <style>${BASE_CSS}</style>
</head>
<body>
<div class="wrap">
  ${
    !isDual
      ? `<div class="banner">
           <div><strong>检测到旧版单仓配置</strong><br><span style="font-size:13px;color:var(--muted)">可一键升级为「公开开源库（免费无限构建）+ 私有 APK 库」双仓架构，不影响现有订阅。</span></div>
           <form method="POST" action="/migrate-dual" style="margin:0"><button type="submit">一键升级为双仓架构</button></form>
         </div>`
      : ""
  }

  <div class="card">
    <div class="topbar">
      <h1>${escapeHtml(config.repoTitle)}</h1>
      <form method="POST" action="/logout" style="margin:0"><button type="submit" class="secondary">退出登录</button></form>
    </div>
    ${syncMessage ? `<div class="badge ok" style="margin-bottom:10px">${escapeHtml(syncMessage)}</div>` : ""}

    <div class="dual-grid">${subCards}</div>

    <div class="links" style="margin-top:14px">
      <form method="POST" action="/sync" style="display:inline;margin:0">
        <button type="submit" class="secondary">立即触发同步</button>
      </form>
      <form method="POST" action="/upgrade" style="display:inline;margin:0">
        <button type="submit" class="secondary">更新构建脚本</button>
      </form>
      <a class="btn secondary" href="${escapeHtml(fineGrainedUrl)}" target="_blank" rel="noopener">生成最小权限 Token</a>
    </div>
  </div>

  <div class="card">
    <h2>上传私有 APK（无需操作 GitHub Release）</h2>
    <p>选择本地 <code>.apk</code> 文件（单文件支持 100 MB 以内），上传后自动归入私有库并触发刷新。</p>
    <div class="upload-bar">
      <input id="apkFile" type="file" accept=".apk,application/vnd.android.package-archive">
      <button id="uploadBtn" type="button" onclick="uploadApk()">上传并自动上架</button>
    </div>
    <div id="uploadStatus" class="hint"></div>
  </div>

  <div class="card">
    <h2>已收录应用（${apps.length}）</h2>
    ${appsHtml}
  </div>
</div>
<script>
async function uploadApk() {
  const input = document.getElementById("apkFile");
  const btn = document.getElementById("uploadBtn");
  const status = document.getElementById("uploadStatus");
  const file = input.files && input.files[0];
  if (!file) { status.textContent = "请先选择一个 .apk 文件。"; return; }
  if (!file.name.toLowerCase().endsWith(".apk")) { status.textContent = "仅支持 .apk 文件。"; return; }
  if (file.size > 100 * 1024 * 1024) { status.textContent = "文件超过 Cloudflare 免费版 100 MB 单次上传上限。"; return; }

  btn.disabled = true;
  status.textContent = "正在流式上传 " + file.name + "（请勿关闭页面）...";
  try {
    const resp = await fetch("/upload-apk?name=" + encodeURIComponent(file.name), {
      method: "POST",
      headers: { "Content-Type": "application/vnd.android.package-archive" },
      body: file
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || ("HTTP " + resp.status));
    window.location.href = "/?msg=" + encodeURIComponent(data.message);
  } catch (err) {
    status.textContent = "上传失败：" + err.message;
    btn.disabled = false;
  }
}
</script>
</body>
</html>`;
}
