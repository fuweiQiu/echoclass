param([switch]$InitializeSigning)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$sdk = $env:ANDROID_HOME
if (!$sdk) { $sdk = Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
$tools = Join-Path $sdk 'build-tools/35.0.1'
$platform = Join-Path $sdk 'platforms/android-35/android.jar'
$jdk = @{}
foreach ($name in 'javac', 'jar', 'keytool') {
    $command = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME "bin/$name.exe" }
    else { Get-Command "$name.exe" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source }
    if (!$command -or !(Test-Path -LiteralPath $command)) { throw "Set JAVA_HOME to an installed JDK 17 or newer ($name was not found)." }
    $jdk[$name] = $command
}
if (!(Test-Path -LiteralPath $platform) -or !(Test-Path -LiteralPath $tools)) {
    throw 'Install Android SDK Platform 35 and Build-Tools 35.0.1.'
}

function Invoke-BuildTool($program, $arguments) {
    & $program @arguments
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path -Leaf $program) exited with status $LASTEXITCODE." }
}

$signing = Join-Path $env:LOCALAPPDATA 'EchoClass/AndroidSigning'
$keystore = Join-Path $signing 'echoclass.p12'
$passwordFile = Join-Path $signing 'password.xml'
if ($InitializeSigning) {
    if ((Test-Path -LiteralPath $keystore) -or (Test-Path -LiteralPath $passwordFile)) {
        throw "Signing files already exist at $signing. Reuse them for updates."
    }
    New-Item -ItemType Directory -Force -Path $signing | Out-Null
    $bytes = [byte[]]::new(32)
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    $env:ECHOCLASS_ANDROID_SIGNING_PASSWORD = [Convert]::ToBase64String($bytes)
    try {
        Invoke-BuildTool $jdk.keytool @('-genkeypair', '-keystore', $keystore, '-storetype', 'PKCS12',
            '-storepass:env', 'ECHOCLASS_ANDROID_SIGNING_PASSWORD', '-alias', 'echoclass',
            '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10950', '-dname', 'CN=EchoClass')
        ConvertTo-SecureString $env:ECHOCLASS_ANDROID_SIGNING_PASSWORD -AsPlainText -Force |
            Export-Clixml -LiteralPath $passwordFile
    } finally {
        Remove-Item Env:ECHOCLASS_ANDROID_SIGNING_PASSWORD -ErrorAction SilentlyContinue
    }
}
if (!(Test-Path -LiteralPath $keystore) -or !(Test-Path -LiteralPath $passwordFile)) {
    throw "Signing files are required at $signing. Use -InitializeSigning for the first release."
}

$output = Join-Path $root 'dist/android'
$stage = Join-Path $root ('.local/android-build/' + [Guid]::NewGuid().ToString('N'))
$resource = Join-Path $stage 'res'
$drawable = Join-Path $resource 'drawable-nodpi'
$generated = Join-Path $stage 'generated'
$classes = Join-Path $stage 'classes'
New-Item -ItemType Directory -Force -Path $output,$drawable,$generated,$classes | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'res/values') -Destination $resource -Recurse
Copy-Item -LiteralPath (Join-Path $root 'src/web/icon-192.png') -Destination (Join-Path $drawable 'echoclass.png')

$compiled = Join-Path $stage 'resources.zip'
$unsigned = Join-Path $stage 'unsigned.apk'
$aligned = Join-Path $stage 'aligned.apk'
$classArchive = Join-Path $stage 'classes.jar'
$apk = Join-Path $output 'EchoClass-Android.apk'
Invoke-BuildTool (Join-Path $tools 'aapt2.exe') @('compile', '--dir', $resource, '-o', $compiled)
Invoke-BuildTool (Join-Path $tools 'aapt2.exe') @('link', '-I', $platform, '--manifest', (Join-Path $PSScriptRoot 'AndroidManifest.xml'),
    '--java', $generated, '-o', $unsigned, $compiled)
Invoke-BuildTool $jdk.javac @('--release', '8', '-encoding', 'UTF-8', '-classpath', $platform, '-d', $classes,
    (Join-Path $generated 'com/echoclass/app/R.java'), (Join-Path $PSScriptRoot 'src/MainActivity.java'))
Invoke-BuildTool $jdk.jar @('--create', '--file', $classArchive, '-C', $classes, '.')
Invoke-BuildTool (Join-Path $tools 'd8.bat') @('--release', '--min-api', '26', '--lib', $platform, '--output', $stage, $classArchive)
Push-Location $stage
try {
    Invoke-BuildTool (Join-Path $tools 'aapt.exe') @('add', $unsigned, 'classes.dex')
} finally { Pop-Location }
Invoke-BuildTool (Join-Path $tools 'zipalign.exe') @('-f', '4', $unsigned, $aligned)

$securePassword = Import-Clixml -LiteralPath $passwordFile
$env:ECHOCLASS_ANDROID_SIGNING_PASSWORD = [System.Net.NetworkCredential]::new('', $securePassword).Password
try {
    Invoke-BuildTool (Join-Path $tools 'apksigner.bat') @('sign', '--ks', $keystore, '--ks-key-alias', 'echoclass',
        '--ks-pass', 'env:ECHOCLASS_ANDROID_SIGNING_PASSWORD', '--v4-signing-enabled', 'false', '--out', $apk, $aligned)
} finally {
    Remove-Item Env:ECHOCLASS_ANDROID_SIGNING_PASSWORD -ErrorAction SilentlyContinue
}
Invoke-BuildTool (Join-Path $tools 'apksigner.bat') @('verify', '--verbose', $apk)
Get-FileHash -Algorithm SHA256 -LiteralPath $apk
