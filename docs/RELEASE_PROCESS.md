# 发布与回退

当前版本为 **0.3.0 public beta**。待默认分支 CI 成功后，从对应提交生成浏览器资产和 macOS 测试版安装包。将资产上传到同一提交的 Release 草稿，核对预检报告后公开。

## 冻结与验收

1. 统一 `package.json`、锁文件、CHANGELOG 与版本说明。运行 `npm ci`、`npm run build`、`npm run check`、`npm test`。
2. 安装 `tests/pdf-requirements.txt`、中文 TrueType 字体及 Poppler。运行 `npm run test:documents` 和 `PDF_FIXTURE_REQUIRED=1 PDF_FIXTURE_RENDER=1 node --test tests/pdf-fixtures.test.mjs`，缺失工具不能跳过门禁。
3. 运行 `npm run site:build`、`npm run test:release`、`npm run test:site`。检查真实旧工作区升级、四种格式、交接原文、HTML/gzip 离线副本和下载资产。ZIP 解压至独立目录，再执行 `npm ci`、`npm run check`、`npm test`。
4. 合并已验收 PR 到默认分支。等待合并提交的完整 CI 成功；仅有 PR 分支的绿色检查不够。新版 Website workflow 必须已进入默认分支。
5. 从最终默认分支提交生成 `html-review.html`、`html-review-v0.3.0.zip` 和 `SHA256SUMS.txt`。在 Apple Silicon Mac 上运行 `npm run desktop:dist` 和 `npm run test:desktop:packaged`，将 DMG 以 `HTML-Review-0.3.0-arm64.dmg` 上传。用该提交的完整 SHA 作为草稿 target。发布说明列出 DMG 的 SHA-256，并说明它是未使用 Developer ID 签名、未经 Apple 公证的桌面测试版。

本机验收和已知依赖风险见 [RELEASE_VALIDATION.md](RELEASE_VALIDATION.md)。不要在冻结后混入其他改动；若默认分支或资产变化，应重新完成相应检查。

## 发布前预检

仓库 Pages 使用 GitHub Actions 构建，变量 `PAGES_ENABLED=true`。这些设置只准备发布入口；普通 main 推送和预检不部署官网。

在默认分支执行 **Release preflight** workflow，`release_tag` 填写 `v0.3.0`。它重建官网和下载文件。预检和正式 Website workflow 均运行 `scripts/verify_release.mjs`。

- 草稿 target 为当前默认分支提交，版本匹配；若 tag 已存在，它也必须解析到该提交。
- 该精确 SHA 有成功的默认分支 push CI。
- 浏览器资产上传完整，名称、字节数、摘要与本次重建结果完全一致，`SHA256SUMS.txt` 与 HTML、ZIP 的摘要一致。将 GitHub DMG 资产的 SHA-256 与本地构建和发布说明核对。
- Pages 为 Actions 构建，发布开关已开启。

预检报告保存在 Actions 的 `release-preflight` artifact。也可在干净的默认分支 checkout 中运行 `npm run release:verify -- v0.3.0`。Pages 配置由 workflow 验证。

## 直接发布

在 GitHub 打开已经通过预检的 `v0.3.0` Release 草稿，点击 **Publish release**。发布时沿用预检通过的提交、文案和资产。

公开事件自动触发 Website workflow。它检出 Release tag，确认主分支 CI 成功，并再次比较资产。验证通过后部署 Pages。发布者可通过网页或使用个人身份运行 `gh release edit v0.3.0 --draft=false` 来触发部署。

部署完成后访问官网、在线应用和公开下载入口，核对 `version.json` 的版本、单文件字节数及 SHA-256。导入 DOCX、PDF 和 PPTX 示例，再将导出的副本离线重开。

## 回退

保留上一份已公开、已验收的源码、资产与校验值。Website workflow 支持手动输入已公开的 `release_tag`，重新部署原版本；它仍要求对应提交的主分支 CI 成功及资产一致。v0.1.0 的远端 Release 仍是草稿，不能把它当作已有线上回退点。

若发布或部署检查失败，停止开放新版本，不覆盖历史资产。修复应使用新提交和新候选；已经公开的版本号不复用来静默替换不同内容。记录失败原因、影响范围、恢复版本和复核结果。
