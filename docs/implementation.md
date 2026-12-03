# 实施记录（2026-12-03）

## 1. 已完成

- **M0**：三种格式（docx/xlsx/pptx）打开、实际编辑、保存回原文件、恢复副本验证通过；8/8 用例。详见 [spike.md](spike.md)。
- **M1**：C# 服务端（原始 TCP HTTP）、端口回退、状态文件、健康检查、实例复用、空闲退出、`--stop`。
- **M2**：会话/token、`/__doc` 同源流式读取、`/__status`、外壳页面、三格式 `documentType` 映射。
- **M3**：`/__save`、`/__recovery`、`/__restore`、`/__discard-recovery`、备份、原子替换、冲突检测、锁定回退、恢复 UI。
  - 保存修复（2026-12-03）：xlsx 单元格仍在编辑态时点保存，`downloadAs` 导出的是未提交模型；桥接页在显式保存前调用 `Asc.editor.wb.closeCellEditor(false)`，恢复副本不打断输入。服务端只对 `/vendor/` 长缓存，桥接页改为 no-cache，并在 `app.html`/`app.js` 用 `?v=2` 绕过旧的长期缓存；编辑器内 `Ctrl+S` 和 `onlyoffice-saveas` 统一接回 `/__save`，服务端日志记录 `save request/body/ok` 便于排查。
- **M4（完成）**：`build.ps1`、`build-slim.ps1`、图标、Inno Setup 脚本。
  - 文件类型图标：`assets\icons\{docx,xlsx,pptx}.ico` + `web\icons\*.svg`，由 `tools\make-icons.py` 生成；三个 ProgID 的 `DefaultIcon` 分别指向对应 ico，顶栏角标/标签页按类型切换；安装器用 `ChangesAssociations=yes` 通知 Shell。
  - 默认应用引导：安装器增加可选复选框（依赖“加入打开方式”），装完打开 `ms-settings:defaultapps`（Win11 带 `registeredAppUser` 深链）；注册 `RegisteredApplications` / `Capabilities\FileAssociations`，不写 `UserChoice`。
  - 全量安装包曾构建为 704,707,695 bytes（约 672 MB，0.1.0）；已从发布目录移除，可用 `build.ps1` 重新生成。
  - **Slim 安装包：267,323,230 bytes（约 255 MB，0.1.0-Slim）**。
  - Slim 资源：**554.0 MB / 2,069 文件**（docx/xlsx/pptx-only）。
  - **安装/卸载已实测**：从桌面运行安装器到 `Desktop\OOPenerInstallTest`，exit 0；安装后 559.3 MB；注册表关联写入、安装目录内 `--serve` 健康检查、卸载清注册表/目录均通过。

## 2.1 Slim 裁剪内容

保留：Word/Excel/PPT 三套 UI、三套内核、`sdkjs/common`（含 `x2t.wasm`）、全部字体、`web-apps/vendor`（去掉 Monaco）。

删除：

- 所有 `resources/help` 帮助文档/截图：约 **481 MB**；
- PDF/Visio 编辑器与内核：约 **70 MB**；
- Monaco：约 **23 MB**。

实测发现：**`sdk-all.js` 不能删除**。删掉后 x2t 在 `x2t_helper.js` 报 `forEach` undefined，文档无法打开；`sdk-all-min.js` 不够。因此 Slim 保留三个 `sdk-all.js`（约 43 MB），最终 554 MB。

Slim 回归：

- docx 打开、编辑“生产外壳测试”、保存、Word 打开：通过；
- xlsx 打开、保存、Excel/openpyxl 读取：通过；
- pptx 打开、保存、PowerPoint/python-pptx 读取：通过。

## 2. 已验证的端到端场景

| 场景 | 结果 |
|---|---|
| 生产外壳打开 docx、点击保存 | 通过；52,993 bytes；Word 可打开 |
| 生产外壳编辑 docx（插入“生产外壳测试”）并保存 | 通过；Word 可读到编辑内容 |
| 生产外壳打开/保存 xlsx | 通过；13,300 bytes；openpyxl 可读，公式保留 |
| 生产外壳打开/保存 pptx | 通过；49,199 bytes；3 页；python-pptx 可读 |
| 恢复副本写入/读取 | 通过 |
| 恢复 UI（刷新后显示恢复提示、点击恢复） | 通过；原文件恢复，恢复副本删除 |
| 端口 8090 被占用 | 自动使用 53263 |
| 实例复用 | 第二次打开复用原服务，未启动新进程 |
| Slim 安装器（桌面） | 安装 exit 0；559.3 MB；HKCU 关联写入 |
| Slim 卸载 | exit 0；ProgID/Applications/OpenWith/Uninstall 键清除；安装目录删除 |
| Slim 安装目录启动 | `--serve` 健康检查 200；app/editor 资源 200 |
| `--stop` | 服务退出，状态文件删除 |
| 空数据目录回退 | 沙箱下回退到安装目录 `data`，备份/恢复可用 |

## 3. 安全校验结果

| 场景 | 结果 |
|---|---|
| `Host: evil` | 403 |
| 错误/篡改 token | 403 |
| 无 token 读取文档 | 403 |
| 路径遍历 | 404 |
| 非 ZIP 内容保存 | 400 |
| 跨源 `Origin` 保存 | 403 |
| 原文件被外部修改后保存 | 409 |
| 只读文件保存 | 403 |
| 原文件被占用 | 200 + `savedAs` 副本，原文件未破坏 |

## 4. 已知问题 / 未完成

1. **安装器在 DSH 工作区内直接运行会失败**：Inno Setup 需要写 `%LOCALAPPDATA%` 和 `HKCU`，工作区/低完整度上下文返回 Error 5。已验证：把安装包复制到桌面后，安装器 exit 0，安装/关联/卸载均成功。今后复制到工作区外或运行安装器前仍需人工确认。
2. **安装器的注册表关联尚未在沙箱内实测**：`.docx/.xlsx/.pptx` 的 `[Registry]` 条目已写入脚本并通过编译；需在正常安装后手动确认“打开方式”。
3. **60 秒恢复定时器**：已实现 `setInterval(..., 60000)`，并通过直接调用 `/__recovery` 与恢复 UI 测试；尚未做一次完整的 60 秒真实等待测试。
4. **复杂文档兼容性**：目前只测了基础中文 docx、公式/图表 xlsx、主题/表格/图片 pptx；修订、批注、目录、分栏、SmartArt、动画/视频等尚未回归。
5. **CSP**：尚未添加；M0 只确认了本地资源加载，没有做“绝对无外部请求”的断网验证。
6. **PDF/Visio**：全量资源已包含，入口未开放。
7. **大文件/内存/冷启动**：未做严格基准。

## 5. 产物

- `dist\OnlyOfficePersonalOpener.exe`（约 50 KB，0.1.0）
- `dist-slim\`（Slim 开发布局，`web` 指向 `..\web-slim`）
- `web-slim\editor\9.3.0.133-...\vendor`（**554 MB / 2,069 文件**）
- `installer\Output\officefile-Setup-0.1.0-Slim.exe`（**约 255 MB**）

## 6. 建议下一步

1. 在正常用户上下文运行 **0.1.0-Slim** 安装器，验证“打开方式”、安装/卸载、注册表清理。
2. 做一次 60 秒真实恢复定时器测试（当前用缩短间隔的 shim 验证过）。
3. 补复杂 docx/xlsx/pptx 回归（M5）。
4. 加 CSP 与断网测试。
5. 视需要开放 PDF/Visio 入口（需要全量 `web`，不使用 Slim）。
