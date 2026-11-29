# macOS 桌面版

HTML Review 桌面版使用 Electron，离线运行，复用网页版本的 HTML、DOCX、PPTX、PDF 预览、批注和 agent 交接流程。浏览器版仍可直接打开 `index.html` 使用。

## 本机使用

下载 Apple Silicon（arm64）版 DMG，打开后将 HTML Review 拖入「应用程序」。这是可选桌面测试版，安装包未使用 Developer ID 签名，亦未通过 Apple 公证。可用浏览器打开离线 HTML 版。[下载 macOS 安装包](https://github.com/King-A23/html-review/releases/download/v0.3.0/HTML-Review-0.3.0-arm64.dmg) · [其他下载](https://github.com/King-A23/html-review/releases/tag/v0.3.0)

- 「文件 → 打开文档」或 `⌘O`：选择 HTML、DOCX、PPTX、PDF 或轻量批注 JSON。
- 「文件 → 通过路径打开」或 `⌥⌘O`：粘贴完整文件路径，按回车打开。欢迎页也有「通过路径打开」入口。普通系统选择器中可按 `⇧⌘G` 输入路径。
- 「文件 → 导入文件夹」或 `⌘⇧O`：导入带 CSS、图片等本地资源的 HTML 文件夹。
- 点击「多文档 → 在新窗口打开文档」可以多选文件，每份文档独占一个窗口。已有窗口保留自己的批注、草稿和文件关联。
- 直接拖入文档，或在 Finder 使用「打开方式 → HTML Review」。
- `⌘S` 或「文件 → 保存副本」（`⌘⇧S`）：通过原生保存对话框导出。原文件保持只读；选择既有保存路径时，系统会要求确认覆盖。
- 「读取返回文件」：读取更新后的文档并导入 agent 处理记录。通过原生选择器建立的文件或文件夹关联可在重启、恢复工作区后继续重载。

退出后再次打开，选择「继续上次审阅」恢复批注与草稿。拖入文件使用已有浏览器导入逻辑，首次重载时需用选择器建立文件关联。

应用的草稿、偏好和已授权文件路径保存在 `~/Library/Application Support/HTML Review/`。文件授权仅用于读取；移动或删除原文件后需重新选择。副本和交接包不包含机器路径授权。

## 构建与验证

需要 Node.js 22.13+；`npm ci` 后执行：

```sh
npm run desktop:dev     # 构建网页并启动桌面版
npm run test:desktop    # 本地授权边界及 Electron 集成测试
npm run desktop:pack    # 生成 .app
npm run desktop:dist    # 生成 .app、DMG 与 ZIP
npm run test:desktop:packaged # 验证打包后的 .app（构建后执行）
```

可打开本地构建生成的 `dist/desktop/mac-arm64/HTML Review.app`，或用同目录下的 DMG 安装。图标来自项目已有的 `site/favicon.svg`。

当前默认只构建本机 arm64 版本；Intel 版本可用 `npm run build && npx electron-builder --mac dmg zip --x64` 构建，发布前需在 Intel Mac 单独验证。

需要使用 Developer ID 签名和 Apple 公证时，配置开发者证书与公证并重新打包。`package.json` 中的 `build.mac.identity` 当前为 `null`，签名构建时需移除此项或指定证书身份。

## 隔离边界

桌面主窗口关闭 Node.js 集成并启用 context isolation 与 sandbox。导入的 HTML 在不具备同源权限的 sandbox iframe 中预览。PPTX 在本机解析，静态呈现幻灯片与对象。主进程只接受固定应用页面的主框架请求；读取只接受由原生选择器、独立路径输入窗口或 Finder 打开事件颁发的不透明授权令牌。文件夹遍历跳过软链接，读取时再次校验真实路径范围。

已有文档大小和格式限制继续适用。文档内远程资源仍可能联网；原始 HTML 中的脚本行为与浏览器版一致。
