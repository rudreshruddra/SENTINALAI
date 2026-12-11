param(
    [switch]$Watch,
    [string]$ApiUrl = "https://sentinelai-backend-wlsj.onrender.com/api/v1"
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$FrontendDir = Join-Path $RepoRoot "frontend"
$AndroidDir = Join-Path $FrontendDir "android"
$AdbPath = Join-Path $env:LOCALAPPDATA "Android\Sdk\platform-tools\adb.exe"

if (-not (Test-Path $AdbPath)) {
    $cmd = Get-Command adb -ErrorAction SilentlyContinue
    if ($cmd) {
        $AdbPath = $cmd.Source
    } else {
        Write-Host "[USB Sync] adb.exe not found in $AdbPath or PATH." -ForegroundColor Red
        exit 1
    }
}

function Get-UsbDevices {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $lines = (& $AdbPath devices 2>&1) | ForEach-Object { "$_" }
    $ErrorActionPreference = $prev
    $devices = @()
    foreach ($line in $lines) {
        if ($line -match "^([^\s]+)\s+device$") {
            $devices += $Matches[1]
        }
    }
    return $devices
}

function Sync-ToUsbDevices {
    $devices = Get-UsbDevices
    if ($devices.Count -eq 0) {
        Write-Host "[USB Sync] No USB-debugging Android device attached. Non-USB devices continue running normally via 24/7 cloud." -ForegroundColor Yellow
        return
    }

    Write-Host "[USB Sync] USB device(s) detected: $($devices -join ', ')" -ForegroundColor Cyan
    Write-Host "[USB Sync] Building web bundle (connected to $ApiUrl)..." -ForegroundColor Cyan

    Push-Location $FrontendDir
    try {
        $env:VITE_API_URL = $ApiUrl
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }

        npx cap sync android
        if ($LASTEXITCODE -ne 0) { throw "Capacitor sync failed." }
    } finally {
        Pop-Location
    }

    $keystorePath = if ($env:ANDROID_KEYSTORE_PATH) { $env:ANDROID_KEYSTORE_PATH } else { Join-Path $env:USERPROFILE ".sentinelai-release.jks" }
    $envFile = Join-Path $RepoRoot ".env"
    if ((Test-Path $envFile) -and (-not $env:ANDROID_KEYSTORE_PASSWORD)) {
        Get-Content $envFile | ForEach-Object {
            if ($_ -match "^(ANDROID_KEYSTORE_PATH|ANDROID_KEYSTORE_PASSWORD|ANDROID_KEY_ALIAS|ANDROID_KEY_PASSWORD)=(.+)$") {
                Set-Item -Path "env:$($Matches[1])" -Value $Matches[2].Trim()
            }
        }
    }
    if ((Test-Path $keystorePath) -and $env:ANDROID_KEYSTORE_PASSWORD -and $env:ANDROID_KEY_ALIAS -and $env:ANDROID_KEY_PASSWORD) {
        $env:ANDROID_KEYSTORE_PATH = $keystorePath
    } else {
        Remove-Item Env:ANDROID_KEYSTORE_PATH -ErrorAction SilentlyContinue
        Write-Host "[USB Sync] Release signing env vars not set; building debug-compatible APK or set ANDROID_KEYSTORE_PASSWORD in .env" -ForegroundColor Yellow
    }

    $env:ANDROID_VERSION_CODE = [int][double]::Parse((Get-Date -UFormat %s))
    $env:ANDROID_VERSION_NAME = "1.1.usb-$(Get-Date -Format 'HHmm')"

    Push-Location $AndroidDir
    try {
        Write-Host "[USB Sync] Building signed APK..." -ForegroundColor Cyan
        .\gradlew.bat assembleRelease --no-daemon
        if ($LASTEXITCODE -ne 0) { throw "Gradle assembleRelease failed." }
    } finally {
        Pop-Location
    }

    $apkSigned = Join-Path $AndroidDir "app\build\outputs\apk\release\app-release.apk"
    $apkUnsigned = Join-Path $AndroidDir "app\build\outputs\apk\release\app-release-unsigned.apk"
    $apkPath = if (Test-Path $apkSigned) { $apkSigned } elseif (Test-Path $apkUnsigned) { $apkUnsigned } else { $null }

    if (-not $apkPath) {
        throw "Could not find built APK under $AndroidDir\app\build\outputs\apk\release\"
    }

    foreach ($serial in $devices) {
        Write-Host "[USB Sync] Installing live update to $serial..." -ForegroundColor Green
        & $AdbPath -s $serial install -r -d $apkPath
        if ($LASTEXITCODE -eq 0) {
            & $AdbPath -s $serial shell am start -n "com.praneethpw.sentinelai/.MainActivity" | Out-Null
            Write-Host "[USB Sync] Updated & launched SentinelAI on $serial." -ForegroundColor Green
        } else {
            Write-Host "[USB Sync] Install failed on $serial." -ForegroundColor Red
        }
    }
}

Sync-ToUsbDevices

if ($Watch) {
    Write-Host "[USB Watch] Monitoring laptop changes (frontend/src & android/app/src) -> auto-syncing to USB-connected device..." -ForegroundColor Cyan
    $srcPath = Join-Path $FrontendDir "src"
    $lastHash = ""
    while ($true) {
        Start-Sleep -Seconds 4
        $devices = Get-UsbDevices
        if ($devices.Count -eq 0) { continue }
        $latest = Get-ChildItem -Path $srcPath -Recurse -File | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
        $stamp = if ($latest) { "$($latest.FullName)|$($latest.LastWriteTimeUtc.Ticks)" } else { "" }
        if ($lastHash -and $stamp -ne $lastHash) {
            Write-Host "[USB Watch] Change detected in $($latest.Name). Syncing to USB device..." -ForegroundColor Cyan
            Sync-ToUsbDevices
        }
        $lastHash = $stamp
    }
}
