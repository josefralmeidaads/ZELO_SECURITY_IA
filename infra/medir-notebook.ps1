<#
Mede o Zelo no notebook i5/Iris sem precisar do Claude aberto
(docs/performance/auditoria-notebook.md, "Plano", passo 0).

  isolado  Com o Zelo FECHADO. Mede cada etapa (bancada_etapas) e a ponte
           inteira com 1 e 2 cameras (bancada_cameras), a partir de clipes
           gravados. ~8 min. Feche antes o Claude, o VS Code e o Chrome.

  vigiar   Com o Zelo ABERTO pelo atalho e a camera aberta. A cada 10 s grava
           RAM livre, paginacao, CPU e o uso da placa Intel por programa; no
           fim copia as linhas de metricas da ponte do registro do pnpm dev.

Uso, no PowerShell, na pasta do projeto:

  powershell -ExecutionPolicy Bypass -File infra\medir-notebook.ps1 isolado
  powershell -ExecutionPolicy Bypass -File infra\medir-notebook.ps1 vigiar -Minutos 10 -Rotulo com-painel

Tudo vai para docs\performance\medicoes\<data>-<modo>[-rotulo]\.

Desde 2026-10-08 cada amostra traz tambem a CPU por programa (em % da maquina
inteira) e a memoria dos programas do Zelo, com os Pythons separados: ponte
(cameras), voz e casa (Tuya).
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('isolado', 'vigiar')][string]$Modo,
  [int]$Minutos = 10,
  [string]$Rotulo = ''
)

$ErrorActionPreference = 'Continue'
$raiz = Split-Path -Parent $PSScriptRoot
Set-Location $raiz
$nome = (Get-Date -Format 'yyyyMMdd-HHmm') + "-$Modo" + $(if ($Rotulo) { "-$Rotulo" } else { '' })
$saida = Join-Path $raiz "docs\performance\medicoes\$nome"
New-Item -ItemType Directory -Force $saida | Out-Null
$python = 'C:\Users\ilumi\AppData\Local\Programs\Python\Python312\python.exe'
if (-not (Test-Path $python)) { $python = 'py' }

