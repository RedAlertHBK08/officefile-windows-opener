# ONLYOFFICE Personal Opener — 开发计划

> 状态：可行性分析完成，等待 M0 技术验证后进入实现  
> 日期：2026-12-03  
> 目标平台：Windows 10/11 x64  
> 参考项目：`..\pdfjs-windows-opener`（PDF.js 打开器）  
> 编辑器引擎：`fernfei/OnlyofficePersonal` 9.3.0.133（WebAssembly 版 ONLYOFFICE）  
> 资源策略：**Slim docx/xlsx/pptx-only**（约 554 MB；全量构建仍可用）  
> 文档格式：**`.docx` / `.xlsx` / `.pptx`**（MVP 三种格式）  
> 恢复策略：**编辑期间每 60 秒写恢复副本**（不覆盖原文件）  
> 版本规则：程序版本固定为 **0.1.0**，仅按用户手动指定变更；本文档的 `0.x` 是计划修订号，不是程序版本。  
> 实施状态（2026-12-03）：M0 通过（8/8）；M1–M4 已完成（Slim 安装包约 255 MB，桌面安装/关联/卸载已实测）；M5 部分完成。M0 结果见 [docs/spike.md](docs/spike.md)，实施记录见 [docs/implementation.md](docs/implementation.md)。

---

## 1. 结论

**可行，但需要先做一次 M0 验证。**

可行的方案不是官方 ONLYOFFICE Document Server，而是 **ONLYOFFICE Personal 的 WASM 构建**：编辑器的 HTML/JS/WASM 全部由本地 exe 内置的 HTTP 服务提供，浏览器在**同源**页面里完成文档的解析、编辑和导出。这样就不需要 WSL、Docker、Linux 虚拟机、数据库、Redis、RabbitMQ，也不需要管理员权限或常驻 Windows 服务。

它不只解决 docx：**同一个构建里已经包含 Word、Excel、PowerPoint 三个编辑器**（`documenteditor` / `spreadsheeteditor` / `presentationeditor`）以及统一的 `x2t.wasm` 转换引擎。因此 `.xlsx` 和 `.pptx` 的编辑不是在 docx 之外另加一套东西，而是同一套资源、同一套桥接协议、同一套保存链路，只是 `documentType` 和保存校验不同。

它与 PDF 阅读器的相似点：

- 单个 exe，打开文件时按需启动内置 HTTP 服务；
- 只绑定 `127.0.0.1`，浏览器访问 `http://127.0.0.1:<port>/`；
- 端口优先固定值，被占用时回退到系统分配的空闲端口；
- 通过 `state\server.txt` + 健康检查复用已运行实例；
- 空闲自动退出，不常驻后台；
- 打开文件时**不复制到临时目录**，HTTP 路由直接从原路径流式读取；
- 保存时原子替换原文件，并保留备份；
- Inno Setup 按用户安装，注册“打开方式”，可选自签名；
- 运行时不依赖 Node.js、Python、WSL、Docker。

需要接受的代价：

- 编辑资源约 **554 MB / 2,069 个文件**（Slim：docx/xlsx/pptx-only；全量约 1.13 GB），仍大于 PDF.js 的 8.5 MB；
- 首次打开需要加载对应编辑器的 WASM 和字体，冷启动约 **2–10 秒**（取决于文档和磁盘）；
- 浏览器标签页占用约 **0.3–1 GB** 内存，关闭标签页后释放；
- 复杂文档的保真度**不如 Microsoft Word / 官方 Document Server**，需要备份和回归测试；
- 使用的是第三方编译产物（AGPL-3.0），不是 ONLYOFFICE 官方支持的产品。

如果上述代价不可接受，备选是 SuperDoc（纯浏览器 DOCX 编辑器，约 15 MB，但 UI 不是 ONLYOFFICE，保真度也不同），或者接受重量级的官方 Document Server。详见 §3。

### 1.1 MVP 是什么

本项目的 **MVP = 可日常自用的第一版**，不是演示版。它必须做到：

- 从资源管理器“打开方式”或命令行打开 `.docx` / `.xlsx` / `.pptx`；
- 在浏览器中编辑三种格式，并**手动保存回原路径**；
- 保存前自动备份，保存失败不破坏原文件；
- 编辑期间**每 60 秒写恢复副本**，崩溃/误关后可恢复；
- 端口自动分配、实例复用、空闲退出；
- 按用户安装、注册三种格式的“打开方式”、可卸载；
- 不需要 WSL、Docker、管理员权限或常驻服务。

MVP **不做**：PDF 编辑、Visio 编辑、自动覆盖原文件、最近文件、深色主题、多人协作、云端存储、AI、插件市场、宏执行、数字签名、远程访问、移动端、打印/导出增强。

MVP 的验收标准见 §12；只有三种格式都能完成“打开 → 编辑 → 保存 → Word/Excel/PowerPoint 打开无修复”，才算达标。

### 1.2 引擎自带的其他能力

全量资源里除了三个编辑器，还包含：

- **PDF 编辑器**（`pdfeditor` + `sdkjs/pdf`）：注释、表单填写、文本修改、页面管理等（以 M0 实测为准）；
- **Visio 编辑器**（`visioeditor` + `sdkjs/visio`）：`.vsdx` 查看/编辑（以 M0 实测为准）；
- **格式转换**：`x2t.wasm` 可在 OOXML/PDF 等格式之间转换，后续可用于“导出 PDF”“另存为”等；
- **文档能力**：样式、表格、图片、页眉页脚、脚注、批注、修订、内容控件、公式、图表、SmartArt、形状、分节、分栏、目录；Excel 公式、图表、透视表、条件格式；PPT 动画、切换、主题、多媒体等；
- **没有的能力**：WASM 版是单机版，没有官方 Document Server 的实时协作/云端存储；不执行宏，不提供数字签名，不保证插件市场可用。

这些能力**不进入 MVP**，但全量资源已经内置，后续只需要开放入口和补测试，不需要重新换引擎。

### 1.3 能力矩阵（资源具备 vs MVP 开放）

| 能力 | 全量资源是否包含 | MVP 是否开放 | 说明 |
|---|---|---|---|
| Word 文档编辑（docx） | 是 | **是** | 核心格式 |
| Excel 表格编辑（xlsx） | 是 | **是** | 公式、图表、条件格式等 |
| PowerPoint 演示编辑（pptx） | 是 | **是** | 主题、动画、切换、图片/媒体 |
| PDF 编辑/注释/表单 | 是（`pdfeditor`） | 否 | 全量资源已含；M6 评估 |
| Visio 编辑（vsdx） | 是（`visioeditor`） | 否 | 全量资源已含；M6 评估 |
| 批注/修订/内容控件 | 是 | 是（随编辑器） | 以三种格式实测为准 |
| 公式/图表/透视表 | 是 | 是（随 Excel） | 以实测为准 |
| 动画/切换/多媒体 | 是 | 是（随 PPT） | 以实测为准 |
| 格式转换（如导出 PDF） | 是（`x2t.wasm`） | 否 | M6 可开放 |
| 多人实时协作 | 否 | 否 | WASM 单机版没有协作服务器 |
| 云端存储/账号 | 否 | 否 | 纯本地 |
| 宏/VBA 执行 | 否 | 否 | 不执行宏，避免安全风险 |
| 数字签名 | 否/不保证 | 否 | 保存会改变文件，签名语义需单独评估 |
| 插件市场/AI | 不保证 | 否 | 离线环境不依赖外部服务 |

---

## 2. 对“ONLYOFFICE Personal”的澄清

这里有两个容易混淆的东西：

