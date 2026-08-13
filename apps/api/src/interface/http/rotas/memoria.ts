import type { FastifyInstance } from 'fastify'

import {
  NovaRotinaSchema,
  NovoFatoSchema,
  VeredictoSchema,
  type Compartilhamento as CompartilhamentoDTO,
  type FatoPessoal as FatoPessoalDTO,
  type Rotina as RotinaDTO,
} from '@iron/contracts'

import type {
  EsquecerFatoPessoal,
  RegistrarFatoPessoal,
} from '../../../application/use-cases/gerenciar-memoria.js'
import type { FatoPessoal } from '../../../domain/entities/fato-pessoal.js'
import { Rotina } from '../../../domain/entities/rotina.js'
import type { RepositorioDeCompartilhamentos } from '../../../domain/ports/repositorio-de-compartilhamentos.js'
import type { RepositorioDeMemoria } from '../../../domain/ports/repositorio-de-memoria.js'
import type { RepositorioDeRotinas } from '../../../domain/ports/repositorio-de-rotinas.js'
import type { AutorizacaoPeloPainel } from '../../../infrastructure/autorizacao/pelo-painel.js'
import { rotinaParaDTO } from './painel.js'

export interface DependenciasDeMemoria {
  readonly memoria: RepositorioDeMemoria
  readonly registrarFato: RegistrarFatoPessoal
  readonly esquecerFato: EsquecerFatoPessoal
  readonly compartilhamentos: RepositorioDeCompartilhamentos
  readonly rotinas: RepositorioDeRotinas
  readonly novoId: () => string
  /** Só existe quando o apresentador escolhido é o do painel (D1). */
  readonly autorizacaoPeloPainel: AutorizacaoPeloPainel | undefined
}

function paraDTO(fato: FatoPessoal): FatoPessoalDTO {
  return {
    id: fato.id,
    texto: fato.texto,
    origem: fato.origem,
    sensibilidade: fato.sensibilidade,
    registradoEm: fato.registradoEm.toISOString(),
  }
}

export function registrarRotasDeMemoria(
  servidor: FastifyInstance,
  deps: DependenciasDeMemoria,
): void {
  servidor.get('/memoria', async (requisicao): Promise<FatoPessoalDTO[]> => {
    const { busca } = requisicao.query as { busca?: string }
    const memoria = await deps.memoria.carregar()
    return memoria.procurar(busca ?? '').map(paraDTO)
  })

  servidor.post('/memoria', async (requisicao, resposta) => {
    const novo = NovoFatoSchema.parse(requisicao.body)
    const { fato } = await deps.registrarFato.executar(novo)
    return resposta.status(201).send(paraDTO(fato))
  })

  /**
   * Esquecer de verdade — invariante 3 e a cascata de D4.
   *
   * Devolve quantos payloads de compartilhamento perderam o conteúdo junto:
   * a tela mostra isso, porque "esqueci" precisa dizer o que realmente sumiu.
   */
  servidor.delete('/memoria/:id', async (requisicao, resposta) => {
    const { id } = requisicao.params as { id: string }
    const resultado = await deps.esquecerFato.executar(id)

    if (!resultado.removido) {
      return resposta.status(404).send({
        codigo: 'fato_desconhecido',
        mensagem: 'Não há fato com esse id.',
      })
    }
    return resposta.send(resultado)
  })

  /** D4: o histórico de saída de dado pessoal, sem o conteúdo por padrão. */
  servidor.get(
    '/compartilhamentos',
    async (): Promise<CompartilhamentoDTO[]> => {
      const registros = await deps.compartilhamentos.listar(100)
      return registros.map((registro) => ({
        id: registro.id,
        interacaoId: registro.interacaoId,
        destino: registro.destino,
        veredito: registro.veredito,
        em: registro.em.toISOString(),
        nomesDosFatos: [...registro.nomesDosFatos],
        hashDoPayload: registro.hashDoPayload,
        // O conteúdo não sai na listagem nem quando existe: a tela mostra que
        // ele existe e até quando, não o texto.
        temConteudo: registro.payload !== undefined,
        ...(registro.expiraEm === undefined
          ? {}
          : { expiraEm: registro.expiraEm.toISOString() }),
      }))
    },
  )

  // --- Rotinas: as frases que o usuário ensina ---

  servidor.get('/rotinas', async (): Promise<RotinaDTO[]> => {
    const rotinas = await deps.rotinas.listar()
    // `rotinaParaDTO` e não uma conversão daqui: o comentário dela avisava que
    // duas conversões manuais divergiriam no dia em que a `Rotina` ganhasse um
    // campo, e foi o que aconteceu quando ela ganhou `capacidades` — esta rota
    // continuou devolvendo rotinas sem elas.
    return rotinas.map(rotinaParaDTO)
  })

  servidor.post('/rotinas', async (requisicao, resposta) => {
    const nova = NovaRotinaSchema.parse(requisicao.body)
    const rotina = Rotina.de({ id: deps.novoId(), ...nova })
    await deps.rotinas.guardar(rotina)
    return resposta.status(201).send({ id: rotina.id })
  })

  servidor.delete('/rotinas/:id', async (requisicao, resposta) => {
    const { id } = requisicao.params as { id: string }
    const removida = await deps.rotinas.esquecer(id)
    if (!removida) {
      return resposta.status(404).send({
        codigo: 'rotina_desconhecida',
        mensagem: 'Não há rotina com esse id.',
      })
    }
    return resposta.send({ ok: true })
  })

  /** O painel respondendo ao diálogo de autorização. */
  servidor.post('/autorizacao', (requisicao, resposta) => {
    const veredicto = VeredictoSchema.parse(requisicao.body)

    if (deps.autorizacaoPeloPainel === undefined) {
      return resposta.status(409).send({
        codigo: 'autorizacao_nao_e_pelo_painel',
        mensagem:
          'O apresentador ativo não é o do painel. Ver AUTORIZACAO_APRESENTADOR.',
      })
    }

    const atendido = deps.autorizacaoPeloPainel.responder(
      veredicto.interacaoId,
      {
        concedida: veredicto.concedida,
        motivo: veredicto.concedida
          ? 'autorizado no painel'
          : 'negado no painel',
      },
    )

    if (!atendido) {
      // Pedido já expirou (e portanto já foi negado) ou nunca existiu.
      return resposta.status(410).send({
        codigo: 'pedido_expirado',
        mensagem: 'Esse pedido de autorização não está mais aberto.',
      })
    }

    return resposta.send({ ok: true })
  })
}
