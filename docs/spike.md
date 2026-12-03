# M0 技术验证报告

> 日期：2026-12-03  
> 引擎：`fernfei/OnlyofficePersonal` 9.3.0.133（WASM）  
> 结论：**GO**，进入 M1。

## 1. 目标

证明 ONLYOFFICE Personal 的 WASM 构建可以在本机浏览器里：

1. 打开 `.docx` / `.xlsx` / `.pptx`；
2. 在编辑器里实际修改内容；
3. 通过上游桥接协议拿回编辑后的 `ArrayBuffer`；
4. 写回本地文件后，Word / Excel / PowerPoint 能无修复打开；
5. 能写恢复副本。

## 2. 环境

- Windows 11 家庭版 10.0.26200
- Microsoft Edge（headless，CDP 驱动）
- Node.js 24.21.0（仅测试用）
- Python 3 + `python-docx` / `openpyxl` / `python-pptx`（仅测试/校验用）
- 本机 Microsoft Office（Word / Excel / PowerPoint）
- 上游全量资源：`9.3.0.133-24e34b4f401d86dfb31def637358e2fa/vendor`，1,128 MB / 17,659 文件

## 3. 测试方法

- `spike/server.mjs`：本地同源 HTTP 服务，提供 `/editor/onlyoffice.html`、`/editor/<version>/vendor/*`、`/__doc/<name>`、`/__save/<name>`、`/__recovery/<name>`。
- `spike/parent.html` + `spike/parent.js`：父页面，验证 `onlyoffice-ready → onlyoffice-config → onlyoffice-document-ready` 以及 `onlyoffice-save → onlyoffice-saved` 的二进制保存链路。
- `spike/make_samples.py`：生成中文 docx（标题/正文/表格/图片/页眉页脚）、xlsx（公式/图表/条件格式/冻结窗格）、pptx（主题/表格/图片/备注）。
- `spike/run-m0.mjs`：Edge headless + CDP，自动加载、点击编辑、触发保存，并抓取截图与页面错误。
- 保存后用 `python-docx` / `openpyxl` / `python-pptx` 重新打开校验；再用 Word / Excel / PowerPoint COM 打开一次。

## 4. 结果

| 用例 | 结果 | 证据 |
|---|---|---|
| `docx-save` | PASS | 52,978 bytes；`PK` 头；`word/document.xml` 存在 |
| `docx-edit-save` | PASS | 输入“M0编辑测试”，保存后 `python-docx` 与 Word 都能读到 |
| `docx-recovery` | PASS | 52,978 bytes，恢复副本可被 `python-docx` 打开 |
| `docx-recovery-timer` | PASS | 编辑后 3 秒间隔连续写入恢复副本（测试值；正式版 60 秒） |
| `xlsx-save` | PASS | 13,300 bytes；`xl/workbook.xml` 存在 |
| `xlsx-edit-save` | PASS | 把 B3 从 10 改为 99；Excel 打开后 B3=99，公式仍在 |
| `pptx-save` | PASS | 49,189 bytes；`ppt/presentation.xml` 存在 |
| `pptx-edit-save` | PASS | 标题加入“M0编辑测试”；PowerPoint 打开 3 页 |

汇总：**8/8 通过**。

### 4.1 Office 打开验证

- Word：`Documents.Open` 成功，`hasEdit=True`，无“需要修复”提示。
- Excel：`Workbooks.Open` 成功，`B3=99`，2 个工作表。
- PowerPoint：`Presentations.Open` 成功，3 页。

> 注：Word 在关闭时出现一次 COM RPC 报错，但打开/读取已经成功；这是 Office COM 退出阶段的问题，不影响文件本身。测试结束后已清理 Office 进程。

### 4.2 截图

M0 的截图曾保存在本地 `spike/shots/`，该目录属于测试产物、未纳入版本库；需要时可用 `spike/make_samples.py` 重新生成样例，再运行 `spike/run-m0.mjs` 抓取。

## 5. 关键结论

1. **WASM 编辑器可运行**：不需要 Document Server、WSL、Docker 或管理员权限；静态资源 + 本地 HTTP 服务即可。
2. **同源加载可行**：`document.url` 指向本地 `/__doc/...`，x2t 直接 fetch，没有跨域问题。
3. **保存链路可行**：父页面发 `onlyoffice-save`，桥接页 `downloadAs(fileType)`，`onlyoffice-saved` 返回 `ArrayBuffer`；三种格式都拿到了完整 OOXML 包。
4. **编辑可落盘**：docx 插入文字、xlsx 改单元格、pptx 改标题都写回了原文件。
5. **恢复副本可行**：同一保存链路可以写到 recovery 目录，不触碰原文件。
6. **Office 兼容**：保存后的三种文件都能被本机 Office 直接打开。

## 6. 已知限制 / 待后续验证

- 本次只测了“基础中文文档”；复杂 docx（修订、批注、目录、分栏、文本框、SmartArt）、复杂 xlsx（透视表、外部链接）、复杂 pptx（动画、切换、视频）尚未覆盖，放到 M5 兼容性回归。
- 恢复副本测试用的是 3 秒间隔；正式版按 60 秒实现，并加“无新编辑则跳过”“大文件退避”。
- 尚未在正式 C# 服务上验证 token、保存备份、`File.Replace`、锁文件回退；这些属于 M3。
- 尚未加 CSP / 断网测试；M0 只确认了本地静态资源加载，不能据此断言“绝对无外部请求”。M2/M5 要加 CSP 并用请求日志验证。
- 冷启动时间未做严格基准；从日志看本机加载在数秒级，M5 再量化。

## 7. Go / No-Go

**GO。**

理由：三种格式都能打开、实际编辑、保存回原文件，且 Office 能无修复打开；恢复副本链路也通。没有出现需要停止执行的架构性阻塞。

## 8. 下一步

进入 M1：C# 服务骨架（端口/状态/健康检查/静态文件/空闲退出）。M1 不直接复用 spike 的 Node 服务，但会复用已经验证过的路由与头处理策略。