1. **ONLYOFFICE 官方 Document Server（Community Edition）**  
   它是服务端产品：浏览器只是画布，真正的编辑内核跑在 Node.js + PostgreSQL + RabbitMQ + Redis + Nginx 里。官方 Windows 版安装包约 874 MB，前置依赖约 601 MB，需要 Windows Server 2016+、管理员权限、约 2 GB 内存和多个常驻服务。它不满足“环境要求类似 PDF 阅读器”。

2. **`fernfei/OnlyofficePersonal`（本项目选用的 WASM 构建）**  
   仓库描述为“基于 WASM 运行的 Office 办公套件，无需服务端直接运行”。它把 ONLYOFFICE 的 web-apps、sdkjs 和 `x2t.wasm` 编译/打包成纯静态资源，浏览器直接加载。仓库约 403 stars、97 forks，默认分支 `9.3.0.133`，最后一次构建提交在 2026-08-04，许可证 AGPL-3.0。  
   仓库：<https://github.com/fernfei/OnlyofficePersonal>  
   在线演示：<https://fernfei.github.io/OnlyofficePersonal/office.html>

本项目选用第 2 种。它才是“无需服务端、浏览器内运行”的 ONLYOFFICE。

---

## 3. 方案对比

| 方案 | 运行时依赖 | 磁盘/安装 | 打开时内存 | 格式与保真度 | 与 PDF 阅读器相似度 | 结论 |
|---|---|---|---|---|---|---|
| **ONLYOFFICE Personal WASM + 本地 exe** | .NET Framework 4.x + 现代浏览器 | **1.13 GB 全量资源** | 0.3–1 GB（仅标签页） | docx/xlsx/pptx，高（ONLYOFFICE 内核） | **高** | **推荐** |
| 官方 Document Server（Windows 原生） | 管理员 + 多个 Windows 服务 + 数据库 | 约 1.4 GB 安装包 + 依赖 | 约 2 GB 常驻 | 最高 | 低（重、常驻） | 不采用 |
| 官方 Document Server（Docker / WSL） | Docker Desktop 或 WSL2 | 镜像约 2.5 GB | 约 2 GB 常驻 | 最高 | 低 | 已排除 |
| SuperDoc（纯浏览器 DOCX 编辑器） | 浏览器 | npm 包约 15 MB，构建后更小 | 0.2–0.5 GB | 仅 docx，中高 | 高 | 备选/降级方案 |
| LibreOffice WASM | 浏览器 | 很大 | 高 | 多格式，不成熟 | 低 | 不推荐 |
| Microsoft Word COM 自动化 | 必须安装 Word | 取决于 Office | 取决于 Word | Word 最高 | 低（不是浏览器内编辑） | 不采用 |

**推荐路线：ONLYOFFICE Personal WASM。**  
**降级路线：如果 M0 发现编辑器不稳定或保存产物不可用，切换到 SuperDoc；服务端接口（`/__doc`、`/__save`、端口/状态/安装器）可以原样复用，只替换前端编辑器。**

---

## 4. 目标架构

```text
资源管理器双击 a.docx / a.xlsx / a.pptx
        │
        ▼
OnlyOfficePersonalOpener.exe "D:\Docs\a.docx"
        │
        ├─ 读取/校验参数，确认文件可读
        ├─ 获取单实例互斥量 Local\OnlyOfficePersonalOpener.Server.Resolve
        ├─ 读取 state\server.txt，GET /__health 校验 proto + 安装目录 hash + 引擎版本
        │    ├─ 命中：复用已有服务
        │    └─ 未命中：启动子进程 OnlyOfficePersonalOpener.exe --serve
        │             绑定 127.0.0.1:8090；占用则绑定系统随机端口
        │             写 state\server.txt（port/pid/secret/engine/rootHash）
        │             启动空闲监视线程
        ├─ 创建会话 sid，生成 HMAC token，记录原文件路径、mtime、size、fileType
        └─ 打开浏览器 http://127.0.0.1:<port>/?sid=<sid>&t=<token>

浏览器（同源）
        │
        ├─ GET /                          → 我们的外壳页面 app.html
        ├─ GET /app.js /app.css           → 外壳逻辑与样式
        ├─ GET /__status/<sid>?t=...      → 文件名、大小、mtime、只读标志、fileType
        ├─ iframe /editor/onlyoffice.html → 编辑器桥接页
        │     ├─ GET /editor/9.3.0.133.../vendor/...  → ONLYOFFICE 全量静态资源
        │     ├─ GET /__doc/<sid>/<filename>?t=...    → 原文件流（不落盘复制）
        │     └─ x2t.wasm 按 fileType 解析 docx/xlsx/pptx，渲染到画布
        │
        ├─ 保存：
        │     父页面 postMessage {type:'onlyoffice-save', requestId, format:'docx'|'xlsx'|'pptx'}
        │       → 桥接页 docEditor.downloadAs(format)
        │       → 编辑器文件流（OO_FILE_STREAM_ONLY）
        │       → 桥接页 postMessage {type:'onlyoffice-saved', buffer}
        │       → 父页面 PUT /__save/<sid>?t=...
        │       → 服务端按 fileType 校验、备份、原子替换原文件
        │       → 返回 {ok, size, mtime, backup}
        │
        └─ 恢复副本（每 60 秒，仅 dirty 时）：
              父页面 postMessage {type:'onlyoffice-save', requestId:'recovery-...', format}
                → 同一文件流链路
                → 父页面 PUT /__recovery/<sid>?t=...
                → 服务端写入 recovery\<pathHash>\<sid>.<ext>
                → 不更新原文件、不标记 clean
```

**三种格式共用同一条链路**：`fileType` 由原文件扩展名决定，`documentType` 映射为 `word` / `cell` / `slide`；保存和恢复的校验、MIME、文件关联按格式分支。全量资源已经包含三个编辑器，不需要为 xlsx/pptx 单独部署。

关键点：**页面、编辑器 iframe、文档资源全部同源**（都在 `127.0.0.1:<port>` 下）。因此不存在 PDF 阅读器最初要解决的“页面与文档跨源”问题；`/__doc` 路由只是为了避免把文件复制到 web 目录，并限制可读文件范围。保存也不需要回调到外部 Document Server，直接由同源父页面把 `ArrayBuffer` PUT 回本地服务。恢复副本则走同一保存管线，只是写到 `recovery` 目录而不是原文件。

---

## 5. 运行模式与生命周期

### 5.1 进程模式

| 参数 | 行为 |
|---|---|
| `"<path>.docx"` / `.xlsx` / `.pptx` | 打开器：校验文件、确保服务、创建会话、打开浏览器 |
| `--serve` | 服务端：绑定端口、写状态、处理 HTTP、空闲退出 |
| `--stop` | 读取状态，请求 `/__shutdown`，等待进程退出（卸载器使用） |
| `--pick` | 弹出 Windows 文件选择框，选中后走打开器流程（P1） |
| 无参数 | 显示简短用法/最近文件页（MVP 可只弹提示） |

### 5.2 端口分配

- 首选 `8090`（避免与 PDF 阅读器的 `8080` 冲突；可配置）。
- `TcpListener(IPAddress.Loopback, preferred)` 失败时改用 `TcpListener(IPAddress.Loopback, 0)`，由系统分配。
- 只绑定 `127.0.0.1`，不绑定 `0.0.0.0`，不暴露局域网。
- 浏览器 URL 始终使用 `http://127.0.0.1:<port>/`，不使用 `localhost`，避免解析到 `::1` 命中其他程序（沿用 PDF 阅读器的做法）。
- 端口、PID、密钥、引擎版本、安装目录 hash 写入状态文件。

