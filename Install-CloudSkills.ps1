<#
.SYNOPSIS
Installs CloudSkills into an application and opens the selected AI client.
.EXAMPLE
.\Install-CloudSkills.ps1 'C:\src\orders' -Client claude -InstallOnly
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string] $ApplicationFolder,
    [ValidateSet('copilot', 'claude', 'cursor', 'codex', 'generic')]
    [string] $Client,
    [AllowEmptyString()]
    [string] $Subscriptions,
    [switch] $InstallOnly
)

$node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $node -or (& $node.Path --version) -notmatch '^v24\.') {
    [Console]::Error.WriteLine('Install Node.js 24 with npm from https://nodejs.org, reopen PowerShell, and run the installer again.')
    exit 1
}

$launcher = Join-Path $PSScriptRoot 'scripts/start-cloud-build.js'
$launcherArgs = @()
if ($PSBoundParameters.ContainsKey('Client')) { $launcherArgs += "--client=" + $Client.ToLowerInvariant() }
if ($PSBoundParameters.ContainsKey('Subscriptions')) { $launcherArgs += "--subscriptions=$Subscriptions" }
if ($InstallOnly) { $launcherArgs += '--install-only' }

if ($ApplicationFolder) {
    $launcherArgs += '--', $ApplicationFolder
} elseif ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) {
    $launcherArgs += '--pick'
} else {
    $launcherArgs += '.'
}

& $node.Path $launcher @launcherArgs
exit $LASTEXITCODE
