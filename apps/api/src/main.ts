/**
 * Composition root. É o único lugar onde implementações concretas são
 * escolhidas e injetadas — apps/api/CLAUDE.md, "Inegociáveis".
 */
import { Conversar } from './application/use-cases/conversar.js'
import { ProcessarEnunciado } from './application/use-cases/processar-enunciado.js'
import { RegistrarInteracao } from './application/use-cases/registrar-interacao.js'
import { ResolvedorDeIntencao } from './domain/services/resolvedor-de-intencao.js'
import { ControladorFalso } from './infrastructure/casa/controlador-falso.js'
import {
  carregarAmbiente,
  ConfiguracaoInsegura,
} from './infrastructure/config/ambiente.js'
import { RepositorioDeInteracoesEmMemoria } from './infrastructure/interacoes/repositorio-em-memoria.js'
import { ConversadorOllama } from './infrastructure/llm/ollama/conversador-ollama.js'
import { HubDeEventos } from './infrastructure/painel/hub-de-eventos.js'
import { RelogioDoSistema } from './infrastructure/relogio-do-sistema.js'
import { RepositorioDeSessoesEmMemoria } from './infrastructure/sessoes/repositorio-em-memoria.js'
import { criarServidor } from './interface/http/servidor.js'

async function principal(): Promise<void> {
  const ambiente = carregarAmbiente()
  const relogio = new RelogioDoSistema()

  const conversador = new ConversadorOllama({
    url: ambiente.OLLAMA_URL,
    modelo: ambiente.OLLAMA_MODELO,
  })

  const sessoes = new RepositorioDeSessoesEmMemoria(
    {
      janela: ambiente.SESSAO_JANELA,
      inatividadeMs: ambiente.SESSAO_INATIVIDADE_MIN * 60_000,
    },
    relogio,
  )

  // Fase 4: a casa ainda é de mentira. A fase 7 troca só esta linha por
  // Home Assistant + LocalTuya — é o que a port existe para permitir.
  const controlador = new ControladorFalso()

  const interacoes = new RepositorioDeInteracoesEmMemoria()
  const hub = new HubDeEventos()

  const servidor = await criarServidor(ambiente, {
    conversar: new Conversar(conversador),
    processar: new ProcessarEnunciado({
      resolvedor: new ResolvedorDeIntencao(ambiente.INTENCAO_LIMIAR_CONFIANCA),
      controlador,
      relogio,
      novoId: () => crypto.randomUUID(),
    }),
    registrar: new RegistrarInteracao(interacoes, hub),
    sessoes,
    interacoes,
    hub,
    modeloLocal: conversador.identificador,
  })

  await servidor.listen({ host: ambiente.API_HOST, port: ambiente.API_PORT })

  servidor.log.info(
    ambiente.exposto
      ? `API exposta na rede em ${ambiente.API_HOST} — token exigido em toda requisição.`
      : `API ouvindo só nesta máquina (${ambiente.API_HOST}).`,
  )

  // Antes de a primeira pergunta chegar: a carga do modelo custa dezenas de
  // segundos e não pode cair em cima do usuário. Falhar aqui não derruba a
  // API — o erro reaparece, com a mesma mensagem, na primeira conversa.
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
