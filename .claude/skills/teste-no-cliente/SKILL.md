---
name: teste-no-cliente
description: Protocolo para testar o Zelo no notebook do cliente MR Despachante sem derrubar a vigilância nem perder a configuração dele — backup, janela combinada, uma mudança por vez, DVR, volta atrás. Use ao preparar ou conduzir qualquer teste no cliente.
---

# Testar no cliente sem derrubar nada

O notebook do MR Despachante roda o Zelo de verdade: câmeras do DVR Intelbras,
push, WhatsApp e o alarme. Cada teste é feito em cima dele.

## Antes de ir

1. A branch de teste passou, no PC do Jose, por `pnpm verificar`,
   `py -V:3.12 -m pytest integrations/camera` e pelo agent
   `essencial-revisor`.
2. O roteiro do dia existe em `docs/essencial/` (como o
   `SABADO-2026-10-10.md`), com tempo estimado por bloco.
3. Levar: HWiNFO64 e Process Explorer (portáteis, num pendrive), o celular
   com o push do Zelo, o roteiro impresso ou no celular.

## No cliente

1. **Combinar a janela.** A vigilância para por ~1 min a cada reinício do
   Zelo.
2. **Backup antes de tudo:** copiar o `.env` e
   `apps\api\dados\perfil-da-maquina.json` para a Área de Trabalho, com a data
   no nome. Anotar a branch (`git branch --show-current`) e o commit
   (`git log --oneline -1`).
3. **Linha de base do dia** antes de qualquer mudança.
4. **Uma mudança por vez:** uma linha no `.env` → fechar a janela do Zelo →
   abrir o "Zelo (leve)" → conferir que funciona → medir 5 min → anotar →
   decidir se fica.
5. **DVR:** a senha do DVR é a mesma do Zelo e ele bloqueia a conta depois de
   poucas tentativas erradas. Mudança de configuração do DVR (secundário) só
   com o OK do cliente, com foto da tela antes, e lembrando que o app da
   Intelbras no celular dele também usa o secundário.
6. **Nada de** instalar programa permanente, mexer em BIOS, desligar o
   Defender ou atualizar driver sem combinar.

## Ao sair

1. `.env` só com o que ganhou (ou o backup de volta).
2. Zelo aberto pelo "Zelo (leve)", vigilância como o cliente deixou, um teste
   de ponta a ponta: alguém passa na frente de uma câmera vigiada e o push
   chega.
3. Pastas de `docs\performance\medicoes\` do dia copiadas (pendrive ou
   commit na branch de teste).

## Voltar atrás

- Rápido: apagar as linhas novas do `.env` e reabrir o "Zelo (leve)".
- Completo: fechar o Zelo, `git switch mr_despachante_teste_performance`,
  copiar o `.env` do backup, abrir o "Zelo (leve)".
- Câmeras, zonas, banco e `.env` ficam fora do Git: a troca de branch não
  mexe neles.
