param(
    [switch]$SkipAssets,
    [switch]$SkipExeBuild
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$VersionDir = '9.3.0.133-24e34b4f401d86dfb31def637358e2fa'
$SourceWeb = Join-Path $Root 'web'
$SlimWeb = Join-Path $Root 'web-slim'
$SourceVendor = Join-Path $SourceWeb "editor\$VersionDir\vendor"
$SlimVendor = Join-Path $SlimWeb "editor\$VersionDir\vendor"
$Dist = Join-Path $Root 'dist'
$SlimDist = Join-Path $Root 'dist-slim'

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

if ($SkipAssets) {
    if (-not (Test-Path (Join-Path $SlimVendor 'web-apps'))) {
        throw 'web-slim 资源不存在；请先运行 .\get-assets.ps1 -Mode Slim'
    }
} else {
Write-Host '准备 Slim 资源目录…'
if (Test-Path -LiteralPath $SlimWeb) {
    Remove-Item -LiteralPath $SlimWeb -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $SlimWeb | Out-Null
New-Item -ItemType Directory -Force -Path $SlimVendor | Out-Null

# Shell
foreach ($name in @('app.html', 'app.js', 'app.css', 'favicon.ico')) {
    Copy-Item -LiteralPath (Join-Path $SourceWeb $name) -Destination (Join-Path $SlimWeb $name) -Force
}
# Per-format icons used by the app bar / browser tab.
$sourceIcons = Join-Path $SourceWeb 'icons'
if (Test-Path -LiteralPath $sourceIcons) {
    Copy-Tree $sourceIcons (Join-Path $SlimWeb 'icons')
}
New-Item -ItemType Directory -Force -Path (Join-Path $SlimWeb 'editor') | Out-Null
Copy-Item -LiteralPath (Join-Path $SourceWeb 'editor\onlyoffice.html') `
    -Destination (Join-Path $SlimWeb 'editor\onlyoffice.html') -Force

# Keep only the Word / Excel / PowerPoint editor UIs. Drop help trees.
foreach ($app in @('api', 'common', 'documenteditor', 'spreadsheeteditor', 'presentationeditor')) {
    Copy-Tree (Join-Path $SourceVendor "web-apps\apps\$app") `
        (Join-Path $SlimVendor "web-apps\apps\$app") @('help')
}

# Shared frontend vendor, but not Monaco (macro/code editor).
Copy-Tree (Join-Path $SourceVendor 'web-apps\vendor') `
    (Join-Path $SlimVendor 'web-apps\vendor') @('monaco')

# Keep the three editing kernels. Keep sdk-all.js as well: x2t conversion
# depends on it even though the editor UI loads sdk-all-min.js.
foreach ($sdk in @('word', 'cell', 'slide')) {
    Copy-Tree (Join-Path $SourceVendor "sdkjs\$sdk") `
        (Join-Path $SlimVendor "sdkjs\$sdk")
}

# Shared engine (x2t.wasm, images, charts, SmartArt, spellcheck, zlib, libfont).
Copy-Tree (Join-Path $SourceVendor 'sdkjs\common') `
    (Join-Path $SlimVendor 'sdkjs\common')

# Full font pack: keep for Chinese/Office layout fidelity.
Copy-Tree (Join-Path $SourceVendor 'fonts') `
    (Join-Path $SlimVendor 'fonts')

$worker = Join-Path $SourceVendor 'document_editor_service_worker.js'
if (Test-Path -LiteralPath $worker) {
    Copy-Item -LiteralPath $worker -Destination (Join-Path $SlimVendor 'document_editor_service_worker.js') -Force
}

}
Write-Host '编译并准备 dist-slim…'
if (-not $SkipExeBuild) {
    & (Join-Path $Root 'build.ps1') -SkipAssets
    if ($LASTEXITCODE -ne 0) { throw "build.ps1 失败" }
}
if (Test-Path -LiteralPath $SlimDist) {
    if (Test-Path -LiteralPath (Join-Path $SlimDist 'web')) {
        # Remove the junction only, not the target directory.
        & cmd.exe /c rmdir (Join-Path $SlimDist 'web') | Out-Null
    }
    Remove-Item -LiteralPath $SlimDist -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $SlimDist | Out-Null
Copy-Item -LiteralPath (Join-Path $Dist 'OnlyOfficePersonalOpener.exe') `
    -Destination (Join-Path $SlimDist 'OnlyOfficePersonalOpener.exe') -Force
Copy-Item -LiteralPath (Join-Path $Root 'LICENSE.txt') -Destination (Join-Path $SlimDist 'LICENSE.txt') -Force
Copy-Item -LiteralPath (Join-Path $Root 'NOTICE.txt') -Destination (Join-Path $SlimDist 'NOTICE.txt') -Force
New-Item -ItemType Junction -Path (Join-Path $SlimDist 'web') -Target $SlimWeb | Out-Null

$files = Get-ChildItem $SlimVendor -Recurse -File
$size = ($files | Measure-Object Length -Sum).Sum
Write-Host ("Slim vendor: {0:N1} MB / {1} files" -f ($size / 1MB), $files.Count)
Write-Host ("Slim dist:   {0}" -f $SlimDist)
