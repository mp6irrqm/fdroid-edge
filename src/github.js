const GH_API = "https://api.github.com";

function baseHeaders(token, accept = "application/vnd.github+json") {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    "User-Agent": "fdroid-edge",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function getAuthenticatedUser(token) {
  const resp = await fetch(`${GH_API}/user`, {
    headers: baseHeaders(token),
  });
  if (!resp.ok) {
    throw new Error(`GitHub Token 校验失败 (HTTP ${resp.status})，请检查 Token 是否有效`);
  }
  return resp.json();
}

export async function createPrivateRepo(token, repoName) {
  const resp = await fetch(`${GH_API}/user/repos`, {
    method: "POST",
    headers: {
      ...baseHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: repoName,
      description: "Private F-Droid app list & standalone APK repository (managed by fdroid-edge)",
      private: true,
      auto_init: true,
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`创建私有仓库失败 (HTTP ${resp.status}): ${text}`);
  }
  return resp.json();
}

export async function putRepoFile(token, owner, repo, path, content, message) {
  const url = `${GH_API}/repos/${owner}/${repo}/contents/${path}`;
  let sha;
  const check = await fetch(url, { headers: baseHeaders(token) });
  if (check.ok) {
    const existing = await check.json();
    sha = existing.sha;
  }

  const body = {
    message,
    content: utf8ToBase64(content),
  };
  if (sha) body.sha = sha;

  const resp = await fetch(url, {
    method: "PUT",
    headers: {
      ...baseHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`写入文件 ${path} 失败 (HTTP ${resp.status}): ${text}`);
  }
  return resp.json();
}

export async function createManualRelease(token, owner, repo) {
  const resp = await fetch(`${GH_API}/repos/${owner}/${repo}/releases`, {
    method: "POST",
    headers: {
      ...baseHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tag_name: "manual-apks",
      name: "Manual Private APKs",
      body: "将散装私有 APK 文件直接拖拽上传到本 Release 附件中，保存后会自动触发构建并收录到订阅源。",
      draft: false,
      prerelease: false,
    }),
  });
  // 422 means already exists, safe to ignore
  if (!resp.ok && resp.status !== 422) {
    const text = await resp.text();
    throw new Error(`创建 manual-apks Release 失败 (HTTP ${resp.status}): ${text}`);
  }
}

export async function triggerWorkflow(token, owner, repo, workflowFile = "build.yml", ref = "main") {
  const resp = await fetch(
    `${GH_API}/repos/${owner}/${repo}/actions/workflows/${workflowFile}/dispatches`,
    {
      method: "POST",
      headers: {
        ...baseHeaders(token),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref }),
    }
  );
  return resp.ok;
}

export async function fetchBranchFile(token, owner, repo, branch, filePath) {
  const encodedPath = filePath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const url = `${GH_API}/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
  return fetch(url, {
    headers: baseHeaders(token, "application/vnd.github.raw+json"),
  });
}

export async function resolveAssetRedirect(token, assetApiUrl) {
  const resp = await fetch(assetApiUrl, {
    method: "GET",
    redirect: "manual",
    headers: baseHeaders(token, "application/octet-stream"),
  });
  return resp.headers.get("Location");
}
