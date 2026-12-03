param(
    [switch]$SkipAssets,
    [switch]$DebugBuild
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Cache = Join-Path $Root '.cache'
$UpstreamRoot = Join-Path $Cache 'upstream'
$Version = '9.3.0.133'
$VersionDir = '9.3.0.133-24e34b4f401d86dfb31def637358e2fa'
$Dist = Join-Path $Root 'dist'
$Web = Join-Path $Root 'web'
$Csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path $Csc)) {
    throw "找不到 csc.exe：$Csc"
}

function Get-Upstream {
    $repo = Join-Path $UpstreamRoot 'OnlyofficePersonal-9.3.0.133'
    if (Test-Path (Join-Path $repo 'onlyoffice.html')) {
        return $repo
    }
    New-Item -ItemType Directory -Force -Path $UpstreamRoot | Out-Null
    $zip = Join-Path $Cache 'OnlyofficePersonal-9.3.0.133.zip'
    if (-not (Test-Path $zip)) {
        Write-Host '下载上游资源…'
        & curl.exe -L --fail --retry 8 --retry-all-errors --retry-delay 2 -C - -o $zip `
            'https://codeload.github.com/fernfei/OnlyofficePersonal/zip/refs/heads/9.3.0.133'
        if ($LASTEXITCODE -ne 0) { throw "下载失败（curl exit $LASTEXITCODE）" }
    }
    Write-Host '解压上游资源…'
    & tar.exe -xf $zip -C $UpstreamRoot
    if ($LASTEXITCODE -ne 0) { throw "解压失败（tar exit $LASTEXITCODE）" }
    if (-not (Test-Path (Join-Path $repo 'onlyoffice.html'))) {
        throw "解压后找不到 $repo\onlyoffice.html"
    }
    return $repo
}

if (-not $SkipAssets) {
    $repo = Get-Upstream
    $vendorSrc = Join-Path $repo "$VersionDir\vendor"
    $vendorDst = Join-Path $Web "editor\$VersionDir\vendor"
    if (-not (Test-Path (Join-Path $vendorDst 'web-apps'))) {
        Write-Host '复制全量编辑器资源（约 1.13 GB）…'
        New-Item -ItemType Directory -Force -Path $vendorDst | Out-Null
        & robocopy $vendorSrc $vendorDst /E /NFL /NDL /NJH /NJS /NP /R:2 /W:1 | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "robocopy 失败（exit $LASTEXITCODE）" }
    } else {
        Write-Host '编辑器资源已存在，跳过复制。'
    }
    $bridge = Join-Path $Web 'editor\onlyoffice.html'
    if (-not (Test-Path $bridge)) {
        throw "缺少受控桥接页 web\editor\onlyoffice.html；请不要用上游原始页面覆盖它。"
    }
    Copy-Item (Join-Path $repo 'assets\favicon.ico') (Join-Path $Web 'favicon.ico') -Force
}

New-Item -ItemType Directory -Force -Path $Dist | Out-Null

# For local development, dist\web points at the project web directory. The
# installer uses ..\web directly and does not need this junction.
$distWeb = Join-Path $Dist 'web'
if (-not (Test-Path $distWeb)) {
    New-Item -ItemType Junction -Path $distWeb -Target $Web | Out-Null
}

$sources = (Get-ChildItem (Join-Path $Root 'src') -Filter '*.cs').FullName
$refs = @(
    '/r:System.dll',
    '/r:System.Core.dll',
    '/r:C:\Windows\Microsoft.NET\Framework\v4.0.30319\System.IO.Compression.dll',
    '/r:C:\Windows\Microsoft.NET\Framework\v4.0.30319\System.IO.Compression.FileSystem.dll'
)

Write-Host '编译 OnlyOfficePersonalOpener.exe…'
$target = if ($DebugBuild) { 'exe' } else { 'winexe' }
$exeName = if ($DebugBuild) { 'OnlyOfficePersonalOpenerDebug.exe' } else { 'OnlyOfficePersonalOpener.exe' }
$cscArgs = @(
    '/nologo',
    "/target:$target",
    '/optimize+',
    '/platform:anycpu',
    "/out:$(Join-Path $Dist $exeName)",
    "/win32icon:$(Join-Path $Root 'assets\icon.ico')"
) + $sources + $refs
& $Csc @cscArgs
if ($LASTEXITCODE -ne 0) { throw "编译失败（csc exit $LASTEXITCODE）" }

foreach ($file in @('LICENSE.txt', 'NOTICE.txt')) {
    $src = Join-Path $Root $file
    if (Test-Path $src) { Copy-Item $src (Join-Path $Dist $file) -Force }
}

Write-Host "完成：$(Join-Path $Dist $exeName)"
