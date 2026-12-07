#Requires -Version 7.3
param(
    [string]$Sdk = (Join-Path $env:LOCALAPPDATA 'Android\Sdk'),
    [string]$Jdk = 'C:\Program Files\Android\Android Studio\jbr',
    [string]$Output = (Join-Path $PSScriptRoot '..\release-check\android-screen-time')
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$Output = [IO.Path]::GetFullPath($Output)
$tools = Join-Path $Sdk 'build-tools\36.1.0'
$androidJar = Join-Path $Sdk 'platforms\android-36\android.jar'
$java = Join-Path $Jdk 'bin\java.exe'
$javac = Join-Path $Jdk 'bin\javac.exe'
$jar = Join-Path $Jdk 'bin\jar.exe'
$keytool = Join-Path $Jdk 'bin\keytool.exe'
$aapt = Join-Path $tools 'aapt2.exe'
$d8 = Join-Path $tools 'lib\d8.jar'
$signer = Join-Path $tools 'lib\apksigner.jar'
$zipalign = Join-Path $tools 'zipalign.exe'

foreach ($dependency in $androidJar, $java, $javac, $jar, $keytool, $aapt, $d8, $signer, $zipalign) {
    if (!(Test-Path -LiteralPath $dependency -PathType Leaf)) {
        throw "Missing Android build dependency: $dependency"
    }
}

$manifestPath = Join-Path $PSScriptRoot 'AndroidManifest.xml'
$manifest = [xml](Get-Content -Raw -LiteralPath $manifestPath)
$version = $manifest.manifest.GetAttribute('versionName', 'http://schemas.android.com/apk/res/android')
$work = Join-Path $Output "obj-$version"
$classes = Join-Path $work 'classes'
$dex = Join-Path $work 'dex'
$compiledResources = Join-Path $work 'res.zip'
$classJar = Join-Path $work 'classes.jar'
$base = Join-Path $work 'base.apk'
$aligned = Join-Path $work 'aligned.apk'
$apk = Join-Path $Output "StudyDesk-Android-Screen-Time-$version.apk"
New-Item -ItemType Directory -Force -Path $classes, $dex | Out-Null

$sourceRoot = Join-Path $PSScriptRoot 'src'
$sources = Get-ChildItem -LiteralPath $sourceRoot -File -Filter '*.java' -Recurse
& $javac -encoding UTF-8 --release 8 -cp $androidJar -d $classes $sources.FullName
& $jar --create --file $classJar -C $classes .
& $java -cp $d8 com.android.tools.r8.D8 --release --min-api 29 --lib $androidJar --output $dex $classJar


& $aapt compile --dir (Join-Path $PSScriptRoot 'res') -o $compiledResources
& $aapt link -o $base --manifest $manifestPath -I $androidJar $compiledResources

& $jar --update --file $base -C $dex classes.dex
& $zipalign -f 4 $base $aligned

$keyFolder = Join-Path $env:LOCALAPPDATA 'StudyDeskPersonal\AndroidBuild'
$key = Join-Path $keyFolder 'debug-signing.p12'
if (!(Test-Path -LiteralPath $key -PathType Leaf)) {
    New-Item -ItemType Directory -Force -Path $keyFolder | Out-Null
    & $keytool -genkeypair -keystore $key -storetype PKCS12 -alias studydesk-debug -keyalg RSA -keysize 2048 `
        -validity 10000 -dname 'CN=StudyDesk Android Debug' -storepass android -keypass android
}

# This local test signature keeps sideloaded updates installable on the same phone.
& $java -jar $signer sign --ks $key --ks-key-alias studydesk-debug --ks-pass 'pass:android' `
    --key-pass 'pass:android' --v4-signing-enabled false --out $apk $aligned
& $java -jar $signer verify $apk
Write-Output $apk
