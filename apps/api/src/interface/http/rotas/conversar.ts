import { Readable } from 'node:stream'

import type { FastifyInstance } from 'fastify'

import { PedidoDeConversaSchema, type EventoDeConversa } from '@zelo/contracts'

import type { Conversar } from '../../../application/use-cases/conversar.js'
import type { PrepararContexto } from '../../../application/use-cases/preparar-contexto.js'
import type { ProcessarEnunciado } from '../../../application/use-cases/processar-enunciado.js'
import type { RegistrarInteracao } from '../../../application/use-cases/registrar-interacao.js'
import type { Interacao } from '../../../domain/entities/interacao.js'
import type { RepositorioDeRotinas } from '../../../domain/ports/repositorio-de-rotinas.js'
import type { RepositorioDeSessoes } from '../../../domain/ports/repositorio-de-sessoes.js'
import type { HubDeEventos } from '../../../infrastructure/painel/hub-de-eventos.js'
import type { NomeDeEtapa } from '../../../domain/value-objects/etapa-da-interacao.js'
import { Enunciado } from '../../../domain/value-objects/enunciado.js'
import { rotinaParaDTO } from './painel.js'

export interface DependenciasDeConversa {
  readonly conversar: Conversar
  readonly processar: ProcessarEnunciado
  readonly prepararContexto: PrepararContexto
  readonly registrar: RegistrarInteracao
  readonly sessoes: RepositorioDeSessoes
  readonly hub: HubDeEventos
  /**
   * Só para transmitir a lista depois de uma rotina ensinada por voz.
   *
   * O caso de uso não pode fazer isso: ele vive na camada de aplicação e não
   * conhece o hub. Quem sabe que alguém está olhando o painel é esta camada,
   * exatamente como já acontece com "abra o histórico".
   */
  readonly rotinas: RepositorioDeRotinas
}

const ETAPAS: readonly NomeDeEtapa[] = [
  'captura',
  'transcricao',
  'resolucao',
  'roteamento',
  'execucao',
  'sintese',
]

function linha(evento: EventoDeConversa): string {
  return `${JSON.stringify(evento)}\n`
}

function etapasMs(interacao: Interacao): Record<string, number> {
  const medidas: Record<string, number> = {}
  for (const nome of ETAPAS) {
    const duracao = interacao.duracaoDaEtapa(nome)
    if (duracao !== undefined) medidas[nome] = duracao
  }
  return medidas
}

/**
 * `POST /conversar` — resposta em NDJSON, um evento por linha.
 *
 * O pipeline de voz consome isto e vai sintetizando frase a frase enquanto o
 * LLM ainda escreve. Devolver a resposta pronta seria mais simples e estouraria
 * o orçamento de D6 sozinho: 300ms para a primeira amostra de áudio não cabem
 * depois de esperar o último token.
 *
 * Desde a fase 4, o enunciado passa antes pelo `ProcessarEnunciado`: comando de
 * dispositivo é resolvido e executado aqui, e **não chega ao LLM**.
 */
export function registrarRotaDeConversa(
  servidor: FastifyInstance,
  {
    conversar,
    processar,
    prepararContexto,
    registrar,
    sessoes,
    hub,
    rotinas,
  }: DependenciasDeConversa,
): void {
  servidor.post('/conversar', (requisicao, resposta) => {
    // Validação antes de qualquer cabeçalho: enquanto o stream não começou,
    // um 400 ainda é possível.
    const pedido = PedidoDeConversaSchema.parse(requisicao.body)
    const enunciado = Enunciado.de(pedido.texto, pedido.confianca)
    const sessao = sessoes.obterOuAbrir(pedido.sessaoId)

    void resposta.header('content-type', 'application/x-ndjson; charset=utf-8')
    // Sem buffer intermediário: cada linha tem que sair na hora em que nasce.
    void resposta.header('cache-control', 'no-store')

    return Readable.from(fluxo())

    async function* fluxo(): AsyncIterable<string> {
      const inicio = performance.now()
      let primeira: number | undefined
      const pedacos: string[] = []

      try {
        const desfecho = await processar.executar(sessao.id, enunciado)

        // "Abra o histórico" já foi resolvido pelo domínio; o painel obedece
        // por aqui. Antes de o texto sair, para a camada estar subindo
        // enquanto ele fala "abrindo o histórico" — e não depois.
        const intencao = desfecho.interacao.intencao
        if (intencao?.tipo === 'abrir_painel') {
          hub.transmitir({
            tipo: intencao.fechar === true ? 'fechar' : 'abrir',
            painel: intencao.painel,
          })
        }
        if (intencao?.tipo === 'interface') {
          hub.transmitir({ tipo: 'interface', mostrar: intencao.mostrar })
        }
        // Rotina ensinada falando aparece no painel sem recarregar, como a
        // criada por lá. Só quando deu certo: o ensino recusado não muda lista
        // nenhuma, e transmiti-la faria a tela piscar por nada.
        if (
          intencao?.tipo === 'ensinar_rotina' &&
          desfecho.interacao.resultado === 'sucesso'
        ) {
          hub.transmitir({
            tipo: 'rotinas',
            rotinas: (await rotinas.listar()).map(rotinaParaDTO),
          })
        }

        if (desfecho.tipo === 'responder') {
          // Resposta determinística: sai inteira, num pedaço só. O corte em
          // frases do lado da voz continua funcionando igual.
          primeira = performance.now() - inicio
          pedacos.push(desfecho.texto)
          sessao.ouvir(enunciado)
          sessao.responder(desfecho.texto)
          yield linha({ tipo: 'pedaco', texto: desfecho.texto })
        } else {
          // Memória, roteamento e — se for para a nuvem — autorização, antes
          // de qualquer token sair do modelo.
          const contexto = await prepararContexto.executar(
            desfecho.interacao,
            enunciado,
            desfecho.interacao.intencao ?? { tipo: 'conversa' },
          )

          desfecho.interacao.iniciarEtapa('roteamento')
          for await (const pedaco of conversar.executar(sessao, enunciado, {
            fatos: contexto.fatos.map((fato) => fato.texto),
          })) {
            if (primeira === undefined) {
              primeira = performance.now() - inicio
              // Fecha no primeiro token: o alvo de D6 é a primeira palavra,
              // não a resposta inteira.
              desfecho.interacao.encerrarEtapa('roteamento')
            }
            pedacos.push(pedaco)
            yield linha({ tipo: 'pedaco', texto: pedaco })
          }
          desfecho.interacao.registrarResposta(pedacos.join(''))
          desfecho.interacao.concluir('sucesso')
        }

        // Guardar antes de publicar: um painel que recarregue ao receber o
        // evento precisa encontrar a interação já no histórico.
        registrar.executar(desfecho.interacao)

        const total = performance.now() - inicio
        yield linha({
          tipo: 'fim',
          sessaoId: sessao.id,
          interacaoId: desfecho.interacao.id,
          resposta: pedacos.join(''),
          primeiraPalavraMs: Math.round(primeira ?? total),
          totalMs: Math.round(total),
          intencao: desfecho.interacao.intencao?.tipo ?? 'desconhecida',
          etapasMs: etapasMs(desfecho.interacao),
        })
      } catch (erro) {
        // O cabeçalho já foi enviado — o status HTTP não serve mais para nada.
        servidor.log.error({ erro }, 'conversa interrompida')
        yield linha({
          tipo: 'erro',
          codigo:
            erro instanceof Error && 'codigo' in erro
              ? String(erro.codigo)
              : 'desconhecido',
          mensagem: erro instanceof Error ? erro.message : String(erro),
        })
      }
    }
  })
}
