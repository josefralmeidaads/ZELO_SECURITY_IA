import { AutorizarCompartilhamento } from '../../application/use-cases/autorizar-compartilhamento.js'
import { Conversar } from '../../application/use-cases/conversar.js'
import {
  EsquecerFatoPessoal,
  RegistrarFatoPessoal,
} from '../../application/use-cases/gerenciar-memoria.js'
import { PrepararContexto } from '../../application/use-cases/preparar-contexto.js'
import { ProcessarEnunciado } from '../../application/use-cases/processar-enunciado.js'
import { RegistrarInteracao } from '../../application/use-cases/registrar-interacao.js'
import type { Conversador } from '../../domain/ports/conversador.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import { SeletorDeModelo } from '../../domain/services/seletor-de-modelo.js'
import type { Turno } from '../../domain/value-objects/turno.js'
import { AutorizacaoNegadaPorOmissao } from '../../infrastructure/autorizacao/negada-por-omissao.js'
import { ControladorFalso } from '../../infrastructure/casa/controlador-falso.js'
import type { Ambiente } from '../../infrastructure/config/ambiente.js'
import { RepositorioDeInteracoesEmMemoria } from '../../infrastructure/interacoes/repositorio-em-memoria.js'
import { RepositorioDeCompartilhamentosEmMemoria } from '../../infrastructure/memoria/repositorio-de-compartilhamentos-em-memoria.js'
import { RepositorioDeMemoriaEmMemoria } from '../../infrastructure/memoria/repositorio-em-memoria.js'
import { HubDeEventos } from '../../infrastructure/painel/hub-de-eventos.js'
import { RepositorioDeSessoesEmMemoria } from '../../infrastructure/sessoes/repositorio-em-memoria.js'
import { criarServidor } from './servidor.js'
import { AvisoDeEscuta } from '../../infrastructure/painel/aviso-de-escuta.js'

class RelogioFixo implements Relogio {
  agora(): Date {
    return new Date('2026-08-10T12:00:00.000Z')
  }
}

class ConversadorMudo implements Conversador {
  readonly identificador = 'mudo'

  // eslint-disable-next-line @typescript-eslint/require-await
  async *conversar(_turnos: readonly Turno[]): AsyncIterable<string> {
    yield 'ok'
  }
}

/**
 * Um servidor completo com dublês, para testar o que é da borda HTTP.
 *
 * Existe porque a autenticação precisa do servidor **inteiro** para ser
 * testada: ela é um hook, e um hook só prova alguma coisa com uma rota real do
 * outro lado. Montar isso dentro de cada arquivo de teste duplicaria quarenta
 * linhas de composição — e duas cópias divergem no dia em que uma dependência
 * nova aparece.
 *
 * Recebe o `Ambiente` porque é justamente ele que muda entre os casos: a API
 * fechada não exige token, a exposta exige.
 */
export function servidorDeTeste(
  ambiente: Ambiente,
): ReturnType<typeof criarServidor> {
  const relogio = new RelogioFixo()
  const interacoes = new RepositorioDeInteracoesEmMemoria()
  const hub = new HubDeEventos()
  const memoria = new RepositorioDeMemoriaEmMemoria()
  const compartilhamentos = new RepositorioDeCompartilhamentosEmMemoria()
  const rotinas = {
    listar: () => Promise.resolve([]),
    guardar: () => Promise.resolve(),
    esquecer: () => Promise.resolve(false),
  }
  const guardadas = new Map<string, string>()
  let contador = 0
  const novoId = (): string => `id-${String(++contador)}`

  const dependenciasDeMemoria = { memoria, compartilhamentos, relogio, novoId }
  const registrarFato = new RegistrarFatoPessoal(dependenciasDeMemoria)

  return criarServidor(ambiente, {
    conversar: new Conversar(new ConversadorMudo()),
    processar: new ProcessarEnunciado({
      resolvedor: new ResolvedorDeIntencao(ambiente.INTENCAO_LIMIAR_CONFIANCA),
      controlador: new ControladorFalso(),
      rotinas,
      registrarFato,
      relogio,
      novoId,
    }),
    prepararContexto: new PrepararContexto({
      memoria,
      seletor: new SeletorDeModelo(ambiente.LLM_NUVEM_HABILITADO),
      autorizar: new AutorizarCompartilhamento({
        apresentador: new AutorizacaoNegadaPorOmissao(),
        compartilhamentos,
        resumidor: { resumir: () => 'hash-de-teste' },
        relogio,
        novoId,
      }),
    }),
    registrar: new RegistrarInteracao(interacoes, hub),
    sessoes: new RepositorioDeSessoesEmMemoria(
      { janela: 20, inatividadeMs: 15 * 60_000 },
      relogio,
    ),
    interacoes,
    historico: interacoes,
    hub,
    modeloLocal: 'mudo',
    apresentadorDeAutorizacao: 'negada-por-omissao',
    memoria,
    registrarFato,
    esquecerFato: new EsquecerFatoPessoal(dependenciasDeMemoria),
    compartilhamentos,
    rotinas,
    preferencias: {
      ler: (chave: string) => guardadas.get(chave) ?? null,
      gravar: (chave: string, valor: string) =>
        void guardadas.set(chave, valor),
    },
    novoId,
    autorizacaoPeloPainel: undefined,
    avisoDeEscuta: new AvisoDeEscuta(),
  })
}
