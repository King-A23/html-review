param([string]$Installer, [switch]$Interactive)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (!$Installer) {
    $version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
    $Installer = Join-Path $root "dist\desktop\HTML-Review-${version}-x64-setup.exe"
}
$Installer = (Resolve-Path -LiteralPath $Installer).Path

$classes = 'HKCU:\Software\Classes'
$associations = [ordered]@{
    '.html' = 'HTMLReview.HTML'
    '.htm' = 'HTMLReview.HTML'
    '.xhtml' = 'HTMLReview.HTML'
    '.docx' = 'HTMLReview.DOCX'
    '.pptx' = 'HTMLReview.PPTX'
    '.pdf' = 'HTMLReview.PDF'
    '.json' = 'HTMLReview.JSON'
}

function Read-DefaultValue([string]$RegistryPath) {
    $key = Get-Item -LiteralPath $RegistryPath -ErrorAction SilentlyContinue
    if ($key) { return $key.GetValue('') }
}

function Test-OpenWithEntry([string]$Extension, [string]$ProgId) {
    $key = Get-Item -LiteralPath "$classes\$Extension\OpenWithProgids" -ErrorAction SilentlyContinue
    return ($key -and $key.GetValueNames() -contains $ProgId)
}

function Invoke-Installer([string]$Executable, [string]$Arguments) {
    $process = Start-Process -FilePath $Executable -ArgumentList $Arguments -Wait -PassThru
    if ($process.ExitCode -ne 0) {
        throw "$Executable exited with code $($process.ExitCode)."
    }
}

$previousDefaults = @{}
foreach ($entry in $associations.GetEnumerator()) {
    if ((Test-Path -LiteralPath "$classes\$($entry.Value)") -or (Test-OpenWithEntry $entry.Key $entry.Value)) {
        throw 'An existing HTML Review file association was found. Run the installer smoke in a fresh Windows profile.'
    }
    $previousDefaults[$entry.Key] = Read-DefaultValue "$classes\$($entry.Key)"
}

$install = Join-Path ([System.IO.Path]::GetTempPath()) ("HTML Review smoke " + [guid]::NewGuid())
$executable = Join-Path $install 'HTML Review.exe'
$uninstaller = Join-Path $install 'Uninstall HTML Review.exe'
$oldPackagedPath = $env:HTML_REVIEW_PACKAGED_PATH
Push-Location $root
try {
    # NSIS requires the /D argument to be last and unquoted, even with spaces.
    Invoke-Installer $Installer "/S /currentuser /D=$install"
    if (!(Test-Path -LiteralPath $executable)) { throw 'The installer did not create HTML Review.exe.' }
    foreach ($entry in $associations.GetEnumerator()) {
        if (!(Test-OpenWithEntry $entry.Key $entry.Value)) {
            throw "Missing Open with entry for $($entry.Key)."
        }
        $command = Read-DefaultValue "$classes\$($entry.Value)\shell\open\command"
        if ($command -ne ('"{0}" "%1"' -f $executable)) {
            throw "Incorrect open command for $($entry.Key): $command"
        }
        if ((Read-DefaultValue "$classes\$($entry.Key)") -cne $previousDefaults[$entry.Key]) {
            throw "The installer changed the existing default for $($entry.Key)."
        }
    }
    Write-Output 'PASS Windows installer and seven Open with registrations.'
    $env:HTML_REVIEW_PACKAGED_PATH = $executable
    npm run test:desktop:packaged
    if ($LASTEXITCODE -ne 0) { throw 'Installed executable smoke failed.' }
    if ($Interactive) { & (Join-Path $PSScriptRoot 'desktop-interactive.smoke.ps1') $executable }
}
finally {
    $env:HTML_REVIEW_PACKAGED_PATH = $oldPackagedPath
    Pop-Location
    if (Test-Path -LiteralPath $uninstaller) { Invoke-Installer $uninstaller '/S /currentuser' }
}

if (Test-Path -LiteralPath $executable) { throw 'Uninstall did not remove the application executable.' }
foreach ($entry in $associations.GetEnumerator()) {
    if ((Test-Path -LiteralPath "$classes\$($entry.Value)") -or (Test-OpenWithEntry $entry.Key $entry.Value)) {
        throw "Uninstall left an Open with registration for $($entry.Key)."
    }
    if ((Read-DefaultValue "$classes\$($entry.Key)") -cne $previousDefaults[$entry.Key]) {
        throw "The uninstaller changed the existing default for $($entry.Key)."
    }
}
Write-Output 'PASS Windows uninstall removed the program and its Open with registrations.'
