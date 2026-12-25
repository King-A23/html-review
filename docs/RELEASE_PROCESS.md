# 发布与回退

当前版本为 **0.5.0 public beta**。待默认分支 CI 成功后，从对应提交生成浏览器资产、macOS 和 Windows 测试版安装包。将资产上传到同一提交的 Release 草稿，核对预检报告后公开。

## 冻结与验收

1. 统一 `package.json`、锁文件、CHANGELOG 与版本说明。运行 `npm ci`、`npm run build`、`npm run check`、`npm test`。
2. 安装 `tests/pdf-requirements.txt`、中文 TrueType 字体及 Poppler。运行 `npm run test:documents` 和 `PDF_FIXTURE_REQUIRED=1 PDF_FIXTURE_RENDER=1 node --test tests/pdf-fixtures.test.mjs`，缺失工具不能跳过门禁。
3. 运行 `npm run site:build`、`npm run test:release`、`npm run test:site`。检查真实旧工作区升级、四种格式、交接原文、HTML/gzip 离线副本和下载资产。ZIP 解压至独立目录，再执行 `npm ci`、`npm run check`、`npm test`。
4. 合并已验收 PR 到默认分支。等待合并提交的完整 CI 成功；仅有 PR 分支的绿色检查不够。新版 Website workflow 必须已进入默认分支。
5. 从最终默认分支提交生成 `html-review.html`、`html-review-v0.5.0.zip` 和 `SHA256SUMS.txt`。在 Apple Silicon Mac 上运行 `CSC_IDENTITY_AUTO_DISCOVERY=false npm run desktop:dist -- --config.mac.identity=- --config.mac.notarize=false --publish never` 生成带临时签名的测试版。运行 `npm run test:desktop:packaged`，用 `codesign --verify --deep --strict` 检查 DMG 中的应用，将 DMG 以 `HTML-Review-0.5.0-arm64.dmg` 上传。从同一提交的主分支 CI 下载通过安装测试的 `windows-desktop-installer`，解压后上传 `HTML-Review-0.5.0-x64-setup.exe`。用该提交的完整 SHA 作为草稿 target。发布说明列出两个安装包的 SHA-256 和字节数。注明 macOS 版未使用 Developer ID 签名、未经 Apple 公证，Windows 版未签名，可能触发 SmartScreen。

本机验收和已知依赖风险见 [RELEASE_VALIDATION.md](RELEASE_VALIDATION.md)。不要在冻结后混入其他改动；若默认分支或资产变化，应重新完成相应检查。

## 发布前预检

仓库 Pages 使用 GitHub Actions 构建，变量 `PAGES_ENABLED=true`。这些设置只准备发布入口；普通 main 推送和预检不部署官网。

在默认分支执行 **Release preflight** workflow，`release_tag` 填写 `v0.5.0`。它重建官网和下载文件。预检和正式 Website workflow 均运行 `scripts/verify_release.mjs`。

- 草稿 target 为当前默认分支提交，版本匹配；若 tag 已存在，它也必须解析到该提交。
- 该精确 SHA 有成功的默认分支 push CI。
- 浏览器资产上传完整，名称、字节数、摘要与本次重建结果完全一致，`SHA256SUMS.txt` 与 HTML、ZIP 的摘要一致。将两个桌面安装包的 SHA-256 与对应构建和发布说明核对。
- Pages 为 Actions 构建，发布开关已开启。

预检报告保存在 Actions 的 `release-preflight` artifact。也可在干净的默认分支 checkout 中运行 `npm run release:verify -- v0.5.0`。Pages 配置由 workflow 验证。

## 直接发布

在 GitHub 打开已经通过预检的 `v0.5.0` Release 草稿，点击 **Publish release**。发布时沿用预检通过的提交、文案和资产。

公开事件自动触发 Website workflow。它检出 Release tag，确认主分支 CI 成功，并再次比较资产。验证通过后部署 Pages。发布者可通过网页或使用个人身份运行 `gh release edit v0.5.0 --draft=false` 来触发部署。

部署完成后访问官网、在线应用和公开下载入口，核对 `version.json` 的版本、单文件字节数及 SHA-256。导入 DOCX、PDF 和 PPTX 示例，再将导出的副本离线重开。

## 为公开的 v0.3.0 追加 Windows 安装包

Windows x64 安装包来自后续合入 main 的桌面适配提交。在 Windows 环境构建、安装并完成桌面验收，记录源提交、安装包大小和 SHA-256。main 的 CI 通过后，用 `gh release upload v0.3.0 <安装包路径>` 追加该文件。Release 正文列出安装包名、架构、SHA-256、源提交和 SmartScreen 说明。

保留 v0.3.0 标签指向的原提交，以及已公开的 HTML、ZIP、浏览器校验清单和 DMG。在干净的标签工作树运行 `npm ci` 和 `npm run release:prepare` 重建浏览器资产；使用 main 的校验脚本，把 `HTML_REVIEW_RELEASE_ROOT` 设为标签工作树的绝对路径，执行 `node scripts/verify_release.mjs v0.3.0 --published`。脚本按标签提交核对 CI 和浏览器字节内容，并分别下载桌面安装包核对大小与 GitHub 摘要。Website 手动部署也采用此流程。

## 回退

保留上一份已公开、已验收的源码、资产与校验值。Website workflow 支持手动输入已公开的 `release_tag`，重新部署原版本；它仍要求对应提交的主分支 CI 成功及资产一致。v0.1.0 的远端 Release 仍是草稿，不能把它当作已有线上回退点。

若发布或部署检查失败，停止开放新版本，不覆盖历史资产。修复应使用新提交和新候选；已经公开的版本号不复用来静默替换不同内容。记录失败原因、影响范围、恢复版本和复核结果。
