# Windows 使用

## 安装 Windows 桌面版

在 v0.3.0 的下载列表中选择 `HTML-Review-0.3.0-x64-setup.exe`。这是面向 Intel 和 AMD 64 位 PC 的 Electron 桌面版，也可在支持 x64 应用的 Windows 11 ARM64 上运行。[v0.3.0 下载与 SHA-256](https://github.com/King-A23/html-review/releases/tag/v0.3.0)

运行安装包前，可在下载目录用 PowerShell 核对文件。安装包的 SHA-256 列在 Release 正文；同页的 `SHA256SUMS.txt` 只列浏览器 HTML 和 ZIP。

```powershell
Get-FileHash .\HTML-Review-0.3.0-x64-setup.exe -Algorithm SHA256
```

安装包未使用代码签名证书，Windows SmartScreen 可能显示“Windows 已保护你的电脑”或“未知发布者”。确认来源和摘要后，可选择“更多信息 → 仍要运行”。双击安装到当前用户账户，从开始菜单打开 HTML Review。卸载入口为“设置 → 应用 → 安装的应用 → HTML Review”。

| 要做的事 | Windows 桌面操作 |
| --- | --- |
| 打开文档 | 按 `Ctrl+O` 选择 HTML、DOCX、PPTX、PDF 或批注 JSON。 |
| 粘贴路径 | 按 `Ctrl+Alt+O`，输入完整盘符或 UNC 路径，如 `C:\报告\季度 分析.pdf` 或 `\\server\share\季度 分析.pdf`。支持带引号的路径。 |
| 同时审阅多份文档 | 按 `Ctrl+N` 选择文件，在独立窗口打开。 |
| 打开含本地资源的 HTML | 按 `Ctrl+Shift+O` 选取包含入口 HTML 和资源的文件夹。 |
| 导出与恢复 | 按 `Ctrl+Shift+S` 保存可离线重开的审阅副本。重新启动后选择「继续上次审阅」恢复本机批注和草稿。 |

安装后，可在资源管理器右键文件，选择“打开方式 → HTML Review”。支持 `.html`、`.htm`、`.xhtml`、`.docx`、`.pptx`、`.pdf`、`.json`。如需双击打开，可在 Windows 的“默认应用”中为所需扩展名选择 HTML Review。仅在审阅批注时选择 JSON，其他应用也使用该扩展名。

## 直接打开，无需安装

下载 `html-review.html`，或解压完整 ZIP 后打开 `index.html`。右键选择“打开方式”，使用当前版本的 Microsoft Edge 或 Google Chrome。如果 HTML 默认关联到编辑器，请明确选择浏览器。

日常批注不需要 Node.js、Python、管理员权限或本地服务器。请使用普通浏览器窗口，隐私窗口不属于持久文件关联和本机恢复的支持范围。通过**打开文档**选择 HTML、DOCX、PPTX 或 PDF，导入文件夹、选择目标、保存与下载副本的操作与其他平台一致。页面带相对图片、样式或脚本时，选择包含入口与资源的文件夹；不要只选择一个 HTML。

Windows 使用 `Ctrl+O` 打开、`Ctrl+S` 下载副本、`Ctrl+Enter` 保存批注、`Ctrl+Z` 撤销，`Ctrl+Shift+Z` 重做。输入框使用浏览器原生文字撤销。完整快捷键可在右上角设置中查看。

agent 修改原文件后，在**读取返回文件**中读取修改后的文档，或点击“重载页面”。已通过 Edge/Chrome 的文件选择器关联源文件或目录时可直接读取最新内容；浏览器可能要求再次授权。下载的副本只带快照，首次重载需选择对应源文件或文件夹。

## PowerShell：交给 agent 与接收结果

只有辅助脚本需要 Python 3.8+。以下命令在解压包的 `html-review` 文件夹或源码仓库根部运行；路径包含空格时保留引号。使用 [Python 的 Windows 启动器](https://docs.python.org/3.12/using/windows.html#python-launcher-for-windows)时，命令为 `py -3`；如果没有启动器而 `python --version` 显示 Python 3，可将 `py -3` 换成 `python`。

```powershell
py -3 scripts/inspect_review.py "C:\Reports\经营 分析.review.json" "C:\Reports\经营 分析.html"
py -3 scripts/update_review.py "C:\Reports\经营 分析.review.json" --id "批注-ID" --status resolved --summary "已修改指定文案并核对布局。" --output "C:\Reports\经营 分析.review-results.json"
```

将 `--id` 替换成实际批注 ID。关联整个 `C:\Reports` 文件夹后，重载会读取原文档（HTML / DOCX / PPTX / PDF）旁边对应的 `.review-results.json`。只关联单个文档时，请在返回步骤点击**导入处理记录 JSON**。记录、版本保护和重复回报去重见 [结果接口](AGENT_RESULTS.md)。

脚本输出采用 UTF-8，支持中文与 emoji。批注的相对资源路径在导出中统一使用 `/`，不携带磁盘盘符或绝对路径。

## 可选：开发、测试与命令行入口

桌面开发请使用包含 Windows 构建配置的源码（main 分支）、Node.js 22.13+ 和 Python 3.12。在项目根目录运行：

```powershell
npm ci
npx playwright install chromium
npm run check
npm test
npm run test:desktop
npm run test:multi-document
npm run desktop:dist:win
npm run test:desktop:packaged
```

安装包在 `dist/desktop/` 中。可用 `npm run desktop:pack:win` 单独生成解包目录。浏览器与交接工具的其他检查如下。

```powershell
npm run test:e2e
npm run test:reload
npm run test:results
py -3 -m pip install -r tests/pdf-requirements.txt
npm run test:documents
npm run release:prepare
```

文档集中检查为 17 套必跑套件。PDF 视觉测试还需要 Poppler（`pdftoppm` 在 PATH 中）和中文字体；缺少依赖时应补齐后验收，不能把跳过检查算作通过。浏览器可用 `BROWSER_PATH` 指定可执行文件；reading-tools 套件也支持 `BROWSER_CHANNEL`。

测试与打包会自动查找 Python。安装多个 Python 时，可指定解释器的实际可执行路径，值中无需再嵌入引号或启动参数：

```powershell
$env:PYTHON = 'C:\Program Files\Python312\python.exe'
npm run release:prepare
```

可用 `npm link` 注册 `html-review`，再运行：

```powershell
html-review "C:\Reports\经营 分析.html"
html-review "C:\Reports\经营 分析.review.html"
html-review "C:\Reports\经营 分析.html" --no-open
```

自动打开使用 Windows 的默认 HTML/URL 关联，不经过命令 shell。命令支持中文、空格路径及正确编码的 `file:` URL；访问网络共享路径仍需操作系统已授予共享读取权限。

如果 PowerShell 提示禁止执行 `npm.ps1` 或 `html-review.ps1`，可使用对应的 `npm.cmd`、`npx.cmd`、`html-review.cmd`，无需更改系统执行策略。也可直接运行 `node bin/html-review.mjs "C:\Reports\经营 分析.html"`。

## 校验下载文件

```powershell
Get-FileHash .\html-review.html -Algorithm SHA256
Get-FileHash .\html-review-v0.3.0.zip -Algorithm SHA256
```

与 `SHA256SUMS.txt` 逐项比对。SHA-256 用于确认文件一致性，不是数字签名。

## 安装版验收

在已登录桌面且尚未安装 HTML Review 的 Windows 测试账户中，完成上述构建后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tests\desktop-installer.smoke.ps1 -Interactive
```

脚本在临时目录安装实际的 x64 程序，检查七种文件关联，用安装版完成文档与批注冒烟，随后验证窗口图标、原生文件对话框快捷键和资源管理器使用的“打开方式”命令，最后卸载并检查注册项。该参数需要一个可接收键盘输入的 Windows 桌面。若系统阻止自动切换前台，脚本会等待最多 90 秒，此时可用 Alt+Tab 选中测试用的 HTML Review 窗口。
