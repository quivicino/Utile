# Aggiunge osm_utile.py (Qui Utile) all'operazione pianificata "Qui Vicino - dati OSM Italia", come ultima azione:
# parte dopo osm_italia.py e osm_bike.py e usa lo stesso italy-latest.osm.pbf. Le altre azioni e l'orario non cambiano.
# L'output finisce in registro_utile.txt. Si puo lanciare piu volte: non duplica l'azione.
$ErrorActionPreference = "Stop"
$nome = "Qui Vicino - dati OSM Italia"
$cartella = Split-Path -Parent $MyInvocation.MyCommand.Path
$t = Get-ScheduledTask -TaskName $nome
$altre = @($t.Actions | Where-Object { "$($_.Arguments)" -notmatch "osm_utile\.py" })
$utile = New-ScheduledTaskAction -Execute "C:\Windows\System32\cmd.exe" `
    -Argument "/c py -3.12 -X utf8 osm_utile.py --carica >> registro_utile.txt 2>&1" `
    -WorkingDirectory $cartella
Set-ScheduledTask -TaskName $nome -Action ($altre + $utile) | Out-Null
Write-Host "OK. Azioni dell'operazione pianificata:"
(Get-ScheduledTask -TaskName $nome).Actions | ForEach-Object { Write-Host "  $($_.Execute) $($_.Arguments)" }
Write-Host "Prossima esecuzione: $((Get-ScheduledTaskInfo -TaskName $nome).NextRunTime)"
