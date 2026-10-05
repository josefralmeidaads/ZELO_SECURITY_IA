/**
 * Composition root. É o único lugar onde implementações concretas são
 * escolhidas e injetadas — apps/api/CLAUDE.md, "Inegociáveis".
 */
import { appendFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { AutorizarCompartilhamento } from './application/use-cases/autorizar-compartilhamento.js'
import { Conversar } from './application/use-cases/conversar.js'
import {
  EsquecerFatoPessoal,
  RegistrarFatoPessoal,
} from './application/use-cases/gerenciar-memoria.js'
import { PrepararContexto } from './application/use-cases/preparar-contexto.js'
import { ProcessarEnunciado } from './application/use-cases/processar-enunciado.js'
import { RegistrarInteracao } from './application/use-cases/registrar-interacao.js'
import type { ApresentadorDeAutorizacao } from './domain/ports/apresentador-de-autorizacao.js'
import { Rotina } from './domain/entities/rotina.js'
import { ResolvedorDeIntencao } from './domain/services/resolvedor-de-intencao.js'
import { SeletorDeModelo } from './domain/services/seletor-de-modelo.js'
import { AutorizacaoNegadaPorOmissao } from './infrastructure/autorizacao/negada-por-omissao.js'
import { AutorizacaoPeloPainel } from './infrastructure/autorizacao/pelo-painel.js'
import { ResumidorSha256 } from './infrastructure/autorizacao/resumidor-sha256.js'
import { CamerasAoVivo } from './infrastructure/camera/cameras-ao-vivo.js'
import { ControladorTuya } from './infrastructure/casa/controlador-tuya.js'
import {
  carregarAmbiente,
  ConfiguracaoInsegura,
} from './infrastructure/config/ambiente.js'
import { PerfilDaMaquina } from './application/use-cases/perfil-da-maquina.js'
import { ConversadorDesligado } from './infrastructure/llm/desligado/conversador-desligado.js'
import { ConversadorOllama } from './infrastructure/llm/ollama/conversador-ollama.js'
import { LeitorDeHardwareWindows } from './infrastructure/maquina/leitor-de-hardware-windows.js'
import { OllamaInstalado } from './infrastructure/maquina/ollama-instalado.js'
import { PerfilEmArquivo } from './infrastructure/maquina/perfil-em-arquivo.js'
import { reiniciarOZelo } from './infrastructure/maquina/reiniciador-do-zelo.js'
import { InterpretadorOllama } from './infrastructure/llm/ollama/interpretador-ollama.js'
import { HubDeEventos } from './infrastructure/painel/hub-de-eventos.js'
import { abrirBanco } from './infrastructure/persistencia/banco.js'
import { RepositorioDeCompartilhamentosSqlite } from './infrastructure/persistencia/repositorio-de-compartilhamentos-sqlite.js'
import { RepositorioDeInteracoesSqlite } from './infrastructure/persistencia/repositorio-de-interacoes-sqlite.js'
import { RepositorioDeMemoriaSqlite } from './infrastructure/persistencia/repositorio-de-memoria-sqlite.js'
import { RepositorioDePreferenciasSqlite } from './infrastructure/persistencia/repositorio-de-preferencias-sqlite.js'
import { RepositorioDeRotinasSqlite } from './infrastructure/persistencia/repositorio-de-rotinas-sqlite.js'
import { RelogioDoSistema } from './infrastructure/relogio-do-sistema.js'
import { RepositorioDeSessoesEmMemoria } from './infrastructure/sessoes/repositorio-em-memoria.js'
import { criarServidor } from './interface/http/servidor.js'
import { ControladorDoComputadorPermitido } from './infrastructure/computador/controlador-do-computador-permitido.js'
import { NavegadorDoSistema } from './infrastructure/computador/navegador-do-sistema.js'
import { LocalizadorNoYoutube } from './infrastructure/computador/localizador-no-youtube.js'
import { LocalizadorNoMenuIniciar } from './infrastructure/computador/localizador-no-menu-iniciar.js'
import { RepositorioDeAplicativosSqlite } from './infrastructure/persistencia/repositorio-de-aplicativos-sqlite.js'
import { AvisoDeEscuta } from './infrastructure/painel/aviso-de-escuta.js'

/**
 * Rotinas que a casa já nasce sabendo.
 *
 * Semeadas **uma vez na vida do banco**, registrado por marca. Apagar uma
 * pelo painel a remove de verdade: a primeira versão disto semeava "quando a
 * tabela está vazia", e apagar todas as rotinas fazia a semente ressuscitar no
 * boot seguinte — o oposto do que "esquecer" promete.
 */
const ROTINAS_DE_PARTIDA: readonly Rotina[] = [
  Rotina.de({
    id: 'acorda-crianca',
    nome: 'acorda criança',
    frases: ['acorda criança', 'acorda crianca'],
    resposta: 'Vamos ao trabalho, senhor.',
  }),
]

async function principal(): Promise<void> {
  const ambiente = carregarAmbiente()
  const relogio = new RelogioDoSistema()
  const novoId = (): string => crypto.randomUUID()

  const banco = abrirBanco(ambiente.BANCO_CAMINHO)
  const memoria = new RepositorioDeMemoriaSqlite(banco)
  const compartilhamentos = new RepositorioDeCompartilhamentosSqlite(banco)
  const interacoes = new RepositorioDeInteracoesSqlite(banco)

  // Perfis `baixo` e `medio` (docs/teste-performance.md): sem Ollama. A
  // conversa vira frase pronta e o interpretador de D31 sai; comando por regra
  // segue igual. Quem decide é o `infra/dev.mjs`, pelo perfil escolhido.
  const conversaLigada = ambiente.ZELO_CONVERSA === 'ligada'
  const conversador = conversaLigada
    ? new ConversadorOllama({
        url: ambiente.OLLAMA_URL,
        modelo: ambiente.OLLAMA_MODELO,
        relogio,
      })
    : new ConversadorDesligado(ambiente.ZELO_PERFIL)

  const sessoes = new RepositorioDeSessoesEmMemoria(
    {
      janela: ambiente.SESSAO_JANELA,
      inatividadeMs: ambiente.SESSAO_INATIVIDADE_MIN * 60_000,
    },
    relogio,
  )

  // Fase 7: a casa é real. D21 — a ponte Python em integrations/tuya fala o
  // protocolo 3.5, que o TuyAPI do Node não alcança. Foram estas duas linhas;
  // o resto do sistema não soube da troca.
  const controlador = new ControladorTuya(ambiente.PONTE_CASA_URL)

  // As rotinas vivem no banco desde que o painel passou a criá-las: elas são
  // conteúdo do usuário, como os fatos pessoais, e não configuração da casa.
  const preferencias = new RepositorioDePreferenciasSqlite(banco)
  const rotinas = new RepositorioDeRotinasSqlite(banco)
  const semeadas = rotinas.semear(ROTINAS_DE_PARTIDA, relogio.agora())
  const hub = new HubDeEventos()

  /*
   * A lista de permissão nasce do `.env` e **cresce com o que foi ensinado**.
   *
   * Nesta ordem: o `.env` é semente, e o aprendido vem depois para poder
   * corrigi-lo. Quem ensinou um caminho melhor por voz não deve ver o valor
   * antigo do arquivo voltar no boot seguinte.
   */
  const computador = new ControladorDoComputadorPermitido(
    ambiente.PROGRAMAS_PERMITIDOS,
    ambiente.DESLIGAR_PERMITIDO,
  )
  const aplicativos = new RepositorioDeAplicativosSqlite(banco)
  for (const aprendido of await aplicativos.listar()) {
    computador.aprender(
      aprendido.nome,
      aprendido.executavel,
      aprendido.apelidos ?? [],
    )
  }

  /**
   * D1: o padrão é o apresentador que **nega**. Trocar exige um ato
   * deliberado fora da aplicação, e o teste em `main.test.ts` reprova
   * qualquer mudança que faça o default resolver para outra coisa.
   */
  const autorizacaoPeloPainel =
    ambiente.AUTORIZACAO_APRESENTADOR === 'painel'
      ? new AutorizacaoPeloPainel(hub)
      : undefined
  const apresentador: ApresentadorDeAutorizacao =
    autorizacaoPeloPainel ?? new AutorizacaoNegadaPorOmissao()

  const dependenciasDeMemoria = {
    memoria,
    compartilhamentos,
    relogio,
    novoId,
  }

  // Um só: o painel e a voz gravam fato pelo mesmo caminho, e duas instâncias
  // seriam duas cópias da mesma regra esperando divergir.
  const registrarFato = new RegistrarFatoPessoal(dependenciasDeMemoria)

  // Nasce antes do servidor porque o caso de uso precisa dele no construtor;
  // as rotas se inscrevem depois, quando existem.
  const avisoDeEscuta = new AvisoDeEscuta()

  // Todas as câmeras salvas, uma conexão com a ponte para cada. A voz move a
  // principal; o painel e a vigilância falam com qualquer uma.
  const camera = new CamerasAoVivo(ambiente.PONTE_CAMERA_URL)

  const servidor = await criarServidor(ambiente, {
    conversar: new Conversar(conversador),
    processar: new ProcessarEnunciado({
      resolvedor: new ResolvedorDeIntencao(ambiente.INTENCAO_LIMIAR_CONFIANCA),
      controlador,
      rotinas,
      registrarFato,
      computador,
      camera,
      cameras: camera,
      reparo: camera,
      // D31, passo 1. Sem lista de permissão própria: os serviços são fechados
      // no código, e abrir uma busca no YouTube não executa nada na máquina.
      navegador: new NavegadorDoSistema(),
      // Sem chave de API: se o YouTube mudar o HTML, o agente volta a abrir a
      // busca e diz que não escolheu. Degrada, não quebra.
      localizador: new LocalizadorNoYoutube(),
      localizadorDePrograma: new LocalizadorNoMenuIniciar(),
      aplicativos,
      // D31, passo 3. Roda só quando as regras não reconhecem nada e a frase
      // tem verbo de ação — conversa comum não paga esta chamada.
      ...(conversaLigada && {
        interpretador: new InterpretadorOllama({
          url: ambiente.OLLAMA_URL,
          modelo: ambiente.OLLAMA_MODELO,
        }),
      }),
      exigirConfirmacaoParaDesligar: ambiente.DESLIGAR_CONFIRMACAO,
      segundosAteDesligar: ambiente.DESLIGAR_SEGUNDOS,
      escuta: avisoDeEscuta,
      relogio,
      novoId,
    }),
    prepararContexto: new PrepararContexto({
      memoria,
      seletor: new SeletorDeModelo(ambiente.LLM_NUVEM_HABILITADO),
      autorizar: new AutorizarCompartilhamento({
        apresentador,
        compartilhamentos,
        resumidor: new ResumidorSha256(),
        relogio,
        novoId,
      }),
    }),
    registrar: new RegistrarInteracao(interacoes, hub),
    sessoes,
    interacoes,
    historico: interacoes,
    hub,
    modeloLocal: conversador.identificador,
    apresentadorDeAutorizacao: apresentador.identificador,
    memoria,
    registrarFato,
    esquecerFato: new EsquecerFatoPessoal(dependenciasDeMemoria),
    compartilhamentos,
    rotinas,
    preferencias,
    novoId,
    autorizacaoPeloPainel,
    avisoDeEscuta,
    camera,
    // Ao lado do banco: o `infra/dev.mjs` lê o mesmo arquivo para subir as
    // peças do perfil, antes de a API existir.
    perfilDaMaquina: new PerfilDaMaquina({
      leitor: new LeitorDeHardwareWindows(),
      repositorio: new PerfilEmArquivo(
        join(
          dirname(resolve(ambiente.BANCO_CAMINHO)),
          'perfil-da-maquina.json',
        ),
      ),
      relogio,
    }),
    reiniciarOZelo,
    verificadorDeConversa: new OllamaInstalado(ambiente.OLLAMA_URL),
  })

  // Uma lib de terceiro (whatsapp-web.js, puppeteer) rejeitando uma promessa
  // que ninguém aguarda derrubava a API inteira — e com ela a voz, a casa e o
  // painel. Visto em 2026-09-30, no envio de foto pelo WhatsApp. Registra em
  // `dados/erros.log` (o terminal do `pnpm dev` rola e o motivo se perde) e
  // segue.
  const registroDeErros = join(
    dirname(resolve(ambiente.BANCO_CAMINHO)),
    'erros.log',
  )
  process.on('unhandledRejection', (erro: unknown) => {
    servidor.log.error({ erro }, 'promessa rejeitada sem tratamento')
    appendFileSync(
      registroDeErros,
      `${new Date().toISOString()} unhandledRejection ${erro instanceof Error ? (erro.stack ?? erro.message) : String(erro)}\n`,
    )
  })

  await servidor.listen({ host: ambiente.API_HOST, port: ambiente.API_PORT })

  servidor.log.info(
    ambiente.exposto
      ? `API exposta na rede em ${ambiente.API_HOST} — token exigido de tudo que vem de fora desta máquina.`
      : `API ouvindo só nesta máquina (${ambiente.API_HOST}).`,
  )
  servidor.log.info(
    `Autorização: ${apresentador.identificador} · nuvem ${ambiente.LLM_NUVEM_HABILITADO ? 'ligada' : 'desligada'}.`,
  )
  if (semeadas > 0) {
    servidor.log.info(`${String(semeadas)} rotinas de partida criadas.`)
  }

  // D4: retenção. Roda no boot em vez de num job periódico — a máquina é
  // desligada todo dia, e um cron que só dispara depois de 24h no ar nunca
  // rodaria aqui.
  const vencidas = interacoes.descartarVencidas(relogio.agora())
  const payloads = await compartilhamentos.descartarConteudoVencido(
    relogio.agora(),
  )
  if (vencidas > 0 || payloads > 0) {
    servidor.log.info(
      `Retenção: ${String(vencidas)} interações removidas, ${String(payloads)} payloads expirados.`,
    )
  }

  // Antes de a primeira pergunta chegar: a carga do modelo custa dezenas de
  // segundos e não pode cair em cima do usuário. Falhar aqui não derruba a
  // API — o erro reaparece, com a mesma mensagem, na primeira conversa.
  if (!(conversador instanceof ConversadorOllama)) {
    servidor.log.info(
      `Conversa desligada (perfil ${ambiente.ZELO_PERFIL ?? '—'}): sem Ollama.`,
    )
    return
  }
  const aquecimento = performance.now()
  try {
    await conversador.aquecer()
    servidor.log.info(
      `Modelo ${conversador.identificador} residente em ${(performance.now() - aquecimento).toFixed(0)}ms.`,
    )
  } catch (erro) {
    servidor.log.warn({ erro }, 'Não consegui aquecer o modelo local.')
  }
}

try {
  await principal()
} catch (erro) {
  if (erro instanceof ConfiguracaoInsegura) {
    process.stderr.write(`\n${erro.message}\n\n`)
    process.exit(78) // EX_CONFIG
  }
  throw erro
}
