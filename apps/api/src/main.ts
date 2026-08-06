/**
 * Composition root. É o único lugar onde implementações concretas são
 * escolhidas e injetadas — apps/api/CLAUDE.md, "Inegociáveis".
 */
import {
  carregarAmbiente,
  ConfiguracaoInsegura,
} from './infrastructure/config/ambiente.js'
import { criarServidor } from './interface/http/servidor.js'

async function principal(): Promise<void> {
  const ambiente = carregarAmbiente()
  const servidor = criarServidor(ambiente)

  await servidor.listen({ host: ambiente.API_HOST, port: ambiente.API_PORT })

  servidor.log.info(
    ambiente.exposto
      ? `API exposta na rede em ${ambiente.API_HOST} — token exigido em toda requisição.`
      : `API ouvindo só nesta máquina (${ambiente.API_HOST}).`,
  )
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
