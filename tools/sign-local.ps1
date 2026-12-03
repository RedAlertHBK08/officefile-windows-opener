<#
    本地自签名代码签名脚本（Windows PowerShell 5.1 / PowerShell 7 均可运行）。

    与 pdfjs-windows-opener 共用同一张自签名证书（CN=RedAlertHBK08），
    保证两个项目显示的发布者一致。

    用法：
        pwsh -File tools\sign-local.ps1                      # 只签 dist 下的 exe
        pwsh -File tools\sign-local.ps1 -BuildInstaller      # 签 exe + 重新打包（安装包和卸载程序都会签名）

    流程：
        1. 读取仓库根目录的 签名信息.json；
        2. 按指纹（优先）或主题找到证书，并确认它已被信任；
        3. 给 签名.签名文件 中列出的文件签名；
        4. -BuildInstaller 时调用 ISCC：Inno Setup 先生成卸载程序模板，
           本脚本给模板签名，再编译一次把签名嵌入卸载程序，最后给安装包签名。
#>
param(
    [string]$ConfigPath,
    [switch]$BuildInstaller
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot

if ([string]::IsNullOrEmpty($ConfigPath)) {
    $ConfigPath = Join-Path $root '签名信息.json'
}

$ConfigPath = (Resolve-Path -LiteralPath $ConfigPath).Path
$text = [IO.File]::ReadAllText($ConfigPath, [Text.Encoding]::UTF8)
$cfg = $text | ConvertFrom-Json

function Write-Step([string]$Message) {
    Write-Host ('[sign] ' + $Message)
}

# ---------------------------------------------------------------------------
# 1. 找到与 PDF.js 阅读器相同的证书
# ---------------------------------------------------------------------------
$thumbprint = $cfg.证书.指纹
$subject = $cfg.证书.主题

$cert = $null

if (-not [string]::IsNullOrEmpty($thumbprint)) {
    # 不用 -CodeSigningCert：Windows PowerShell 5.1 的证书 provider 没有该动态参数。
    $cert = Get-ChildItem 'Cert:\CurrentUser\My' -ErrorAction SilentlyContinue |
        Where-Object { $_.Thumbprint -eq $thumbprint -and $_.HasPrivateKey } |
        Select-Object -First 1

    if ($null -eq $cert) {
        Write-Warning ('按指纹找不到证书：' + $thumbprint + '，改用主题匹配。')
    }
}

if ($null -eq $cert) {
    $cert = Get-ChildItem 'Cert:\CurrentUser\My' -ErrorAction SilentlyContinue |
        Where-Object { $_.Subject -eq $subject -and $_.NotAfter -gt (Get-Date) -and $_.HasPrivateKey } |
        Sort-Object NotAfter -Descending |
        Select-Object -First 1
}

if ($null -eq $cert) {
    throw ('找不到代码签名证书（指纹 ' + $thumbprint + ' / 主题 ' + $subject + '）。' +
        '请先运行 pdfjs-windows-opener\tools\sign-local.ps1 创建并导入证书；本脚本不会另建一张不同的证书。')
}

Write-Step ('证书主题：' + $cert.Subject)
Write-Step ('证书指纹：' + $cert.Thumbprint)
Write-Step ('有效期至：' + $cert.NotAfter.ToString('yyyy-MM-dd'))

# ---------------------------------------------------------------------------
# 2. 确认证书已被本机信任（没有则导入，和 PDF 项目保持一致）
# ---------------------------------------------------------------------------
function Ensure-Trusted([string]$StorePath) {
    $present = Get-ChildItem $StorePath -ErrorAction SilentlyContinue |
        Where-Object { $_.Thumbprint -eq $cert.Thumbprint }

    if ($null -ne $present) {
        return
    }

    $cer = Join-Path $env:TEMP ('codesign-' + [guid]::NewGuid().ToString('N') + '.cer')
    try {
        Export-Certificate -Cert $cert -FilePath $cer -Force | Out-Null

        if ($StorePath -eq 'Cert:\CurrentUser\Root') {
            # Import-Certificate 导入根证书会触发 Windows 安全确认 UI；非交互会话用 certutil。
            $out = Join-Path $env:TEMP ('certutil-' + [guid]::NewGuid().ToString('N') + '.out')
            $err = Join-Path $env:TEMP ('certutil-' + [guid]::NewGuid().ToString('N') + '.err')
            try {
                $process = Start-Process -FilePath 'certutil.exe' `
                    -ArgumentList @('-user', '-addstore', '-f', 'Root', $cer) `
                    -RedirectStandardOutput $out -RedirectStandardError $err `
                    -PassThru -Wait -WindowStyle Hidden

                $message = ''
                if (Test-Path -LiteralPath $out) { $message += Get-Content -LiteralPath $out -Raw }
                if (Test-Path -LiteralPath $err) { $message += Get-Content -LiteralPath $err -Raw }

                if ($process.ExitCode -ne 0) {
                    throw ('导入根证书失败（certutil exit ' + $process.ExitCode + '）：' + $message)
                }
            } finally {
                Remove-Item $out, $err -Force -ErrorAction SilentlyContinue
            }
        } else {
            Import-Certificate -FilePath $cer -CertStoreLocation $StorePath | Out-Null
        }

        Write-Step ('证书已导入：' + $StorePath)
    } finally {
        Remove-Item $cer -Force -ErrorAction SilentlyContinue
    }
}

Ensure-Trusted 'Cert:\CurrentUser\Root'
Ensure-Trusted 'Cert:\CurrentUser\TrustedPublisher'

# ---------------------------------------------------------------------------
# 3. 签名单个文件
# ---------------------------------------------------------------------------
$signedFiles = @()

function Sign-One([string]$Path) {
    $parameters = @{
        FilePath      = $Path
        Certificate   = $cert
        HashAlgorithm = $cfg.签名.哈希算法
    }

    if (-not [string]::IsNullOrEmpty($cfg.签名.时间戳服务器)) {
        $parameters['TimestampServer'] = $cfg.签名.时间戳服务器
    }

    [void](Set-AuthenticodeSignature @parameters)

    $verify = Get-AuthenticodeSignature -FilePath $Path
    if ($verify.Status -ne 'Valid') {
        throw ('签名校验失败：' + $Path + ' => ' + $verify.Status + ' ' + $verify.StatusMessage)
    }

    Write-Step ('已签名 ' + (Split-Path -Leaf $Path) + ' (' + $verify.Status + ')')
    $script:signedFiles += $Path
}

# ---------------------------------------------------------------------------
# 4. 给配置里的文件签名
# ---------------------------------------------------------------------------
foreach ($relative in @($cfg.签名.签名文件)) {
    $full = [IO.Path]::GetFullPath((Join-Path $root $relative))
    if (-not (Test-Path -LiteralPath $full)) {
        throw ('找不到待签名文件：' + $full)
    }

    Sign-One $full
}

# ---------------------------------------------------------------------------
# 5. 可选：重新打包安装包（两遍编译：先签卸载程序模板，再嵌入签名）
# ---------------------------------------------------------------------------
if ($BuildInstaller) {
    if (-not $cfg.签名.签名安装包) {
        Write-Step '签名.签名安装包 为 false，跳过重新打包。'
    } else {
        $iscc = $cfg.InnoSetup.ISCC路径
        $iss = [IO.Path]::GetFullPath((Join-Path $root $cfg.InnoSetup.工程文件))

        if (-not (Test-Path -LiteralPath $iscc)) {
            throw ('找不到 ISCC：' + $iscc)
        }
        if (-not (Test-Path -LiteralPath $iss)) {
            throw ('找不到安装包工程：' + $iss)
        }

        # Inno Setup 以低完整性令牌运行签名工具，读不到当前用户的证书存储，
        # 因此不用 SignTool；改为让 Inno 生成卸载程序模板（uninst-*.e32），
        # 由本进程签名，再编译一次把签名嵌入。
        $issDir = Split-Path -Parent $iss
        $templateDir = Join-Path $issDir 'Output\uninst-template'
        New-Item -ItemType Directory -Force -Path $templateDir | Out-Null

        $isccArgs = @('/DSignWithLocalCert')
        foreach ($item in @($cfg.InnoSetup.附加参数)) {
            if (-not [string]::IsNullOrEmpty($item)) {
                $isccArgs += $item
            }
        }
        $isccArgs += $iss

        function Invoke-Iscc([string]$Exe, [string[]]$Arguments) {
            $stdoutFile = Join-Path $env:TEMP ('iscc-' + [guid]::NewGuid().ToString('N') + '.out')
            $stderrFile = Join-Path $env:TEMP ('iscc-' + [guid]::NewGuid().ToString('N') + '.err')

            # 不用 PowerShell 的管道/重定向调用 ISCC：受限环境下会因命名管道被拒绝而失败。
            # 交给 cmd.exe 做文件重定向，Start-Process 的退出码也能正确取到。
            $quoted = foreach ($item in $Arguments) {
                if ($item -match '\s') { '"' + $item + '"' } else { $item }
            }
            $cmdLine = '/c ""' + $Exe + '" ' + ($quoted -join ' ') +
                ' > "' + $stdoutFile + '" 2> "' + $stderrFile + '""'

            $process = Start-Process -FilePath $env:ComSpec -ArgumentList $cmdLine `
                -PassThru -Wait -WindowStyle Hidden
            $exitCode = $process.ExitCode

            $output = ''
            if (Test-Path -LiteralPath $stdoutFile) { $output += Get-Content -LiteralPath $stdoutFile -Raw }
            if (Test-Path -LiteralPath $stderrFile) { $output += Get-Content -LiteralPath $stderrFile -Raw }
            Remove-Item $stdoutFile, $stderrFile -Force -ErrorAction SilentlyContinue

            return [pscustomobject]@{ ExitCode = $exitCode; Output = $output }
        }

        function Get-UninstallerTemplates {
            @(Get-ChildItem -LiteralPath $templateDir -Filter 'uninst-*.e32' -File -ErrorAction SilentlyContinue |
                Sort-Object LastWriteTime -Descending)
        }

        Write-Step ('编译安装包：' + $iss)
        $buildStarted = Get-Date
        $result = Invoke-Iscc $iscc $isccArgs

        if ($result.ExitCode -ne 0) {
            # 第一次编译（或改动 Setup 相关设置后）会先生成卸载程序模板再中止。
            $templates = Get-UninstallerTemplates
            if ($templates.Count -eq 0) {
                throw ('ISCC 编译失败（exit ' + $result.ExitCode + '），且没有生成卸载程序模板。' +
                    [Environment]::NewLine + $result.Output)
            }

            $template = $templates[0]
            if ((Get-AuthenticodeSignature -FilePath $template.FullName).Status -ne 'Valid') {
                Write-Step ('签名卸载程序模板：' + $template.Name)
                Sign-One $template.FullName
            }

            Write-Step '重新编译：把卸载程序签名嵌入安装包…'
            $result = Invoke-Iscc $iscc $isccArgs
        }

        if ($result.ExitCode -ne 0) {
            throw ('ISCC 编译失败（exit ' + $result.ExitCode + '）' + [Environment]::NewLine + $result.Output)
        }

        $pattern = $cfg.签名.安装包通配符
        $setupDir = Join-Path $root (Split-Path -Parent $pattern)
        $setupName = Split-Path -Leaf $pattern

        $setup = Get-ChildItem -LiteralPath $setupDir -Filter $setupName |
            Where-Object { $_.LastWriteTime -ge $buildStarted } |
            Sort-Object LastWriteTime -Descending |
            Select-Object -First 1

        if ($null -eq $setup) {
            throw ('未找到本次生成的安装包：' + $setupDir + '\' + $setupName)
        }

        Write-Step ('签名安装包：' + $setup.Name)
        Sign-One $setup.FullName

        $verify = Get-AuthenticodeSignature -FilePath $setup.FullName
        if ($verify.Status -ne 'Valid') {
            throw ('安装包签名校验失败：' + $setup.FullName + ' => ' + $verify.Status + ' ' + $verify.StatusMessage)
        }

        Write-Step ('安装包已签名：' + $setup.Name + ' (' + $verify.Status + ')')
        $script:signedFiles += $setup.FullName
    }
}

# ---------------------------------------------------------------------------
# 6. 汇总
# ---------------------------------------------------------------------------
Write-Host ''
foreach ($file in $signedFiles) {
    $verify = Get-AuthenticodeSignature -FilePath $file
    $signer = if ($null -ne $verify.SignerCertificate) { $verify.SignerCertificate.Subject } else { '(无)' }
    Write-Host ('[verify] ' + (Split-Path -Leaf $file) + ' => ' + $verify.Status + ' | ' + $signer)
}
