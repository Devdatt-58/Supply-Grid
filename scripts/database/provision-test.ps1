# Owner-run only, after independent review. Never prints credential contents.
[CmdletBinding()]
param(
    [switch]$CheckOnly,
    [string]$TestMigratorPasswordFile,
    [string]$TestRuntimePasswordFile
)
$requestedCheckOnly = $CheckOnly
$testPaths = @($TestMigratorPasswordFile, $TestRuntimePasswordFile)
# Dot-sourcing exposes the existing guarded Docker/Windows metadata helpers.
$verified = . (Join-Path $PSScriptRoot 'provision-roles.ps1') -InspectOnly
$stage = 'test provisioning preflight'
$handles = @()
$passwords = @()
try {
    $sql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'provision-test.sql'))
    $guard = ($sql -split '(?m)^-- PREFLIGHT_END\r?$', 2)[0]
    $query = $guard + "`nSELECT (SELECT count(*) FROM pg_roles WHERE rolname IN ('supplygrid_test_migrator','supplygrid_test_runtime'))::text || ':' || (SELECT count(*) FROM pg_database WHERE datname = 'supplygrid_test')::text;"
    $state = Invoke-Docker ($verified.Psql + @('-c', $query))
    if ($state -notmatch '^(0|2):(0|1)$') { throw 'Unexpected provisioning state' }
    $roleCount = $Matches[1]
    $databaseCount = $Matches[2]
    if ($roleCount -notin @('0','2')) { throw 'Unexpected role preflight result' }
    if ($requestedCheckOnly) {
        Write-Output 'PASS: test provisioning preflight only; no changes or external credential reads.'
        return
    }
    if ($roleCount -eq '0') {
        $stage = 'protected test credential metadata'
        Initialize-HandleInspection
        $actualRoot = [SupplyGridFileIdentity]::DirectoryPath($root)
        $identities = @()
        # Inspect all five identities; read only the two NEW test passwords.
        $allPaths = @($verified.Paths.Values) + $testPaths
        foreach ($rawPath in $allPaths) {
            $path = Normalize-Path $rawPath
            Assert-OutsideRepository $path $actualRoot
            Assert-NoReparse $path
            $acl = Get-Acl -LiteralPath $path
            $ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
            foreach ($rule in $acl.Access) {
                $sid = $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
                if ($rule.AccessControlType -eq 'Allow' -and $sid -notin @($ownerSid,'S-1-5-18','S-1-5-32-544')) {
                    throw 'Credential ACL grants access to an unexpected principal'
                }
            }
            $handle = [IO.File]::Open($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
            $handles += $handle
            $finalPath = [SupplyGridFileIdentity]::FinalPath($handle.SafeFileHandle)
            $identity = [SupplyGridFileIdentity]::Identity($handle.SafeFileHandle)
            if ($finalPath -ine $path -or $identity -in $identities -or $handle.Length -ne 64) { throw 'Credential identity mismatch' }
            $identities += $identity
        }
        foreach ($handle in $handles[3..4]) {
            $bytes = New-Object byte[] 64
            try {
                if ($handle.Read($bytes,0,64) -ne 64) { throw 'Incomplete credential read' }
                $password = [Text.Encoding]::ASCII.GetString($bytes)
                if ($password -cnotmatch '\A[0-9a-f]{64}\z' -or $password -cin $passwords) { throw 'Invalid test credential' }
                $passwords += $password
            } finally { [Array]::Clear($bytes,0,$bytes.Length) }
        }
    }
    $stage = 'owner-authorized test provisioning'
    $sections = $sql -split '(?m)^-- (?:PREFLIGHT_END|ROLE_CREATE|ROLE_FINISH|DATABASE_CREATE|DATABASE_MARK|DATABASE_SETUP|TEST_SETUP)\r?$'
    if ($sections.Count -ne 8) { throw 'Invalid provisioning SQL boundaries' }
    # Repeat the guard under its session lock and refuse a state change since
    # preflight. Interpolated values here are strictly validated integer counts.
    $stateGuard = 'DO $state$ BEGIN IF (SELECT count(*) FROM pg_roles WHERE rolname IN (''supplygrid_test_migrator'',''supplygrid_test_runtime'')) <> ' + $roleCount +
        ' OR (SELECT count(*) FROM pg_database WHERE datname = ''supplygrid_test'') <> ' + $databaseCount +
        ' THEN RAISE EXCEPTION ''Provisioning state changed; retry preflight''; END IF; END $state$;'
    $commands = @($verified.Psql) + @('-c', ($guard + "`n" + $stateGuard))
    $inputLines = @()
    if ($roleCount -eq '0') {
        $commands += @('-c', $sections[2], '-c', '\password supplygrid_test_migrator',
            '-c', '\password supplygrid_test_runtime', '-c', $sections[3])
        $inputLines = @($passwords[0],$passwords[0],$passwords[1],$passwords[1])
    }
    if ($databaseCount -eq '0') { $commands += @('-c', $sections[4], '-c', $sections[5]) }
    $commands += @('-c', $sections[6], '-c', '\connect supplygrid_test', '-c', $sections[7])
    $result = Invoke-Docker $commands $inputLines
    if ($result -ne 'TEST_PROVISIONED') { throw 'Provisioning outcome requires verification' }
    Write-Output 'PASS: test provisioning completed. Independent authentication and migration verification remain required.'
} catch {
    Write-Output "FAIL: $stage. Sensitive diagnostics withheld; inspect partial state before retrying."
    exit 1
} finally {
    $password = $passwords = $null
    foreach ($handle in $handles) { $handle.Dispose() }
}
