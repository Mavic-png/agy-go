$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:JAVA_HOME = 'F:\tools\jdk21'
$env:ANDROID_HOME = 'F:\tools\android-sdk'
$env:ANDROID_SDK_ROOT = 'F:\tools\android-sdk'
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\cmdline-tools\latest\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"

Push-Location $root
npm run build
Push-Location "$root\app"
npx cap copy android
Push-Location "$root\app\android"
.\gradlew.bat :app:assembleDebug --no-daemon
Pop-Location
Pop-Location

$apk = "$root\app\android\app\build\outputs\apk\debug\app-debug.apk"
New-Item -ItemType Directory -Force "$root\dist" | Out-Null
Copy-Item $apk "$root\dist\agy-go-android.apk" -Force
Write-Host "`n✅ APK 已生成: $root\dist\agy-go-android.apk" -ForegroundColor Green
Pop-Location
