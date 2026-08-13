import assert from 'node:assert/strict'
import { test } from 'node:test'

import { SERVICOS_CONHECIDOS } from '../ports/navegador.js'
import { aplicativo } from './aplicativo.js'
import { intencaoDaChamada } from './capacidade.js'

/**
 * A fronteira do passo 3 de D31.
 *
 * O modelo escolhe o que **tentar**; quem decide o que acontece é isto aqui,
 * contra as mesmas listas de permissão que as regras usam. Nada neste arquivo
 * confia no que veio do modelo.
 */

const PERMITIDOS = [aplicativo('bloco de notas'), aplicativo('spotify')]

test('alvo permitido vira ordem de abrir', () => {
  const intencao = intencaoDaChamada(
    { nome: 'abrir_programa', alvo: 'Spotify' },
    PERMITIDOS,
    SERVICOS_CONHECIDOS,
    'abra o Spotify',
  )

  assert.equal(intencao?.tipo, 'abrir_programa')
})

test('alvo fora da lista vira recusa, e nunca execução', () => {
  // O modelo pode pedir qualquer coisa. A lista de D20 é quem responde.
  const intencao = intencaoDaChamada(
    { nome: 'abrir_programa', alvo: 'formatador de disco' },
    PERMITIDOS,
    SERVICOS_CONHECIDOS,
    'abra o formatador de disco',
  )

  assert.equal(intencao?.tipo, 'resposta_de_erro')
  assert.equal(
    (intencao as { codigo: string }).codigo,
    'programa_nao_permitido',
  )
})

test('a recusa ensina a saída: mandar aprender', () => {
  // É o que fecha a fresta sem afrouxar nada — o agente diz que não pode, e
  // diz o que fazer a respeito.
  const intencao = intencaoDaChamada(
    { nome: 'abrir_programa', alvo: 'Photoshop' },
    PERMITIDOS,
    SERVICOS_CONHECIDOS,
    'abra o Photoshop',
  )

  assert.match((intencao as { mensagem: string }).mensagem, /aprenda a abrir/i)
})

test('o modelo corrige o que o reconhecimento de fala estragou', () => {
  /*
   * O defeito que trouxe a lista de programas para o prompt.
   *
   * "fechar ou insominar" é o Whisper ouvindo "fechar o Insomnia". Sem a
   * lista, o classificador não via pedido nenhum ali: virava conversa, e o
   * modelo respondeu que o programa estava "aberto e funcionando normalmente,
   * mas não sei desligá-lo" — com a janela na tela e nada tendo sido feito.
   *
   * O nome volta escrito certo, e é aqui que ele precisa ser aceito: três
   * edições separam "insominar" de "insomnia", longe demais para a tolerância
   * de uma letra das regras.
   */
  const intencao = intencaoDaChamada(
    { nome: 'fechar_programa', alvo: 'Insomnia' },
    [aplicativo('Insomnia')],
    SERVICOS_CONHECIDOS,
    'fechar ou insominar.',
  )

  assert.equal(intencao?.tipo, 'abrir_programa')
  assert.equal((intencao as { acao: string }).acao, 'fechar')
})

test('o modelo não troca um programa por outro que a fala não tem', () => {
  /*
   * O preço da lista, e o que o paga.
   *
   * Com os programas conhecidos à vista, o modelo tende a encaixar à força: um
   * "abrir ou ir soar-me" — fala destroçada, confiança de 0,2 — voltou como
   * "Bloco de Notas" na medição. Abriria um programa que ninguém pediu.
   *
   * Corrigir a transcrição, pode; trocar por outro programa, não.
   */
  const intencao = intencaoDaChamada(
    { nome: 'abrir_programa', alvo: 'bloco de notas' },
    PERMITIDOS,
    SERVICOS_CONHECIDOS,
    'Abrir ou ir soar-me.',
  )

  assert.equal(intencao?.tipo, 'resposta_de_erro')
  assert.equal((intencao as { codigo: string }).codigo, 'programa_incerto')
})

test('um apelido curto na fala basta para o nome completo', () => {
  // Quem diz "fecha o docker" não diz "Docker Desktop". Uma palavra que ecoe
  // já serve — exigir o nome inteiro recusaria o pedido mais comum.
  const intencao = intencaoDaChamada(
    { nome: 'fechar_programa', alvo: 'Docker Desktop' },
    [aplicativo('Docker Desktop')],
    SERVICOS_CONHECIDOS,
    'fechar o docker',
  )

  assert.equal(intencao?.tipo, 'abrir_programa')
})

test('o modelo pode pedir a pergunta de desligar, nunca a confirmação', () => {
  /*
   * A trava inteira do `desligar_computador` no catálogo.
   *
   * Entrou porque a alternativa medida era pior: sem ele, "desligo o
   * computador" escapava das regras e o modelo inventava — respondeu que não
   * sabia desligar e emendou um status de máquina que não existia.
   *
   * O que o modelo consegue é a **pergunta**. A confirmação nasce só do
   * casamento exato no resolvedor, que roda antes deste caminho.
   */
  const intencao = intencaoDaChamada(
    { nome: 'desligar_computador' },
    PERMITIDOS,
    SERVICOS_CONHECIDOS,
    'desligo o computador',
  )

  assert.equal(intencao?.tipo, 'desligar')
  assert.equal((intencao as { confirmado: boolean }).confirmado, false)
  assert.equal((intencao as { cancelar: boolean }).cancelar, false)
})

test('serviço web desconhecido não vira busca', () => {
  // A lista fechada de D31 vale igual para o que veio do modelo.
  const intencao = intencaoDaChamada(
    { nome: 'buscar_na_web', servico: 'siteQualquer', termo: 'algo' },
    PERMITIDOS,
    SERVICOS_CONHECIDOS,
    'procure algo no siteQualquer',
  )

  assert.equal(intencao, undefined)
})

test('serviço conhecido vira busca com o termo', () => {
  const intencao = intencaoDaChamada(
    { nome: 'buscar_na_web', servico: 'youtube', termo: 'grande é o senhor' },
    PERMITIDOS,
    SERVICOS_CONHECIDOS,
    'toca no youtube grande é o senhor',
  )

  assert.equal(intencao?.tipo, 'buscar_na_web')
  assert.equal((intencao as { termo: string }).termo, 'grande é o senhor')
})

test('alvo vazio não vira ação nenhuma', () => {
  // O modelo às vezes devolve o campo com string vazia em vez de omitir.
  assert.equal(
    intencaoDaChamada(
      { nome: 'abrir_programa', alvo: '   ' },
      PERMITIDOS,
      SERVICOS_CONHECIDOS,
      'abra o',
    ),
    undefined,
  )
})

test('aprender programa não exige lista — é o que faz a lista crescer', () => {
  const intencao = intencaoDaChamada(
    { nome: 'aprender_programa', alvo: 'Photoshop' },
    [],
    SERVICOS_CONHECIDOS,
    'aprenda a abrir o Photoshop',
  )

  assert.equal(intencao?.tipo, 'aprender_programa')
})

test('lista vazia recusa igual, e ensina a saída do mesmo jeito', () => {
  // Antes do passo 2 não havia saída, e "não tenho permissão" era um beco.
  // Agora há, e ela vale também para quem ainda não ensinou nada.
  const intencao = intencaoDaChamada(
    { nome: 'abrir_programa', alvo: 'Spotify' },
    [],
    SERVICOS_CONHECIDOS,
    'abra o Spotify',
  )

  assert.equal(intencao?.tipo, 'resposta_de_erro')
  assert.match((intencao as { mensagem: string }).mensagem, /aprenda a abrir/i)
})
