export const DEFAULT_ENGINE_REPO = "mp6irrqm/fdroid-edge";

export function getPublicAppsYaml() {
  return `# 公开开源应用订阅清单（修改并保存后会自动触发重建，公开仓库 Actions 永久免费）
# 默认自动跳过预发布版并优先保留 arm64-v8a / 通用包

apps:
  - repo: NeoApplications/Neo-Store
  - repo: Droid-ify/client
  - repo: RikkaApps/Shizuku

  # 可选：自定义文件名匹配正则或图标地址
  # - repo: owner/app
  #   regex: "arm64.*\\\\.apk$"
  #   icon: "https://example.com/icon.png"
`;
}

export function getPrivateAppsYaml() {
  return `# 私有仓库应用清单（散装私有 APK 直接在 Worker 网页端上传即可，无需修改此文件）
# 如需追踪你名下的其他私有 GitHub 仓库，在此添加并配置 RELEASES_READ_TOKEN Secret：

apps: []
  # - repo: your-username/your-private-app
`;
}

export function getFdroidConfigYaml(repoUrl, repoName) {
  return `repo_url: "${repoUrl}"
repo_name: "${repoName}"
repo_description: "Personal F-Droid Repository (managed by fdroid-edge)"

keystore: "keystore.p12"
repo_keyalias: "fdroid-repo"
keystorepass: { env: FDROID_KEYSTORE_PASS }
keypass: { env: FDROID_KEYSTORE_PASS }

archive_older: 0
`;
}

export function getCallerWorkflowYaml({ isPublic, engineRepo = DEFAULT_ENGINE_REPO }) {
  const triggers = isPublic
    ? `on:
  schedule:
    - cron: "0 */6 * * *"
  push:
    branches: ["main"]
    paths: ["apps.yaml", "fdroid/config.yml"]
  workflow_dispatch:`
    : `on:
  push:
    branches: ["main"]
    paths: ["apps.yaml", "fdroid/config.yml"]
  release:
    types: [published, edited, deleted]
  workflow_dispatch:`;

  return `name: Build F-Droid Index

${triggers}

permissions:
  contents: write

jobs:
  build:
    uses: ${engineRepo}/.github/workflows/reusable-build.yml@main
    with:
      is_public: ${isPublic ? "true" : "false"}
      engine_repo: "${engineRepo}"
    secrets: inherit
`;
}
