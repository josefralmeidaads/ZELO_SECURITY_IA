/**
 * Fase 2 — o cérebro, em texto.
 *
 * Segunda composition root: escolhe implementações concretas e injeta, igual a
 * `src/main.ts`. Existe porque a fase 2 entrega texto→texto com streaming, e a
 * prova disso é ver a resposta chegando palavra por palavra — não uma rota
 * HTTP que devolve tudo pronto. O microfone entra na fase 3.
 *
 * Uso:  pnpm --filter @zelo/api conversar
 */
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'

import { Conversar } from '../../application/use-cases/conversar.js'
import { RegistrarFatoPessoal } from '../../application/use-cases/gerenciar-memoria.js'
import { ProcessarEnunciado } from '../../application/use-cases/processar-enunciado.js'
import { Sessao } from '../../domain/entities/sessao.js'
import { SessaoExpirada } from '../../domain/errors/sessao-expirada.js'
import { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { ControladorTuya } from '../../infrastructure/casa/controlador-tuya.js'
import { abrirBanco } from '../../infrastructure/persistencia/banco.js'
import { RepositorioDeCompartilhamentosSqlite } from '../../infrastructure/persistencia/repositorio-de-compartilhamentos-sqlite.js'
import { RepositorioDeMemoriaSqlite } from '../../infrastructure/persistencia/repositorio-de-memoria-sqlite.js'
import { RepositorioDeRotinasSqlite } from '../../infrastructure/persistencia/repositorio-de-rotinas-sqlite.js'
import {
  carregarAmbiente,
  ConfiguracaoInsegura,
  type Ambiente,
} from '../../infrastructure/config/ambiente.js'
import { ConversadorOllama } from '../../infrastructure/llm/ollama/conversador-ollama.js'
import {
  OllamaIndisponivel,
  OllamaRecusou,
} from '../../infrastructure/llm/ollama/erros.js'
import { RelogioDoSistema } from '../../infrastructure/relogio-do-sistema.js'

const NEGRITO = '\x1b[1m'
const CINZA = '\x1b[90m'
const AMBAR = '\x1b[33m'
const VERMELHO = '\x1b[31m'
const FIM = '\x1b[0m'

/** D6: alvo para a primeira palavra da resposta do LLM. */
const ALVO_PRIMEIRA_PALAVRA_MS = 1500

const relogio = new RelogioDoSistema()

function banner(ambiente: Ambiente, modelo: string): void {
  stdout.write(
    [
      '',
      `${NEGRITO}ZELO_SECURITY_IA — fase 2 (cérebro)${FIM}`,
      `${CINZA}  modelo    ${FIM}${modelo}`,
      `${CINZA}  ollama    ${FIM}${ambiente.OLLAMA_URL}`,
      `${CINZA}  janela    ${FIM}${String(ambiente.SESSAO_JANELA)} turnos · expira com ${String(ambiente.SESSAO_INATIVIDADE_MIN)} min de silêncio`,
      `${CINZA}  nuvem     ${FIM}desligada`,
      '',
      `${CINZA}Escreva e dê enter. "sair" encerra.${FIM}`,
      '',
    ].join('\n'),
  )
}

function abrirSessao(ambiente: Ambiente): Sessao {
  return Sessao.iniciar(
    crypto.randomUUID(),
    {
      janela: ambiente.SESSAO_JANELA,
      inatividadeMs: ambiente.SESSAO_INATIVIDADE_MIN * 60_000,
    },
    relogio,
  )
}

async function principal(): Promise<void> {
  const ambiente = carregarAmbiente()
  const conversador = new ConversadorOllama({
    url: ambiente.OLLAMA_URL,
    modelo: ambiente.OLLAMA_MODELO,
  })
  const conversar = new Conversar(conversador)
  const banco = abrirBanco(ambiente.BANCO_CAMINHO)
  const novoId = (): string => crypto.randomUUID()
  const processar = new ProcessarEnunciado({
    resolvedor: new ResolvedorDeIntencao(ambiente.INTENCAO_LIMIAR_CONFIANCA),
    controlador: new ControladorTuya(ambiente.PONTE_CASA_URL),
    rotinas: new RepositorioDeRotinasSqlite(banco),
    // "Lembre que..." grava de verdade também pela CLI: um caminho que só
    // finge guardar seria pior para depurar que não ter o caminho.
    registrarFato: new RegistrarFatoPessoal({
      memoria: new RepositorioDeMemoriaSqlite(banco),
      compartilhamentos: new RepositorioDeCompartilhamentosSqlite(banco),
      relogio,
      novoId,
    }),
    relogio,
    novoId,
  })

  let sessao = abrirSessao(ambiente)
  banner(ambiente, conversador.identificador)

  // Antes do primeiro prompt: a carga do modelo custa dezenas de segundos e
  // não pode cair em cima da primeira pergunta.
  stdout.write(`${CINZA}Carregando o modelo na GPU...${FIM}`)
  const aquecimento = performance.now()
  await conversador.aquecer()
  stdout.write(
    `\r${CINZA}Modelo pronto em ${(performance.now() - aquecimento).toFixed(0)}ms.${FIM}\n\n`,
  )

  const console_ = createInterface({ input: stdin, output: stdout })

  // Iteração assíncrona, e não `question()` em laço: ela pausa a entrada
  // enquanto a resposta é transmitida (senão as linhas seguintes se perdem num
  // pipe) e termina sozinha no fim do stdin, em vez de estourar
  // ERR_USE_AFTER_CLOSE.
  stdout.write(`${NEGRITO}senhor> ${FIM}`)
  for await (const linha of console_) {
    const entrada = linha.trim()
    if (entrada === 'sair') break
    if (entrada === '') {
      stdout.write(`${NEGRITO}senhor> ${FIM}`)
      continue
    }

    if (sessao.expirou()) {
      sessao = abrirSessao(ambiente)
      stdout.write(`${CINZA}Sessão anterior expirou. Começando outra.${FIM}\n`)
    }

    const inicio = performance.now()
    let primeira: number | undefined
    let origem = 'llm'

    try {
      const enunciado = Enunciado.de(entrada)
      const desfecho = await processar.executar(sessao.id, enunciado)
      stdout.write(`${AMBAR}zelo> ${FIM}`)

      if (desfecho.tipo === 'responder') {
        // Comando de dispositivo: resolvido no domínio, sem passar pelo LLM.
        origem = desfecho.interacao.intencao?.tipo ?? 'dominio'
        primeira = performance.now() - inicio
        sessao.ouvir(enunciado)
        sessao.responder(desfecho.texto)
        stdout.write(desfecho.texto)
      } else {
        for await (const pedaco of conversar.executar(sessao, enunciado)) {
          primeira ??= performance.now() - inicio
          stdout.write(pedaco)
        }
      }
    } catch (erro) {
      if (erro instanceof SessaoExpirada) {
        sessao = abrirSessao(ambiente)
        stdout.write(`\n${CINZA}${erro.message}${FIM}\n\n`)
        stdout.write(`${NEGRITO}senhor> ${FIM}`)
        continue
      }
      if (erro instanceof OllamaRecusou) {
        stdout.write(`\n${VERMELHO}${erro.message}${FIM}\n\n`)
        stdout.write(`${NEGRITO}senhor> ${FIM}`)
        continue
      }
      throw erro
    }

    const total = performance.now() - inicio
    const cor =
      primeira !== undefined && primeira > ALVO_PRIMEIRA_PALAVRA_MS
        ? AMBAR
        : CINZA
    stdout.write(
      `\n${cor}  ${origem} · primeira palavra em ${(primeira ?? total).toFixed(0)}ms` +
        ` (alvo ${String(ALVO_PRIMEIRA_PALAVRA_MS)}ms) · resposta inteira em ${total.toFixed(0)}ms${FIM}\n\n`,
    )
    stdout.write(`${NEGRITO}senhor> ${FIM}`)
  }

  console_.close()
}

try {
  await principal()
} catch (erro) {
  if (
    erro instanceof ConfiguracaoInsegura ||
    erro instanceof OllamaIndisponivel
  ) {
    process.stderr.write(`\n${VERMELHO}${erro.message}${FIM}\n\n`)
    process.exit(78) // EX_CONFIG
  }
  throw erro
}
