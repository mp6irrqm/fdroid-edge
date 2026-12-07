import {
  createManualRelease,
  createPrivateRepo,
  fetchBranchFile,
  getAuthenticatedUser,
  putRepoFile,
  resolveAssetRedirect,
  triggerWorkflow,
} from "./github.js";
import { SETUP_TOKEN } from "./setup-token.generated.js";
import {
  getBuildPyScript,
  getBuildWorkflowYaml,
  getFdroidConfigYaml,
  getStarterAppsYaml,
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

function checkBasicAuth(request, config) {
  const auth = request.headers.get("Authorization") || "";
  const expected = "Basic " + btoa(`${config.authUser}:${config.authPass}`);
  return timingSafeEqual(auth, expected);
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

function pickLocalized(val, fallback) {
  if (!val) return fallback;
  if (typeof val === "string") return val;
  return val["zh-CN"] || val["zh-Hans"] || val["en-US"] || Object.values(val)[0] || fallback;
}

function parseAppsFromIndexV2(indexJson) {
  const packages = indexJson?.packages || {};
  const list = [];
  for (const [packageName, pkg] of Object.entries(packages)) {
    const versions = Object.values(pkg.versions || {});
    if (versions.length === 0) continue;
    versions.sort((a, b) => (b.manifest?.versionCode || 0) - (a.manifest?.versionCode || 0));
    const latest = versions[0];
    const fileName = String(latest.file?.name || "").replace(/^\/+/, "");
    if (!fileName) continue;
    list.push({
      packageName,
      name: pickLocalized(pkg.metadata?.name, packageName),
      versionName: latest.manifest?.versionName || String(latest.manifest?.versionCode || "-"),
      size: latest.file?.size || 0,
      fileName,
      isManual: fileName.startsWith("manual_"),
      added: latest.added || 0,
    });
  }
  return list.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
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
    const repoName = String(form.get("repoName") || "fdroid-edge-store").trim();
    const repoTitle = String(form.get("repoTitle") || "My Private Apps").trim();
    const baseUrl = String(form.get("baseUrl") || url.origin).trim().replace(/\/+$/, "");

    if (!token) throw new Error("请输入 GitHub Token");

    const user = await getAuthenticatedUser(token);
    const owner = user.login;

    const secretPrefix = `/s/${randomHex(8)}`;
    const authUser = `u_${randomHex(4)}`;
    const authPass = randomPassword(24);
    const repoUrl = `${baseUrl}${secretPrefix}/fdroid/repo`;

    await createPrivateRepo(token, repoName);
    await putRepoFile(token, owner, repoName, "apps.yaml", getStarterAppsYaml(), "init: add apps.yaml");
    await putRepoFile(
      token,
      owner,
      repoName,
      "fdroid/config.yml",
      getFdroidConfigYaml(repoUrl, repoTitle),
      "init: add fdroid/config.yml"
    );
    await putRepoFile(
      token,
      owner,
      repoName,
      "scripts/build.py",
      getBuildPyScript(),
      "init: add scripts/build.py"
    );
    await putRepoFile(
      token,
      owner,
      repoName,
      ".github/workflows/build.yml",
      getBuildWorkflowYaml(),
      "init: add build workflow"
    );

    await createManualRelease(token, owner, repoName);
    await triggerWorkflow(token, owner, repoName, "build.yml", "main");

    const config = {
      owner,
      repo: repoName,
      repoTitle,
      baseUrl,
      secretPrefix,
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
    headers.append(
      "Set-Cookie",
      `${SETUP_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`
    );
    headers.append(
      "Set-Cookie",
      `${SESSION_COOKIE}=${sessVal}; Path=/; Max-Age=${SESSION_TTL_SEC}; HttpOnly; Secure; SameSite=Strict`
    );
    return new Response(renderInitDonePage(config), { status: 200, headers });
  } catch (err) {
    return htmlResponse(renderSetupPage(url.origin, err.message || String(err)), 400);
  }
}

async function runPanelAction(config, action) {
  if (action === "upgrade") {
    try {
      await putRepoFile(
        config.githubToken,
        config.owner,
        config.repo,
        "scripts/build.py",
        getBuildPyScript(),
        "chore: sync scripts/build.py from fdroid-edge"
      );
      await putRepoFile(
        config.githubToken,
        config.owner,
        config.repo,
        ".github/workflows/build.yml",
        getBuildWorkflowYaml(),
        "chore: sync build.yml from fdroid-edge"
      );
      await triggerWorkflow(config.githubToken, config.owner, config.repo, "build.yml", "main");
      return "已将最新构建脚本同步到私有仓库并触发重建（约 1 分钟后刷新）。";
    } catch (err) {
      return `同步脚本失败：${err.message || String(err)}`;
    }
  }
  const ok = await triggerWorkflow(config.githubToken, config.owner, config.repo);
  return ok ? "已触发 GitHub Actions 同步，请稍候约 1 分钟后刷新。" : "触发失败，请检查 GitHub Actions 状态。";
}

async function handlePanel(config, syncMsg, useRootRoutes) {
  const [fpResp, idxResp] = await Promise.all([
    fetchBranchFile(config.githubToken, config.owner, config.repo, "fdroid-index", "fingerprint.txt"),
    fetchBranchFile(config.githubToken, config.owner, config.repo, "fdroid-index", "index-v2.json"),
  ]);

  const fingerprint = fpResp.ok ? (await fpResp.text()).trim() : "";
  let apps = [];
  if (idxResp.ok) {
    try {
      apps = parseAppsFromIndexV2(await idxResp.json());
    } catch {
      apps = [];
    }
  }
  return htmlResponse(renderPanelPage(config, fingerprint, apps, syncMsg, useRootRoutes));
}

async function redirectApk(config, fileName) {
  if (!fileName || fileName.includes("..") || !fileName.toLowerCase().endsWith(".apk")) {
    return new Response("Not Found", { status: 404 });
  }
  const mapResp = await fetchBranchFile(
    config.githubToken,
    config.owner,
    config.repo,
    "fdroid-index",
    "redirects.json"
  );
  if (!mapResp.ok) {
    return new Response("Index Not Ready", { status: 503 });
  }
  const redirects = await mapResp.json();
  const assetApiUrl = redirects[fileName];
  if (!assetApiUrl) {
    return new Response("Not Found", { status: 404 });
  }
  const location = await resolveAssetRedirect(config.githubToken, assetApiUrl);
  if (!location) {
    return new Response("Upstream Asset Unavailable", { status: 502 });
  }
  return Response.redirect(location, 302);
}

async function handleRepoRequest(request, config, rawRelPath) {
  const relPath = rawRelPath.replace(/^\/+/, "");
  if (!relPath || relPath.endsWith("/") || relPath.includes("..") || INTERNAL_FILES.has(relPath)) {
    return new Response("Not Found", { status: 404 });
  }

  if (relPath.toLowerCase().endsWith(".apk")) {
    return redirectApk(config, relPath);
  }

  const upstream = await fetchBranchFile(
    config.githubToken,
    config.owner,
    config.repo,
    "fdroid-index",
    relPath
  );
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

    // 2. 网页入口（根路径 /）：输入密码后查看 App 列表、下载 APK 与订阅信息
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
        const msg = url.searchParams.get("msg") || "";
        return handlePanel(config, msg, true);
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
      const fileName = decodeURIComponent(url.pathname.slice("/download/".length));
      return redirectApk(config, fileName);
    }

    // 3. F-Droid 协议路径（供 Neo Store / Droid-ify 订阅，走隐藏前缀 + Basic Auth）
    const prefix = config.secretPrefix;
    if (!url.pathname.startsWith(`${prefix}/`)) {
      return new Response("Not Found", { status: 404 });
    }

    if (!checkBasicAuth(request, config)) {
      return new Response("Unauthorized", {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="fdroid-edge"' },
      });
    }

    const subPath = url.pathname.slice(prefix.length);
    if (subPath === "/panel" && request.method === "GET") {
      const msg = url.searchParams.get("msg") || "";
      return handlePanel(config, msg, false);
    }
    if ((subPath === "/panel/sync" || subPath === "/panel/upgrade") && request.method === "POST") {
      const msg = await runPanelAction(config, subPath.endsWith("/upgrade") ? "upgrade" : "sync");
      const dest = new URL(`${prefix}/panel`, url.origin);
      dest.searchParams.set("msg", msg);
      return Response.redirect(dest.toString(), 302);
    }

    const repoBase = "/fdroid/repo";
    if ((subPath === repoBase || subPath === `${repoBase}/`) && request.method === "GET") {
      return Response.redirect(new URL("/", url.origin).toString(), 302);
    }
    const repoPrefix = "/fdroid/repo/";
    if (subPath.startsWith(repoPrefix) && (request.method === "GET" || request.method === "HEAD")) {
      const relPath = subPath.slice(repoPrefix.length);
      return handleRepoRequest(request, config, relPath);
    }

    return new Response("Not Found", { status: 404 });
  },
};
