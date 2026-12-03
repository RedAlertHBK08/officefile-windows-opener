param(
    [ValidateSet('Full', 'Slim')]
    [string]$Mode = 'Full',
    [string]$ZipPath = '',
    [switch]$Force
)

# Upstream ONLYOFFICE Personal publishes a single zip archive. Both modes
# download the same archive; "Slim" means the prepared working set is
# docx/xlsx/pptx-only, not a smaller network download.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Cache = Join-Path $Root '.cache'
$UpstreamRoot = Join-Path $Cache 'upstream'
$Version = '9.3.0.133'
$VersionDir = '9.3.0.133-24e34b4f401d86dfb31def637358e2fa'
$RepoDir = Join-Path $UpstreamRoot 'OnlyofficePersonal-9.3.0.133'
$Archive = if ($ZipPath) { [IO.Path]::GetFullPath($ZipPath) } else { Join-Path $Cache 'OnlyofficePersonal-9.3.0.133.zip' }
$WebRoot = Join-Path $Root 'web'
$WebSlim = Join-Path $Root 'web-slim'
$FullVendor = Join-Path $WebRoot "editor\$VersionDir\vendor"
$SlimVendor = Join-Path $WebSlim "editor\$VersionDir\vendor"

function Download-Archive {
    if (Test-Path -LiteralPath $Archive) {
        return
    }
    New-Item -ItemType Directory -Force -Path (Split-Path $Archive) | Out-Null
    Write-Host "下载上游资源（约 700 MB）…"
    & curl.exe -L --fail --retry 10 --retry-all-errors --retry-delay 2 -C - -o $Archive `
        'https://codeload.github.com/fernfei/OnlyofficePersonal/zip/refs/heads/9.3.0.133'
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Archive)) {
        throw "下载失败（curl exit $LASTEXITCODE）"
    }
}

function Ensure-Source {
    if (Test-Path (Join-Path $RepoDir 'onlyoffice.html')) {
        return $RepoDir
    }
    if (-not (Test-Path -LiteralPath $Archive)) {
        Download-Archive
    }
    Write-Host '解压上游资源…'
    New-Item -ItemType Directory -Force -Path $UpstreamRoot | Out-Null
    & tar.exe -xf $Archive -C $UpstreamRoot
    if ($LASTEXITCODE -ne 0) {
        throw "解压失败（tar exit $LASTEXITCODE）"
    }
    if (-not (Test-Path (Join-Path $RepoDir 'onlyoffice.html'))) {
        throw "解压后找不到 $RepoDir\onlyoffice.html"
    }
    return $RepoDir
}

function Copy-Tree([string]$Source, [string]$Destination, [string[]]$ExcludeDirs = @()) {
    if (-not (Test-Path -LiteralPath $Source)) {
        throw "源目录不存在：$Source"
    }
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    $roboArgs = @($Source, $Destination, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:2', '/W:1')
    if ($ExcludeDirs.Count -gt 0) {
        $roboArgs += '/XD'
        $roboArgs += $ExcludeDirs
    }
    & robocopy @roboArgs | Out-Null
    if ($LASTEXITCODE -ge 8) {
        throw "robocopy 失败（exit $LASTEXITCODE）：$Source -> $Destination"
    }
}

function Ensure-ControlledShell([string]$TargetWeb) {
    foreach ($name in @('app.html', 'app.js', 'app.css', 'favicon.ico')) {
        Copy-Item -LiteralPath (Join-Path $WebRoot $name) -Destination (Join-Path $TargetWeb $name) -Force
    }
    New-Item -ItemType Directory -Force -Path (Join-Path $TargetWeb 'editor') | Out-Null
    Copy-Item -LiteralPath (Join-Path $WebRoot 'editor\onlyoffice.html') `
        -Destination (Join-Path $TargetWeb 'editor\onlyoffice.html') -Force
    if (Test-Path -LiteralPath (Join-Path $WebRoot 'icons')) {
        Copy-Tree (Join-Path $WebRoot 'icons') (Join-Path $TargetWeb 'icons')
    }
}

function Install-Full {
    if ((Test-Path (Join-Path $FullVendor 'web-apps')) -and -not $Force) {
        Write-Host '全量资源已存在，跳过。'
        return
    }
    $repo = Ensure-Source
    Write-Host '复制全量编辑器资源（约 1.13 GB）…'
    Copy-Tree (Join-Path $repo "$VersionDir\vendor") $FullVendor
    if (-not (Test-Path (Join-Path $WebRoot 'editor\onlyoffice.html'))) {
        throw '缺少受控桥接页 web\editor\onlyoffice.html；请保留项目自带的桥接页。'
    }
    Copy-Item (Join-Path $repo 'assets\favicon.ico') (Join-Path $WebRoot 'favicon.ico') -Force
    Write-Host '全量资源就绪：web\editor\...\vendor'
}

function Install-Slim {
    if ((Test-Path (Join-Path $SlimVendor 'web-apps')) -and -not $Force) {
        Write-Host 'Slim 资源已存在，跳过。'
        return
    }
    $repo = Ensure-Source
    if (Test-Path -LiteralPath $WebSlim) {
        Remove-Item -LiteralPath $WebSlim -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $SlimVendor | Out-Null
    Ensure-ControlledShell $WebSlim

    Write-Host '复制 docx/xlsx/pptx-only 资源…'
    foreach ($app in @('api', 'common', 'documenteditor', 'spreadsheeteditor', 'presentationeditor')) {
        Copy-Tree (Join-Path $repo "$VersionDir\vendor\web-apps\apps\$app") `
            (Join-Path $SlimVendor "web-apps\apps\$app") @('help')
    }
    Copy-Tree (Join-Path $repo "$VersionDir\vendor\web-apps\vendor") `
        (Join-Path $SlimVendor 'web-apps\vendor') @('monaco')

    # Keep sdk-all.js: x2t conversion depends on it even though the editor UI
    # loads sdk-all-min.js.
    foreach ($sdk in @('word', 'cell', 'slide')) {
        Copy-Tree (Join-Path $repo "$VersionDir\vendor\sdkjs\$sdk") `
            (Join-Path $SlimVendor "sdkjs\$sdk")
    }
    Copy-Tree (Join-Path $repo "$VersionDir\vendor\sdkjs\common") `
        (Join-Path $SlimVendor 'sdkjs\common')
    Copy-Tree (Join-Path $repo "$VersionDir\vendor\fonts") `
        (Join-Path $SlimVendor 'fonts')

    $worker = Join-Path $repo "$VersionDir\vendor\document_editor_service_worker.js"
    if (Test-Path -LiteralPath $worker) {
        Copy-Item -LiteralPath $worker -Destination (Join-Path $SlimVendor 'document_editor_service_worker.js') -Force
    }

    $files = Get-ChildItem $SlimVendor -Recurse -File
    $size = ($files | Measure-Object Length -Sum).Sum
    Write-Host ("Slim 资源就绪：{0:N1} MB / {1} files" -f ($size / 1MB), $files.Count)
}

if ($Mode -eq 'Full') {
    Install-Full
    Write-Host ''
    Write-Host '下一步：.\build.ps1 -SkipAssets'
} else {
    Install-Slim
    Write-Host ''
    Write-Host '下一步：.\build-slim.ps1 -SkipAssets'
}

# robocopy returns 1 for "files copied"; make the script's exit status explicit.
exit 0
