# Owner-run only. -CheckOnly never opens external credential files.
# psql \password uses libpq client-side SCRAM; stdin contains prompt responses,
# never SQL. No TTY, shell interpolation of credentials, or temporary files.
[CmdletBinding()]
param([switch]$CheckOnly, [switch]$InspectOnly, [switch]$HelpersOnly)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$stage = 'configuration'
$migrationPassword = $runtimePassword = $null
$credentialHandles = @()
$script:nativeStatus = 'not started'

function Normalize-Path([string]$Value) {
    # Local drive-absolute paths only; reject UNC/device paths, ADS and aliases.
    if ($Value -notmatch '^[A-Za-z]:[\\/]' -or $Value.Substring(2) -match '[:*?"<>|\x00-\x1f]') {
        throw 'Unsupported credential path'
    }
    foreach ($part in ($Value.Substring(3) -split '[\\/]')) {
        if ($part -in @('', '.', '..') -or $part -match '[ .]$' -or
            $part -match '^(?i:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)') {
            throw 'Ambiguous credential path'
        }
    }
    [IO.Path]::GetFullPath($Value.Replace('/', '\'))
}

function Assert-OutsideRepository([string]$Path, [string]$Repository) {
    $prefix = $Repository.TrimEnd('\') + '\'
    if ($Path.Equals($Repository, [StringComparison]::OrdinalIgnoreCase) -or
        $Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Credential path is inside the repository'
    }
}

function Assert-NoReparse([string]$Path) {
    # Owner only: metadata queries can themselves require protected-directory access.
    $cursor = $Path
    while ($cursor) {
        if (([IO.File]::GetAttributes($cursor) -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw 'Filesystem redirection is not supported'
        }
        $cursor = [IO.Path]::GetDirectoryName($cursor)
    }
}

function Initialize-HandleInspection {
    if ('SupplyGridFileIdentity' -as [type]) { return }
    # Windows metadata APIs only; no cryptographic implementation.
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class SupplyGridFileIdentity {
    [StructLayout(LayoutKind.Sequential)] public struct Info {
        public uint Attributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written;
        public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
    }
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle h, out Info info);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern uint GetFinalPathNameByHandle(SafeFileHandle h, StringBuilder p, uint n, uint flags);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFile(string p, uint access, uint share, IntPtr security,
        uint disposition, uint flags, IntPtr template);
    public static string FinalPath(SafeFileHandle h) {
        var b = new StringBuilder(32768);
        uint n = GetFinalPathNameByHandle(h, b, (uint)b.Capacity, 0);
        if (n == 0 || n >= b.Capacity) throw new IOException("Path inspection failed");
        string p = b.ToString();
        if (!p.StartsWith(@"\\?\") || p.StartsWith(@"\\?\UNC\"))
            throw new IOException("Unsupported final path");
        return p.Substring(4);
    }
    public static string DirectoryPath(string p) {
        using (var h = CreateFile(p, 0, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
            if (h.IsInvalid) throw new IOException("Directory inspection failed");
            return FinalPath(h);
        }
    }
    public static string Identity(SafeFileHandle h) {
        Info i;
        if (!GetFileInformationByHandle(h, out i) || i.Links != 1 ||
            (i.Attributes & (0x10u | 0x400u)) != 0)
            throw new IOException("Credential must be a single-link regular file");
        return i.Volume + ":" + i.IndexHigh + ":" + i.IndexLow;
    }
}
'@ | Out-Null
}

function Quote-Argument([string]$Value) {
    $escaped = [regex]::Replace($Value, '(\\*)"', {
        param($match)
        ($match.Groups[1].Value * 2) + '\"'
    })
    '"' + [regex]::Replace($escaped, '(\\+)$', '$1$1') + '"'
}

function Invoke-Docker([string[]]$Arguments, [string[]]$InputLines = @(), [switch]$CaptureBothStreams) {
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = (Get-Command docker.exe -CommandType Application | Select-Object -First 1).Source
    $info.Arguments = (($Arguments | ForEach-Object { Quote-Argument $_ }) -join ' ')
    $info.WorkingDirectory = $root
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $info
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $started = $false
    $script:nativeStatus = 'running'
    try {
        [void]$process.Start()
        $started = $true
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        $payload = if ($InputLines.Count) { ($InputLines -join "`n") + "`n" } else { '' }
        $write = $process.StandardInput.WriteAsync($payload)
        if (-not $write.Wait(10000)) { throw 'stdin timeout' }
        $payload = $null
        $process.StandardInput.Close()
        if (-not $process.WaitForExit([Math]::Max(1, 60000 - [int]$watch.ElapsedMilliseconds))) {
            throw 'Docker timeout; verify transaction outcome before retrying'
        }
        $script:nativeStatus = "exit $($process.ExitCode)"
        if (-not $stdout.Wait(5000) -or -not $stderr.Wait(5000)) { throw 'Output drain timeout' }
        $output = $stdout.GetAwaiter().GetResult()
        $errorOutput = $stderr.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0) { throw "Docker/psql exit $($process.ExitCode)" }
        # Only the owner log sanitizer requests both streams and captures the
        # returned string. Ordinary database commands never emit raw diagnostics.
        if ($CaptureBothStreams) { return ($output + "`n" + $errorOutput).Trim() }
        return $output.Trim()
    } finally {
        $payload = $null
        if ($started -and -not $process.HasExited) {
            $script:nativeStatus = 'timeout or interrupted; outcome unconfirmed'
            $process.Kill() # Docker-client termination does not prove remote rollback.
        }
        $process.Dispose()
    }
}

if ($HelpersOnly) { return }

try {
    if (@(Get-ChildItem Env: | Where-Object { $_.Name -match '^(POSTGRES_|COMPOSE_|DOCKER_)' }).Count) {
        throw 'Remove shell overrides before provisioning'
    }
    $settings = @{}
    foreach ($line in [IO.File]::ReadAllLines((Join-Path $root '.env'))) {
        if ($line -eq '' -or $line.StartsWith('#')) { continue }
        if ($line -notmatch '^([A-Z_]+)=(.+)$' -or $settings.ContainsKey($Matches[1])) {
            throw 'Invalid local configuration'
        }
        $settings[$Matches[1]] = $Matches[2]
    }
    $pathKeys = @('POSTGRES_BOOTSTRAP_PASSWORD_FILE', 'POSTGRES_MIGRATOR_PASSWORD_FILE', 'POSTGRES_RUNTIME_PASSWORD_FILE')
    $keys = @('POSTGRES_USER', 'POSTGRES_DB') + $pathKeys
    if ($settings.Count -ne 5 -or @($settings.Keys | Where-Object { $_ -cnotin $keys }).Count -or
        $settings.POSTGRES_USER -cne 'supplygrid_bootstrap' -or $settings.POSTGRES_DB -cne 'supplygrid_dev') {
        throw 'Unexpected configuration keys or identifiers'
    }
    $paths = @{}
    foreach ($key in $pathKeys) {
        $path = Normalize-Path $settings[$key]
        Assert-OutsideRepository $path $root
        if (@($paths.Values | Where-Object { $_ -ieq $path }).Count) { throw 'Credential paths must be distinct' }
        $paths[$key] = $path
    }
    $stage = 'Docker preflight'
    if ((Invoke-Docker @('context', 'show')) -ne 'desktop-linux') { throw 'Wrong Docker context' }
    $compose = @('compose', '--env-file', '.env', '-f', 'compose.yaml')
    [void](Invoke-Docker ($compose + @('config', '--quiet')))
    if ((Invoke-Docker ($compose + @('config', '--services'))) -ne 'postgres') { throw 'Wrong services' }
    $config = (Invoke-Docker ($compose + @('config', '--format', 'json'))) | ConvertFrom-Json
    $service = $config.services.postgres
    $expectedEnv = @{
        POSTGRES_USER = 'supplygrid_bootstrap'; POSTGRES_DB = 'supplygrid_dev'
        POSTGRES_PASSWORD_FILE = '/run/secrets/postgres_bootstrap_password'
        POSTGRES_HOST_AUTH_METHOD = 'scram-sha-256'; POSTGRES_INITDB_ARGS = '--auth-host=scram-sha-256'
    }
    if ($config.name -cne 'supplygrid' -or @($config.services.PSObject.Properties).Count -ne 1 -or
        $service.image -cne 'postgres:18.7-trixie' -or $service.command -or $service.entrypoint -or
        $service.restart -ne 'no' -or $service.stop_grace_period -ne '30s') { throw 'Unexpected service semantics' }
    $allowed = @('restart','command','entrypoint','environment','image','networks','secrets','stop_grace_period','volumes','healthcheck','ports')
    if (@($service.PSObject.Properties.Name | Where-Object { $_ -notin $allowed }).Count) { throw 'Unexpected service options' }
    if (@($service.environment.PSObject.Properties).Count -ne $expectedEnv.Count) { throw 'Unexpected service environment' }
    foreach ($key in $expectedEnv.Keys) {
        if ($service.environment.$key -cne $expectedEnv[$key]) { throw 'Unexpected authentication configuration' }
    }
    $port = @($service.ports)
    if ($port.Count -ne 1 -or $port[0].host_ip -ne '127.0.0.1' -or $port[0].target -ne 5432 -or
        $port[0].published -ne '5432' -or $port[0].protocol -ne 'tcp') { throw 'Unexpected port binding' }
    $volumes = @($service.volumes); $secrets = @($service.secrets)
    if (@($service.networks.PSObject.Properties).Count -ne 1 -or
        @($service.networks.PSObject.Properties.Name)[0] -ne 'default' -or
        @($config.networks.PSObject.Properties).Count -ne 1 -or
        $config.networks.default.name -ne 'supplygrid_default') { throw 'Unexpected Compose network' }
    if ($volumes.Count -ne 1 -or $volumes[0].type -ne 'volume' -or $volumes[0].source -ne 'postgres_data' -or
        $volumes[0].target -ne '/var/lib/postgresql' -or
        @($config.volumes.PSObject.Properties).Count -ne 1 -or
        $config.volumes.postgres_data.name -ne 'supplygrid_postgres_data' -or
        $secrets.Count -ne 1 -or $secrets[0].source -ne 'postgres_bootstrap_password' -or
        $secrets[0].target -ne '/run/secrets/postgres_bootstrap_password' -or
        @($config.secrets.PSObject.Properties).Count -ne 1 -or
        (Normalize-Path $config.secrets.postgres_bootstrap_password.file) -ine $paths.POSTGRES_BOOTSTRAP_PASSWORD_FILE) {
        throw 'Unexpected volume or credential configuration'
    }
    $containerId = Invoke-Docker ($compose + @('ps', '-q', 'postgres'))
    if ($containerId -notmatch '^[a-f0-9]{64}$') { throw 'Missing or ambiguous container' }
    $imageId = Invoke-Docker @('image','inspect','postgres:18.7-trixie','--format','{{.Id}}')
    $repoDigests = (Invoke-Docker @('image','inspect','postgres:18.7-trixie','--format','{{json .RepoDigests}}')) | ConvertFrom-Json
    if ('postgres@sha256:768da55bc59463b98ff61568830df30af8bd092a37cd58b96de65ce3ceb8b2a1' -notin $repoDigests -or
        (Invoke-Docker @('image','inspect','postgres:18.7-trixie','--format','{{.Os}}/{{.Architecture}}')) -ne 'linux/amd64' -or
        (Invoke-Docker @('inspect',$containerId,'--format','{{.State.Status}}|{{.State.Health.Status}}|{{.Image}}')) -ne "running|healthy|$imageId") {
        throw 'Unexpected container state, image ID or repository digest'
    }
    $labels = (Invoke-Docker @('inspect',$containerId,'--format','{{json .Config.Labels}}')) | ConvertFrom-Json
    if ($labels.'com.docker.compose.project' -ne 'supplygrid' -or $labels.'com.docker.compose.service' -ne 'postgres') {
        throw 'Unexpected running project or service'
    }
    foreach ($field in @('Entrypoint','Cmd')) {
        $format = '{{json .Config.' + $field + '}}'
        if ((Invoke-Docker @('inspect',$containerId,'--format',$format)) -cne
            (Invoke-Docker @('image','inspect','postgres:18.7-trixie','--format',$format))) {
            throw 'Unexpected actual startup command'
        }
    }
    $networks = (Invoke-Docker @('inspect',$containerId,'--format','{{json .NetworkSettings.Networks}}')) | ConvertFrom-Json
    if (@($networks.PSObject.Properties).Count -ne 1 -or
        @($networks.PSObject.Properties.Name)[0] -ne 'supplygrid_default') { throw 'Unexpected actual network' }
    $volume = (Invoke-Docker @('volume','inspect','supplygrid_postgres_data','--format','{{json .}}')) | ConvertFrom-Json
    if ($volume.Driver -ne 'local' -or $volume.Labels.'com.docker.compose.project' -ne 'supplygrid' -or
        $volume.Labels.'com.docker.compose.volume' -ne 'postgres_data' -or $volume.Options) { throw 'Unexpected volume identity' }
    $bindings = (Invoke-Docker @('inspect',$containerId,'--format','{{json .HostConfig.PortBindings}}')) | ConvertFrom-Json
    if (@($bindings.PSObject.Properties).Count -ne 1 -or @($bindings.'5432/tcp').Count -ne 1 -or
        $bindings.'5432/tcp'[0].HostIp -ne '127.0.0.1' -or $bindings.'5432/tcp'[0].HostPort -ne '5432') { throw 'Unexpected actual binding' }
    $mounts = (Invoke-Docker @('inspect',$containerId,'--format','{{json .Mounts}}')) | ConvertFrom-Json
    $data = @($mounts | Where-Object { $_.Type -eq 'volume' -and $_.Destination -eq '/var/lib/postgresql' })
    $secret = @($mounts | Where-Object { $_.Type -eq 'bind' -and $_.Destination -eq '/run/secrets/postgres_bootstrap_password' })
    if ($mounts.Count -ne 2 -or $data.Count -ne 1 -or $data[0].Name -ne 'supplygrid_postgres_data' -or -not $data[0].RW -or
        $secret.Count -ne 1 -or $secret[0].RW -or (Normalize-Path $secret[0].Source) -ine $paths.POSTGRES_BOOTSTRAP_PASSWORD_FILE) {
        throw 'Unexpected actual mounts'
    }
    # Capture for comparison only; never emit complete environments.
    $baseEnv = (Invoke-Docker @('image','inspect','postgres:18.7-trixie','--format','{{json .Config.Env}}')) | ConvertFrom-Json
    $actualEnv = (Invoke-Docker @('inspect',$containerId,'--format','{{json .Config.Env}}')) | ConvertFrom-Json
    $wantedEnv = @($baseEnv | Where-Object { ($_ -split '=',2)[0] -notin $expectedEnv.Keys })
    $wantedEnv += @($expectedEnv.Keys | ForEach-Object { $_ + '=' + $expectedEnv[$_] })
    if (@(Compare-Object ($wantedEnv | Sort-Object) ($actualEnv | Sort-Object)).Count) { throw 'Unexpected actual environment' }
    $sql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'provision-roles.sql'))
    $parts = $sql -split '(?m)^-- PASSWORDS\r?$', 2
    $guard = ($parts[0] -split '(?m)^-- MUTATION\r?$', 2)[0]
    if ($parts.Count -ne 2 -or $guard -eq $parts[0]) { throw 'Invalid SQL boundaries' }
    $shell = 'set -eu; export PGPASSWORD="$(</run/secrets/postgres_bootstrap_password)"; exec "$@"'
    $psql = @('exec', '-i', $containerId, 'env', '-i',
        'PATH=/usr/lib/postgresql/18/bin:/usr/bin:/bin', 'HOME=/nonexistent',
        'PGPASSFILE=/dev/null', 'PGCONNECT_TIMEOUT=5', 'PGSSLMODE=disable',
        'LC_ALL=C', 'bash', '-c', $shell, 'supplygrid-provision',
        'psql', '-X', '-w', '-qAt', '-h', '127.0.0.1', '-p', '5432',
        '-U', 'supplygrid_bootstrap', '-d', 'supplygrid_dev',
        '-v', 'ON_ERROR_STOP=1', '-v', 'ECHO=none', '-v', 'VERBOSITY=terse')
    # Reuse the existing complete infrastructure guard for F01.08 provisioning.
    # This mode never reads external credential contents or executes SQL.
    if ($InspectOnly) {
        return [pscustomobject]@{ ContainerId = $containerId; Psql = $psql; Paths = $paths }
    }
    $stage = 'database preflight (existing roles or state conflicts are refused)'
    $result = Invoke-Docker ($psql + @('-c', ($guard + "`nROLLBACK; SELECT 'PREFLIGHT_OK';")))
    if ($result -ne 'PREFLIGHT_OK') { throw 'Preflight did not confirm expected state' }
    if ($CheckOnly) { Write-Output 'PASS: preflight; no external credentials read; no database changes.'; exit 0 }

    $stage = 'owner credential path and handle validation'
    Initialize-HandleInspection
    $actualRoot = [SupplyGridFileIdentity]::DirectoryPath($root)
    $identities = @()
    foreach ($key in $pathKeys) {
        Assert-NoReparse $paths[$key]
        $handle = [IO.File]::Open($paths[$key], [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
        $credentialHandles += $handle # Hold all handles against writes/deletion until completion.
        $finalPath = [SupplyGridFileIdentity]::FinalPath($handle.SafeFileHandle)
        Assert-OutsideRepository $finalPath $actualRoot
        if ($finalPath -ine $paths[$key]) { throw 'Redirected or aliased credential path' }
        $identity = [SupplyGridFileIdentity]::Identity($handle.SafeFileHandle)
        if ($identity -in $identities -or $handle.Length -ne 64) { throw 'Credential identity or length mismatch' }
        $identities += $identity
        Assert-NoReparse $paths[$key]
    }
    $stage = 'owner credential read'
    $values = @()
    foreach ($handle in $credentialHandles) {
        $bytes = New-Object byte[] 64
        if ($handle.Read($bytes,0,64) -ne 64) { throw 'Incomplete credential read' }
        $value = [Text.Encoding]::ASCII.GetString($bytes)
        [Array]::Clear($bytes,0,$bytes.Length)
        if ($value -cnotmatch '\A[0-9a-f]{64}\z' -or $value -cin $values) { throw 'Credential format or independence failure' }
        $values += $value
    }
    $migrationPassword = $values[1]; $runtimePassword = $values[2]
    $values = $value = $null
    if ($migrationPassword -cnotmatch '\A[0-9a-f]{64}\z' -or
        $runtimePassword -cnotmatch '\A[0-9a-f]{64}\z' -or
        $migrationPassword -ceq $runtimePassword) { throw 'Credential format or independence check failed' }
    $stage = 'transactional provisioning'
    $commands = $psql + @('-c', $parts[0], '-c', '\password supplygrid_migrator',
        '-c', '\password supplygrid_app', '-c', $parts[1])
    $result = Invoke-Docker $commands @($migrationPassword, $migrationPassword, $runtimePassword, $runtimePassword)
    if ($result -ne 'PROVISIONED') { throw 'Commit outcome requires independent verification' }
    Write-Output 'PASS: provisioning committed; SCRAM and effective privilege assertions passed.'
    Write-Output 'STOP: independent role authentication and persistence verification remain pending.'
} catch {
    # Do not print exception details, commands, captured output or credential values.
    Write-Output "FAIL: $stage; native status: $script:nativeStatus. Stop; verify outcome before retry. Raw diagnostics withheld."
    exit 1
} finally {
    $migrationPassword = $runtimePassword = $null # Managed strings cannot be reliably zeroed.
    $values = $value = $null
    foreach ($handle in $credentialHandles) { $handle.Dispose() }
}
