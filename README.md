# fdroid-edge

零服务器、免绑卡、一键部署的私有 F-Droid 应用商店网关。支持追踪 GitHub 公开/私有仓库最新正式版、收录散装私有 APK，并在手机端通过 **Neo Store** / **Droid-ify** 实现静默批量安装与自动更新。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mp6irrqm/fdroid-edge)


## 核心特性

- **一键部署零手动建库**：点上方按钮部署后，Cloudflare 自动创建并绑定 KV；首次打开网页填入 1 枚 GitHub Token，Worker 自动新建你的私有应用仓库并触发首次构建。
- **不存任何 APK、免 R2 绑卡**：索引与图标托管在私有仓库 `fdroid-index` 分支，APK 下载由 Worker 自动换取 GitHub 预签名直链 `302` 跳转，彻底免去对象存储与 VPS 费用。
- **隐私与防扫描**：随机隐藏路径前缀 + HTTP Basic Auth 双重保护；初始化完成后 `/setup` 永久关闭，所有非授权路径一律返回 `404`。
- **签名持久化**：首次运行自动生成 4096 位 `keystore.p12` 并保存在私有仓库 `keystore-vault` 分支，迁移或重建环境手机端订阅不失效。

## 3 分钟上手流程

1. 点击上方 **Deploy to Cloudflare** 按钮，按提示授权并完成部署（约 30 秒）。
2. 打开刚部署好的 Worker 网址（自动进入一次性 `/setup` 向导）。
3. 点击页面内的快捷链接生成一枚 GitHub Token（勾选 `repo` 与 `workflow`），粘贴提交并点击 **一键创建私有仓库并初始化**。
4. 保存页面显示的 **Basic Auth 账号密码**，进入专属 `/panel` 页面等待约 1 分钟首次构建完成，直接复制 **完整订阅链接** 导入手机端 **Neo Store** 或 **Droid-ify**（安装方式选 **Shizuku** 或 **Root** 即可静默批量更新）。

## 日常维护（全程网页 / 手机端操作）

- **增删开源 / 私有应用**：在 `/panel` 点击 **编辑应用清单 (`apps.yaml`)**，保存后自动触发重建。
- **投放散装私有 APK**：在 `/panel` 点击 **上传散装私有 APK**（跳转至私有仓库的 `manual-apks` Release），直接拖入或删除 `.apk` 附件即可自动收录与清理。
- **自动巡检**：后台每 6 小时自动检查所有上游最新正式版并清理旧包，也可在 `/panel` 点击 **立即触发一次同步**。