function Foto-DaMaquina([string]$momento) {
  $os = Get-CimInstance Win32_OperatingSystem
  $pf = Get-CimInstance Win32_PageFileUsage | Measure-Object CurrentUsage -Sum
  $linhas = @(
    "== $momento $(Get-Date -Format 'HH:mm:ss')",
    ('RAM livre {0:N0} MB de {1:N0} MB | pagefile {2:N0} MB | commit {3:N0} MB' -f `
      ($os.FreePhysicalMemory / 1KB), ($os.TotalVisibleMemorySize / 1KB), $pf.Sum, `
      (($os.TotalVirtualMemorySize - $os.FreeVirtualMemory) / 1KB))
  )
  $linhas += Get-Process | Group-Object ProcessName | ForEach-Object {
    [pscustomobject]@{ n = $_.Name; mb = ($_.Group | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB }
  } | Sort-Object mb -Descending | Select-Object -First 10 | ForEach-Object { '  {0,-24} {1,6:N0} MB' -f $_.n, $_.mb }
  # Os Pythons do Zelo separados (ponte, voz, casa): no Get-Process sao todos
  # "python", e a camera fechada so aparece olhando a ponte sozinha.
  $porProcesso = Uso-PorProcesso
  if ($porProcesso[1]) { $linhas += "  zelo: $($porProcesso[1])" }
  if ($porProcesso[0]) { $linhas += "  cpu: $($porProcesso[0])" }
  # UTF-8 dito com todas as letras: o Tee-Object do PowerShell 5.1 grava UTF-16.
  $linhas | Add-Content (Join-Path $saida 'maquina.txt') -Encoding UTF8
  $linhas | Write-Host
}

function Uso-DaPlaca {
  # Contador em ingles: o caminho e o mesmo em qualquer idioma do Windows.
  $amostras = (Get-Counter '\GPU Engine(*)\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples
  $porPrograma = @{}
  foreach ($a in $amostras) {
    if ($a.CookedValue -le 0.1) { continue }
    if ($a.InstanceName -notmatch 'pid_(\d+).*engtype_(.+)$') { continue }
    $programa = (Get-Process -Id $Matches[1] -ErrorAction SilentlyContinue).ProcessName
    $chave = "$programa/$($Matches[2])"
    $porPrograma[$chave] = [math]::Round(($porPrograma[$chave] + $a.CookedValue), 1)
  }
  ($porPrograma.GetEnumerator() | Sort-Object Value -Descending | ForEach-Object { "$($_.Key)=$($_.Value)%" }) -join ' '
}

$nucleos = [Environment]::ProcessorCount

function Rotulo-DoPython([int]$id) {
  # Os Pythons do Zelo pelo que rodam: a ponte das cameras, a voz, a casa.
  $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue).CommandLine
  if ($cmd -match 'integrations\.camera\.ponte') { return 'ponte' }
  if ($cmd -match 'voice\.principal') { return 'voz' }
  if ($cmd -match 'integrations\.tuya\.ponte') { return 'casa' }
  if ($cmd -match 'ponte_xtts') { return 'vozp' }
  return 'python'
}

function Uso-PorProcesso {
  # CPU em % da maquina inteira e memoria privada, por programa (2026-10-08).
  # Sem isto nao da para saber quem enche o processador. Pelo CIM, e nao pelo
  # Get-Counter: o nome da classe nao muda com o idioma do Windows.
  try {
    $lista = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction Stop |
      Where-Object { $_.Name -ne '_Total' -and $_.Name -ne 'Idle' }
    $cpuDe = @{}
    $memDe = @{}
    foreach ($p in $lista) {
      $nome = $p.Name -replace '#\d+$', ''
      if ($nome -eq 'python' -or $nome -eq 'pythonw') { $nome = Rotulo-DoPython ([int]$p.IDProcess) }
      $cpuDe[$nome] = $cpuDe[$nome] + ([double]$p.PercentProcessorTime / $nucleos)
      $memDe[$nome] = $memDe[$nome] + ([double]$p.WorkingSetPrivate / 1MB)
    }
    $topo = $cpuDe.GetEnumerator() | Where-Object { $_.Value -ge 1 } |
      Sort-Object Value -Descending | Select-Object -First 8 |
      ForEach-Object { '{0}={1:0}%' -f $_.Key, $_.Value }
    $zelo = @('ponte', 'voz', 'casa', 'node', 'chrome', 'msedge') |
      Where-Object { $memDe.ContainsKey($_) } |
      ForEach-Object { '{0}={1:0}MB' -f $_, $memDe[$_] }
    return @(($topo -join ' '), ($zelo -join ' '))
  } catch {
    return @('', '')
  }
}

if ($Modo -eq 'isolado') {
  if (Get-NetTCPConnection -LocalPort 3333 -State Listen -ErrorAction SilentlyContinue) {
    Write-Host 'O Zelo esta aberto (porta 3333). Feche a janela do Zelo e rode de novo.' -ForegroundColor Yellow
    exit 1
  }
  Foto-DaMaquina 'antes'
  Write-Host '1/3 etapas (YOLO GPU/CPU, rosto, ancora)...' -ForegroundColor Cyan
  & $python -m integrations.camera.bancada_etapas --aparelhos GPU CPU --formas 640 960 --quadros 60 `
    --saida (Join-Path $saida 'etapas.json') 2>&1 | Tee-Object -FilePath (Join-Path $saida 'etapas.log')
  Foto-DaMaquina 'depois das etapas'
  foreach ($n in 1, 2) {
    Write-Host "$(1 + $n)/3 ponte inteira com $n camera(s), 45 s..." -ForegroundColor Cyan
    & $python -m integrations.camera.bancada_cameras medir --cameras $n --segundos 45 `
      --saida (Join-Path $saida "cameras-$n.json") 2>&1 | Tee-Object -FilePath (Join-Path $saida "cameras-$n.log")
    Foto-DaMaquina "depois de $n camera(s)"
  }
} else {
  if (-not (Get-NetTCPConnection -LocalPort 3333 -State Listen -ErrorAction SilentlyContinue)) {
    Write-Host 'O Zelo nao esta aberto. Abra pelo atalho, abra a camera e rode de novo.' -ForegroundColor Yellow
    exit 1
  }
  $registro = Join-Path $raiz 'apps\api\dados\ultimo-pnpm-dev.log'
  $linhasAntes = if (Test-Path $registro) { (Get-Content $registro -Encoding UTF8).Count } else { 0 }
  Foto-DaMaquina 'inicio'
  $csv = Join-Path $saida 'amostras.csv'
  'hora;ram_livre_mb;pagefile_mb;cpu_pct;paginas_s;cpu_mhz;limite_pct;placa;cpu_por_processo;memoria_do_zelo' | Set-Content $csv -Encoding UTF8
  $fim = (Get-Date).AddMinutes($Minutos)
  Write-Host "Gravando por $Minutos min (Ctrl+C para parar antes)..." -ForegroundColor Cyan
  while ((Get-Date) -lt $fim) {
    $os = Get-CimInstance Win32_OperatingSystem
    $pf = (Get-CimInstance Win32_PageFileUsage | Measure-Object CurrentUsage -Sum).Sum
    $cpu = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime
    $pag = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory).PagesPersec
    # Frequência real e o teto que o firmware impõe (energia, calor): o
    # i5-1235U divide 15 W entre os núcleos e a Iris.
    $pi = Get-CimInstance Win32_PerfFormattedData_Counters_ProcessorInformation -Filter "Name='_Total'"
    $mhz = [math]::Round($pi.ProcessorFrequency * $pi.PercentProcessorPerformance / 100)
    $porProcesso = Uso-PorProcesso
    $linha = '{0};{1:N0};{2};{3};{4};{5};{6};{7};{8};{9}' -f (Get-Date -Format 'HH:mm:ss'), ($os.FreePhysicalMemory / 1KB), $pf, $cpu, $pag, $mhz, $pi.PercentPerformanceLimit, (Uso-DaPlaca), $porProcesso[0], $porProcesso[1]
    Add-Content $csv $linha -Encoding UTF8
    Write-Host $linha
    Start-Sleep -Seconds 8
  }
  Foto-DaMaquina 'fim'
  if (Test-Path $registro) {
    # O registro é UTF-8; lido sem dizer, o 5.1 troca "métricas" por "mÃ©tricas".
    $trecho = Get-Content $registro -Encoding UTF8 | Select-Object -Skip $linhasAntes
    $trecho | Set-Content (Join-Path $saida 'pnpm-dev-trecho.log') -Encoding UTF8
    $trecho | Select-String 'det/s' |
      ForEach-Object { $_.Line } | Set-Content (Join-Path $saida 'metricas-da-ponte.log') -Encoding UTF8
  }
}
Write-Host "Pronto: $saida" -ForegroundColor Green
