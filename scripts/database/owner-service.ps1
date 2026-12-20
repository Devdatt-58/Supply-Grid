# Prepared owner operation. Never invoked automatically or by ordinary tests.
[CmdletBinding()]
param([ValidateSet('Inspect','Restore','Outage')][string]$Mode = 'Inspect', [int]$ApiPort = 4000)
$requestedMode = $Mode
$requestedPort = $ApiPort
. (Join-Path $PSScriptRoot 'provision-roles.ps1') -HelpersOnly
$expectedId = 'e5091197be73a93bc304654246f62caacf08079c4a21278945f9244a1c966eac'
function Get-VerifiedState {
    if ((Invoke-Docker @('context','show')) -cne 'desktop-linux') { throw 'Unexpected Docker context' }
    $id = Invoke-Docker @('compose','ps','-a','-q','postgres')
    if ($id -cne $expectedId) { throw 'Existing container identity changed; owner review required' }
    $image = Invoke-Docker @('inspect','--format','{{.Image}}',$id)
    if ($image -cne 'sha256:768da55bc59463b98ff61568830df30af8bd092a37cd58b96de65ce3ceb8b2a1') { throw 'Image identity mismatch' }
    $mounts = (Invoke-Docker @('inspect','--format','{{json .Mounts}}',$id)) | ConvertFrom-Json
    $volumes = @($mounts | Where-Object { $_.Type -eq 'volume' })
    if ($volumes.Count -ne 1 -or $volumes[0].Name -cne 'supplygrid_postgres_data' -or
        $volumes[0].Destination -cne '/var/lib/postgresql' -or -not $volumes[0].RW) { throw 'Persistent volume mismatch' }
    $ports = (Invoke-Docker @('inspect','--format','{{json .HostConfig.PortBindings}}',$id)) | ConvertFrom-Json
    if (@($ports.PSObject.Properties).Count -ne 1 -or @($ports.'5432/tcp').Count -ne 1 -or
        $ports.'5432/tcp'[0].HostIp -cne '127.0.0.1' -or $ports.'5432/tcp'[0].HostPort -cne '5432') { throw 'Port binding mismatch' }
    (Invoke-Docker @('inspect','--format','{{json .State}}',$id)) | ConvertFrom-Json
}
function Wait-Healthy {
    $deadline = [DateTime]::UtcNow.AddSeconds(90)
    do {
        $state = Get-VerifiedState
        if ($state.Status -eq 'running' -and $state.Health.Status -eq 'healthy') { return }
        if ($state.Status -in @('dead','removing') -or $state.OOMKilled -or $state.Error) { throw 'Container recovery failed' }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'Database health deadline exceeded'
}
function Show-SafeLogs {
    # Capture streams without emitting SQL, user names, credential paths or raw errors.
    $captured = Invoke-Docker -Arguments @('logs','--tail','100','--timestamps',$expectedId) -CaptureBothStreams
    $entries = $captured -split '\r?\n'
    foreach ($entry in $entries) {
        $line = [string]$entry
        if ($line -match '^([0-9T:.Z+-]+) .*?(database system is ready to accept connections|database system was interrupted|database system is shut down|PANIC|FATAL|out of memory)') {
            Write-Output ($Matches[1] + ' ' + $Matches[2] + ' [details withheld]')
        }
    }
}
function Get-ApiIdentity {
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $requestedPort -ErrorAction Stop)
    $owners = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)
    if ($owners.Count -ne 1) { throw 'Ambiguous API listener' }
    $process = Get-Process -Id $owners[0] -ErrorAction Stop
    if ($process.ProcessName -ne 'node') { throw 'Unexpected API process' }
    "$($process.Id):$($process.StartTime.ToUniversalTime().Ticks)"
}
function Assert-Http([string]$Endpoint,[int]$Expected) {
    Add-Type -AssemblyName System.Net.Http
    $handler = New-Object Net.Http.HttpClientHandler
    $handler.UseProxy = $false
    $handler.AllowAutoRedirect = $false
    $http = New-Object Net.Http.HttpClient($handler)
    $http.Timeout = [TimeSpan]::FromSeconds(8)
    $http.MaxResponseContentBufferSize = 4096
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $response = $null
    try {
        # Default ResponseContentRead buffers the whole bounded body within Timeout.
        $response = $http.GetAsync("http://127.0.0.1:$requestedPort/api/v1/health/$Endpoint").GetAwaiter().GetResult()
        if ([int]$response.StatusCode -ne $Expected) { throw 'Unexpected HTTP status' }
        $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
        $expectedBody = if ($Expected -eq 200) { 'ok' } else { 'unavailable' }
        if (@($body.PSObject.Properties).Count -ne 1 -or $body.status -cne $expectedBody) { throw 'Unexpected health body' }
        if ($watch.ElapsedMilliseconds -ge 8000) { throw 'HTTP deadline exceeded' }
        Write-Output ("PASS: $Endpoint HTTP=$Expected durationMs=" + $watch.ElapsedMilliseconds)
    } finally { if ($response) { $response.Dispose() }; $http.Dispose(); $handler.Dispose() }
}
try {
    if ($requestedPort -lt 1 -or $requestedPort -gt 65535) { throw 'Invalid API port' }
    $state = Get-VerifiedState
    if ($requestedMode -eq 'Inspect') {
        Write-Output ("Verified expected container, image, volume and binding; status=" + $state.Status + '; exit=' + $state.ExitCode)
        Show-SafeLogs
        return
    }
    if ($requestedMode -eq 'Restore') {
        if ($state.Status -ne 'exited') { throw 'Restoration expects the existing stopped container' }
        [void](Invoke-Docker @('start',$expectedId))
        Wait-Healthy
        Show-SafeLogs
        Write-Output 'PASS: same existing container restored and healthy; no recreation.'
        return
    }
    if ($state.Status -ne 'running' -or $state.Health.Status -ne 'healthy') { throw 'Outage requires healthy initial database' }
    $apiIdentity = Get-ApiIdentity
    Write-Output ("API identity (PID:start-time ticks): " + $apiIdentity)
    Assert-Http 'live' 200
    Assert-Http 'ready' 200
    try {
        [void](Invoke-Docker @('stop','--time','30',$expectedId))
        if ((Get-VerifiedState).Status -ne 'exited') { throw 'Database did not stop' }
        Assert-Http 'ready' 503
        Assert-Http 'live' 200
        if ((Get-ApiIdentity) -cne $apiIdentity) { throw 'API restarted during outage' }
    } finally {
        [void](Invoke-Docker @('start',$expectedId))
        Wait-Healthy
    }
    Assert-Http 'ready' 200
    Assert-Http 'live' 200
    if ((Get-ApiIdentity) -cne $apiIdentity) { throw 'API restarted during recovery' }
    Wait-Healthy
    Write-Output 'PASS: outage/recovery assertions; unchanged API process; same container healthy.'
} catch {
    Write-Output 'FAIL: owner service procedure. Raw diagnostics withheld. Inspect the expected container; never recreate or remove its volume as automatic recovery.'
    exit 1
}
