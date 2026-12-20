# PREPARED OWNER OPERATION. Windows PowerShell 5.1. Never prints secret values.
[CmdletBinding()]
param([switch]$Create, [switch]$VerifyOnly)
if ($Create -eq $VerifyOnly) { throw 'Choose exactly one of -Create or -VerifyOnly' }
$createRequested = $Create
. (Join-Path $PSScriptRoot 'provision-roles.ps1') -HelpersOnly
Initialize-HandleInspection
$handles = @()
$rng = $null
try {
    $config = @{}
    foreach ($line in [IO.File]::ReadAllLines((Join-Path $root '.env'))) {
        if ($line -match '^(POSTGRES_(?:BOOTSTRAP|MIGRATOR|RUNTIME)_PASSWORD_FILE)=(.+)$') {
            if ($config.ContainsKey($Matches[1])) { throw 'Duplicate credential reference' }
            $config[$Matches[1]] = Normalize-Path $Matches[2]
        }
    }
    if ($config.Count -ne 3) { throw 'Expected existing credential references' }
    $directory = Split-Path -Parent $config.POSTGRES_MIGRATOR_PASSWORD_FILE
    Assert-OutsideRepository $directory ([SupplyGridFileIdentity]::DirectoryPath($root))
    Assert-NoReparse $directory
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
    function Assert-PrivateAcl([string]$Path) {
        $security = Get-Acl -LiteralPath $Path
        $allowed = @($owner.Value,'S-1-5-18','S-1-5-32-544')
        if ($security.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $allowed) { throw 'Unexpected credential owner' }
        foreach ($rule in $security.Access) {
            if ($rule.AccessControlType -eq 'Allow' -and
                $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed) {
                throw 'Unexpected credential access'
            }
        }
    }
    Assert-PrivateAcl $directory
    $newPaths = @((Join-Path $directory 'test-migrator-password'), (Join-Path $directory 'test-runtime-password'))
    if ($createRequested) {
        foreach ($path in $newPaths) { if (Test-Path -LiteralPath $path) { throw 'Existing test credential refused' } }
        $security = New-Object Security.AccessControl.FileSecurity
        $security.SetOwner($owner)
        $security.SetAccessRuleProtection($true,$false)
        foreach ($sid in @($owner.Value,'S-1-5-18','S-1-5-32-544')) {
            $principal = New-Object Security.Principal.SecurityIdentifier($sid)
            $security.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($principal,'FullControl','Allow')))
        }
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        $previous = $null
        foreach ($path in $newPaths) {
            Assert-NoReparse $directory
            $random = New-Object byte[] 32
            $encoded = $null
            $stream = $null
            try {
                $rng.GetBytes($random)
                $value = [BitConverter]::ToString($random).Replace('-','').ToLowerInvariant()
                if ($value -ceq $previous) { throw 'Independent credential generation failed' }
                $previous = $value
                $encoded = [Text.Encoding]::ASCII.GetBytes($value)
                # CreateNew + creation-time ACL: no overwrite or permissive window.
                $stream = New-Object IO.FileStream($path,[IO.FileMode]::CreateNew,
                    [Security.AccessControl.FileSystemRights]::FullControl,[IO.FileShare]::None,
                    4096,[IO.FileOptions]::None,$security)
                $stream.Write($encoded,0,$encoded.Length)
                $stream.Flush($true)
            } finally {
                if ($stream) { $stream.Dispose() }
                [Array]::Clear($random,0,$random.Length)
                if ($encoded) { [Array]::Clear($encoded,0,$encoded.Length) }
                $value = $null
            }
        }
        $previous = $null
    }
    $identities = @()
    foreach ($path in (@($config.Values) + $newPaths)) {
        Assert-OutsideRepository $path ([SupplyGridFileIdentity]::DirectoryPath($root))
        Assert-NoReparse $path
        Assert-PrivateAcl $path
        $handle = [IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
        $handles += $handle
        $identity = [SupplyGridFileIdentity]::Identity($handle.SafeFileHandle)
        if ([SupplyGridFileIdentity]::FinalPath($handle.SafeFileHandle) -ine $path -or
            $handle.Length -ne 64 -or $identity -in $identities) { throw 'Credential metadata mismatch' }
        $identities += $identity
    }
    Write-Output 'PASS: five distinct single-link 64-byte protected files; metadata only, no contents displayed.'
} catch {
    Write-Output 'FAIL: credential preparation/metadata validation. Preserve partial files for owner review; no automatic overwrite or cleanup.'
    exit 1
} finally {
    if ($rng) { $rng.Dispose() }
    foreach ($handle in $handles) { $handle.Dispose() }
    $value = $previous = $null
}
