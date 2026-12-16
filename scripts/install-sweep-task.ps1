# Install (or refresh) the AIME label sweep as a Windows Scheduled Task.
#
#   powershell -File scripts\install-sweep-task.ps1
#
# Why a task as well as the Worker cron: the cron in wrangler.jsonc only fires
# while the AIME server is running (wrangler dev runs triggers locally, and a
# deployed Worker runs them on Cloudflare). The task makes the sweep happen on
# schedule even with the app closed. Then it starts AIME, sweeps, and stops the
# copy it started. With the app open it only ever uses the app's: two servers on
# one database lock each other out (SQLITE_BUSY), and the app's start would fail.
#
# The sweep itself is the server's own code (POST /api/desk/sweep), so this task
# only has to wake it up. The admin password is read from .dev.vars, never
# written here.

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $PSScriptRoot
$taskName = 'AIME-Sweep'
$runner = 'C:\Users\Tyrone Cunningham\.aime\sweep\sweep.ps1'

# 1. The runner the task executes.
$sweepDir = Split-Path -Parent $runner
New-Item -ItemType Directory -Force -Path $sweepDir | Out-Null
$runnerText = @"
# Written by install-sweep-task.ps1 - the AIME label sweep on a schedule.
`$aime = 'http://127.0.0.1:7928'
`$project = '$here'
`$token = ((Get-Content "`$project\.dev.vars" | Where-Object { `$_ -like 'AIME_ADMIN_TOKEN=*' }) -split '=', 2)[1]
if (-not `$token) { exit 1 }
`$pair = "owner:`$token"
`$auth = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(`$pair))

# AIME has to answer for the sweep to run: start it the way the desktop app does.
`$up = `$false
`$mine = `$null
function AppOpen { [bool](Get-Process -Name 'aime-desktop', 'AIME Desktop' -ErrorAction SilentlyContinue) }
for (`$i = 0; `$i -lt 60; `$i++) {
  try { Invoke-WebRequest -Uri "`$aime/health" -UseBasicParsing -TimeoutSec 2 | Out-Null; `$up = `$true; break } catch {}
  if (-not `$mine -and -not (AppOpen)) {
    `$mine = Start-Process -PassThru -FilePath "C:\Program Files\nodejs\node.exe" -ArgumentList @("`$project\node_modules\wrangler\bin\wrangler.js", 'dev', '--local', '--ip', '127.0.0.1', '--port', '7928') -WorkingDirectory `$project -WindowStyle Hidden
  }
  Start-Sleep -Seconds 2
}
function Finish(`$code) {
  # The app may have opened meanwhile and be using this copy: then it stays.
  if (`$mine -and -not (AppOpen)) { taskkill /PID `$mine.Id /T /F 2>&1 | Out-Null }
  exit `$code
}
if (-not `$up) { Finish 1 }

# The sweep: every label across every inbox.
try {
  Invoke-RestMethod -Method Post -Uri "`$aime/api/desk/sweep" -Headers @{ Authorization = `$auth } -TimeoutSec 300 | Out-Null
} catch { Finish 1 }
Finish 0
"@
Set-Content -Path $runner -Value $runnerText -Encoding UTF8

# 2. The task: every 30 minutes, from now on, hidden, one instance at a time.
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -File `"$runner`""
# Ten years of half-hour repeats: the schema caps the duration, so "indefinitely"
# is spelled as a long finite span (re-run this script to extend it).
$trigger = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(2)) -RepetitionInterval (New-TimeSpan -Minutes 30) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -Hidden
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
"Installed ${taskName}: every 30 minutes, runner at $runner"