### 5.3 状态文件与实例复用

默认位置：`<安装目录>\state\server.txt`；安装目录不可写时回退 `%LOCALAPPDATA%\OnlyOfficePersonalOpener\server.txt`；可用环境变量 `OOPENER_STATE_DIR` 覆盖。

```ini
proto=1
port=8090
pid=12345
secret=<64 位十六进制>
engine=9.3.0.133
root=<安装目录 hash>
started=2026-12-03T19:00:00Z
```

- 复用前必须 `GET /__health?k=<secret>`，返回 `OO|1|<rootHash>|9.3.0.133` 才复用。
- 安装目录不同、引擎版本不同或协议版本不同，不复用；启动新服务。
- 获取互斥量 `Local\OnlyOfficePersonalOpener.Server.Resolve`，超时 20 秒，避免并发双击启动多个服务。
- 子进程以 `UseShellExecute=false`、`CreateNoWindow=true` 启动；启动超时 15 秒。
- 升级后如果旧服务仍在，先 `/__shutdown` 再启动新版本；旧服务在无心跳时也会自行退出。

### 5.4 空闲退出

- 服务记录 `lastActivity`；页面每 20 秒 `POST /__heartbeat/<sid>`。
- 默认 30 分钟无心跳退出；`OOPENER_IDLE_MINUTES` 可调。
- 有保存请求进行中时延迟退出，保存完成后再判断。
- 退出前删除状态文件（仅当 pid/port 与自己匹配）。
- 浏览器标签页关闭后，服务最多再活 30 分钟；不会常驻。

---

## 6. HTTP 接口设计

所有接口只接受 `127.0.0.1` 的 `Host`；除 `/__health` 外都必须带有效 token。

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/?sid=<sid>&t=<token>` | 外壳页面（editor shell） |
| GET | `/app.js`、`/app.css` | 外壳静态资源 |
| GET | `/editor/onlyoffice.html` | 编辑器桥接页 |
| GET | `/editor/<engine>/vendor/...` | ONLYOFFICE 静态资源（JS/CSS/WASM/字体/图片） |
| GET | `/__status/<sid>?t=...` | 会话元数据：文件名、大小、mtime、fileType、只读、已保存状态 |
| GET | `/__doc/<sid>/<filename>?t=...` | 原文件流；支持 `HEAD`、`Range`，`Content-Type` 按 `fileType` 返回 |
| PUT | `/__save/<sid>?t=...` | 接收编辑后的 docx/xlsx/pptx 字节，原子写回原文件 |
| PUT | `/__recovery/<sid>?t=...` | 写入 60 秒恢复副本，不修改原文件、不标记 clean |
| POST | `/__save-as/<sid>?t=...` | 另存为（P1：浏览器 File System Access API 或服务端保存对话框） |
| POST | `/__heartbeat/<sid>?t=...` | 刷新会话/服务活跃时间 |
| POST | `/__close/<sid>?t=...` | 关闭会话，清理内存（`sendBeacon`） |
| GET | `/__health?k=<secret>` | 实例身份校验，返回协议/版本/rootHash |
| POST | `/__shutdown?k=<secret>` | 优雅退出（卸载器/升级使用） |
| GET | `/favicon.ico` | 图标 |

### 6.1 会话与 token

```text
sid   = 16 字节随机数的 base64url
token = base64url(HMAC-SHA256(secret, "v1|" + sid + "|" + exp))
exp   = 创建时间 + 12 小时
```

服务端内存会话：

```text
sid, path, fileName, fileType, baseMtimeUtc, baseSize, baseHash?,
createdAt, lastSeen, dirty, saving, saveCount, readonly
```

- **客户端永远不传路径**；服务端只使用会话里记录的原文件路径。这样即使 token 泄露，也只能读写本次打开的那一个文件。
- token 过期后页面显示“会话已过期，请重新打开文件”；`/__doc` 返回 401/403。
- 同一文件可以在多个标签页打开；每个标签页独立会话，保存时用 `baseMtime + baseSize` 做冲突检测。
- 会话 TTL 12 小时；无心跳 2 小时后清理内存。

### 6.2 文档流式读取

- 打开时**不复制文件**；`/__doc` 直接 `FileStream` 读取原路径，`FileShare.ReadWrite | FileShare.Delete`。
- 返回 `Content-Length`、`Last-Modified`、按 `fileType` 的 `Content-Type`、`Cache-Control: no-store`：
  - `.docx`：`application/vnd.openxmlformats-officedocument.wordprocessingml.document`
  - `.xlsx`：`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
  - `.pptx`：`application/vnd.openxmlformats-officedocument.presentationml.presentation`
- 支持 `Range: bytes=...`，返回 206；如果实现成本高，MVP 可只支持完整 GET + HEAD，但 x2t 对大文件可能分段读取，建议支持。
- 路径校验：文件必须存在、是普通文件、扩展名必须是 `.docx` / `.xlsx` / `.pptx` 之一；不跟随符号链接到会话路径之外（如实现）。

### 6.3 保存接口

请求：

```http
PUT /__save/<sid>?t=<token>
Content-Type: <按 fileType 的 OOXML MIME>
X-Base-Mtime: 2026-12-03T18:00:00.000Z
X-Base-Size: 123456
Content-Length: <n>
```

响应：

```json
{"ok":true,"size":123456,"mtime":"2026-12-03T19:02:03.123Z","backup":"...","savedAs":null}
```

错误：

```json
{"ok":false,"code":"conflict|locked|invalid|too_large|io|expired","message":"..."}
```

HTTP 状态：200 成功；400 参数/格式错误；401/403 token；409 冲突；413 过大；423 锁定；500 IO。

处理顺序：

1. 校验 token、会话、`Content-Length`（上限 256 MB，可配置）、`Content-Type`。
2. 读取 body 到临时文件（不要整段读进内存；大文件流式写入）。
3. 按 `fileType` 校验 OOXML 包：
   - 前 4 字节为 `PK\x03\x04`；
   - 用 `System.IO.Compression.ZipArchive` 打开，必须包含 `[Content_Types].xml` 和对应主文档部件：
     - `.docx`：`word/document.xml`
     - `.xlsx`：`xl/workbook.xml`
     - `.pptx`：`ppt/presentation.xml`
   - 条目数 < 10000，解压后总大小 < 1 GB，防止 zip bomb；
   - 失败返回 `invalid`，原文件不动。
4. 冲突检测：比较当前文件的 `mtime`/`size` 与会话基线；不一致且未带 `force=1` → 409。页面弹出“文件已被其他程序修改”，提供“另存为副本 / 覆盖”。
5. 备份：把原文件复制到 `%LOCALAPPDATA%\OnlyOfficePersonalOpener\backups\<路径hash>\<yyyyMMdd-HHmmss-fff>.<ext>`；每个文件保留最近 20 份。
6. 原子替换：
   - 临时文件与目标同目录，`Flush(true)`；
   - `File.Replace(temp, target, null, ignoreMetadataErrors: true)`；
   - 失败重试 5 次（200 ms 间隔），处理 Word/Excel/PowerPoint/杀毒软件短暂锁；
   - 仍失败：把编辑结果另存为同目录 `原名 (已保存副本 yyyyMMdd-HHmmss).<ext>`，返回 `savedAs`，不丢编辑内容；
   - 目标只读/无权限：返回明确错误，不覆盖。
7. 更新会话基线（mtime/size），`dirty=false`，删除该会话的恢复副本，写日志（不记录文档内容）。

### 6.4 恢复副本接口

