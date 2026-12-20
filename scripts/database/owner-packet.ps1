# Prepared execution packet. A/B/C require separate owner approval; never called by tests.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][ValidateSet('ReadFresh','A','B','Api','C','D')][string]$Group,
    [switch]$Approved,
    [switch]$TestGatePassed,
    [switch]$DevelopmentGatePassed,
    [switch]$OutageGatePassed
)
$ErrorActionPreference = 'Stop'
$selectedGroup = $Group
$repository = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$savedEnvironment = @{}
$previousLocation = Get-Location
function Run-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'Command failed; stop and inspect state before retrying' }
}
function Set-ScopedEnvironment([string]$Name, [string]$Value) {
    if (-not $savedEnvironment.ContainsKey($Name)) {
        $savedEnvironment[$Name] = [Environment]::GetEnvironmentVariable($Name,'Process')
    }
    [Environment]::SetEnvironmentVariable($Name,$Value,'Process')
}
function Set-Connection([string]$Prefix, [string]$Database, [string]$Role, [string]$PasswordFile) {
    Set-ScopedEnvironment ($Prefix+'_HOST') '127.0.0.1'
    Set-ScopedEnvironment ($Prefix+'_PORT') '5432'
    Set-ScopedEnvironment ($Prefix+'_NAME') $Database
    Set-ScopedEnvironment ($Prefix+'_USER') $Role
    Set-ScopedEnvironment ($Prefix+'_PASSWORD_FILE') $PasswordFile
}
try {
    Set-Location -LiteralPath $repository
    if ($selectedGroup -in @('A','B','C') -and -not $Approved) { throw 'Separate owner approval is required' }
    if ($selectedGroup -in @('B','C') -and -not $TestGatePassed) { throw 'Group A must pass first' }
    if ($selectedGroup -eq 'C' -and -not $DevelopmentGatePassed) { throw 'Group B must pass first' }
    if ((git rev-parse HEAD) -cne 'bbc8c57f91a6fadd391ae882922ecc38274e2235' -or $LASTEXITCODE -ne 0) { throw 'Git checkpoint changed' }
    if ((Get-FileHash -LiteralPath 'packages/database/migrations/0000_initial_foundation.sql').Hash -cne
        'E977DE678237F7D4B786300FFF1F1F6214C26E9D6AC5B8621BA75652E946CB99') { throw 'Migration checksum mismatch' }
    if ($selectedGroup -eq 'D') {
        foreach ($task in @('lint','typecheck','test','build','test:e2e')) {
            Run-Checked 'pnpm' @('--dir','.','run',$task,'--force')
        }
        Run-Checked 'git' @('diff','--check')
        foreach ($arguments in @(
            @('branch','--show-current'), @('rev-parse','HEAD'), @('status','--short'),
            @('diff','--stat'), @('diff','--cached','--name-only'),
            @('ls-files','--others','--exclude-standard'), @('rev-list','--left-right','--count','HEAD...origin/main')
        )) { Run-Checked 'git' $arguments }
        if (@(git diff --cached --name-only).Count -ne 0) { throw 'Unexpected staging' }
        Write-Output 'PASS: Group D offline regression and Git review; documentation remains owner-controlled.'
        if (-not ($TestGatePassed -and $DevelopmentGatePassed -and $OutageGatePassed)) {
            Write-Output 'Live gates remain unconfirmed; this is not milestone closure.'
        }
        return
    }
    if (@(Get-ChildItem Env: | Where-Object { $_.Name -match '^(PG|DATABASE|MIGRATION_DB|TEST_DATABASE|TEST_MIGRATION_DB|SUPPLYGRID_)' }).Count) {
        throw 'Conflicting database environment; use a clean shell, do not silently discard overrides'
    }
    # Read configuration references only. Credential bytes are consumed solely by
    # the existing application loaders, never by this PowerShell wrapper.
    $references = @{}
    foreach ($line in [IO.File]::ReadAllLines((Join-Path $repository '.env'))) {
        if ($line -match '^(POSTGRES_(?:MIGRATOR|RUNTIME)_PASSWORD_FILE)=(.+)$') {
            $referenceName = $Matches[1]
            if ($references.ContainsKey($referenceName)) { throw 'Duplicate credential reference' }
            $value = $Matches[2]
            if ($value -notmatch '^[A-Za-z]:[\\/]' -or $value -match '[\x00-\x1f\x7f]') { throw 'Invalid credential reference' }
            $references[$referenceName] = [IO.Path]::GetFullPath($value)
        }
    }
    if ($references.Count -ne 2) { throw 'Missing approved credential path references' }
    $secretDirectory = Split-Path -Parent $references.POSTGRES_MIGRATOR_PASSWORD_FILE
    $testMigrator = Join-Path $secretDirectory 'test-migrator-password'
    $testRuntime = Join-Path $secretDirectory 'test-runtime-password'
    if ($selectedGroup -in @('ReadFresh','A','B')) {
        Run-Checked 'pnpm' @('--dir','.','--filter','@supplygrid/database','run','build')
    }
    if ($selectedGroup -in @('ReadFresh','A')) {
        Set-ScopedEnvironment 'NODE_ENV' 'test'
        Set-Connection 'TEST_MIGRATION_DB' 'supplygrid_test' 'supplygrid_test_migrator' $testMigrator
        if ($selectedGroup -eq 'ReadFresh') {
            Run-Checked 'node' @('packages/database/dist/scripts/review-state.js','test','fresh')
            return
        }
        Set-Connection 'TEST_DATABASE' 'supplygrid_test' 'supplygrid_test_runtime' $testRuntime
        Set-ScopedEnvironment 'SUPPLYGRID_DEV_MIGRATOR_PASSWORD_FILE' $references.POSTGRES_MIGRATOR_PASSWORD_FILE
        Set-ScopedEnvironment 'SUPPLYGRID_DEV_RUNTIME_PASSWORD_FILE' $references.POSTGRES_RUNTIME_PASSWORD_FILE
        Set-ScopedEnvironment 'SUPPLYGRID_TEST_LIFECYCLE_APPROVED' 'yes'
        Set-ScopedEnvironment 'SUPPLYGRID_EXPECT_FRESH' 'yes'
        Run-Checked 'pnpm' @('--dir','.','--filter','@supplygrid/database','run','test:integration')
        Set-ScopedEnvironment 'SUPPLYGRID_EXPECT_FRESH' 'no'
        Run-Checked 'pnpm' @('--dir','.','--filter','@supplygrid/database','run','test:integration')
        Write-Output 'PASS: Group A fresh migration and repeat lifecycle; test fixture retained.'
    } elseif ($selectedGroup -eq 'B') {
        Set-ScopedEnvironment 'NODE_ENV' 'development'
        Set-Connection 'MIGRATION_DB' 'supplygrid_dev' 'supplygrid_migrator' $references.POSTGRES_MIGRATOR_PASSWORD_FILE
        Run-Checked 'node' @('packages/database/dist/scripts/review-state.js','development','fresh')
        Run-Checked 'pnpm' @('--dir','.','--filter','@supplygrid/database','run','db:migrate','--target=development')
        Run-Checked 'pnpm' @('--dir','.','--filter','@supplygrid/database','run','db:migrate','--target=development')
        Run-Checked 'node' @('packages/database/dist/scripts/review-state.js','development','migrated')
        Run-Checked 'node' @('packages/database/dist/scripts/owner-verify.js','--catalog-only')
        Set-ScopedEnvironment 'SUPPLYGRID_OWNER_VERIFY_APPROVED' 'supplygrid_dev'
        Run-Checked 'node' @('packages/database/dist/scripts/owner-verify.js','--verify-fixtures')
        Run-Checked 'node' @('packages/database/dist/scripts/owner-verify.js','--catalog-only')
        Write-Output 'PASS: Group B development migration, catalogs, fixtures, sentinel and rollback.'
    } elseif ($selectedGroup -eq 'Api') {
        Set-ScopedEnvironment 'NODE_ENV' 'development'
        Set-ScopedEnvironment 'APP_PORT' '4000'
        Set-Connection 'DATABASE' 'supplygrid_dev' 'supplygrid_app' $references.POSTGRES_RUNTIME_PASSWORD_FILE
        Run-Checked 'pnpm' @('--dir','.','--filter','@supplygrid/api','run','start:prod')
    } elseif ($selectedGroup -eq 'C') {
        Run-Checked 'powershell.exe' @('-NoProfile','-File','scripts/database/owner-service.ps1','-Mode','Inspect')
        Run-Checked 'powershell.exe' @('-NoProfile','-File','scripts/database/owner-service.ps1','-Mode','Outage','-ApiPort','4000')
        Run-Checked 'docker' @('compose','ps','-a')
        Run-Checked 'powershell.exe' @('-NoProfile','-File','scripts/database/owner-service.ps1','-Mode','Inspect')
        Write-Output 'PASS: Group C live outage/recovery; same API and PostgreSQL identities.'
    }
} catch {
    Write-Output 'FAIL: owner packet stopped. No automatic repair, reset, reprovisioning or continuation. Review the last completed gate; sensitive diagnostics withheld.'
    exit 1
} finally {
    foreach ($name in $savedEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name,$savedEnvironment[$name],'Process')
    }
    Set-Location -LiteralPath $previousLocation.Path
}
