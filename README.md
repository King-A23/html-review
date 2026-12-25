# HTML Review

## 在页面上圈出问题，让 agent 知道改哪里。

打开 HTML、Word（DOCX）、PowerPoint（PPTX）或 PDF，在预览中的文字、图片或区域上写下修改意见。HTML Review 将**原文、目标位置和上下文**一起交给人或 coding agent；改完后读取返回文件，核对结果，继续下一轮。

**[立即体验 →](https://king-a23.github.io/html-review/app.html?demo=1)** · **[查看发布与下载 ↓](https://github.com/King-A23/html-review/releases)** · [完整官网](https://king-a23.github.io/html-review/)

下载后用浏览器打开即可使用，无需安装、登录、启动服务器或配置 AI 服务。界面目前为中文，面向 Windows、macOS 和 Linux 的现代桌面浏览器；推荐 Chrome 或 Edge。

**v0.5.0** 重绘了夜航之外的六套主题，从欢迎页到批注栏都有各自的设计。打开文档后，原稿保留自己的颜色。[查看六套主题](docs/media/themes-v0.5.0.png) · [本版更新](docs/releases/v0.5.0.md)

![HTML Review 的 Word 与 PDF 真实批注操作](docs/media/documents-demo.gif)

[旧版 HTML 流程演示视频](https://king-a23.github.io/html-review/media/launch.mp4) · [分享封面](docs/media/social-preview.png) · [English](README.en.md) · [快速开始](docs/QUICKSTART.md) · [Windows 使用](docs/WINDOWS.md)

## 从“这里要改”到可以执行的修改任务

| 想改什么 | 怎么指出目标 |
| --- | --- |
| 一句话 | 拖选文字，写出替换文案或修改要求。 |
| 图片、按钮、卡片 | 点选元素；需要时选中父级容器。 |
| 一页幻灯片或打印页 | 选择 PPTX 幻灯片、HTML 已有的页区块或 PDF 的物理页。 |
| PPTX 图表、表格或组合 | 对可识别的对象可选中数据点、单元格或组合内的子对象。 |
| PDF 图表、图片或扫描页 | 使用区域模式框选目标。 |
| 全文结构或布局 | 写整体意见，说明条件和预期效果。 |

批注保留选中内容、相邻上下文和定位线索，帮助区分重复文字与相似区块。源页面改变后，定位会提示目标是否确认、有歧义或缺失，便于核查。

## 三步开始

1. **打开文档。** 点击**打开文档**选择 HTML、DOCX、PPTX 或 PDF；HTML 带本地资源时使用**导入文件夹**。可从[文档示例](examples/documents/README.md)体验新格式。
2. **写下意见。** 选好文字、对象、区域或页面后，选**修改要求**让 agent 动手，或选**讨论**请 agent 在这里回答问题。DOCX 提供连续预览，无单页模式。
3. **交给 agent，再核对。** 点击**交给 agent**复制修改任务或**下载交接包**，自行附给 agent。收到返回文件后在顶部或「更多」中点**agent 已返回文件**，读取修改后的文档并导入处理记录 JSON，再逐条复核，或点击**一键确认**接受本批已完成的意见。复核文字批注时可以直接对照原句和当前版本，点击**在文档中定位**查看改后的文字。在某句话后补写段落时，复核页会并排显示原句和已定位的新增文字，点**定位新增内容**可直接跳到该段。原句已删除且能确认位置时，可查看删除处附近的文字；位置不明确时会提示人工核对。待处理意见会保留，批量确认可撤销。**保存副本**用于另存备份。
需要同时查阅几份文档时，点**多文档**。打开文档后，这个入口在左上角的文件名菜单里。桌面版可以一次选择多份文件，每份在独立窗口打开；浏览器版可逐份另开标签页。每份文档单独保留批注、讨论和草稿。

只讨论时，把 agent 返回的**处理记录 JSON**导入即可。点**查看讨论回复**可读到原问题及回复，点原问题会跳到对应位置；用**追问**可发起下一轮。要采用回复中的建议，点**按此方案修改**。若回复列了几个方案，可先选中想采用的文字。确认要求后，原讨论会保留，新要求会加入下一次交接；如果原位置有变化，页面会请你核对。

工具只读取原文件，不会覆盖它，也不会自动调用 agent。下载的 `.review.html` 可以直接打开继续编辑。本机自动保存用于恢复草稿，长期保留或跨设备使用请下载副本。

打开文档后，点左上角的文件名可打开其他文档、导入文件夹或**保存副本**。点右上角 **⋯** 可查看流程、导入处理记录。窄屏的设置和刷新也在这里。

右栏默认展开。写整份文档的意见时，按 `⌘ / Ctrl + Enter` 保存后可以直接接着写。点「添加批注」旁的**收起**可腾出空间看记录，草稿和所选原文会保留。顶部的侧栏图标单独控制整栏。

首次打开默认使用**夜航**。在 **设置 → 工作区 → 界面风格** 可切换夜航、瑞士、书页、图录、蓝印、剪纸和山岚。已有的外观和编辑区折叠偏好会保留在本机。夜航的星环、瑞士的折页和蓝印的三叶结在欢迎页跟随鼠标。打开文档后，封面动效停止，原稿保留自己的颜色。开启系统「减少动态效果」即可使用静态画面。

## 保存与交接

| 保存格式 | 适合什么场景 |
| --- | --- |
| `.review.html` | 完整可编辑副本，包含工具、原文档、已导入 HTML 资源和批注；直接打开继续审阅。 |
| `.review.html.gz` | 压缩后的完整副本；解压后打开。 |
| `.review.json` | 交给 agent 的轻量批注；同时提供原文档及 HTML 资源；DOCX / PPTX / PDF 可与哈希匹配的原文件配对恢复。 |

**下载交接包**将原文档、HTML 资源、轻量批注和 `review/TASK.md` 一起打包；普通副本备份不算交接。agent 可用仓库中的 `scripts/inspect_review.py` 读取批注并核对原文件版本，再用 `scripts/update_review.py` 按批注 ID 回传处理结果。只读提取后的批注和元数据，避免把完整副本或 Base64 放进上下文。已关联文件夹时，重载会读取对应的结果文件；也可手动导入。意见更新后重新进入待处理，旧回报不能关闭新意见。

[交接提示词](AGENT_PROMPT.md) · [agent 结果接口](docs/AGENT_RESULTS.md) · [格式与定位字段参考](docs/REFERENCE.md#下载的副本包含什么)

## 支持范围与边界

HTML 主要面向**独立 HTML**，以及所选文件夹内带相对 CSS、图片和脚本的页面。只导入可信文件；页面脚本可以运行，网络资源仍可能联网。选择文件夹时只收录本页面需要的文件，分享副本也会分享这些资源。

- DOCX 支持文字、段落、表格和图片审阅，预览不还原 Word 分页与完整排版；不将意见写回为 Word 原生批注。复杂域、文本框、修订及特殊格式可能无法完整显示。
- PPTX 在本机静态预览。可以选中文字、点选对象、框选区域，或批注单页与整份演示。对可识别的表格、图表和组合，可进一步选中单元格、数据点或子对象；复杂效果和缺少字体会影响预览。支持与改稿逐条对照，播放动画和原生 PowerPoint 评论不在静态审阅范围内。参见[幻灯片审阅样稿](examples/presentations/README.md)。
- PDF 保留原页显示，支持文字、区域、单页与整体批注；扫描页使用区域框选，当前无 OCR。修改可能需要另附 DOCX、HTML 或设计稿等可编辑源。
- 原始 HTML / DOCX / PPTX / PDF 上限 **20 MiB**；文件夹合计 **50 MiB / 500 个文件**，HTML 单资源 **40 MiB**；PDF 和 PPTX 各最多 1000 页；批注 HTML 重新导入上限 **100 MiB**。
- 服务器接口、ES 模块依赖、嵌套 iframe、跨页跳转及需要原站点同源环境的应用，可能无法完整重现。导入文件夹不会启动服务器或构建项目。
- 单页模式需要页面已有分页结构。图片文字、canvas、Shadow DOM 和跨 iframe 内容无法像普通文字一样定位。
- Chrome、Edge 可通过文件选择器保留只读文件关联；其他浏览器重载时可能需要重新选择文件。本机恢复依赖浏览器存储，每个工具地址保留最近一个工作区，暂不支持多人协同编辑。

更多保存行为、快捷键、编码、资源处理和定位限制见[完整参考](docs/REFERENCE.md)。

## 文档与示例

[快速开始](docs/QUICKSTART.md) · [Windows / PowerShell](docs/WINDOWS.md) · [macOS 桌面版](docs/MACOS.md) · [完整参考](docs/REFERENCE.md) · [验证记录](VERIFICATION.md) · [版本历史](CHANGELOG.md)

示例文件包括 [DOCX](examples/documents/review.docx)、[PDF](examples/documents/review.pdf) 和 [PPTX](examples/presentations/README.md)。[Word 与 PDF 示范批注及操作](examples/documents/README.md) · [真实操作短录屏](docs/media/documents-demo.mp4)

HTML 示例：[独立页面](examples/demo.html) · [已有分页](examples/pages.html) · [带本地资源](examples/with-assets/index.html) · [可编辑批注副本](examples/demo.review.html)

浏览器可用单文件 HTML，ZIP 套件另含示例、使用说明和交接脚本。Release 还提供 Apple Silicon 桌面安装包与浏览器版校验文件。[v0.5.0 Release](https://github.com/King-A23/html-review/releases/tag/v0.5.0)
## Windows 桌面版

Windows x64 安装包支持从资源管理器打开文档、在独立窗口审阅多份文件，以及保存副本和恢复批注。安装包未签名，首次运行可能触发 SmartScreen；SHA-256 见 Release 正文。[v0.5.0 下载](https://github.com/King-A23/html-review/releases/tag/v0.5.0) · [Windows 安装与构建](docs/WINDOWS.md)

## macOS 桌面版

macOS 桌面测试版支持 Finder 打开、拖入文件、原生保存和重启后恢复。默认构建面向 Apple Silicon，当前安装包未使用 Developer ID 签名，亦未通过 Apple 公证。可用 `npm run desktop:dev` 本地启动，或用 `npm run desktop:dist` 生成安装包。[macOS 使用与构建](docs/MACOS.md) · [发布流程](docs/RELEASE_PROCESS.md)

## 开发与反馈

开发需 Node.js 22.13+、Python 3.8+；成品工具无需这些运行环境。`npm ci` 后运行 `npm run build`、`npm run check` 和 `npm test`。文档功能发布门槛为 `npm run test:documents`（17 套必跑检查），依赖安装见[开发参考](docs/REFERENCE.md#开发与测试)。浏览器测试与可选命令行入口见[开发参考](docs/REFERENCE.md#开发与测试)；Windows 操作见[专门说明](docs/WINDOWS.md)。

项目按 MIT 许可证发布。当前为公开测试版，界面和数据接口可能调整。反馈问题时，请附操作系统及浏览器或桌面应用版本、复现步骤和可公开的最小文档示例。[MIT 许可证](LICENSE) · [GitHub Issues](https://github.com/King-A23/html-review/issues)

Windows 桌面与浏览器的测试环境和结果见[验证记录](VERIFICATION.md)。
