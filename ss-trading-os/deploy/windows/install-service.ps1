# Registers SS Trading OS (live) as a Windows scheduled task that starts at boot, runs without a logged in user,
# and restarts on failure. Run in an Administrator PowerShell. See docs/LAPTOP_SETUP.md section "Windows".
param(
  [string]$AppDir = "C:\SSTradingOS\app",
  [string]$EnvFile = "C:\SSTradingOS\env\live.env",
  [string]$Instance = "live",
  [string]$ServiceUser = "sstos"
)
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c set SSTOS_ENV_FILE=$EnvFile&& set NODE_ENV=production&& `"$node`" dist\server\main.js >> C:\SSTradingOS\logs\$Instance.log 2>&1" -WorkingDirectory $AppDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$cred = Get-Credential -UserName $ServiceUser -Message "Password of the dedicated Windows account that runs SS Trading OS"
Register-ScheduledTask -TaskName "SSTradingOS-$Instance" -Action $action -Trigger $trigger -Settings $settings -User $cred.UserName -Password $cred.GetNetworkCredential().Password -RunLevel Limited -Force
Start-ScheduledTask -TaskName "SSTradingOS-$Instance"
Write-Host "Installed and started SSTradingOS-$Instance"
