<#
    把本机代码签名证书导入 LocalMachine 的“受信任的根证书颁发机构”和“受信任的发布者”。

    为什么需要：
        只导入 CurrentUser 时，当前用户上下文里的签名校验是有效的，但 UAC、以管理员身份运行
        以及其他按 LocalMachine 上下文校验的 Windows 组件仍会报“未受信任的根”。

    安全提示：
        这会让本机所有用户都信任该证书。只应对你自己创建/确认过的证书运行。

    用法（需要管理员权限，会弹 UAC）：
        powershell -ExecutionPolicy Bypass -File tools\trust-local-machine.ps1
#>
param(
    [string]$CerPath
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot

if ([string]::IsNullOrEmpty($CerPath)) {
    $CerPath = Join-Path $root 'installer\RedAlertHBK08.cer'
}

$CerPath = (Resolve-Path -LiteralPath $CerPath).Path

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    throw '需要管理员权限：请用“以管理员身份运行”启动 PowerShell 后再执行本脚本。'
}

$cert = Get-PfxCertificate -FilePath $CerPath

foreach ($store in @('Root', 'TrustedPublisher')) {
    $process = Start-Process -FilePath 'certutil.exe' `
        -ArgumentList @('-addstore', '-f', $store, $CerPath) `
        -PassThru -Wait -WindowStyle Hidden

    if ($process.ExitCode -ne 0) {
        throw ('导入 LocalMachine\' + $store + ' 失败（certutil exit ' + $process.ExitCode + '）。')
    }

    Write-Host ('[trust] LocalMachine\' + $store + ' <= ' + $CerPath)
}

foreach ($store in @('Cert:\LocalMachine\Root', 'Cert:\LocalMachine\TrustedPublisher')) {
    $hit = Get-ChildItem $store -ErrorAction SilentlyContinue |
        Where-Object { $_.Thumbprint -eq $cert.Thumbprint }

    Write-Host ('[verify] ' + $store + ' => ' + $(if ($null -ne $hit) { 'OK' } else { 'MISSING' }))
}

Write-Host ('[done] ' + $cert.Subject + ' ' + $cert.Thumbprint)
