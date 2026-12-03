# ONLYOFFICE Personal Opener

## 目前bug: 总是出现未保存修改提示，预期之外的提示发现某种可恢复副本

把 ONLYOFFICE Personal 的 WebAssembly 版编辑器包装成 Windows 本地“打开方式”：双击 `.docx` / `.xlsx` / `.pptx`，在浏览器里编辑，保存回原文件。

- 单个 exe + 本地静态资源；运行时不需要 WSL、Docker、Node.js、Python 或管理员权限。
- 页面、编辑器 iframe、文档资源全部同源（`http://127.0.0.1:<port>/`）。
- 打开时不复制文件：`/__doc` 直接从原路径流式读取。
- 保存时先备份，再原子替换原文件；原文件被占用时自动保存副本。
- 编辑期间每 60 秒写恢复副本，不覆盖原文件；崩溃/误关后可恢复。
- 端口优先 8090，被占用时自动使用系统分配的端口；实例复用；空闲 30 分钟退出。

> 本项目的编辑器内核来自 [fernfei/OnlyofficePersonal](https://github.com/fernfei/OnlyofficePersonal)（AGPL-3.0），不是 ONLYOFFICE 官方产品。详见 [NOTICE.txt](NOTICE.txt) 与 [LICENSE.txt](LICENSE.txt)。

## 发布说明

**当前版本：0.1.0 Slim（docx/xlsx/pptx-only），先发布供自用。**

核心链路已验证：三格式打开、编辑、保存回原文件、备份、60 秒恢复副本、恢复 UI、端口回退、实例复用、空闲退出、安装/“打开方式”/卸载。  
以下“已知风险与未完成”是本版本明确保留的改进项，后续版本继续处理。**重要文档请保留原文件或额外备份，不建议把本工具作为唯一副本。**

## 定位：轻量化个人使用

本项目只面向 **Windows 单机、个人自用**：用浏览器编辑本地 `.docx` / `.xlsx` / `.pptx`，直接保存回原文件。它不是官方 ONLYOFFICE 的替代品，也不是团队/生产级文档平台。

### 优点

- **不需要 Document Server**：不需要 WSL、Docker、Node.js、PostgreSQL、RabbitMQ、Redis、Nginx 或管理员权限。
- **不需要常驻服务**：单 exe + 本地静态资源；空闲 30 分钟自动退出。
- **不复制文件**：打开时从原路径流式读取，不先上传/复制到临时目录。
- **保存安全**：先备份，再原子替换；原文件被占用时自动保存同目录副本。
- **恢复副本**：编辑期间每 60 秒写恢复副本，崩溃/误关后可恢复。
- **Windows 集成**：安装器注册 `.docx` / `.xlsx` / `.pptx` 的“打开方式”；端口自动分配、实例复用。
- **体积相对可控**：Slim 版安装后约 559 MB，安装包约 255 MB；只保留 Word/Excel/PPT。
- **纯本地、无云依赖**：文档不离开本机，不需要账号或外网服务。
- **可脚本化**：本地 HTTP 接口和源码可自行改造/集成。

### 缺点与边界

- **单机单用户**：不支持多人实时协作、云端存储、账号体系、版本历史。
- **第三方构建，无官方支持**：编辑器来自 `fernfei/OnlyofficePersonal` 9.3.0.133，版本落后于官方 10.x；没有自动更新/安全补丁通道。
- **格式有限**：只支持 `.docx` / `.xlsx` / `.pptx`；Slim 不含 PDF/Visio；不支持宏/VBA、数字签名、插件市场、移动端。
- **保真度不是 Word 级**：复杂修订、批注、目录、分栏、SmartArt、透视表、动画等尚未系统回归；重要文档仍需 Office 校对。
- **工程化不完整**：没有自动化测试/CI；未签名，SmartScreen 可能提示；恢复副本无全局配额、日志无轮转。
- **仍不算“小”**：255 MB 安装包 / 559 MB 安装后，因为底层是完整 Office 编辑引擎 + 字体，不是单功能 PDF 查看器。
- **安装限制**：安装器必须从工作区外/正常用户上下文运行；需要写 `HKCU` 和 `%LOCALAPPDATA%`。
- **不适合**：团队协作、关键业务系统、把本工具作为唯一副本、需要官方 SLA 的场景。

## 版本规则

- 程序版本号**只由用户手动指定**；当前为 **0.1.0**。
- 不按功能、日期或提交自动递增；没有用户明确指令时，不改变 exe/安装包版本。
- `plan.md` 里的 `0.x` 是**计划文档修订号**，不是程序版本。
- exe 的 `AssemblyVersion`、`.iss` 的 `AppVersion`/`VersionInfoVersion`、安装包文件名必须保持一致。

## 环境要求

- Windows 10/11 x64
- .NET Framework 4.x（Windows 自带）
- 现代浏览器（Edge / Chrome 优先）
- 磁盘：全量安装约 1.13 GB；**Slim（docx/xlsx/pptx-only）安装后约 559 MB（资源约 554 MB）**
- 内存：仅在编辑标签页打开时占用；关闭标签页后释放

## 资源策略

- `build.ps1`：全量资源（Word/Excel/PPT/PDF/Visio + 全部帮助/字体），安装包约 672 MB。
- `build-slim.ps1`：**docx/xlsx/pptx-only**，保留三套编辑器、`x2t.wasm`、全部字体，删除：
  - PDF/Visio 编辑器与内核；
  - 所有 `resources/help` 帮助文档/截图（约 481 MB）；
  - Monaco（约 23 MB）。
  - 保留 `sdk-all.js`：实测 x2t 转换依赖它，删掉会导致文档转换失败。
- Slim 结果：`web-slim` 约 **554 MB / 2,069 文件**；安装包约 **255 MB**（带签名，实测）。

## 仓库内容与生成物

应该提交的源码/配置：

- `src/`、`web/app.*`、`web/editor/onlyoffice.html`、`assets/`、`docs/`、`plan.md`、`README.md`
- `build.ps1`、`build-slim.ps1`、`get-assets.ps1`、`installer/OnlyOfficePersonalOpener.iss`
- `tools/sign-local.ps1`、`tools/trust-local-machine.ps1`、`签名模板.json`
- `LICENSE.txt`、`NOTICE.txt`、`.gitignore`

不提交、由脚本生成：

- `web/editor/*/vendor/`：上游编辑器资源（1.13 GB）
- `web-slim/`、`dist/`、`dist-slim/`、`installer/Output/`、`.cache/`
- `state/`、`data/`、`spike/out|recovery|shots|samples` 等运行/测试产物

这些路径已写入 `.gitignore`。clone 后运行 `get-assets.ps1` 即可恢复资源。

## 环境与操作确认（重要）

- 当前工作区（DSH 沙箱）是**低完整度**上下文。安装器需要写 `HKCU` 和 `%LOCALAPPDATA%`，在此上下文中会以 Error 5 退出；请把安装包**复制到工作区外**（桌面/下载目录）后从资源管理器正常双击运行。
- 以后涉及**复制到工作区外、运行安装器、写注册表/系统目录**等类似操作，必须先请求人工确认，不能自动执行。
- 这是项目内持久化记录；当前环境没有可写的全局记忆/skill，无法把规则提升为跨会话的全局记忆。

## 构建

### 克隆后获取资源

上游只发布一个约 700 MB 的 zip，因此 **Full / Slim 两种模式下载的是同一个归档**；区别在于准备多少资源到工作目录：

```powershell
# 全量：Word/Excel/PPT/PDF/Visio + 全部帮助/字体，约 1.13 GB
.\get-assets.ps1 -Mode Full

# 部分：docx/xlsx/pptx-only，约 554 MB
.\get-assets.ps1 -Mode Slim
```

如果已经有 `.cache\OnlyofficePersonal-9.3.0.133.zip`，脚本会复用它；也可以用 `-ZipPath` 指定本地 zip。  
`-Force` 可强制重新复制/生成资源。

然后编译：

```powershell
# 全量
.\build.ps1 -SkipAssets

# Slim
.\build-slim.ps1 -SkipAssets
```

`build.ps1` 不带 `-SkipAssets` 时仍会自动下载并准备全量资源；`build-slim.ps1` 不带 `-SkipAssets` 时会从现有全量 `web` 重新生成 `web-slim`。初次 clone 推荐先运行 `get-assets.ps1`。

### 直接构建

```powershell
# 首次会下载约 700 MB 的上游 zip，解压出约 1.13 GB 的 vendor
.\build.ps1

# 资源已经存在时只重新编译 exe
.\build.ps1 -SkipAssets

# docx/xlsx/pptx-only：生成 web-slim 与 dist-slim（约 554 MB）
.\build-slim.ps1
```

产物：

- `dist\OnlyOfficePersonalOpener.exe`
- `dist\web`（开发时是指向 `..\web` 的 junction；安装器使用项目 `web` 目录）
- `dist-slim\web`（指向 `..\web-slim` 的 junction）
- `installer\Output\officefile-Setup-0.1.0-Slim.exe`（Slim 安装包）

打包全量安装器：

```powershell
& 'D:\Inno Setup 7\ISCC.exe' .\installer\OnlyOfficePersonalOpener.iss
```

打包 Slim 安装器（不签名，仅调试）：

```powershell
& 'D:\Inno Setup 7\ISCC.exe' /DWebRoot=..\web-slim /DBuildSuffix=-Slim `
    .\installer\OnlyOfficePersonalOpener.iss
```

带签名打包（推荐；与 PDF.js 阅读器使用同一张自签名证书）：

```powershell
pwsh -File .\tools\sign-local.ps1 -BuildInstaller
```

脚本会签 `dist` / `dist-slim` 的 exe，再让 Inno Setup 生成卸载程序模板、签模板、重新编译把签名嵌入卸载程序，最后签安装包。无需 Windows SDK 或 signtool。详见下文“本地签名”。

## 本地签名

- 复用 `pdfjs-windows-opener` 的自签名证书：`CN=RedAlertHBK08`，指纹 `E68019BFE9A6C21071FDA45B650AE4FF119E6F59`。两个项目显示同一个发布者。
- `签名模板.json` 纳入版本库；`签名信息.json` 已被 `.gitignore` 忽略，只在本机使用。证书不存在时，先运行 `pdfjs-windows-opener\tools\sign-local.ps1` 创建并导入。
- 只导入当前用户时，当前用户下的签名校验有效，但 UAC / 以管理员身份运行等按 `LocalMachine` 校验的 Windows 组件仍会报“未受信任的根”。需要系统级信任时，用**管理员** PowerShell 运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\trust-local-machine.ps1
```

  它会把同一张证书加入 `LocalMachine\Root` 和 `LocalMachine\TrustedPublisher`（本机所有用户信任该证书，仅对自己确认过的证书使用）。
- 一条命令完成 exe、安装包和卸载程序签名：

```powershell
pwsh -File .\tools\sign-local.ps1 -BuildInstaller
```

- **卸载程序不能事后补签**：Inno 的 `unins000.exe` 会对自身做完整性校验，安装后再签会导致卸载失败。已签名的卸载程序由新的安装包在安装/升级时生成；对现有安装重新运行一次带签名的安装包（升级）即可获得。
- 自签名证书只在导入过信任的电脑上有效；分发到未导入该证书的电脑仍会显示“未知发布者”。没有时间戳，证书过期后签名仍按签名时间有效。
- 验证（`Status` 应为 `Valid`，签名者为 `CN=RedAlertHBK08`）：

```powershell
Get-AuthenticodeSignature .\installer\Output\officefile-Setup-0.1.0-Slim.exe
Get-AuthenticodeSignature '{安装目录}\unins000.exe'
```

## 使用

1. 安装后，右键 `.docx` / `.xlsx` / `.pptx` →“打开方式”→ 选择“officefile Personal 文档编辑器”。
   - 安装时可在“文件关联”下勾选“安装完成后打开 Windows‘默认应用’设置…”，装完由系统引导你把三种格式设为默认（详见下文“默认打开方式”）。
2. 浏览器打开编辑器；修改后点右下角“保存”，或使用编辑器自带的保存按钮。
3. 恢复副本：编辑期间每 60 秒写入 `%LOCALAPPDATA%\OnlyOfficePersonalOpener\recovery`。下次打开同一文件时，如果恢复副本比原文件新，页面顶部会出现“恢复 / 丢弃”提示。
4. 备份：每次保存前写入 `%LOCALAPPDATA%\OnlyOfficePersonalOpener\backups\<路径hash>`，每个文件保留最近 20 份。

安装器**不会**自动修改系统默认程序：默认只注册“打开方式”，并可选地在安装结束后引导你到系统“默认应用”里手动确认（见下文）。

## 文件类型图标

三种格式各有独立图标：Word 蓝、Excel 绿、PPT 橙，沿用同一个“文档页”造型，只换内部图形（文字行 / 表格 / 幻灯片）。

| 层 | 文件 | 谁在用 |
|---|---|---|
| 资源管理器 / 文件关联 | `assets\icons\docx.ico`、`xlsx.ico`、`pptx.ico`（16–256 多尺寸） | 安装器装到 `{app}\icons`，每个 ProgID 的 `DefaultIcon` 指向自己的 `.ico` |
| 网页顶栏角标、标签页 favicon | `web\icons\docx.svg`、`xlsx.svg`、`pptx.svg` | `web\app.js` 按当前文档类型切换 |
| 程序本身 | `assets\icon.ico` | exe、安装器、开始菜单快捷方式（仍是单一程序图标） |

要点：

- 资源管理器里的文件图标取决于**默认打开方式**。安装后只有把本程序设为 `.docx` / `.xlsx` / `.pptx` 的默认应用（右键 →“打开方式” →“始终使用”），才会显示这套按格式区分的图标；否则文件仍显示原默认程序的图标。
- “打开方式”候选列表里的图标来自 exe，本身不能按格式区分，这是 Windows 的限制。
- 图标由 `tools/make-icons.py` 生成（需要 Pillow）：改配色/造型后运行 `python tools\make-icons.py` 重新生成 `.ico` 和 `.svg`。
- 改过 `DefaultIcon` 后 Windows 可能缓存旧图标：安装器已调用 `ie4uinit.exe -show`；仍不刷新时注销一次，或手动执行 `ie4uinit.exe -show`。

## 默认打开方式（安装时可选）

安装器在“文件关联”下新增一个默认**不勾选**的复选框：

> 安装完成后打开 Windows“默认应用”设置，引导我把三种格式设为默认（需在系统中确认）

勾选后：

- 只有勾选“加入打开方式”时该复选框才可用（未勾选时置灰）。
- 安装结束会弹出说明，然后打开系统“默认应用”：Windows 11 直接定位到本应用页（21H2/22H2 需 2023-04 累积更新，23H2+ 原生支持）；Windows 10 打开默认应用页。
- **仍需要你在系统界面里确认**。Windows 10/11 不允许安装程序静默修改默认应用（`UserChoice` 受 Hash/`UCPD.sys` 保护），安装器不会伪造它。
- 安装器会写入 `HKCU\Software\RegisteredApplications` 和 `Capabilities\FileAssociations`，本程序才会出现在“默认应用”列表里；这些注册项随“加入打开方式”一起写入，额外的复选框只负责装完打开设置页。
- 卸载时删除这些注册项，但不会恢复或重置你选择的默认程序。

只勾“加入打开方式”时，文件仍由系统当前默认程序打开，文件图标也不会变——排查时先确认默认应用是否已切换。

## 数据与日志

- 状态：`<安装目录>\state\server.txt`；安装目录不可写时回退 `%LOCALAPPDATA%\OnlyOfficePersonalOpener` 或安装目录 `data`。
- 备份/恢复：`%LOCALAPPDATA%\OnlyOfficePersonalOpener\backups|recovery`。
- 日志：`%LOCALAPPDATA%\OnlyOfficePersonalOpener\logs\yyyy-MM-dd.log`，不记录文档内容。
- 环境变量：
  - `OOPENER_STATE_DIR`：覆盖状态目录
  - `OOPENER_DATA_DIR`：覆盖备份/恢复/日志根目录（便携/测试用）
  - `OOPENER_IDLE_MINUTES`：空闲退出分钟数，默认 30

## 安全边界

- 只绑定 `127.0.0.1`，不监听局域网。
- `/__doc`、`/__save`、`/__recovery`、`/__restore` 都要求会话 token；客户端不传文件路径，服务端只读写当前会话打开的那一个文件。
- 保存接口校验 `Origin`；`Host` 只接受 `127.0.0.1`。
- 文档包按格式校验 ZIP 主部件（`word/document.xml` / `xl/workbook.xml` / `ppt/presentation.xml`）。
- 不使用云端服务；编辑内容不离开本机。

## 已知风险与未完成（v0.1.0）

### 高优先级风险

| 风险项 | 当前状态 | 影响 / 建议 |
|---|---|---|
| 复杂 docx 未回归 | 未测试 | 修订、批注、目录、分栏、文本框、SmartArt、复杂页眉页脚可能在保存后降级；**先用副本试存** |
| 复杂 xlsx 未回归 | 未测试 | 透视表、外部链接、复杂图表、数据验证可能与 Excel 有差异 |
| 复杂 pptx 未回归 | 未测试 | 动画、切换、视频/音频、母版可能丢失或变化 |
| 大文件未测试 | 未测试 | 20–50 MB 文档的冷启动、内存、保存/恢复耗时未知；避免直接编辑超大文件 |
| 多标签并发未测试 | 未测试 | 同一文件开两个标签页可能后写覆盖先写；**不要同时开两个标签页编辑同一文件** |
| 长路径 / UNC 未测试 | 未测试 | >260 字符路径、网络共享上 `File.Replace` 可能失败，程序会回退保存副本 |
| 60 秒恢复未做完整实测 | 部分 | 定时器逻辑用缩短间隔验证过；浏览器在 60 秒内崩溃可能没有恢复副本；关键修改请手动保存 |
| 恢复副本无全局配额 | 未实现 | 只按会话清理，长期使用可能累积；可定期清理 `%LOCALAPPDATA%\OnlyOfficePersonalOpener\recovery` |
| 日志无 7 天轮转 | 未实现 | 日志会按天累积；可定期清理 `%LOCALAPPDATA%\OnlyOfficePersonalOpener\logs` |
| CSP / 断网未加固 | 未做 | 尚未加 CSP，也未做“绝对无外部请求”的断网验证 |
| Service Worker 缓存 | 未测试 | 升级后可能命中旧缓存；异常时清理浏览器站点数据或换新 profile |
| 默认路径安装/升级未验证 | 部分 | 已在桌面独立目录验证安装/卸载；默认 `%LOCALAPPDATA%` 路径、覆盖升级、Windows 设置卸载入口未单独验证 |
| 代码签名 | 已完成 | exe、安装包、卸载程序使用与 PDF.js 阅读器相同的自签名证书（`CN=RedAlertHBK08`）；仅在导入信任的电脑上有效 |
| 自动化测试/CI | 未做 | 目前是 `spike/` 半自动脚本，回归依赖人工 |

### 功能限制（设计如此）

- 只支持 `.docx` / `.xlsx` / `.pptx`；不支持 `.doc` / `.docm` / `.xlsm` 等宏格式。
- 复杂文档的保真度不如 Microsoft Office；保存前会备份，但重要文档仍建议用 Office 最终校对。
- 恢复副本默认每 60 秒；大文件导出超过 15 秒时会退避到 5 分钟，避免影响编辑。
- 不支持多人实时协作、云端存储、宏执行、数字签名。
- 默认打开方式不能由安装器静默设置（Windows 10/11 限制）；安装器只提供“安装后打开默认应用设置”的引导，需用户确认。
- Slim 版本已删除 PDF/Visio 编辑器，不提供 PDF/Visio 入口；全量安装包已不再随本版本发布，可用 `build.ps1` 重新生成。
- 安装器/卸载器已使用本机自签名证书签名；安装器仍必须从工作区外/正常用户上下文运行（沙箱会因 Error 5 失败）。

## 排错

- **安装器在自动化/沙箱环境里静默退出、没有生成目录**：Inno Setup 需要写 `%LOCALAPPDATA%` 和 `HKCU`，受限上下文会返回 Error 5。请把安装包复制到桌面/下载目录，从资源管理器直接双击运行（PDF.js 项目也有同样的沙箱限制说明）。
- **右键“打开方式”没有出现**：重新运行安装器并勾选“加入打开方式”，或检查 `HKCU\Software\Classes\.docx\OpenWithProgids`。
- **三种格式的图标没有区分**：文件图标跟随默认应用，只有把本程序设为该格式的默认应用才会显示 `{app}\icons\*.ico`；仅加入“打开方式”不会改变文件图标。装完仍显示旧图标时注销一次或执行 `ie4uinit.exe -show`。
- **勾选“默认应用”引导后没有变化**：这是预期行为——Windows 需要你在设置页里确认，安装器不能静默修改。如果“默认应用”列表里找不到本程序，确认安装时勾选了“加入打开方式”，再运行一次安装包修复。
- **Windows 10 / 旧版 Windows 11 没有定位到本应用页**：这些版本只支持打开通用“默认应用”页（`ms-settings:defaultapps`），请用“按文件类型选择默认应用”手动设置；Windows 11 直达本应用页需要 21H2/22H2 + 2023-04 累积更新或 23H2+。
- **浏览器打开后一直加载**：确认安装目录 `web\editor\9.3.0.133-...\vendor` 完整；查看日志。
- **保存失败/提示被占用**：关闭正在占用该文件的 Word/Excel/PowerPoint；程序会重试，仍失败则保存同目录副本。
- **保存后重新打开还是旧内容**：先确认右下角提示是“已保存到 …”而不是“已保存副本”。本版会在保存前自动提交 Excel 单元格内容；右下角“保存”、编辑器内 `Ctrl+S`、编辑器自带保存都会写回原文件。若仍失败，查看 `%LOCALAPPDATA%\OnlyOfficePersonalOpener\logs\yyyy-MM-dd.log` 里是否有 `save request:`；没有说明保存动作没触发（可能是旧缓存页面），按 `Ctrl+F5` 或清除站点数据后重试。
- **保存提示“已保存副本”**：原文件正被其他程序占用，修改写到了同目录副本；关闭占用程序后重新保存即可。
- **端口被占用**：程序会自动换端口；`state\server.txt` 里能看到实际端口。
- **服务残留**：运行 `OnlyOfficePersonalOpener.exe --stop`。