请求：

```http
PUT /__recovery/<sid>?t=<token>
Content-Type: <按 fileType 的 OOXML MIME>
Content-Length: <n>
```

- 只在 `dirty=true` 时写入；不校验/不更新原文件 `mtime`，**绝不触碰原文件**。
- 路径：`%LOCALAPPDATA%\OnlyOfficePersonalOpener\recovery\<路径hash>\<sid>.<ext>`；同目录写 `.json` 元数据：

  ```json
  {
    "originalPath": "D:\\Docs\\a.docx",
    "fileType": "docx",
    "baseMtimeUtc": "2026-12-03T18:00:00.000Z",
    "savedAtUtc": "2026-12-03T19:05:00.000Z",
    "size": 123456,
    "engine": "9.3.0.133"
  }
  ```

- 校验规则同 `/__save`（按格式检查 ZIP 主部件）。
- 写入成功后返回 `{ok:true, savedAt, size}`；失败只记录日志，不打断编辑。
- 保留策略：每个会话 1 份；全局最多 20 份 / 2 GB，超出按时间清理最旧；手动保存成功后删除当前会话恢复副本。
- 恢复入口：下次打开同一路径时，扫描 `recovery\<路径hash>`；如果 `savedAtUtc > 原文件 mtime`，页面顶部显示“发现 19:05 的恢复副本”，提供 **恢复 / 另存为 / 丢弃**。
  - “恢复”：先备份原文件，再把恢复副本原子替换过去；
  - “另存为”：用 File System Access API 或浏览器下载保存到用户选择的位置；
  - “丢弃”：删除恢复副本和元数据。

### 6.5 安全

- 只绑定 loopback；`Host` 只接受 `127.0.0.1:<port>` 或 `127.0.0.1`。
- 保存/心跳/关闭接口校验 `Origin: http://127.0.0.1:<port>`；缺失或不匹配拒绝（同源页面一定带）。
- 只允许 GET/HEAD/PUT/POST；其他 405。
- 静态文件路径规范化 + 前缀校验，拒绝 `..`、`\0`、目录列表。
- 响应头：`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`X-Frame-Options: SAMEORIGIN`。
- CSP（初版，按编辑器实际需求放宽）：

  ```text
  default-src 'self';
  script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval';
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:;
  font-src 'self' data:;
  connect-src 'self';
  frame-src 'self';
  worker-src 'self' blob:;
  object-src 'none';
  base-uri 'none';
  ```

- 默认禁止外部网络：`connect-src 'self'`、`img-src` 不含 `https:`。如果某些文档的外链图片无法显示，再评估是否放开 `img-src https:`；不要放开脚本。
- 关闭 ONLYOFFICE 的插件/市场/反馈等外联功能（`customization.plugins=false`、`feedback=false` 等），并在 M0 用断网测试确认没有外部请求。
- 服务不记录文档内容；日志只记录路径 hash、大小、错误码。

---

## 7. 前端集成

### 7.1 复用上游的桥接协议

上游 `onlyoffice.html` 已经实现了“父页面 ↔ 编辑器 iframe”的保存协议，这是本项目最重要的复用点：

- 父页面创建 iframe `/editor/onlyoffice.html`；
- iframe 加载完成后 `postMessage({type:'onlyoffice-ready'})`；
- 父页面发送 `{type:'onlyoffice-config', docConfig}`；
- 父页面要保存时发送 `{type:'onlyoffice-save', requestId, format:fileType}`；
- 桥接页调用 `docEditor.downloadAs(fileType)`；
- 编辑器在 `OO_FILE_STREAM_ONLY=true` 下把文件流回传，桥接页转发 `{type:'onlyoffice-saved', requestId, ok, buffer}`；
- 父页面拿到 `ArrayBuffer` 后 PUT 到 `/__save`（手动保存）或 `/__recovery`（60 秒恢复）。

上游参考实现还处理了：

- `onlyoffice-document-ready`（文档可交互）；
- `onlyoffice-state-change`（是否有未保存修改）；
- `onlyoffice-open-error` / `onlyoffice-request-close` / `onlyoffice-rename`；
- 自动保存流（没有 `requestId` 的 `onlyoffice-saved`）；
- 30 秒保存超时。

我们会在自己的 `web/editor/onlyoffice.html` 中保留这套协议，但做三处修改：

1. 去掉通过 URL query 传 `docConfig` 的路径，只允许父页面 `postMessage` 注入，避免任意页面构造配置；
2. `postMessage` 的 targetOrigin 从 `'*'` 收紧为 `window.location.origin`；
3. 接收消息时校验 `event.origin === window.location.origin` 且 `event.source === window.parent`。

### 7.2 文档配置

父页面按文件扩展名确定 `fileType` / `documentType`：

| 扩展名 | `fileType` | `documentType` |
|---|---|---|
| `.docx` | `docx` | `word` |
| `.xlsx` | `xlsx` | `cell` |
| `.pptx` | `pptx` | `slide` |

```js
const config = {
  document: {
    url: `/__doc/${sid}/${encodeURIComponent(fileName)}?t=${token}`,
    title: fileName,
    fileType: fileType,          // docx | xlsx | pptx
    key: `${sid}-${baseMtimeTicks}`,
    permissions: { edit: !readonly, download: true, print: true }
  },
  documentType: documentType,    // word | cell | slide
  editorConfig: {
    mode: readonly ? 'view' : 'edit',
    lang: 'zh-CN',
    user: { id: 'local-user', name: '本地用户' },
    customization: {
      autosave: false,        // 编辑器自身不自动保存；60 秒恢复由外壳定时触发
      forcesave: false,
      plugins: false,
      feedback: false,
      chat: false,
      comments: true,
      help: false,
      compactHeader: false
    }
  },
  width: '100%',
  height: '100%'
};
```

说明：

- `document.url` 与页面同源，x2t 直接 fetch，不产生跨域请求，也不需要把文档读成 Blob 再传一次（节省内存）。
- `document.key` 每次打开都用新的，避免编辑器/WASM 缓存旧版本。
- `permissions.edit=false` 时进入只读模式，外壳隐藏保存按钮。
- 如果 M0 发现 `document.url` 在当前构建里不可用，退化方案是父页面 fetch 成 `ArrayBuffer`，通过 `openBuffer` + `localOpenFromBinary: true` 注入（上游支持，但会多一份内存）。
- 三种格式的 `fileType` 必须与 `document.url` 的扩展名一致；否则 x2t 会按错误格式解析。

### 7.3 外壳页面（`web/app.html` + `app.js` + `app.css`）

- 全屏 iframe，编辑器自带工具栏；外壳只加一个右上角悬浮状态条：
  - 文件名与格式徽标（Word / Excel / PPT）；
  - 未保存圆点 / “已保存 HH:mm:ss”；
  - “保存”按钮（Ctrl+S 由编辑器自己处理，也会走同一保存链路）；
  - “恢复副本 19:05”小字（最近一次恢复写入时间）；
  - “关闭”按钮；
  - 只读徽标。
- 加载遮罩：显示“正在加载编辑器…”，超过 15 秒显示提示（资源缺失 / 浏览器不支持 WASM / 文件过大）。
- 错误遮罩：显示具体错误（HTTP 状态、缺失资源、文档解析失败），并提供“重试”和“在资源管理器中显示”。
- 保存结果 toast：“已保存到 `D:\Docs\a.docx`”或“已保存副本：…”。
- 冲突对话框：“文件已被其他程序修改” → “另存为副本” / “覆盖” / “取消”。
- 恢复对话框：“发现 19:05 的恢复副本” → “恢复” / “另存为” / “丢弃”。
- `beforeunload`：有未保存修改时提示。
- `pagehide`：`navigator.sendBeacon('/__close/<sid>?t=...')`。
- 心跳：每 20 秒 POST `/__heartbeat`；连续失败 3 次显示“本地服务已停止，请重新打开文件”。
- 显示版本号/引擎版本（页脚小字或“关于”）。

### 7.4 保存交互

- 编辑器自带“保存”按钮 → 桥接页 `downloadAs` → 父页面 PUT。  
- 外壳“保存”按钮 → 父页面直接发送 `onlyoffice-save`，与编辑器保存等价。  
- 保存期间禁用按钮，显示“保存中…”。
- 保存成功后更新基线 mtime，标记干净，删除当前会话恢复副本。
- 保存失败保留 dirty 状态，显示错误和“重试”。
- “另存为”（P1）：
  - Chromium：`showSaveFilePicker()` 让用户选路径，直接写 `buffer`；
  - 非 Chromium：回退为浏览器下载。

### 7.5 60 秒恢复副本（MVP）

恢复副本不是“自动保存原文件”，而是**只写恢复文件、绝不覆盖原文件**。

- 触发条件：编辑器 ready、`dirty=true`、自上次恢复后文档版本有变化、没有正在进行的保存/恢复；默认每 60 秒最多一次，可用 `OOPENER_RECOVERY_SECONDS` 调整。
- 实现：外壳定时器发送 `{type:'onlyoffice-save', requestId:'recovery-'+seq, format:fileType}`，拿到 `ArrayBuffer` 后 `PUT /__recovery/<sid>?t=...`。
- 写入位置：`%LOCALAPPDATA%\OnlyOfficePersonalOpener\recovery\<路径hash>\<sid>.<ext>`，同目录写 `.json` 元数据（见 §6.4）。
- 不更新原文件、不更新会话 `baseMtime`、不标记 clean；成功后只更新 UI 的“恢复副本 HH:mm:ss”。
- 如果导出耗时 > 15 秒，下一次间隔退避到 5 分钟（上限可配置），避免大文件反复序列化拖慢编辑；文档恢复为可交互后再回到 60 秒。
- 如果用户连续编辑、恢复写入频繁，最多保留 1 份/会话；全局 20 份 / 2 GB，超出清理最旧。
- 手动保存成功、正常关闭且无未保存修改时，删除当前会话恢复副本。
- 浏览器崩溃/强杀/断电：恢复副本保留；下次打开同一路径时提示恢复。
- 原文件被移动/删除：恢复副本仍保留，可通过“另存为”导出。
- 恢复副本本身也要按格式校验（ZIP 主部件），避免写入半截文件。
- 该机制不能替代手动保存；UI 明确显示“恢复副本”而不是“已保存”。

---

## 8. 文件关联与安装器

### 8.1 注册“打开方式”

只注册，不强制设为默认（与 PDF 阅读器一致）。三种格式各一个 ProgID：

```text
HKCU\Software\Classes\.docx\OpenWithProgids
    OnlyOfficePersonalOpener.docx = (空)
