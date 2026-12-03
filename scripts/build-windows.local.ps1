Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$requiredNodeVersion = "24.22.1"
$repositoryRoot = Split-Path $PSScriptRoot -Parent

function Get-VoltaExecutable {
  $voltaCommand = Get-Command volta -ErrorAction SilentlyContinue
  if ($null -ne $voltaCommand) {
    return $voltaCommand.Source
  }

  $installedVoltaPaths = @(
    (Join-Path $env:LOCALAPPDATA "Volta\bin\volta.exe"),
    (Join-Path $env:ProgramFiles "Volta\volta.exe")
  )
  foreach ($installedVolta in $installedVoltaPaths) {
    if (Test-Path -LiteralPath $installedVolta) {
      $voltaDirectory = Split-Path $installedVolta -Parent
      $env:Path = "$voltaDirectory;$env:Path"
      return $installedVolta
    }
  }

  return $null
}

$voltaExecutable = Get-VoltaExecutable
if ($null -eq $voltaExecutable) {
  $wingetCommand = Get-Command winget -ErrorAction SilentlyContinue
  if ($null -eq $wingetCommand) {
    throw "Volta is not installed and winget is unavailable. Install Volta, then run this script again."
  }

  Write-Host "Installing Volta with winget..."
  & $wingetCommand.Source install --id Volta.Volta --exact --accept-source-agreements --accept-package-agreements
  if ($LASTEXITCODE -ne 0) {
    throw "winget could not install Volta (exit code $LASTEXITCODE)."
  }

  $voltaExecutable = Get-VoltaExecutable
  if ($null -eq $voltaExecutable) {
    throw "Volta was installed but could not be found. Open a new PowerShell session and run this script again."
  }
}

function Invoke-Volta {
  param([string[]]$Arguments)

  & $voltaExecutable @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Volta command failed with exit code $($LASTEXITCODE): volta $($Arguments -join ' ')"
  }
}

Invoke-Volta @("install", "node@$requiredNodeVersion")
Invoke-Volta @("run", "--node", $requiredNodeVersion, "node", "--version")

Push-Location $repositoryRoot
try {
  Invoke-Volta @("run", "--node", $requiredNodeVersion, "npm", "install")
  Invoke-Volta @("run", "--node", $requiredNodeVersion, "npm", "run", "make")
} finally {
  Pop-Location
}

Write-Host "Installer output: $repositoryRoot\out\make\squirrel.windows\x64"
