# HTML Review

## Point to the problem. Give your agent the context to change it.

Open HTML, Word (DOCX), PowerPoint (PPTX) or PDF and leave feedback on text, images or regions in the preview. HTML Review preserves **the original content, target and surrounding context** for a person or coding agent. Read the returned document, check the result and continue the review.

**[Try it now →](https://king-a23.github.io/html-review/app.html?demo=1)** · **[Releases and downloads ↓](https://github.com/King-A23/html-review/releases)** · [Website](https://king-a23.github.io/html-review/)

Download the file and open it in your browser. No installation, account, server or AI configuration is required. **The interface is currently in Chinese.** Modern desktop browsers on Windows, macOS and Linux are the target; Chrome or Edge is recommended.

**v0.5.0** redesigns the six themes alongside Night, from their opening artwork to the annotation sidebar. Documents keep their original colors. [Compare the themes](docs/media/themes-v0.5.0.png) · [Release notes](docs/releases/v0.5.0.md)

![Review Word and PDF documents, save feedback and hand off the original files](docs/media/documents-demo.gif)

[Previous HTML workflow video](https://king-a23.github.io/html-review/media/launch.mp4) · [Sharing cover](docs/media/social-preview.png) · [中文](README.md) · [Quick start](docs/QUICKSTART.md) · [Windows guide](docs/WINDOWS.md)

Use **多文档** to open documents side by side in independent desktop windows or browser tabs. Each workspace keeps its own annotations and draft. Select **讨论** on a passage to ask a question. Import the agent’s results JSON to read the reply at that passage, then select **追问** to continue the conversation. To turn an answer into an edit, select **按此方案修改** on the reply. You can highlight one proposal first and edit the wording before confirming. The new request keeps its location and goes into the next handoff. The original discussion remains available. If the location has changed, the app asks you to confirm it.

## Feedback with a target

| What needs changing | How to identify it |
| --- | --- |
| A sentence | Select the text and describe the replacement. |
| An image, button or card | Click the element; select its parent container if needed. |
| One existing slide or print page | Select the page block already present in the HTML. |
| The whole document | Describe the structure or layout change and its conditions. |

Annotations retain the selected content, nearby context and DOM clues to distinguish repeated text or similar sections. After a source change, locating an annotation reports confirmed, ambiguous or missing targets so you can check the match.

## Start in three steps

1. **Open a document.** Click **打开文档** for HTML, DOCX, PPTX or PDF. Use **导入文件夹** for HTML with local resources. Try the [document samples](examples/documents/README.md).
2. **Add feedback.** Select text, an element, a PDF or PPTX region, a page or the whole document, then click **保存批注**. DOCX uses a continuous preview without page mode.
3. **Hand it off and check.** Click **交给 agent** to copy a task or download a handoff ZIP, then attach the materials to your agent. Use **agent 已返回文件** in the toolbar or the **⋯** menu to read the edited document and import its result JSON before reviewing each change. **保存副本** saves a backup.
The tool reads the original file without overwriting it and does not call an agent automatically. Open a downloaded `.review.html` directly to continue editing. Local browser recovery helps with drafts; download a copy for long-term retention or another device.

After opening a document, click its name for file commands, including **保存副本** and **多文档**. The **⋯** menu holds the review steps and result import. It also holds settings and refresh on small screens.

For whole-document comments, press `Ctrl+Enter` or `⌘+Enter` to save and keep typing. **收起** beside the editor title collapses only the editor and keeps the draft and selection. The toolbar sidebar button hides the entire panel.

New workspaces default to **夜航** (Night Flight). Choose any of seven themes under **设置 → 工作区 → 界面风格**. Saved theme and editor collapse preferences stay on your device. Preview each cover in Settings. The ringed planet, folded paper and trefoil knot respond to pointer movement, with still images available when WebGL is unavailable or reduced motion is on. Opening a document stops the renderer and preserves the document’s original colors.

## Save and hand off

| Export | Use |
| --- | --- |
| `.review.html` | Complete editable copy with the tool, source, imported resources and annotations. Open it directly. |
| `.review.html.gz` | Compressed complete copy. Extract before opening. |
| `.review.json` | Lightweight annotations for an agent. Provide the source and HTML resources alongside it; DOCX / PPTX / PDF can restore a workspace when paired with a source matching the recorded hash. |

The handoff ZIP includes the original document, imported HTML resources, lightweight annotations and `review/TASK.md`. Saving an ordinary backup does not mark a handoff. Agents can use `scripts/inspect_review.py` to extract annotations and check the source version, then `scripts/update_review.py` to return results by annotation ID. Read the extracted data rather than placing the full copy or Base64 in the agent’s context. Reloading an associated folder also reads its matching result file; manual result import is available. Updated feedback becomes pending again, and old results cannot close newer feedback.

[Handoff prompt](AGENT_PROMPT.md) · [Result protocol](docs/AGENT_RESULTS.md) · [Data and target reference](docs/REFERENCE.md#下载的副本包含什么) — detailed guides are in Chinese.

## Supported documents and limits

The main target is **self-contained HTML**, including local relative CSS, images and scripts imported from a folder. Import trusted HTML only: page scripts can run and network resources may make requests. Choose a folder containing only the intended files; sharing the review copy shares those bundled resources too.

- DOCX supports text, paragraphs, tables and images in a reading preview. It does not reproduce Word pagination or full layout, or write native Word comments. Complex fields, text boxes and special formatting may be incomplete.
- PPTX supports static slide review, including text, objects, table cells, chart data points and cached SmartArt nodes. Returned decks support side-by-side checks and jumps to revised passages. [Example decks](examples/presentations/README.md)
- PDF supports text, region, physical-page and whole-document feedback. Scanned pages use region selection; OCR is unavailable. Editing may require a separate editable source such as DOCX, HTML or a design file.
- Original HTML / DOCX / PPTX / PDF: **20 MiB**; PDF and PPTX: **1000 pages**. Folder: **50 MiB / 500 files**, with **40 MiB** per resource. Review HTML reimport: **100 MiB**.
- Server APIs, ES module dependencies, nested iframes, cross-page navigation and apps requiring the original origin may not reproduce fully. Folder import does not start a server or build a project.
- Page mode requires existing page blocks. Image text, canvas, Shadow DOM and cross-iframe content cannot be targeted like ordinary DOM text.
- Chrome and Edge can retain read-only source associations through the file picker; other browsers may ask you to select files again on reload. Local recovery depends on browser storage, keeps the latest workspace per tool address and does not provide collaborative editing.

See the [full reference](docs/REFERENCE.md) for encoding, resource handling, shortcuts, saving behavior and positioning limits.

## Documentation and examples

[Quick start](docs/QUICKSTART.md) · [Windows / PowerShell](docs/WINDOWS.md) · [macOS desktop](docs/MACOS.md) · [Full reference](docs/REFERENCE.md) · [Verification](VERIFICATION.md) · [Changelog](CHANGELOG.md)

Try the [DOCX](examples/documents/review.docx), [PDF](examples/documents/review.pdf), and [PPTX](examples/presentations/README.md) samples. [Word and PDF sample annotations](examples/documents/README.md) · [Recorded browser demo](docs/media/documents-demo.mp4)

HTML examples: [standalone page](examples/demo.html) · [existing pages](examples/pages.html) · [local resources](examples/with-assets/index.html) · [editable review copy](examples/demo.review.html)

The Apple Silicon DMG supports opening from Finder, native save dialogs, and workspace recovery. The macOS installer has no Developer ID signature or Apple notarization. [v0.5.0 release downloads](https://github.com/King-A23/html-review/releases/tag/v0.5.0) · [macOS setup](docs/MACOS.md) · [Publication and rollback process](docs/RELEASE_PROCESS.md)

The Windows x64 installer supports File Explorer’s Open with menu, multi-window review and workspace recovery. It is unsigned and may trigger SmartScreen. The release notes include its SHA-256 digest. [v0.5.0 downloads](https://github.com/King-A23/html-review/releases/tag/v0.5.0) · [Windows setup and build instructions](docs/WINDOWS.md)

## Development and feedback

Development requires Node.js 22.13+ and Python 3.8+; the standalone tool requires neither. Run `npm ci`, then `npm run build`, `npm run check` and `npm test`. Rebuild and commit `index.html` with source changes. Browser suites and the optional CLI are documented in the [development reference](docs/REFERENCE.md#开发与测试). The document release gate is `npm run test:documents` (17 mandatory suites); see the development reference for Python, font and Poppler dependencies. Each Release links to actual Windows / Linux, Node 22.13 / 24, Windows Edge and document CI runs.

The project is a public beta under the MIT license. The interface and data APIs may evolve. When reporting an issue, include your operating system and browser or desktop app version, reproduction steps and a shareable minimal document example. [MIT license](LICENSE) · [GitHub Issues](https://github.com/King-A23/html-review/issues)

See the [verification record](VERIFICATION.md) for the tested Windows configurations.
