import {
  createRepo,
  deleteReleaseAsset,
  fetchBranchFile,
  getAuthenticatedUser,
  getOrCreateManualRelease,
  putRepoFile,
  resolveAssetRedirect,
  setRepoSecret,
  triggerWorkflow,
  uploadReleaseAsset,
} from "./github.js";
import { SETUP_TOKEN } from "./setup-token.generated.js";
import {
  getBuildPyScript,
  getBuildWorkflowYaml,
  getFdroidConfigYaml,
  getPrivateAppsYaml,
  getPublicAppsYaml,
} from "./templates.js";
import {
  renderInitDonePage,
  renderLoginPage,
  renderPanelPage,
  renderSetupGatePage,
  renderSetupPage,
} from "./ui.js";

const INTERNAL_FILES = new Set(["redirects.json", "fingerprint.txt"]);
const SESSION_COOKIE = "fdroid_edge_sess";
const SETUP_COOKIE = "fdroid_edge_setup";
const SESSION_TTL_SEC = 7 * 24 * 3600;
const SETUP_TTL_SEC = 1800;

function randomHex(byteLen) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomPassword(len = 24) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (bufA.byteLength !== bufB.byteLength) return false;
  return crypto.subtle.timingSafeEqual(bufA, bufB);
}

async function hmacHex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function createSignedToken(secret, subject, ttlSec) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = await hmacHex(secret, `${subject}:${exp}`);
  return `${exp}.${sig}`;
}

async function verifyCookie(request, cookieName, secret, subject) {
  const cookieHeader = request.headers.get("Cookie") || "";
  const match = cookieHeader
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(`${cookieName}=`));
  if (!match) return false;

  const val = match.slice(cookieName.length + 1);
  const dot = val.indexOf(".");
  if (dot <= 0) return false;

  const exp = Number(val.slice(0, dot));
  const sig = val.slice(dot + 1);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

  const expectedSig = await hmacHex(secret, `${subject}:${exp}`);
  return timingSafeEqual(sig, expectedSig);
}