HKCU\Software\Classes\.xlsx\OpenWithProgids
    OnlyOfficePersonalOpener.xlsx = (空)
HKCU\Software\Classes\.pptx\OpenWithProgids
    OnlyOfficePersonalOpener.pptx = (空)

HKCU\Software\Classes\OnlyOfficePersonalOpener.docx
    (Default) = "officefile Personal Word 文档"
    DefaultIcon = "<install>\icons\docx.ico,0"
    shell\open\command = "<install>\OnlyOfficePersonalOpener.exe" "%1"
（.xlsx / .pptx 同理，Default 分别为 Excel 表格 / PowerPoint 演示文稿，DefaultIcon 分别为 icons\xlsx.ico / icons\pptx.ico）

HKCU\Software\Classes\Applications\OnlyOfficePersonalOpener.exe
    FriendlyAppName = "officefile Personal 文档编辑器"
    SupportedTypes\.docx = (空)
    SupportedTypes\.xlsx = (空)
    SupportedTypes\.pptx = (空)
    shell\open\command = "<install>\OnlyOfficePersonalOpener.exe" "%1"
```

- 安装器提供“将此程序加入 .docx / .xlsx / .pptx 打开方式”复选框，默认全选；用户可取消某一类。
- 额外注册 `HKCU\Software\RegisteredApplications` 与 `Capabilities\FileAssociations`，让本程序出现在“设置 → 默认应用”；另提供一个可选复选框，安装结束后打开系统默认应用页引导用户手动确认（Windows 不允许安装程序静默设默认）。
- 不修改 `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.<ext>\UserChoice`，避免与系统默认程序冲突。
- 卸载时只删除自己创建的键，并清理空的父键；不要删除其他程序的 OpenWith 项。

### 8.2 Inno Setup

- `PrivilegesRequired=lowest`，`DefaultDirName={localappdata}\officefile`，按用户安装，无需管理员。
- 文件：exe、`web\` 全量资源（约 1.13 GB）、图标、LICENSE/NOTICE。
- `Compression=lzma2/ultra64`、`SolidCompression=yes`；全量资源安装后约 1.13 GB，安装包预计 400–700 MB（以实测为准）。
- 卸载前执行 `OnlyOfficePersonalOpener.exe --stop`，等待 3 秒；若仍在运行，提示用户关闭浏览器标签页后重试（静默模式不弹框）。
- 卸载清理：安装目录、`state`、`recovery`；**默认保留** `backups`，并在卸载页说明位置；提供“同时删除备份”复选框（默认不勾）。
- 版本号三处同步：`installer\*.iss` 的 `AppVersion`、`src\*.cs` 的 `AssemblyVersion/AssemblyFileVersion`、`README.md`/`plan.md` 版本记录。
- 签名：已复用 PDF.js 阅读器的自签名证书（`CN=RedAlertHBK08`）；`tools\sign-local.ps1` 签 exe、安装包，并通过两遍编译把签名嵌入卸载程序。

### 8.3 图标与品牌

- 使用自定义 docx 编辑器图标（`assets/icon.ico` / `icon.png`）。
- 三种格式各有独立图标：`assets\icons\{docx,xlsx,pptx}.ico`（16–256，供 ProgID `DefaultIcon`）与 `web\icons\*.svg`（顶栏角标 / 标签页），由 `tools\make-icons.py` 生成；exe/安装器仍用 `assets\icon.ico`。
- 关于页注明：编辑器内核来自 ONLYOFFICE，打包自 `fernfei/OnlyofficePersonal`，AGPL-3.0；本项目只做本地打开器/保存桥接。
- 不要去掉上游的版权/许可声明；保留 `LICENSE.txt` 和 NOTICE。

---

## 9. 静态资源与构建

### 9.1 全量资源清单

上游 `9.3.0.133` 的 `vendor` 合计约 **1.13 GB / 17,659 个文件**。全量内置包含：

| 目录/文件 | 约体积 | 内容 |
|---|---:|---|
| `web-apps/apps/api` | < 1 MB | `DocsAPI` 加载器（`api.js`） |
| `web-apps/apps/common` | 3.2 MB | 各编辑器共享的 UI、主题、图标、本地化 |
| `web-apps/apps/documenteditor` | 93.6 MB | Word 编辑器（界面、资源、语言包） |
| `web-apps/apps/spreadsheeteditor` | 387.9 MB | Excel 编辑器（含大量图标/资源） |
| `web-apps/apps/presentationeditor` | 64.6 MB | PowerPoint 编辑器 |
| `web-apps/apps/pdfeditor` | 34.1 MB | PDF 编辑器 |
| `web-apps/apps/visioeditor` | 10.5 MB | Visio 编辑器 |
| `web-apps/vendor` | 23.3 MB | 第三方前端库（含 Monaco 等） |
| `sdkjs/word` | 15.6 MB | Word 编辑内核（`sdk-all.js` / `sdk-all-min.js`） |
| `sdkjs/cell` | 约 17 MB | Excel 编辑内核 |
| `sdkjs/slide` | 约 15.4 MB | PPT 编辑内核 |
| `sdkjs/pdf` | 36.8 MB | PDF 内核/渲染资源 |
| `sdkjs/visio` | 11.3 MB | Visio 内核 |
| `sdkjs/common` | 84.6 MB | 共享内核：`wasm/x2t`（40.4 MB，含 `x2t.wasm` 40.16 MB）、images、charts、SmartArt、drawings、spellcheck、zlib、libfont、service worker |
| `vendor/fonts` | 326.4 MB | 全量字体（含多语言/CJK 字体；具体清单见 `AllFonts.js`） |
| `vendor/document_editor_service_worker.js` | < 1 MB | 编辑器 Service Worker |
| `assets` / `blank` | < 1 MB | `empty.pdf`、`favicon.ico`、`office-config.js`、`blank.docx`、`blank.xlsx` |

**不包含**（也是它比官方 Document Server 轻的原因）：Node.js 后端、PostgreSQL、RabbitMQ、Redis、Nginx、Document Server 服务、协作服务器、WOPI 后端、转换服务。文档解析/转换/保存全部在浏览器 WASM 中完成。

### 9.2 三种格式对应的资源

同一个 `x2t.wasm` + 对应编辑器的 `web-apps/apps/<editor>` + `sdkjs/<engine>`：

| 格式 | 编辑器目录 | 内核目录 | `documentType` |
|---|---|---|---|
| `.docx` | `documenteditor` | `sdkjs/word` | `word` |
| `.xlsx` | `spreadsheeteditor` | `sdkjs/cell` | `cell` |
| `.pptx` | `presentationeditor` | `sdkjs/slide` | `slide` |

因此 xlsx/pptx 不是“额外功能包”，而是同一份全量资源里的另外两个入口。MVP 必须分别验证打开、编辑、保存、恢复四条链路。

### 9.3 资源策略：Slim（docx/xlsx/pptx-only）

2026-12-03 按用户决定改为 Slim：

- 保留：`documenteditor`、`spreadsheeteditor`、`presentationeditor`、`web-apps/apps/api`、`web-apps/apps/common`、`web-apps/vendor`（去掉 Monaco）、`sdkjs/word|cell|slide`、`sdkjs/common`、`sdkjs/common/wasm/x2t`、`fonts`。
- 删除：
  - `pdfeditor`、`visioeditor` 及 `sdkjs/pdf`、`sdkjs/visio`（约 70 MB）；
  - 所有 `resources/help` 帮助文档/截图（约 481 MB）；
  - `web-apps/vendor/monaco`（约 23 MB）。
- **必须保留 `sdk-all.js`**：实测删除后 x2t 转换在 `x2t_helper.js` 报 `forEach` undefined，文档打不开；`sdk-all-min.js` 不足以完成转换。
- 实测 Slim：`web-slim` 约 **554 MB / 2,069 文件**；三种格式打开/编辑/保存已通过。
- 全量 `web` 仍保留，供对比/未来开放 PDF/Visio；Slim 安装包使用 `web-slim`。

### 9.4 构建脚本

- `get-assets.ps1`：clone 后获取资源；`-Mode Full` 全量、`-Mode Slim` 三格式子集；上游只有一个 zip，两种模式下载同一归档。
- `build.ps1`：全量资源 + 编译 exe。
- `build-slim.ps1`：生成 `web-slim` 与 `dist-slim`，调用 `build.ps1 -SkipAssets` 编译 exe；支持 `-SkipAssets` 复用 `get-assets` 已准备的资源。
- 安装器通过 `/DWebRoot=..\web-slim /DBuildSuffix=-Slim` 复用同一 `.iss`。

### 9.5 安装包体积

| 策略 | 安装后 | 安装包 | 首次运行 | 采用 |
|---|---:|---:|---|---|
| **Slim（docx/xlsx/pptx-only）** | **约 554 MB** | **约 255 MB（实测）** | 离线可用 | **当前采用** |
| 全量（Word/Excel/PPT/PDF/Visio + help） | 约 1.13 GB | 曾构建 672 MB，未随发布保留 | 离线可用 | 可用 build.ps1 重新生成 |
| 引导下载 | 约 554 MB | 约 5–10 MB | 需联网下载 | 未来可选 |

---

## 10. C# 服务端实现要点

沿用 PDF 阅读器的单文件 C# 风格（.NET Framework 4.x，`csc` 编译），但需要补充：

- 原始 TCP HTTP 服务（已有参考）：请求行/头解析、`Content-Length`、`Host` 校验、GET/HEAD；
- 新增 PUT/POST body 读取（流式，带上限）；
- 新增 `Range` 请求（文档/大资源）；
- 新增 JSON 响应（手写字符串，避免引入序列化库；注意转义）；
- 新增 HMAC token、base64url、固定时间比较；
- 新增 ZIP 校验（`System.IO.Compression`），按 `fileType` 检查 `word/document.xml` / `xl/workbook.xml` / `ppt/presentation.xml`；
- 新增 `/__recovery` 写入、元数据、保留/清理策略；
- 新增 `File.Replace` / 备份 / 重试；
- 新增会话表（`Dictionary<string, Session>` + `lock`），会话带 `fileType`；
- 新增心跳/空闲线程；恢复副本写入期间不得退出；
- 新增 `--stop` / `/__shutdown`；
- 新增文件关联注册（安装器负责，exe 不写注册表）；
- 新增单实例互斥量、状态文件、端口回退；
- 日志：`%LOCALAPPDATA%\OnlyOfficePersonalOpener\logs\opener.log`，按天滚动，保留 7 天，不记录文档内容。

建议拆成多个 `.cs` 文件（`Program.cs`、`HttpServer.cs`、`Sessions.cs`、`Storage.cs`、`Discovery.cs`、`Tokens.cs`、`Mime.cs`），用 `csc` 一起编译；比单文件 1200 行更易维护。

---

## 11. 里程碑

### M0 — 技术验证（1–2 天）

> 已完成（2026-12-03）：8/8 通过，三种格式均可编辑并保存回原文件，Office 可打开；恢复副本链路通过。详见 [docs/spike.md](docs/spike.md)。

**目标：证明 WASM 编辑器能在本机浏览器里打开、编辑、保存 docx/xlsx/pptx 三种真实文档，并验证 60 秒恢复副本。**

- 下载/解压上游全量资源，起一个临时静态服务器；
- 写一个最小父页面 + 桥接页，分别打开：
  1. 简单中文 docx（宋体/黑体/表格/图片）；
  2. 复杂 docx（页眉页脚、目录、批注、修订、分栏、文本框）；
  3. xlsx（公式、图表、条件格式、透视表）；
  4. pptx（主题、动画、切换、图片/媒体）；
  5. 大文件（20–50 MB，至少一种格式）；
- 验证：
  - 三个编辑器都能加载，中文不缺字，版式与 Office 接近；
  - 修改后触发保存，拿到 `ArrayBuffer`，前 4 字节为 `PK`；
  - 三种格式分别包含正确主部件，保存后能被 Word / Excel / PowerPoint 打开且无“需要修复”；
  - 60 秒恢复：编辑后等待恢复写入，强杀浏览器，重新打开同一路径，能发现并恢复；
  - 断网后仍能打开/保存（无外部依赖）；
  - 记录三种格式的冷启动时间、内存占用、保存/恢复耗时；
  - Edge + Chrome 都测。
- 产出：`docs\spike.md`、三种格式测试文档、保存前后对比、恢复测试记录、Go/No-Go 结论。
- **Go 条件**：docx / xlsx / pptx 三种格式都至少完成一次“打开 → 编辑 → 保存 → Office 打开无修复”；60 秒恢复可写可恢复；中文显示正常。复杂文档允许有已知差异，但必须记录。  
- **No-Go 处理**：如果只是某种格式失败，缩小 MVP 到通过的格式并明确告知；如果三种都不稳定，切换 SuperDoc（仅 docx）或重新评估官方 Document Server。不能在没有验证的情况下继续 M1。

### M1 — 服务骨架（1 天）

- C# 项目结构、`--serve`/opener 双模式；
- 端口分配、状态文件、互斥量、健康检查、实例复用；
- 静态文件服务（MIME、路径校验、缓存头）；
- `/__health`、`/__shutdown`、空闲退出；
- 临时 `web` 页面能打开。
- 验收：双击 exe 打开测试页；端口占用时自动换端口；第二次打开复用实例；30 分钟空闲退出。

### M2 — 编辑器接入（1–2 天）

- 会话、token、`/__status`、`/__doc`；
- 外壳页面 + iframe 桥接；
- 按扩展名映射 `word`/`cell`/`slide`，加载 docx/xlsx/pptx；
- 显示文件信息、只读模式；
- 心跳、关闭、错误遮罩；
- 验收：从命令行打开三种格式，浏览器显示正确编辑器；刷新页面可重新加载；token 过期有明确提示。

### M3 — 保存与恢复链路（1–2 天）

- 桥接 `onlyoffice-save` → `/__save`；
- body 流式读取、按格式校验、备份、`File.Replace`、重试、锁定回退；
- 60 秒恢复副本：定时器、`/__recovery`、元数据、恢复/另存为/丢弃 UI；
- 冲突检测、保存状态 UI、错误提示；
- 验收：三种格式编辑并保存，原文件被替换，备份存在，Office 打开无修复；只读/被占用时有明确处理；强杀浏览器后能恢复。

### M4 — 集成与安装（1–2 天）

- 三种格式的文件关联、图标、版本信息；
- Inno Setup 全量资源安装包、卸载清理、`--stop`；
- 构建脚本、资源清单、LICENSE/NOTICE；
- 验收：安装后右键 `.docx`/`.xlsx`/`.pptx` 的“打开方式”出现；卸载后关联/状态清理干净；无需管理员。

### M5 — 加固与优化（1–2 天）

- 全量资源的无损优化（删除重复 `sdk-all.js` 等，需先验证）、安装包压缩；
- 安全测试（token、Host、Origin、路径遍历、超大 body、zip bomb）；
- 兼容性回归（Word/Excel/PowerPoint、WPS、LibreOffice 生成的文件；中文；复杂版式）；
- 性能测量与优化（三种格式冷启动、内存、保存/恢复开销）；
- README、排错文档、版本记录。

### M6 — 可选增强

- PDF 编辑器（全量资源已包含，开放入口 + 测试）；
- Visio 编辑器（全量资源已包含，开放入口 + 测试）；
- “另存为”原生对话框 / File System Access API；
- 最近文件列表；
- 深色主题；
- 引导下载安装包；
- 格式转换/导出 PDF；
- 插件/宏/数字签名（需单独评估安全与许可，不默认开放）。

---

## 12. 验收标准

### 12.1 功能

- [ ] 资源管理器右键 `.docx`/`.xlsx`/`.pptx` →“打开方式”能看到“officefile Personal 文档编辑器”；
- [ ] 双击/选择后浏览器打开，三种格式都进入正确的编辑器（Word/Excel/PPT）；
- [ ] 中文、表格、图片、页眉页脚、批注、修订至少各有一份 docx 回归文档通过；
- [ ] xlsx 至少一份含公式/图表/条件格式的回归文档通过；
- [ ] pptx 至少一份含主题/动画/图片的回归文档通过；
- [ ] 修改后保存，原路径文件被更新，Word/Excel/PowerPoint 打开无“需要修复”；
- [ ] 保存前自动备份，备份可恢复；
- [ ] 编辑期间每 60 秒写恢复副本；强杀浏览器后能发现并恢复；
- [ ] 文件被 Office 占用时，保存不丢内容（提示或另存副本）；
- [ ] 只读文件/无权限路径有明确错误，不破坏原文件；
- [ ] 端口 8090 被占用时自动换端口，浏览器仍能打开；
- [ ] 第二次打开复用已有服务；不同安装目录/版本不混用；
- [ ] 关闭浏览器 30 分钟后服务退出，无残留进程；
- [ ] 卸载后文件关联、状态、快捷方式清理干净。

### 12.2 性能

- [ ] 1 MB docx 冷启动 < 5 秒（本机 SSD）；
- [ ] 20 MB 文档冷启动 < 15 秒；
- [ ] 20 MB 文档编辑时标签页内存 < 1 GB；
- [ ] 保存 20 MB 文档 < 5 秒（不含备份复制）；
- [ ] 60 秒恢复写入对编辑交互的可感知卡顿 < 1 秒（大文件允许退避到 5 分钟）；
- [ ] 空闲时无 CPU 占用（服务退出后为 0）。

### 12.3 安全

- [ ] 端口只监听 `127.0.0.1`；
- [ ] 非 `127.0.0.1` Host 返回 403；
- [ ] 错误/过期 token 返回 401/403，不泄露文件是否存在；
- [ ] 保存接口拒绝跨源 Origin；
- [ ] 路径遍历、`..`、`\0`、超长路径被拒绝；
- [ ] 超大 body / zip bomb 被拒绝；
- [ ] 断网后编辑器无外部请求（CSP/日志验证）。

### 12.4 兼容性

- [ ] Windows 10 22H2 / Windows 11 当前版本；
- [ ] Edge 当前稳定版、Chrome 当前稳定版；
- [ ] Firefox 当前稳定版（尽力，不阻塞 MVP）；
- [ ] Word 2016/2019/365 生成的 docx；
- [ ] Excel 2016/2019/365 生成的 xlsx；
- [ ] PowerPoint 2016/2019/365 生成的 pptx；
- [ ] WPS / LibreOffice 生成的 docx/xlsx/pptx（抽样）；
- [ ] 本地磁盘、中文路径、空格路径、长路径（>260 字符，若系统启用）；
- [ ] UNC 网络路径（抽样；保存可能退化为副本）。

---

## 13. 风险与对策

| 风险 | 可能性 | 影响 | 对策 |
|---|---|---|---|
| 上游 WASM 构建不稳定/停止维护 | 中高 | 高 | 固定 commit + 资源清单；本地缓存 zip；保留 SuperDoc 降级路径；不依赖运行时在线更新 |
| 保存产物损坏或丢失 OOXML 部件 | 中高 | 高 | M0 三种格式真实文档回归；保存前备份；ZIP 校验；Office 打开验证；失败不覆盖原文件 |
| Slim 资源 554 MB，安装包仍偏大 | 中 | 中 | 已删 help/PDF/Visio/Monaco；保留字体与 sdk-all.js；LZMA2；未来可选引导下载 |
| 60 秒恢复导致大文件卡顿/CPU 高 | 中高 | 中 | 仅 dirty 时触发；导出 >15 秒退避到 5 分钟；与手动保存互斥；全局恢复容量上限 |
| xlsx/pptx 保真度不如 docx | 中 | 中 | M0 分别回归；公式/图表/动画抽样；保存前备份；明确能力边界 |
| 标签页内存高 | 中 | 中 | 大文档警告；关闭标签页释放；不做多文档同标签；避免 openBuffer 双份内存 |
| 中文缺字/分页与 Office 不一致 | 中 | 中 | 全量字体；用真实文档对比；明确“非像素级一致” |
| 文件被 Office/杀毒软件锁定 | 中 | 中 | 重试 + 另存副本；不强制结束 Office |
| AGPL/字体许可 | 中 | 中 | 自用为主；保留 LICENSE/NOTICE；不随意分发含商业字体的安装包；如需分发改用开源字体或官方 DS |
| 安全暴露 | 低中 | 高 | loopback + HMAC + Origin + 会话白名单 + CSP + body/zip 限制 |
| 浏览器不支持 WASM/SharedArrayBuffer | 低 | 高 | 启动检测；明确提示；Edge/Chrome 优先 |
| Service Worker 缓存旧资源 | 中 | 中 | 版本化路径 + 更新时注销/清理缓存；`Cache-Control` 区分入口与 vendor |
| 上游入口页路径不一致 | 低 | 中 | 自带 `onlyoffice.html`，引用固定版本目录；不依赖上游示例页 |
| 安装包被 SmartScreen 拦截 | 中 | 中 | 自签名（本机信任）；文档说明；不承诺免提示 |
| 用户期望 Office 级保真 | 高 | 中 | 明确能力边界；提供备份；复杂文档建议用 Office 最终校对 |

---

## 14. 产品决策

### 14.1 已确定（2026-12-03）

1. **资源策略**：**Slim docx/xlsx/pptx-only**（约 554 MB）；全量 `web` 保留作对比/未来 PDF/Visio，不作为当前交付。
2. **恢复策略**：编辑期间每 60 秒写恢复副本；只写恢复文件，不覆盖原文件；手动保存成功或正常关闭后清理。
3. **文件类型**：MVP 支持 `.docx` / `.xlsx` / `.pptx` 三种格式；PDF/Visio 暂不开放。

### 14.2 仍待确认

1. **备份保留**：每个文件保留 20 份，放 `%LOCALAPPDATA%`；是否可接受？
2. **默认程序**：已确认——默认只加入“打开方式”；另提供可选复选框，安装结束后打开系统“默认应用”引导用户手动设为默认（Windows 不允许静默设置）。
3. **签名**：是否复用 PDF 阅读器的自签名流程？
4. **分发范围**：仅自用，还是会给别人安装？这直接影响字体/AGPL/安装包策略。
5. **PDF/Visio**：全量资源已包含，是否在 MVP 后立即开放，还是先只做三种 Office 格式？

---

## 15. 目录结构（计划）

```text
onlyoffice-personal-opener/
├─ plan.md
├─ README.md                     # 使用/构建/排错（M1 后补）
├─ build.ps1                     # 下载全量资源、生成入口、编译
├─ build-slim.ps1                # 生成 docx/xlsx/pptx-only 子集
├─ get-assets.ps1                # clone 后获取资源：Full / Slim 二选一
├─ src/
│  ├─ Program.cs                 # 入口、opener/serve/stop
│  ├─ HttpServer.cs              # TCP HTTP、路由、静态文件
│  ├─ Sessions.cs                # 会话、token、心跳
│  ├─ Storage.cs                 # 文档流、保存、备份、恢复副本、ZIP 校验
│  ├─ Discovery.cs               # 端口、状态文件、健康检查、互斥量
│  ├─ Tokens.cs                  # HMAC/base64url/固定时间比较
│  └─ Mime.cs
├─ web/
│  ├─ app.html / app.js / app.css
│  ├─ favicon.ico
│  └─ editor/
│     ├─ onlyoffice.html         # 改造后的桥接页
│     └─ 9.3.0.133-.../vendor/   # 上游静态资源（构建生成，不提交）
├─ assets/
│  ├─ icon.ico
│  └─ icon.png
├─ installer/
│  └─ OnlyOfficePersonalOpener.iss
├─ tools/
│  ├─ sign-local.ps1             # 复用/改造 PDF 项目
│  └─ verify-assets.ps1          # 资源清单/哈希校验
├─ docs/
│  ├─ spike.md                   # M0 结果
│  ├─ compatibility.md           # 兼容性矩阵/已知限制
│  └─ recovery.md                # 恢复副本格式与恢复流程
└─ state/                        # 运行时生成（gitignore）
```

`.gitignore` 至少包含：`dist/`、`state/`、`web/editor/*/vendor/`、`.cache/`、`*.pfx`、`*.cer`、`签名信息.json`。

---

## 16. 参考与依据

- ONLYOFFICE Personal（WASM 构建）：<https://github.com/fernfei/OnlyofficePersonal>
- 在线演示：<https://fernfei.github.io/OnlyofficePersonal/office.html>
- 上游桥接页（保存协议）：<https://github.com/fernfei/OnlyofficePersonal/blob/9.3.0.133/onlyoffice.html>
- 上游父页面参考（打开/保存/自动保存）：<https://github.com/fernfei/OnlyofficePersonal/blob/9.3.0.133/office.html>
- 官方 Document Server Windows 安装（仅作对比，不采用）：<https://helpcenter.onlyoffice.com/docs/installation/community/windows/install>
- 官方回调状态（理解保存语义）：<https://api.onlyoffice.com/docs/docs-api/usage-api/callback-handler>
- SuperDoc（降级备选）：<https://github.com/superdoc/docx-editor>
- 参考项目：`..\pdfjs-windows-opener\src\PdfJsOpener.cs`、`..\pdfjs-windows-opener\README.md`

---

## 17. 版本记录

- **0.5（2026-12-03）**：Slim 安装包在桌面完成安装/关联/启动/卸载实测；安装后 559.3 MB，安装包 255 MB。确认 `sdk-all.js` 必须保留。M4 完成，M5 剩余复杂文档/CSP。
- **0.4（2026-12-03）**：按用户决定改为 **Slim docx/xlsx/pptx-only**：删除 help（约 481 MB）、PDF/Visio（约 70 MB）、Monaco（约 23 MB）；实测 `sdk-all.js` 不能删（x2t 依赖）。`web-slim` 约 554 MB / 2,069 文件，三种格式回归通过；生成 Slim 安装包（后按用户要求程序版本统一为 0.1.0）。记录沙箱低完整度与“外部/安装类操作需人工确认”规则。
- **0.3（2026-12-03）**：进入实施。M0 通过（8/8）；完成 M1–M3（C# 服务、会话/同源加载、保存/恢复/恢复 UI）；M4 安装包生成（672 MB）；安全/端口/实例复用/空闲退出已验证。安装器的 HKCU/LocalAppData 写入在 DSH 沙箱内受限，需正常用户上下文验证。详见 [docs/implementation.md](docs/implementation.md)。
- **0.2（2026-12-03）**：按决策更新——全量资源内置（不裁剪）；MVP 支持 docx/xlsx/pptx；新增每 60 秒恢复副本的接口、触发、恢复与清理设计；补充全量资源清单、多格式能力、MVP 范围和验收项。
- **0.1（2026-12-03）**：完成可行性分析；确定 ONLYOFFICE Personal WASM + 本地单 exe 架构；列出 M0–M6 计划、接口、保存/安全/构建设计与风险。
