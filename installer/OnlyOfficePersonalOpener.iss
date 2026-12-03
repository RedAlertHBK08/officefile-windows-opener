#define AppName "officefile Personal 文档编辑器"
; 版本号仅由用户手动指定；不要自动递增。
#define AppVersion "0.1.0"
#define AppPublisher "officefile"
#define AppExeName "OnlyOfficePersonalOpener.exe"
#define AppId "{{F692C2AB-05CE-438F-87FB-CE0244A21EAB}"

#ifndef WebRoot
#define WebRoot "..\web"
#endif
#ifndef BuildSuffix
#define BuildSuffix ""
#endif

[Setup]
AppId={#AppId}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={localappdata}\officefile
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=Output
OutputBaseFilename=officefile-Setup-{#AppVersion}{#BuildSuffix}
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\{#AppExeName}
Compression=lzma2/fast
SolidCompression=no
; 让 Setup 在写完后通知 Shell 刷新文件关联/图标缓存。
ChangesAssociations=yes
WizardStyle=modern
VersionInfoVersion=0.1.0.0
VersionInfoDescription={#AppName} Setup
VersionInfoProductName={#AppName}
VersionInfoProductVersion={#AppVersion}
CloseApplications=no
RestartApplications=no
; 代码签名（与 PDF.js 阅读器同一张自签名证书，CN=RedAlertHBK08）：
; Inno Setup 不能直接以当前用户身份调 PowerShell 签名（它用低完整性令牌运行签名工具），
; 因此走两遍编译：第一遍生成 Output\uninst-template\uninst-*.e32，
; tools\sign-local.ps1 给该模板签名；第二遍把签名嵌入卸载程序，最后再给安装包签名。
; 不加 /DSignWithLocalCert 时按普通未签名方式编译（便于调试）。
#ifdef SignWithLocalCert
SignedUninstaller=yes
SignedUninstallerDir=Output\uninst-template
#endif

[Languages]
Name: "chinesesimp"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[Tasks]
Name: "associate"; Description: "将此程序加入 .docx / .xlsx / .pptx 的“打开方式”"; GroupDescription: "文件关联："; Flags: checkedonce
Name: "setdefault"; Description: "安装完成后打开 Windows“默认应用”设置，引导我把三种格式设为默认（需在系统中确认）"; Flags: unchecked

[Files]
Source: "..\dist\{#AppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\assets\icons\*.ico"; DestDir: "{app}\icons"; Flags: ignoreversion
Source: "{#WebRoot}\*"; DestDir: "{app}\web"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\LICENSE.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\NOTICE.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExeName}"; IconFilename: "{app}\{#AppExeName}"
Name: "{group}\卸载 {#AppName}"; Filename: "{uninstallexe}"

[Registry]
; .docx
Root: HKCU; Subkey: "Software\Classes\.docx\OpenWithProgids"; ValueType: string; ValueName: "OnlyOfficePersonalOpener.docx"; ValueData: ""; Flags: uninsdeletevalue; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\OnlyOfficePersonalOpener.docx"; ValueType: string; ValueData: "officefile Personal Word 文档"; Flags: uninsdeletekey; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\OnlyOfficePersonalOpener.docx\DefaultIcon"; ValueType: string; ValueData: "{app}\icons\docx.ico,0"; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\OnlyOfficePersonalOpener.docx\shell\open\command"; ValueType: string; ValueData: """{app}\{#AppExeName}"" ""%1"""; Tasks: associate setdefault
; .xlsx
Root: HKCU; Subkey: "Software\Classes\.xlsx\OpenWithProgids"; ValueType: string; ValueName: "OnlyOfficePersonalOpener.xlsx"; ValueData: ""; Flags: uninsdeletevalue; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\OnlyOfficePersonalOpener.xlsx"; ValueType: string; ValueData: "officefile Personal Excel 表格"; Flags: uninsdeletekey; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\OnlyOfficePersonalOpener.xlsx\DefaultIcon"; ValueType: string; ValueData: "{app}\icons\xlsx.ico,0"; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\OnlyOfficePersonalOpener.xlsx\shell\open\command"; ValueType: string; ValueData: """{app}\{#AppExeName}"" ""%1"""; Tasks: associate setdefault
; .pptx
Root: HKCU; Subkey: "Software\Classes\.pptx\OpenWithProgids"; ValueType: string; ValueName: "OnlyOfficePersonalOpener.pptx"; ValueData: ""; Flags: uninsdeletevalue; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\OnlyOfficePersonalOpener.pptx"; ValueType: string; ValueData: "officefile Personal PowerPoint 演示文稿"; Flags: uninsdeletekey; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\OnlyOfficePersonalOpener.pptx\DefaultIcon"; ValueType: string; ValueData: "{app}\icons\pptx.ico,0"; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\OnlyOfficePersonalOpener.pptx\shell\open\command"; ValueType: string; ValueData: """{app}\{#AppExeName}"" ""%1"""; Tasks: associate setdefault
; Applications entry
Root: HKCU; Subkey: "Software\Classes\Applications\{#AppExeName}"; ValueType: string; ValueData: "officefile Personal 文档编辑器"; Flags: uninsdeletekey; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\Applications\{#AppExeName}"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "officefile Personal 文档编辑器"; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\Applications\{#AppExeName}\SupportedTypes"; ValueType: string; ValueName: ".docx"; ValueData: ""; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\Applications\{#AppExeName}\SupportedTypes"; ValueType: string; ValueName: ".xlsx"; ValueData: ""; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\Applications\{#AppExeName}\SupportedTypes"; ValueType: string; ValueName: ".pptx"; ValueData: ""; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\Classes\Applications\{#AppExeName}\shell\open\command"; ValueType: string; ValueData: """{app}\{#AppExeName}"" ""%1"""; Tasks: associate setdefault

; 清理上一版（ONLYOFFICE 品牌）留下的默认应用登记；不影响文件关联。
; ValueType=none + delete* 只在安装时删除，不会创建值。
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: none; ValueName: "ONLYOFFICE Personal Opener"; Flags: deletevalue
Root: HKCU; Subkey: "Software\OnlyOfficePersonalOpener\Capabilities"; ValueType: none; Flags: deletekey

; 默认应用注册（HKCU，按用户）：让本程序出现在“设置 → 默认应用”，
; 并支持 Win11 的 ms-settings:defaultapps?registeredAppUser= 深链。
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "officefile Personal Opener"; ValueData: "Software\officefile\Capabilities"; Flags: uninsdeletevalue; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\officefile\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "officefile Personal Opener"; Flags: uninsdeletekey; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\officefile\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "本地打开、编辑 .docx / .xlsx / .pptx"; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\officefile\Capabilities"; ValueType: string; ValueName: "ApplicationIcon"; ValueData: "{app}\{#AppExeName},0"; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\officefile\Capabilities\FileAssociations"; ValueType: string; ValueName: ".docx"; ValueData: "OnlyOfficePersonalOpener.docx"; Flags: uninsdeletekey; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\officefile\Capabilities\FileAssociations"; ValueType: string; ValueName: ".xlsx"; ValueData: "OnlyOfficePersonalOpener.xlsx"; Flags: uninsdeletekey; Tasks: associate setdefault
Root: HKCU; Subkey: "Software\officefile\Capabilities\FileAssociations"; ValueType: string; ValueName: ".pptx"; ValueData: "OnlyOfficePersonalOpener.pptx"; Flags: uninsdeletekey; Tasks: associate setdefault

[InstallDelete]
; 旧版开始菜单分组名含 ONLYOFFICE；升级时移除，避免留下旧品牌快捷方式。
Type: filesandordirs; Name: "{userprograms}\ONLYOFFICE Personal 文档编辑器"

[Run]
; Win10/11 的图标缓存不一定随 ChangesAssociations 立即重建；装完后主动刷新一次。
Filename: "{win}\System32\ie4uinit.exe"; Parameters: "-show"; Flags: runhidden nowait 64bit skipifdoesntexist

[UninstallRun]
Filename: "{app}\{#AppExeName}"; Parameters: "--stop"; Flags: runhidden; RunOnceId: "StopServer"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\state"
Type: files; Name: "{app}\data\logs\*"

[Code]
{ Windows 10/11 不允许安装程序静默修改默认应用，因此“设为默认”只是一个
  安装后的引导：打开系统“默认应用”设置，由用户确认。 }

function FindDefaultTaskIndex: Integer;
var
  I: Integer;
begin
  Result := -1;
  for I := 0 to WizardForm.TasksList.Items.Count - 1 do
  begin
    if Pos('默认应用', WizardForm.TasksList.ItemCaption[I]) > 0 then
    begin
      Result := I;
      Exit;
    end;
  end;
end;

procedure UpdateDefaultTask;
var
  Index: Integer;
  CanUseDefault: Boolean;
begin
  Index := FindDefaultTaskIndex;
  if Index < 0 then
    Exit;

  CanUseDefault := WizardIsTaskSelected('associate');
  WizardForm.TasksList.ItemEnabled[Index] := CanUseDefault;
  if not CanUseDefault then
    WizardForm.TasksList.Checked[Index] := False;
end;

procedure TasksListClick(Sender: TObject);
begin
  UpdateDefaultTask;
end;

procedure InitializeWizard;
begin
  WizardForm.TasksList.OnClickCheck := @TasksListClick;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpSelectTasks then
    UpdateDefaultTask;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Version: TWindowsVersion;
  Uri: String;
  ErrorCode: Integer;
begin
  if CurStep <> ssDone then
    Exit;
  if WizardSilent then
    Exit;
  if not WizardIsTaskSelected('setdefault') then
    Exit;

  MsgBox(
    '安装已完成。' + #13#10 + #13#10 +
    '接下来会打开 Windows 的“默认应用”设置。' + #13#10 +
    '请把 .docx、.xlsx、.pptx 的默认应用改为“officefile Personal 文档编辑器”（列表中显示为 officefile Personal Opener）。' + #13#10 + #13#10 +
    '说明：Windows 不允许安装程序自动修改默认应用，需要你在这里确认。',
    mbInformation, MB_OK);

  GetWindowsVersionEx(Version);
  if Version.Build >= 22000 then
    Uri := 'ms-settings:defaultapps?registeredAppUser=officefile%20Personal%20Opener'
  else
    Uri := 'ms-settings:defaultapps';

  if not ShellExec('', Uri, '', '', SW_SHOWNORMAL, ewNoWait, ErrorCode) then
    MsgBox('无法自动打开“默认应用”设置。请手动打开：设置 → 应用 → 默认应用。',
      mbInformation, MB_OK);
end;
