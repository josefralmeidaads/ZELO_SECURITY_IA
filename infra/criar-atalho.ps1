# Cria os atalhos do Zelo na Area de Trabalho, apontando para o Zelo.bat desta
# pasta. Rode de novo se mover a pasta do projeto: o atalho guarda o caminho.
#
#   Zelo               abre na verificacao da maquina, com o painel
#   Zelo (sem painel)  sobe tudo com o perfil ja escolhido e nao abre
#                      navegador - o que cabe num computador de 8 GB
#   Painel do Zelo     so a janela do painel, pelo Edge, sem abas nem extensoes
#
# Sem acentos de proposito: o PowerShell 5.1 le .ps1 sem BOM como ANSI.

$raiz = Split-Path -Parent $PSScriptRoot
$alvo = Join-Path $raiz 'Zelo.bat'
if (-not (Test-Path $alvo)) {
  Write-Error "Nao achei $alvo"
  exit 1
}

$areaDeTrabalho = [Environment]::GetFolderPath('Desktop')
$icone = Join-Path $PSScriptRoot 'zelo.ico'
$shell = New-Object -ComObject WScript.Shell

function Criar($nome, $destino, $argumentos, $descricao, $janela) {
  $atalho = Join-Path $areaDeTrabalho "$nome.lnk"
  $link = $shell.CreateShortcut($atalho)
  $link.TargetPath = $destino
  $link.Arguments = $argumentos
  $link.WorkingDirectory = $raiz
  $link.Description = $descricao
  $link.WindowStyle = $janela
  if (Test-Path $icone) { $link.IconLocation = $icone }
  $link.Save()
  Write-Output "Atalho criado: $atalho"
}

Criar 'Zelo' $alvo '' 'Zelo - abre na verificacao da maquina' 1
# Minimizada (7): a janela e o Zelo, e fecha-la encerra tudo - mas nao precisa
# ficar na frente de quem nao vai olhar o painel.
Criar 'Zelo (sem painel)' $alvo 'direto' 'Zelo - sobe com o perfil gravado, sem navegador' 7

# O painel numa janela so dele. O Edge ja vem no Windows e, em modo de
# aplicativo, nao carrega as abas e as extensoes do navegador de todo dia.
$edge = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($edge) {
  Criar 'Painel do Zelo' $edge '--app=http://127.0.0.1:5173' 'Painel do Zelo - precisa do Zelo no ar' 1
} else {
  Write-Output 'Edge nao encontrado: sem o atalho do painel. Abra http://127.0.0.1:5173 no navegador.'
}
