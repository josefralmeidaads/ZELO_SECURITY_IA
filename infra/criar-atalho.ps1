# Cria o atalho "Zelo" na Area de Trabalho, apontando para o Zelo.bat desta
# pasta. Rode de novo se mover a pasta do projeto: o atalho guarda o caminho.
#
# Sem acentos de proposito: o PowerShell 5.1 le .ps1 sem BOM como ANSI.

$raiz = Split-Path -Parent $PSScriptRoot
$alvo = Join-Path $raiz 'Zelo.bat'
if (-not (Test-Path $alvo)) {
  Write-Error "Nao achei $alvo"
  exit 1
}

$areaDeTrabalho = [Environment]::GetFolderPath('Desktop')
$atalho = Join-Path $areaDeTrabalho 'Zelo.lnk'

$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($atalho)
$link.TargetPath = $alvo
$link.WorkingDirectory = $raiz
$link.Description = 'Zelo - abre na verificacao da maquina'
$link.WindowStyle = 1
$icone = Join-Path $PSScriptRoot 'zelo.ico'
if (Test-Path $icone) { $link.IconLocation = $icone }
$link.Save()

Write-Output "Atalho criado: $atalho"