function htmlResponse(html, status = 200, extraHeaders = {}) {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function pickLocalized(val, fallback) {
  if (!val) return fallback;
  if (typeof val === "string") return val;
  return val["zh-CN"] || val["zh-Hans"] || val["en-US"] || Object.values(val)[0] || fallback;
}

function parseAppsFromIndexV2(indexJson, source) {
  const packages = indexJson?.packages || {};
  const list = [];
  for (const [packageName, pkg] of Object.entries(packages)) {
    const versions = Object.values(pkg.versions || {});
    if (versions.length === 0) continue;
    versions.sort((a, b) => (b.manifest?.versionCode || 0) - (a.manifest?.versionCode || 0));
    const latest = versions[0];
    const fileName = String(latest.file?.name || "").replace(/^\/+/, "");
    if (!fileName) continue;
    const manualMatch = fileName.match(/^manual_(\d+)_/);
    list.push({
      packageName,
      name: pickLocalized(pkg.metadata?.name, packageName),
      versionName: latest.manifest?.versionName || String(latest.manifest?.versionCode || "-"),
      size: latest.file?.size || 0,
      fileName,
      source,
      assetId: manualMatch ? manualMatch[1] : null,
      added: latest.added || 0,
    });
  }
  return list;
}

async function initPublicRepo(token, owner, repoName, repoUrl, repoTitle) {
  await createRepo(token, repoName, false);
  const passphrase = randomPassword(32);
  await setRepoSecret(token, owner, repoName, "KEYSTORE_PASSPHRASE", passphrase);
  await putRepoFile(token, owner, repoName, "apps.yaml", getPublicAppsYaml(), "init: add public apps.yaml");
  await putRepoFile(
    token,
    owner,
    repoName,
    "fdroid/config.yml",
    getFdroidConfigYaml(repoUrl, `${repoTitle} (Public)`),
    "init: add fdroid/config.yml"
  );
  await putRepoFile(token, owner, repoName, "scripts/build.py", getBuildPyScript(), "init: add scripts/build.py");
  await putRepoFile(
    token,
    owner,
    repoName,
    ".github/workflows/build.yml",
    getBuildWorkflowYaml({ isPublic: true }),
    "init: add public build workflow"
  );
  await triggerWorkflow(token, owner, repoName, "build.yml", "main");
}

async function initPrivateRepo(token, owner, repoName, repoUrl, repoTitle) {
  await createRepo(token, repoName, true);
  await putRepoFile(token, owner, repoName, "apps.yaml", getPrivateAppsYaml(), "init: add private apps.yaml");
  await putRepoFile(
    token,
    owner,
    repoName,
    "fdroid/config.yml",
    getFdroidConfigYaml(repoUrl, `${repoTitle} (Private)`),
    "init: add fdroid/config.yml"
  );
  await putRepoFile(token, owner, repoName, "scripts/build.py", getBuildPyScript(), "init: add scripts/build.py");
  await putRepoFile(
    token,
    owner,
    repoName,
    ".github/workflows/build.yml",
    getBuildWorkflowYaml({ isPublic: false }),
    "init: add private build workflow"
  );
  await getOrCreateManualRelease(token, owner, repoName);
  await triggerWorkflow(token, owner, repoName, "build.yml", "main");
}

async function handleSetup(request, env, url) {
  if (request.method === "GET") {
    return htmlResponse(renderSetupPage(url.origin));
  }
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  try {
    const form = await request.formData();
    const token = String(form.get("token") || "").trim();
    const publicRepo = String(form.get("publicRepo") || "fdroid-edge-public").trim();
    const privateRepo = String(form.get("privateRepo") || "fdroid-edge-private").trim();
    const repoTitle = String(form.get("repoTitle") || "My Private Apps").trim();
    const baseUrl = String(form.get("baseUrl") || url.origin).trim().replace(/\/+$/, "");

    if (!token) throw new Error("请输入 GitHub Token");
    if (publicRepo === privateRepo) throw new Error("公开仓库与私有仓库名称不能相同");

    const user = await getAuthenticatedUser(token);
    const owner = user.login;

    const publicPrefix = `/s/${randomHex(16)}`;
    const privatePrefix = `/s/${randomHex(16)}`;
    const authUser = `u_${randomHex(4)}`;
    const authPass = randomPassword(24);

    await initPublicRepo(token, owner, publicRepo, `${baseUrl}${publicPrefix}/fdroid/repo`, repoTitle);
    await initPrivateRepo(token, owner, privateRepo, `${baseUrl}${privatePrefix}/fdroid/repo`, repoTitle);

    const config = {
      mode: "dual",
      owner,
      publicRepo,
      privateRepo,
      publicPrefix,
      privatePrefix,
      repoTitle,
      baseUrl,
      authUser,
      authPass,
      githubToken: token,
      initializedAt: new Date().toISOString(),
    };
    await env.STATE_KV.put("config", JSON.stringify(config));

    const sessVal = await createSignedToken(config.authPass, config.authUser, SESSION_TTL_SEC);
    const headers = new Headers({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", `${SETUP_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
    headers.append(
      "Set-Cookie",
      `${SESSION_COOKIE}=${sessVal}; Path=/; Max-Age=${SESSION_TTL_SEC}; HttpOnly; Secure; SameSite=Strict`
    );
    return new Response(renderInitDonePage(config), { status: 200, headers });
  } catch (err) {
    return htmlResponse(renderSetupPage(url.origin, err.message || String(err)), 400);
  }
}

async function migrateLegacyToDual(config, env) {
  const publicRepo = "fdroid-edge-public";
  const privateRepo = config.repo;
  const publicPrefix = `/s/${randomHex(16)}`;
  const privatePrefix = config.secretPrefix;

  await initPublicRepo(
    config.githubToken,
    config.owner,
    publicRepo,
    `${config.baseUrl}${publicPrefix}/fdroid/repo`,
    config.repoTitle
  );

  // 将原私有库改为事件触发模式（关闭 6 小时定时巡检），清空旧开源清单避免重复收录，保留原有密钥与前缀
  await putRepoFile(
    config.githubToken,
    config.owner,
    privateRepo,
    "apps.yaml",
    getPrivateAppsYaml(),
    "chore: reset private store apps.yaml after dual-repo split"
  );
  await putRepoFile(
    config.githubToken,
    config.owner,
    privateRepo,
    "scripts/build.py",
    getBuildPyScript(),
    "chore: sync build.py for dual-repo private store"
  );
  await putRepoFile(
    config.githubToken,
    config.owner,
    privateRepo,
    ".github/workflows/build.yml",
    getBuildWorkflowYaml({ isPublic: false }),
    "chore: switch private store workflow to event-driven mode"
  );
  await getOrCreateManualRelease(config.githubToken, config.owner, privateRepo);
  await triggerWorkflow(config.githubToken, config.owner, privateRepo, "build.yml", "main");

  const upgraded = {
    ...config,
    mode: "dual",
    publicRepo,
    privateRepo,
    publicPrefix,
    privatePrefix,
  };
  await env.STATE_KV.put("config", JSON.stringify(upgraded));
  return "已升级为双仓架构！公开开源库已创建并开始构建，原私有库已切换为事件触发模式。";
}

async function runPanelAction(config, action) {
  const isDual = config.mode === "dual";
  if (action === "upgrade") {
    try {
      const targets = isDual
        ? [
            { repo: config.publicRepo, isPublic: true },
            { repo: config.privateRepo, isPublic: false },
          ]
        : [{ repo: config.repo, isPublic: false }];

      for (const t of targets) {
        await putRepoFile(
          config.githubToken,
          config.owner,
          t.repo,
          "scripts/build.py",
          getBuildPyScript(),
          "chore: sync scripts/build.py from fdroid-edge"
        );
        await putRepoFile(
          config.githubToken,
          config.owner,
          t.repo,
          ".github/workflows/build.yml",
          getBuildWorkflowYaml({ isPublic: t.isPublic }),
          "chore: sync build.yml from fdroid-edge"
        );
        await triggerWorkflow(config.githubToken, config.owner, t.repo, "build.yml", "main");
      }
      return "已将最新构建脚本幂等同步到全部仓库并触发重建（约 1 分钟后刷新）。";
    } catch (err) {
      return `同步脚本失败：${err.message || String(err)}`;
    }
  }

  const repos = isDual ? [config.publicRepo, config.privateRepo] : [config.repo];
  await Promise.all(repos.map((r) => triggerWorkflow(config.githubToken, config.owner, r, "build.yml", "main")));
  return "已触发 GitHub Actions 同步，请稍候约 1 分钟后刷新。";
}

async function fetchRepoState(token, owner, repoName, source) {
  const [fpResp, idxResp] = await Promise.all([
    fetchBranchFile(token, owner, repoName, "fdroid-index", "fingerprint.txt"),
    fetchBranchFile(token, owner, repoName, "fdroid-index", "index-v2.json"),
  ]);
  const fp = fpResp.ok ? (await fpResp.text()).trim() : "";
  let apps = [];
  if (idxResp.ok) {
    try {
      apps = parseAppsFromIndexV2(await idxResp.json(), source);
    } catch {
      apps = [];
    }
  }
  return { fp, apps };
}

async function handlePanel(config, syncMsg) {
  if (config.mode === "dual") {
    const [pubState, privState] = await Promise.all([
      fetchRepoState(config.githubToken, config.owner, config.publicRepo, "public"),
      fetchRepoState(config.githubToken, config.owner, config.privateRepo, "private"),
    ]);
    const apps = [...privState.apps, ...pubState.apps].sort((a, b) =>
      a.name.localeCompare(b.name, "zh-CN")
    );
    return htmlResponse(
      renderPanelPage(config, { publicFp: pubState.fp, privateFp: privState.fp, apps }, syncMsg)
    );
  }

  const privState = await fetchRepoState(config.githubToken, config.owner, config.repo, "private");
  const apps = privState.apps.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  return htmlResponse(renderPanelPage(config, { privateFp: privState.fp, apps }, syncMsg));
}

async function redirectApk(token, owner, repoName, fileName) {
  if (!fileName || fileName.includes("..") || !fileName.toLowerCase().endsWith(".apk")) {
    return new Response("Not Found", { status: 404 });
  }
  const mapResp = await fetchBranchFile(token, owner, repoName, "fdroid-index", "redirects.json");
  if (!mapResp.ok) {
    return new Response("Index Not Ready", { status: 503 });
  }
  const redirects = await mapResp.json();
  const assetApiUrl = redirects[fileName];
  if (!assetApiUrl) {
    return new Response("Not Found", { status: 404 });
  }
  const location = await resolveAssetRedirect(token, assetApiUrl);
  if (!location) {
    return new Response("Upstream Asset Unavailable", { status: 502 });
  }
  return Response.redirect(location, 302);
}

async function handleRepoRequest(request, token, owner, repoName, rawRelPath) {
  const relPath = rawRelPath.replace(/^\/+/, "");
  if (!relPath || relPath.endsWith("/") || relPath.includes("..") || INTERNAL_FILES.has(relPath)) {
    return new Response("Not Found", { status: 404 });
  }

  if (relPath.toLowerCase().endsWith(".apk")) {
    return redirectApk(token, owner, repoName, relPath);
  }

  const upstream = await fetchBranchFile(token, owner, repoName, "fdroid-index", relPath);
  if (!upstream.ok) {
    return new Response("Not Found", { status: 404 });
  }

  const headers = new Headers();
  const isIndex = /\.(json|jar|xml)$/i.test(relPath);
  if (relPath.endsWith(".json")) headers.set("Content-Type", "application/json; charset=utf-8");
  else if (relPath.endsWith(".jar")) headers.set("Content-Type", "application/java-archive");
  else if (relPath.endsWith(".png")) headers.set("Content-Type", "image/png");
  else if (relPath.endsWith(".jpg") || relPath.endsWith(".jpeg")) headers.set("Content-Type", "image/jpeg");
  else if (relPath.endsWith(".webp")) headers.set("Content-Type", "image/webp");
  else headers.set("Content-Type", upstream.headers.get("Content-Type") || "application/octet-stream");

  for (const h of ["ETag", "Last-Modified", "Content-Length"]) {
    const val = upstream.headers.get(h);
    if (val) headers.set(h, val);
  }
  headers.set(
    "Cache-Control",
    isIndex ? "no-store, no-cache, must-revalidate" : "private, max-age=86400"
  );

  const etag = headers.get("ETag");
  if (etag && request.headers.get("If-None-Match") === etag) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: 200,
    headers,
  });
}

function matchPathToken(pathname, expectedPrefix) {
  if (!expectedPrefix || pathname.length <= expectedPrefix.length) return false;
  const candidate = pathname.slice(0, expectedPrefix.length);
  return timingSafeEqual(candidate, expectedPrefix) && pathname[expectedPrefix.length] === "/";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const config = await env.STATE_KV.get("config", "json");

    // 1. 未初始化状态：必须先通过部署日志中打印的 SETUP_TOKEN 验证
    if (!config) {
      if (url.pathname === "/setup-auth" && request.method === "POST") {
        const form = await request.formData();
        const submitted = String(form.get("setupToken") || "").trim();
        if (!SETUP_TOKEN || !timingSafeEqual(submitted, SETUP_TOKEN)) {
          return htmlResponse(renderSetupGatePage("Setup Token 不正确，请核对 Cloudflare 部署日志。"), 401);
        }
        const setupVal = await createSignedToken(SETUP_TOKEN, "setup", SETUP_TTL_SEC);
        return new Response(null, {
          status: 302,
          headers: {
            Location: "/setup",
            "Set-Cookie": `${SETUP_COOKIE}=${setupVal}; Path=/; Max-Age=${SETUP_TTL_SEC}; HttpOnly; Secure; SameSite=Strict`,
          },
        });
      }

      const setupAuthed = await verifyCookie(request, SETUP_COOKIE, SETUP_TOKEN, "setup");
      if (url.pathname === "/") {
        if (setupAuthed) return Response.redirect(new URL("/setup", url.origin).toString(), 302);
        return htmlResponse(renderSetupGatePage());
      }
      if (url.pathname === "/setup") {
        if (!setupAuthed) return Response.redirect(new URL("/", url.origin).toString(), 302);
        return handleSetup(request, env, url);
      }
      return new Response("Not Found", { status: 404 });
    }

    // 2. 网页管理入口（根路径 /）：密码登录 + 上传/删除私有 APK + 查看统一应用列表
    if (url.pathname === "/") {
      if (request.method === "POST") {
        const form = await request.formData();
        const password = String(form.get("password") || "").trim();
        if (!timingSafeEqual(password, config.authPass)) {
          return htmlResponse(renderLoginPage("密码错误，请重试。"), 401);
        }
        const sessVal = await createSignedToken(config.authPass, config.authUser, SESSION_TTL_SEC);
        return new Response(null, {
          status: 302,
          headers: {
            Location: "/",
            "Set-Cookie": `${SESSION_COOKIE}=${sessVal}; Path=/; Max-Age=${SESSION_TTL_SEC}; HttpOnly; Secure; SameSite=Strict`,
          },
        });
      }
      if (request.method === "GET") {
        const authed = await verifyCookie(request, SESSION_COOKIE, config.authPass, config.authUser);
        if (!authed) return htmlResponse(renderLoginPage());
        return handlePanel(config, url.searchParams.get("msg") || "");
      }
    }

    if (url.pathname === "/logout" && request.method === "POST") {
      return new Response(null, {
        status: 302,
        headers: {
          Location: "/",
          "Set-Cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`,
        },
      });
    }

    const privateRepo = config.mode === "dual" ? config.privateRepo : config.repo;

    if (url.pathname === "/upload-apk" && request.method === "POST") {
      if (!(await verifyCookie(request, SESSION_COOKIE, config.authPass, config.authUser))) {
        return jsonResponse({ ok: false, error: "登录已过期，请刷新页面重新登录" }, 401);
      }
      try {
        const fileName = String(url.searchParams.get("name") || "").trim();
        if (!fileName || !fileName.toLowerCase().endsWith(".apk")) {
          return jsonResponse({ ok: false, error: "仅支持 .apk 文件" }, 400);
        }
        const release = await getOrCreateManualRelease(config.githubToken, config.owner, privateRepo);
        await uploadReleaseAsset(
          config.githubToken,
          config.owner,
          privateRepo,
          release.id,
          fileName,
          request.body,
          request.headers.get("Content-Length")
        );
        await triggerWorkflow(config.githubToken, config.owner, privateRepo, "build.yml", "main");
        return jsonResponse({
          ok: true,
          message: `已上传 ${fileName} 到私有源并触发构建（约 1 分钟后刷新可见）。`,
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message || String(err) }, 500);
      }
    }

    if (url.pathname === "/delete-apk" && request.method === "POST") {
      if (!(await verifyCookie(request, SESSION_COOKIE, config.authPass, config.authUser))) {
        return Response.redirect(new URL("/", url.origin).toString(), 302);
      }
      const form = await request.formData();
      const assetId = String(form.get("assetId") || "").trim();
      let msg = "未找到可删除的附件 ID。";
      if (/^\d+$/.test(assetId)) {
        try {
          await deleteReleaseAsset(config.githubToken, config.owner, privateRepo, assetId);
          await triggerWorkflow(config.githubToken, config.owner, privateRepo, "build.yml", "main");
          msg = "已删除该私有 APK 并触发重建（约 1 分钟后刷新）。";
        } catch (err) {
          msg = `删除失败：${err.message || String(err)}`;
        }
      }
      const dest = new URL("/", url.origin);
      dest.searchParams.set("msg", msg);
      return Response.redirect(dest.toString(), 302);
    }

    if (url.pathname === "/migrate-dual" && request.method === "POST") {
      if (!(await verifyCookie(request, SESSION_COOKIE, config.authPass, config.authUser))) {
        return Response.redirect(new URL("/", url.origin).toString(), 302);
      }
      let msg;
      try {
        msg = config.mode === "dual" ? "当前已是双仓架构。" : await migrateLegacyToDual(config, env);
      } catch (err) {
        msg = `升级失败：${err.message || String(err)}`;
      }
      const dest = new URL("/", url.origin);
      dest.searchParams.set("msg", msg);
      return Response.redirect(dest.toString(), 302);
    }

    if ((url.pathname === "/sync" || url.pathname === "/upgrade") && request.method === "POST") {
      if (!(await verifyCookie(request, SESSION_COOKIE, config.authPass, config.authUser))) {
        return Response.redirect(new URL("/", url.origin).toString(), 302);
      }
      const msg = await runPanelAction(config, url.pathname === "/upgrade" ? "upgrade" : "sync");
      const dest = new URL("/", url.origin);
      dest.searchParams.set("msg", msg);
      return Response.redirect(dest.toString(), 302);
    }

    if (url.pathname.startsWith("/download/") && request.method === "GET") {
      if (!(await verifyCookie(request, SESSION_COOKIE, config.authPass, config.authUser))) {
        return new Response("Unauthorized", { status: 401 });
      }
      const rest = url.pathname.slice("/download/".length);
      const slash = rest.indexOf("/");
      if (slash <= 0) return new Response("Not Found", { status: 404 });
      const source = rest.slice(0, slash);
      const fileName = decodeURIComponent(rest.slice(slash + 1));
      const targetRepo =
        source === "public" && config.mode === "dual" ? config.publicRepo : privateRepo;
      return redirectApk(config.githubToken, config.owner, targetRepo, fileName);
    }

    // 3. F-Droid 协议路径（公开源 + 私有源均走高熵路径 Token 鉴权，免 Basic Auth）
    const endpoints =
      config.mode === "dual"
        ? [
            { prefix: config.publicPrefix, repo: config.publicRepo },
            { prefix: config.privatePrefix, repo: config.privateRepo },
          ]
        : [{ prefix: config.secretPrefix, repo: config.repo }];

    for (const ep of endpoints) {
      if (matchPathToken(url.pathname, ep.prefix)) {
        const subPath = url.pathname.slice(ep.prefix.length);
        const repoBase = "/fdroid/repo";
        if ((subPath === repoBase || subPath === `${repoBase}/`) && request.method === "GET") {
          return Response.redirect(new URL("/", url.origin).toString(), 302);
        }
        const repoPrefix = "/fdroid/repo/";
        if (subPath.startsWith(repoPrefix) && (request.method === "GET" || request.method === "HEAD")) {
          const relPath = subPath.slice(repoPrefix.length);
          return handleRepoRequest(request, config.githubToken, config.owner, ep.repo, relPath);
        }
      }
    }

    return new Response("Not Found", { status: 404 });
  },
};
