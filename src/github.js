import blakejs from "blakejs";
import nacl from "tweetnacl";

const GH_API = "https://api.github.com";
const GH_UPLOADS = "https://uploads.github.com";

function baseHeaders(token, accept = "application/vnd.github+json") {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    "User-Agent": "fdroid-edge",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function utf8ToBase64(str) {
  return bytesToBase64(new TextEncoder().encode(str));
}

function sealSecret(plaintext, publicKeyB64) {
  const pubKey = base64ToBytes(publicKeyB64);
  const msg = new TextEncoder().encode(plaintext);
  const eph = nacl.box.keyPair();
  const nonceInput = new Uint8Array(eph.publicKey.length + pubKey.length);
  nonceInput.set(eph.publicKey, 0);
  nonceInput.set(pubKey, eph.publicKey.length);
  const nonce = blakejs.blake2b(nonceInput, undefined, 24);
  const encrypted = nacl.box(msg, nonce, pubKey, eph.secretKey);
  const sealed = new Uint8Array(eph.publicKey.length + encrypted.length);
  sealed.set(eph.publicKey, 0);
  sealed.set(encrypted, eph.publicKey.length);
  return bytesToBase64(sealed);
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

export async function createRepo(token, repoName, isPrivate) {
  const resp = await fetch(`${GH_API}/user/repos`, {
    method: "POST",
    headers: {
      ...baseHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: repoName,
      description: isPrivate
        ? "Private F-Droid standalone APK repository (managed by fdroid-edge)"
        : "Public F-Droid open-source subscription repository (managed by fdroid-edge)",
      private: isPrivate,
      auto_init: true,
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`创建仓库 ${repoName} 失败 (HTTP ${resp.status}): ${text}`);
  }
  return resp.json();
}

export async function setRepoSecret(token, owner, repo, secretName, secretValue) {
  const keyResp = await fetch(`${GH_API}/repos/${owner}/${repo}/actions/secrets/public-key`, {
    headers: baseHeaders(token),
  });
  if (!keyResp.ok) {
    throw new Error(`获取仓库 ${repo} 公钥失败 (HTTP ${keyResp.status})`);
  }
  const { key, key_id } = await keyResp.json();
  const encrypted_value = sealSecret(secretValue, key);

  const putResp = await fetch(`${GH_API}/repos/${owner}/${repo}/actions/secrets/${secretName}`, {
    method: "PUT",
    headers: {
      ...baseHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ encrypted_value, key_id }),
  });
  if (!putResp.ok) {
    const text = await putResp.text();
    throw new Error(`写入 Secret ${secretName} 失败 (HTTP ${putResp.status}): ${text}`);
  }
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

export async function deleteRepoFile(token, owner, repo, path, message) {
  const url = `${GH_API}/repos/${owner}/${repo}/contents/${path}`;
  const check = await fetch(url, { headers: baseHeaders(token) });
  if (!check.ok) return;
  const existing = await check.json();
  if (!existing.sha) return;
  const resp = await fetch(url, {
    method: "DELETE",
    headers: {
      ...baseHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message, sha: existing.sha }),
  });
  if (!resp.ok && resp.status !== 404) {
    const text = await resp.text();
    throw new Error(`删除文件 ${path} 失败 (HTTP ${resp.status}): ${text}`);
  }
}

export async function getOrCreateManualRelease(token, owner, repo) {
  const existing = await fetch(`${GH_API}/repos/${owner}/${repo}/releases/tags/manual-apks`, {
    headers: baseHeaders(token),
  });
  if (existing.ok) {
    return existing.json();
  }
  const resp = await fetch(`${GH_API}/repos/${owner}/${repo}/releases`, {
    method: "POST",
    headers: {
      ...baseHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tag_name: "manual-apks",
      name: "Manual Private APKs",
      body: "私有散装 APK 托管区（支持通过 fdroid-edge 网页直接上传或删除）。",
      draft: false,
      prerelease: false,
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`创建 manual-apks Release 失败 (HTTP ${resp.status}): ${text}`);
  }
  return resp.json();
}

export async function uploadReleaseAsset(token, owner, repo, releaseId, fileName, bodyStream, contentLength) {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  // 若存在同名附件先删除，保证重复上传幂等覆盖
  const relResp = await fetch(`${GH_API}/repos/${owner}/${repo}/releases/${releaseId}`, {
    headers: baseHeaders(token),
  });
  if (relResp.ok) {
    const rel = await relResp.json();
    const dup = (rel.assets || []).find((a) => a.name === safeName);
    if (dup) {
      await deleteReleaseAsset(token, owner, repo, dup.id);
    }
  }

  const headers = {
    ...baseHeaders(token),
    "Content-Type": "application/vnd.android.package-archive",
  };
  if (contentLength) {
    headers["Content-Length"] = String(contentLength);
  }

  const uploadUrl = `${GH_UPLOADS}/repos/${owner}/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(safeName)}`;
  const resp = await fetch(uploadUrl, {
    method: "POST",
    headers,
    body: bodyStream,
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`上传 APK 失败 (HTTP ${resp.status}): ${text}`);
  }
  return resp.json();
}

export async function deleteReleaseAsset(token, owner, repo, assetId) {
  const resp = await fetch(`${GH_API}/repos/${owner}/${repo}/releases/assets/${assetId}`, {
    method: "DELETE",
    headers: baseHeaders(token),
  });
  if (!resp.ok && resp.status !== 404) {
    const text = await resp.text();
    throw new Error(`删除附件失败 (HTTP ${resp.status}): ${text}`);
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
