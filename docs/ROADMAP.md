# Roadmap / backlog

O que **ainda não foi feito**, em ordem de prioridade. Reescrito em 2026-09-10,
depois da rodada que calibrou o motor e construiu a fila de decisões — a lista
anterior tinha itens já entregues.

Histórico e raciocínio das decisões já tomadas: [PLANO-V2.md](PLANO-V2.md) e
[PLANO-DECISOES.md](PLANO-DECISOES.md). Sessão de 6 a 8/10/2026 (redesign, NBA Manager,
dados reais, teste no celular): [SESSAO-2026-10-06.md](SESSAO-2026-10-06.md). **Não iniciar nada daqui sem pedido
explícito do usuário.**

---

## Modo eras — pedido 2026-11-08

Levantado depois de ler o encadeamento das eras: o save lia da temporada real seguinte
só as transferências do verão e a classe do draft. Em ordem:

| # | Item | Tipo | Tamanho | Por quê |
|---|------|------|---------|---------|
| E1 | Times de expansão e a mudança do Hornets — **FEITO** (2026-11-08; medido sem o navegador, falta o aparelho) | L | M | Um save de 1979-80 ficava com 22 times para sempre, e as transferências reais para Heat, Magic etc. eram descartadas |
| E2 | Saídas e voltas reais — **FEITO** (2026-11-08; idem) | L | M | O Jordan não saía em 1993 nem voltava; as aposentadorias eram todas sorteadas |
| E3 | Formato dos playoffs por época: play-in só de 2020-21, 12 times com folga para os dois primeiros até 1982-83, primeira rodada em melhor de 3 até 1982-83 e melhor de 5 até 2001-02 — **FEITO** (2026-11-09; conferido no navegador, falta o aparelho) | L | P | Como a Copa NBA, que já só existe de 2023-24 |
| E3b | Temporadas curtas: 50 jogos em 1998-99, 66 em 2011-12 (e 72 em 2020-21, se um save chegar lá) — **FEITO** (2026-11-09; conferido no navegador, falta o aparelho) | L | M | O calendário, o prazo de trocas, o All-Star, a meta do dono, o mínimo dos prêmios e as telas supunham 82 jogos |
| E4 | A história real ao lado da sua: o campeão real no fim de cada temporada, e o Legado com campeões e MVPs reais de antes do início do save — **FEITO** (2026-11-09; conferido no navegador, falta o aparelho) | N | P | O Legado de um save de era começava vazio |
| E5 | 2020-21 a 2024-25, para ligar 1979 à liga atual — **FEITO** (2026-12-05): gerado diretamente via `nba_api` (`pipeline/build_era_nba.py`) com drafts 2020–2025, transferências, técnicos reais, `era_records.json` e fotos oficiais por temporada; registrado em `data/eras/index.ts` como grupo "Era Moderna" | L | M | Liga a cadeia histórica de 1979-80 até 2024-25 sem depender de HTMLs manuais |
| E6 | Trocas reais do prazo, no meio da temporada — **DECISÃO PENDENTE**: as eras usam o elenco do fim da temporada, então as trocas do prazo já estão embutidas; fazer de verdade exige trocar todas as eras para o elenco do primeiro dia (ver `pipeline/README.md`) | L | M | Só 30 das 41 temporadas têm página salva para isso |

### O pipeline de dados, recriado — 2026-11-09

O original (`nba-gm-simulator/pipeline`) nunca foi commitado e se perdeu na formatação. A
recriação fica em [`pipeline/`](../pipeline/README.md), dentro do repositório, em Python puro:
- **Não baixa nada.** O Basketball-Reference e o `stats.nba.com` recusam acesso automatizado
  (403 e silêncio para um cliente que se identifica). O original se passava por Chrome
  (`curl_cffi`); este lê páginas salvas à mão pelo navegador em `.bbref-cache/`.
- **Modelo reajustado** contra os ratings que o original deixou, usando as 30 temporadas de
  estatísticas avançadas que sobraram no cache: OVR com Spearman 0,944 e erro de 1,6 ponto,
  ataque r 0,988, defesa r 0,966, atributos r 0,81 a 0,98.
- **Validado** reconstruindo quatro eras existentes: 99-100% dos jogadores no mesmo time e
  93-99% das transferências do verão iguais.
- **Achado:** as eras usam o elenco do fim da temporada, então as trocas do prazo já estão nele
  (muda o E6).

### Pendências do roadmap — feitas em 2026-11-09

Pedido do usuário: fazer tudo o que estava pendente. E5 e E6 dependem do pipeline e ficaram
bloqueados.

- **Q8 "Melhor cinco"** (`StartersCourt`, `App.handleAutoLineup`): o botão aparece quando os
  titulares fixados não são os que o motor escolheria. Um toque solta todos (`team.starters`
  vazio), e cada posição volta ao melhor disponível.
- **Q9 Desfazer** (`App.rememberUndo`, `components/UndoBar`): antes de dispensar, trocar
  (proposta sua ou da CPU) ou contratar, o App guarda o save. A barra "Desfazer" vale até o
  próximo dia simulado (ou a troca de fase ou de espaço de save). Só em memória: fechar o app
  apaga a chance de desfazer.
- **Q10 Dicas** (`components/ScreenTip`, `prefsService.seenTips`): uma dica curta na primeira
  vez em Simulação, Meu time, Trocas, Draft, Agência livre, Playoffs e Legado. Num save de era
  a de Simulação explica que a liga segue a história real. "Entendi" a guarda para sempre.
- **Q11** (`services/haptics.ts`, `components/SeasonSummaryCard.tsx`): vibra no fim de um jogo
  assistido (vitória forte, derrota leve), numa troca fechada e no título (`expo-haptics`). O
  resumo da temporada vira imagem (`react-native-view-shot`): no celular abre o
  compartilhamento (`expo-sharing`); na web, onde não dá para compartilhar arquivo local, baixa
  o PNG. O cartão fica na tela da temporada do título até a abertura da seguinte. O plugin do
  `expo-sharing` não foi para o `app.json`: ele só serve para receber compartilhamentos.
- **E3b Temporadas curtas** (`src/eraYear.seasonGamesFor`, `scheduleService.onSeasonScale`): o
  calendário tem 50 jogos em 1998-99, 66 em 2011-12 e 72 em 2020-21. Todo marco escrito para 82
  jogos é escalado na mesma proporção: prazo de trocas (`tradeDeadlineGame()`, dia 34 de 50),
  All-Star (`allStarGame()`, dia 35), janela de trocas da CPU, mínimo de jogos dos prêmios,
  promessa nas manchetes, demissão no meio da temporada. A meta do dono é dada em vitórias da
  temporada (33 em 50 para quem teria 54 em 82), e cada vitória pesa 2,2 × 82/jogos. Em 82
  jogos nada muda. Medido em `scripts/check_short_season.ts`.
- **E4 História real** (`data/realHistory.ts`, 1979-80 a 2024-25): no Legado, cada temporada
  traz "Na vida real" e há a seção "Antes do seu save" com as dez temporadas reais anteriores.
  Num save de era, o título é seguido da notícia de quem foi campeão de verdade.
- **Fotos, fase 2** (`data/photos.json` de `scripts/build_photo_index.js`, `src/seasonPhoto.ts`,
  `PlayerPhoto`): a foto acompanha o save — a do time em que o jogador está, da temporada mais
  próxima sem passar da atual, de 2015-16 em diante. Uma foto da época tira o tratamento de foto
  antiga.
- **Fotos, fase 4 — teste** (`scripts/test_commons_photos.js`, `scripts/fixtures/commons_test.json`):
  no top 60 de 2003-04, 2008-09 e 2012-13, só 8%, 8% e 13% têm categoria "<nome> in <ano>" com
  fotos no Commons (88-90% têm alguma foto, sem ano). Abaixo da meta de 50%: não recomendo a fase
  4. A decisão final fica com o usuário.
- **Correções:** o diálogo de demitir técnico (`CoachPanel`) também saía transparente na web;
  agora usa o `components/ui/ConfirmDialog` do staff. A nota do item 12 sobre testes instáveis
  foi atualizada.

### E3. Formato dos playoffs por época — FEITO (2026-11-09)

`src/eraYear.playoffFormatFor(anoFinal)` diz como a temporada decide o título, e o
`initializePlayIn` (nome antigo, agora monta qualquer formato) guarda o formato no
`PlayoffState.format`:
- **2020-21 em diante (e a liga atual):** play-in para 7-10, tudo em melhor de 7.
- **2002-03 a 2019-20:** 16 times direto da classificação, sem play-in.
- **1983-84 a 2001-02:** 16 times, primeira rodada em melhor de 5.
- **Até 1982-83:** 12 times. Os dois primeiros de cada conferência folgam (`PlayoffSeries.bye`,
  "folga" na chave) e esperam o vencedor de 4×5 e de 3×6, que jogam em melhor de 3.
- **O jogo decisivo** do usuário é o jogo 5 de uma melhor de 5 (botão "Jogar o jogo 5", série
  "2-2"), e o resultado volta como 3-2.
- **O que mais lê o formato:** os cortes da classificação e a legenda (sem "Play-in" antes de
  2020-21, linha depois do 8º ou do 6º), a etiqueta de Franquias, a "zona de playoffs" da
  decisão do prazo de trocas, a promessa de playoffs nas manchetes, o histórico (quem folgou
  não vira "play-in") e as etiquetas de fase da tela de Playoffs.
- Um `PlayoffState` salvo antes disso não tem `format` e segue o de hoje.

**Medido** (`scripts/check_playoff_format.ts`, 3 temporadas por época, sementes padrão e 7):
1980-81 com 12 times, 2 folgas por conferência e 1ª rodada terminando em 2 vitórias; 1989-90
com 16 e em 3; 2009-10 sem play-in e em 4; a liga atual com play-in; semifinais e Finais
sempre em 4. Conferido no navegador com o Celtics de 1980-81: Portland, Spurs, Bucks e
Celtics de folga, 1ª rodada 2-0 e 2-1.

### E1 e E2. A liga real em volta do save — FEITO (2026-11-08)

`services/eraHistoryService.ts`, chamado em `startOffseason` quando o save tem uma
temporada real seguinte (`ERAS[eraChainIndex + 1]`):
- **Mudança de cidade** (`applyRelocations`): um id que sai dos dados e outro que entra,
  com a maioria dos jogadores indo de um para o outro, é o mesmo time. Só acontece com o
  Hornets (`cha` → `nop`, 2002). Toda referência ao id antigo no save troca de nome:
  elencos, escolhas de draft, histórico, rivalidades, o próprio time do usuário.
- **Expansão** (`expansionTeams`): os times que a temporada real tem e o save não entram
  antes das transferências, com técnico, staff da CPU e as próprias escolhas a partir do
  draft seguinte. O deste verão já foi montado pela campanha anterior, que eles não têm. O
  elenco vem das transferências reais (o draft de expansão), das chegadas e da agência
  livre da CPU.
- **Saídas** (`realDepartures`): jogador real ativo no save que não está na temporada real
  seguinte deixa a liga, aposentado como qualquer outro. O sorteio de aposentadoria não
  mexe mais em jogadores reais que jogaram a temporada seguinte. Jogadores gerados
  (drafts depois do fim da corrente, não draftados, o jogador do Minha Carreira) seguem o
  sorteio.
- **Chegadas e voltas** (`realArrivals`): quem está num elenco real e em nenhum elenco do
  save chega com o rating real daquele ano, mantendo carreira e prêmios do save. Vai para o
  time real se for da CPU e tiver vaga. Se o time real for o do usuário, vai para o mercado
  com a preferência dele (a CPU não contrata antes da abertura). Os calouros do draft real
  continuam vindo pelo draft.
- **Draft real mais curto que a liga:** 1997, 2001 e 2002 têm 28 escolhas para 29 times
  (escolhas perdidas). A última escolha ficava sem ninguém e o draft quebrava. O
  `generateRealDraftClass` completa com recrutas gerados na posição deles.
- **Técnico "TBD":** 428 times das eras não têm o nome do técnico nos dados, e o jogo criava
  um técnico chamado "TBD". Agora sai um nome sorteado, e a tela de confirmação não mostra a
  linha.

**Medido** (`scripts/check_era_chain.ts`, save do Bulls de 1979-80 por 30 temporadas):
22 → 23 → 25 → 27 → 29 → 30 times nos anos reais, New Orleans em 2002 e Charlotte de volta
em 2004, nenhum elenco fora do limite, 82 jogos para todos. O Jordan sai em 1993-94, volta
em 1994-95 com a preferência do usuário (o Bulls), sai em 1998-99 e volta pelo Wizards em
2002-03 (os dados não o têm em 2001-02). Jogadores reais no time real: 92% depois de um
verão, por volta de 65-70% depois de dez; na liga, 97-100%.

---

## Qualidade de vida — pedido 2026-10-25

O usuário pediu um roadmap de qualidade de vida, em ordem, e o início do item 1. A
ordem segue o que aparece em toda sessão de jogo primeiro, depois o que pesa nas
trocas e no elenco, e por último o acabamento. A ausência de cada item foi
conferida com busca no código, não tela a tela.

| # | Item | Tipo | Tamanho | Por que nessa posição |
|---|------|------|---------|------------------------|
| Q1 | **Simular até o próximo marco, com parada automática** — **FEITO** (2026-10-25; conferido no navegador, falta o aparelho) | N | P | Hoje são +1, +7, metade e temporada inteira: para chegar ao prazo de trocas é contar dias. E uma proposta de troca da CPU durante "Simular temporada" vira só um aviso que some, e a proposta vence em `OFFER_TTL` jogos |
| Q2 | Vários espaços de save (3) — **FEITO** (2026-10-25; conferido no navegador, falta o aparelho) | N | M | Hoje é 1 espaço (item 1 abaixo). Com GM, Minha Carreira e 41 eras, começar outra carreira apaga a atual |
| Q3 | Painel "precisa da sua atenção" na tela da temporada — **FEITO** (2026-10-25; conferido no navegador, falta o aparelho) | N | P | Junta o que pede ação (contratos vencendo, teto salarial, jogador insatisfeito, proposta aberta, staff vago), com um toque para a tela certa |
| Q4 | Lista de jogadores negociáveis e "o que eles aceitariam" — **FEITO** (2026-10-28; conferido no navegador, falta o aparelho) | N | M | A troca é tentativa e erro. Marcar quem está disponível atrai propostas, e o botão monta uma oferta que o outro time aceita por um alvo |
| Q5 | Busca global de jogador — **FEITO** (2026-10-28; conferido no navegador, falta o aparelho) | N | P | O Scout já buscava a liga toda por nome; faltava chegar nele de qualquer tela |
| Q6 | Lista de observação — **FEITO** (2026-10-28; conferido no navegador, falta o aparelho) | N | P | Marcar alvos de outros times ou do mercado e ser avisado quando mudarem de time, ficarem livres, se machucarem ou mudarem de OVR |
| Q7 | Comparar dois jogadores lado a lado — **FEITO** (2026-10-28; conferido no navegador, falta o aparelho) | N | P | Existe comparação de elencos, não de jogadores. Ajuda na troca e na agência livre |
| Q8 | "Melhor cinco" com um toque — **FEITO** (2026-11-09; conferido no navegador, falta o aparelho) | L | P | O motor já escolhia o melhor por posição; faltava soltar os titulares fixados |
| Q9 | Desfazer a última ação de elenco no mesmo dia — **FEITO** (2026-11-09; conferido no navegador, falta o aparelho) | N | M | Dispensa ou troca por toque errado no celular não tinha volta |
| Q10 | Dicas na primeira vez de cada tela — **FEITO** (2026-11-09; conferido no navegador, falta o aparelho) | N | P | Não havia tutorial. Quem cai numa era sem conhecer a época ficava sem rumo |
| Q11 | Vibração nos momentos grandes e resumo da temporada em imagem — **FEITO** (2026-11-09; a imagem conferida no navegador; a vibração só no aparelho) | N | P | Acabamento: fim de jogo, troca aceita, título |

### Q1. Simular até o próximo marco (N) — FEITO (2026-10-25)

`nextStop` em `services/seasonRunner.ts`; efeito `pause` do runner, tratado no loop
do `App.tsx`. Conferido no navegador com o Bulls 1995-96:
- "Até a Copa" parou no jogo 16, com a Copa decidida, e o botão passou a "Metade".
- Uma proposta do Warriors pausou "Simular temporada" no jogo 28, com o aviso na
  tela.

Falta conferir no aparelho.

- **Botão do próximo marco** no lugar de "Metade / Até o fim". Ele mostra o
  primeiro marco que ainda não passou:
  - o próximo jogo contra um rival (parando na véspera, para dar tempo de assistir);
  - a final da NBA Cup (`CUP_GROUP_END`, se a temporada tiver Copa);
  - a metade (41);
  - o último dia de trocas (`TRADE_DEADLINE_GAME - 1`);
  - o All-Star (`ALL_STAR_GAME`);
  - o fim da temporada regular (82).
- **Parada automática**, além da decisão (que já parava): uma proposta de troca da
  CPU e o dono esquentando a cadeira pausam a simulação. Um aviso diz o motivo.

### Q2. Três espaços de save do GM (N) — FEITO (2026-10-25)

- **Arquivos:** `nba-manager-save` (o de sempre, que vira o espaço 1 sem
  migração), `nba-manager-save-2` e `nba-manager-save-3`. O espaço ativo fica nas
  preferências (`activeSlot`), e o app abre nele. A Minha Carreira continua com o
  save próprio.
- **Código:** `GmSlot`, `listSaves` e `summaryOf` em `services/saveService.ts`.
  Cada gravação leva o espaço junto, então trocar de espaço com uma gravação em
  andamento não mistura saves.
- **Nome da época:** o card de cada espaço usa o nome e a sigla do time naquela
  temporada (`getTeamNickname` e `getTeamTricode` aceitam o ano). Um save de
  1995-96 mostra os Bullets, mesmo com outro save aberto.
- **Tela inicial:**
  - um card por espaço: tocar abre o save;
  - "Apagar" pede um segundo toque;
  - o espaço vazio oferece "Nova carreira";
  - "Continuar" abre o último espaço jogado;
  - "Nova carreira" vai para o primeiro espaço vazio.
- **Conferido no navegador:**
  - carreira nova no espaço 2 sem tocar no 1;
  - troca para o Bulls 1995-96, com os nomes da época;
  - apagar com confirmação;
  - recarregar a página e abrir no último espaço.
- **Falta:** conferir no aparelho, onde os saves são arquivos.
- **Limite no site:** são até 3 saves de ~0,3 a 0,75 MB, mais a Minha Carreira,
  no localStorage (~5 MB). Cabe, mas um save muito longo pode chegar perto. Se a
  gravação falhar, o erro só aparece no console.

### Q3. "Precisa da sua atenção" (N) — FEITO (2026-10-25)

`services/attentionService.ts` (`attentionItems`, leitura pura do save) e um
painel na tela da temporada, no lugar das etiquetas soltas de "ofertas" e
"lesionados". Cada item leva à tela que resolve, e Meu Time abre na aba certa
(`initialTab`):

| Item | Quando | Vai para |
|---|---|---|
| Propostas de troca | Há proposta aberta antes do prazo; diz em quantos dias a mais antiga vence | Trocas |
| Pedido para sair | `tradeRequestedIds` ainda no elenco, antes do prazo | Trocas |
| Elenco curto ou longo | Fora de `MIN_ROSTER_SIZE`..`MAX_ROSTER_SIZE` | Meu Time · Elenco |
| Titular fora | Lesão ou suspensão de um titular: os escolhidos pelo GM ou, sem escolha, os 5 maiores OVR | Meu Time · Rotação |
| Insatisfeitos | Moral até 10 acima da linha de pedido de troca (`TRADE_REQUEST_MORALE`) | Meu Time · Elenco |
| Folha acima do imposto | `getTeamSalary` > `LUXURY_TAX` | Meu Time · Elenco |
| Contrato no fim | Último ano, sem extensão, entre os 8 melhores | Meu Time · Elenco |
| Staff interino | Cargo vago ou com interino | Meu Time · Staff |

- **Ordem:** vermelho (custa jogo ou confiança), amarelo (vai custar) e azul
  (vale olhar).
- **Conferido no navegador** com o Bulls 1995-96. Os itens que não surgiram
  sozinhos (titular fora, pedido para sair, interino) foram forçados no save de
  teste. Os atalhos para Elenco, Rotação, Staff e Trocas funcionaram, e entrar em
  Meu Time pela barra volta a abrir em Elenco.
- **Correção do Q2:** no card de save da tela inicial, o botão "Apagar" ficava
  dentro do botão do card (`<button>` dentro de `<button>`, HTML inválido no
  site). Agora os dois ficam lado a lado.


### Q4. Negociáveis e "o que eles aceitariam" (N) — FEITO (2026-10-28)

- **Negociáveis** (`Team.tradeBlockIds`, painel e folha em Trocas): com alguém na
  lista, as ligações da CPU chegam com o dobro da frequência (`OFFER_CHANCE_ON_BLOCK`)
  e pedem um deles. Medido em 8 temporadas até o prazo: 3,6 propostas por temporada
  sem lista, 7,3 com dois jogadores, 100% pedindo um deles.
- **"O que eles aceitariam?"** (`tradeService.suggestPackage`): depois de pedir algo
  ao outro time, monta o pacote mais barato do seu elenco que a CPU aceita e que as
  regras permitem (até 3 jogadores e 1 pick). "Mais barato" é o talento que sai:
  (OVR - 60)^2 por jogador, um pick vale um jogador de 74, e quem está na lista conta
  4 pontos a menos. O valor de mercado não serve para isso: ele escolhia o Jokić (30
  anos, contrato máximo) por ser "barato". Medido: pacote em 9 de 10 pedidos, todos
  válidos, busca em até 14 ms.
- **Quantidade por qualidade — CORRIGIDO** (2026-10-28): a CPU aceitava dois reservas
  de 66 por um titular de 84, porque `evaluateTradeValue` somava valores lineares no
  OVR. Agora cada peça é pesada por um fator convexo (84 = 1,0; 80 = 0,77; 70 = 0,29;
  66 = 0,15), e o pick pelo prospecto esperado da posição. Medido: 2 reservas jovens
  por um titular de 82-86 passaram de 40/40 aceitas para 0/40; 3 reservas por um de
  84-88, de 40/40 para 2/40; 1 por 1 parecido segue igual (34 → 33/40); 2 bons por
  uma estrela segue aceito (40/40, razão 2,06 → 1,24). As propostas que a CPU monta
  sozinha não mudam.


### Q5. Busca global de jogador (N) — FEITO (2026-10-28)

- O Scout já buscava a liga inteira por nome (sem acento, com filtros); o que faltava
  era o acesso. "Buscar jogador" é o primeiro item do menu Mais (e da barra lateral no
  PC) e abre o Scout com o cursor no campo (`view 'search'`, `autoFocusSearch`).
- **Bug corrigido:** aposentados apareciam no Scout como "LIVRE", em verde, como se
  desse para contratar. Agora só aparecem quando buscados pelo nome, marcados como
  "APOSENTADO"; a contagem do topo conta só quem está em atividade.


### Q6. Lista de observação (N) — FEITO (2026-10-28)

- **Marcar:** "Observar" na ficha de qualquer jogador que não seja do seu time
  (`SeasonState.watchList`, `components/WatchListContext`, para a ficha não depender
  da tela que a abriu). Prospecto do draft não pode, por causa da névoa.
- **Avisos** (`services/watchListService.watchNews`): troca de time, ficar sem time,
  fechar com um time, lesão de 6+ jogos, aposentadoria e OVR mudando 2+. Saem no
  feed do seu time e, durante a temporada, também na tela. O dia a dia passa por
  `seasonRunner`; as três etapas da offseason, por `withWatchNews`.
- **Ver:** filtro "Lista: Observados (N)" no Scout; no painel de pendências, os
  observados sem time (na agência livre, levam ao mercado).
- **Medido** com 24 observados numa temporada mais a offseason: 16 lesões e 1 troca
  na temporada; 6 aposentadorias, 4 mudanças de OVR, 2 sem time e 1 troca na
  offseason; 1 contratação na agência livre.

### Q7. Comparar dois jogadores (N) — FEITO (2026-10-28)

- **Abrir:** "Comparar" na ficha de qualquer jogador (menos prospecto do draft). A
  ficha dá lugar a `components/PlayerCompare` e volta quando ela fecha: um modal por
  vez, nunca um sobre o outro. A liga chega pela `components/LeagueContext`.
- **Escolher o segundo:** sem digitar, os 10 mais próximos em OVR na mesma posição;
  digitando, a liga toda pelo nome (sem acento), aposentados no fim. "Trocar" volta
  à escolha.
- **Tabela:** geral (OVR, potencial, ataque, defesa, idade), os 7 atributos, a
  temporada (se algum dos dois jogou) e o contrato. O número melhor fica em verde;
  idade, jogos e contrato não têm "melhor".
- A folha tem altura fixa: com altura pelo conteúdo, ela pulava a cada letra digitada
  e o toque caía no jogador errado.

---

## Prioridades a partir de 2026-10-10

Feito depois da análise "o que é inútil / o que lapidar / o que falta". Os cortes
já entraram (código morto, feed só do seu time, avisos filtrados, troca da CPU
sem o time do usuário). O resto, em ordem. **L** = lapidar algo que existe,
**N** = coisa nova.

| # | Item | Tipo | Tamanho | Por que nessa posição |
|---|------|------|---------|------------------------|
| 1 | Salvar e carregar a carreira — **FEITO** | N | M | Sem isso nada mais importa: fechar o app perde a carreira inteira |
| 2 | 3D — Etapas 0 e 4b (medição + ritmo da partida) — **FEITO** | L | M | Já aprovado; sem ritmo, o resto do 3D passa despercebido |
| 3 | Ratings de veteranos no pipeline — **FEITO** (2026-10-12) | L | P | Erro de dado visível (McConnell OVR 88 aos 34) e barato de corrigir |
| 4 | ~~Redesign do celular~~ — **RISCADO** (2026-10-12) | L | G | Já tinha acontecido: redesign "Transmissão" em 5-6/10 (`1705823`..`7171561`) |
| 5 | Histórico da liga e da franquia — **FEITO** (2026-10-12) | N | M | Dá peso aos saves longos, que o item 1 torna possíveis |
| 6 | Eras no modelo do Basketball-Reference — **FEITO** (2026-10-12) | L | M | 41 eras ainda com ratings antigos e salários sintéticos |
| 7 | Desenvolvimento ativo de jogadores — **FEITO** (2026-10-12) | N | M | Hoje a evolução é toda passiva; vira decisão de GM |
| 8 | 3D — Etapas 1 a 8 restantes — **FEITO** (2026-10-11) | L | G | Segue o PLANO-3D, uma etapa por vez |
| 9 | Jogo decisivo dentro do 3D — **FEITO** (2026-10-12) | L | M | Junta as duas telas de jogo; depende das etapas 4-5 do 3D |
| 10 | Objetivos e conquistas de GM — **FEITO** (2026-10-12) | N | P | Meta para saves longos além de "ganhar o título" |
| 11 | Staff além do técnico — [PLANO-STAFF.md](PLANO-STAFF.md), aprovado 2026-10-15; **FEITO, fases 1 a 3 medidas** (2026-10-15, 2026-10-17 e 2026-11-08; falta testar no aparelho) | N | M | Profundidade, mas mexe em muitos sistemas calibrados |
| 12 | Ajustes técnicos menores — **FEITO** (2026-10-12, menos o `diagnose_season`) | L | P | Erosão da liga e `diagnose_season` |
| 13 | Minha Carreira (modo novo, separado do GM) — [PLANO-CARREIRA.md](PLANO-CARREIRA.md); **fases 1 a 5 FEITAS** (fase 1 em 2026-10-13; momentos, fora da quadra, legado e eras em 2026-10-17; falta o aparelho) | N | G | Pedido do usuário (2026-10-12): criar um jogador, ser draftado, momentos de decisão no jogo; liga atual e eras |
| 14 | Fotos dos jogadores pela era — [PLANO-FOTOS-ERAS.md](PLANO-FOTOS-ERAS.md), pedido 2026-10-17; **fases 1 a 3 + tratamento de época FEITOS** (fase 2 em 2026-11-09; falta o aparelho); **fase 4 testada e não recomendada** (8-13% de fotos do ano no Commons, meta 50%) | L | M | Hoje toda era usa a foto mais recente: o LeBron de 2010-11 aparece com 40 anos no Lakers |

Tamanho: P = um dia ou menos, M = alguns dias, G = uma semana ou mais.

### 1. Salvar e carregar a carreira (N) — FEITO, 1 espaço (2026-10-10)

`services/saveService.ts` (formato, versão, migrações) sobre `saveStorage.ts`
(celular: arquivo em `Paths.document`, gravado via arquivo temporário) e
`saveStorage.web.ts` (`localStorage`). O `App.tsx` carrega o save ao abrir e grava
a cada mudança (400 ms de espera; durante a simulação, no máximo a cada 5 s e ao
parar). A Home já mostrava "Carreira salva" / "Continuar"; "Assinar como GM" avisa
que substitui o save, e a tela de erro ganhou "Apagar carreira salva e recomeçar".
Medido: ~0,55 MB por save; duas temporadas com ida e volta pelo JSON a cada dia e
em cada etapa da offseason sem perda. **Falta:** testar no APK (só o web foi
testado) e, se quiser, 2-3 espaços. Notas originais abaixo.

O app não guarda nada: o `expo-file-system` já está nas dependências, mas nenhum
arquivo do jogo usa. `SeasonState` já é um objeto serializável (o estado inteiro
vive num `useState` do `App.tsx`).
- Salvamento automático ao fim de cada dia simulado (com intervalo mínimo) e em cada
  etapa da offseason; "Continuar" na tela inicial.
- 1 a 3 espaços de save, com time, temporada e campanha no card.
- `saveVersion` no arquivo, com migração, porque o formato vai mudar com os próximos
  itens.
- Web: `localStorage` (ou IndexedDB, se o tamanho estourar); celular: arquivo via
  `expo-file-system`. Medir o tamanho do JSON numa carreira de 10 anos antes de
  escolher.
- Não salvar no meio do jogo ao vivo ou do 3D: salvar no estado anterior ao jogo.

### 2. 3D — Etapas 0 e 4b (L) — FEITO na branch `melhoria-3d` (2026-10-10)

Junto com o item 8: **todas as etapas do 3D (0-8) feitas e testadas no aparelho**
(2026-10-11). Detalhes, números e a decisão do usuário de manter o desempenho atual em
[PLANO-3D.md](PLANO-3D.md). Juntada na `redesign-console-mygm` em 2026-10-11 (`2226c4d`).

### QA no aparelho — FEITO (2026-10-11, commit `d49c9fd` na `melhoria-3d`)

Percurso completo no Galaxy A57 por adb: todas as abas, trocas (proposta e recebida),
temporada com decisões e coletivas, playoffs até o título, draft, agência livre, save
fechando o app, jogo 3D com tempo, substituição, 4X e pular. Log sem erro de JS, ANR
ou crash. Corrigidos: 6º homem indo para titular lesionado (229 de 240 sorteios),
"promover jovem" em lesão de reserva tirando um titular, aviso do prazo chamando o
líder de "zona de play-in", 3D com metade preta depois do pedido de tempo, câmera não
lembrada entre jogos, folha salarial cortada em Meu Time, botões dos playoffs
quebrando linha, nomes de calouros repetidos. Observação não corrigida: os efeitos
sonoros aparecem como player de mídia no Android (não deveriam pausar música de outro
app — `mixWithOthers` é o padrão —, mas não confirmado). As correções e o modo
claro/escuro (`11f8cb3`) entraram no APK de 2026-10-12 (build EAS `fbeae856`).

### QA no aparelho 2 — FEITO (2026-10-12, APK `6aac76ad`)

Percurso no Galaxy com a carreira de teste do Thunder: modo claro, Treino/promessa,
Legado, temporada inteira com decisões e coletivas, playoffs com **Jogo 7 das Finais
no 3D** (tática, pular, coroação), draft, mercado. Log sem crash, ANR ou erro de JS
(só avisos de biblioteca: `THREE.Clock`, `pixelStorei` do EXGL). Corrigido depois:
- Legado ignorava as temporadas de antes do histórico (bicampeão aparecia 1/2):
  títulos agora vêm do `awardHistory` (`seasonEntries`), e a aba Temporadas lista as
  antigas como "campanha não registrada".
- Prêmios dizia "Temporada 1" na temporada 2.
- Draft: classes geradas fracas demais (o nº 1 abaixo do 9º calouro real de 2025) —
  calouro do ano com 5,6 pts. Curva nova `66 + 15·e^(−slot/8)` (~81 no nº 1, ~71 no
  10º); o reforço de evolução jovem do item 7 foi desfeito na mesma medida (top-100
  estável em 12 anos, 86,2 → 86,0-86,7; calouro do ano 11-17 pts). Faixa de projeção
  presa a 60-99 (mostrava "43-67").
- Resultado da promessa de minutos ia para o feed e sumia: agora é painel na tela da
  temporada (`lastMinutesPromise`), e o cartão mostra o progresso (min/jogo até agora)
  e como cumprir.
- Placar do 3D dizia "Assistir ao jogo" no Jogo 7; coletiva repetida na mesma
  temporada tinha o mesmo texto palavra por palavra.
Conferido no aparelho com o APK `6ca806ae`: Legado com o título da T1 (bicampeão
desbloqueado, T1 "campanha não registrada"), "Temporada 3" nos Prêmios, faixa do draft
60-67, classe nova (80/77/79/78 no topo), painel "Promessa quebrada" (o jogador saiu no
mercado), coletiva repetida com texto próprio. Na mesma rodada: o All-Star agora guarda
e mostra o placar (era calculado e jogado fora; empate ia sempre pro Leste), o
progresso da promessa só aparece com a temporada rolando (antes mostraria os minutos do
ano anterior) e mostra "0 min, fora da rotação", e o painel da promessa quebrada diz
"não quer renovar" quando o contrato acabou.
Observações sem correção: trocar o modo claro/escuro volta a tela pro topo; o melhor
time da liga fica perto do teto real (~67 vitórias) desde o item 12, e a carreira de
teste (folha de $249M montada com trocas) fez 74-8.

### 3D — upgrade de realismo — FEITO (2026-10-12, `f4f9b91`, `f1be5b2`, `38d1857`)

Fora da lista: veio da análise do protótipo do Gemini (`upgraded_3d_court_engine.tsx`),
refeita com alternativas em RN/Expo para o que parecia impossível. Pedido do usuário:
- **Corpo pela altura e peso reais**: `heightCm`/`weightKg` dos elencos do BBRef
  (`pipeline/sync_physical.py` no simulator; 530/530 na liga atual, eras por posição).
  Altura escala o boneco (0,85-1,16), o IMC engrossa tronco, braços e pernas.
- **Cor de pele pela foto** (`skinTone`): mediana da faixa média de luminância do rosto
  no headshot da NBA; 529/530 na liga atual, 44% nas eras (onde há foto).
- **Uniformes ricos com Skia** (`@shopify/react-native-skia` 2.6.2, `painter.ts`;
  canvas do navegador no web): número com contorno e sobrenome na fonte do app,
  gola V, viés, costura e trama do tecido.
- **Banners de título no teto** (`TEAM_TITLE_YEARS` + títulos da carreira,
  `bannerYears`).
- **Torcida com a cor da casa**: 55% primária, 20% secundária, 10% visitante.
- **Som ao vivo sintetizado** (`react-native-audio-api` 0.13.6, Web Audio no web):
  quique, tênis, apito, aro, cesta, enterrada, buzina e torcida que cresce com as
  cestas do time da casa. Não pede foco de áudio (toca junto com a música).
Conferido no Galaxy (APK `0fb1d782`): uniformes e banners renderizam, quadro 7-10 ms,
~380 MB, som confirmado pelo usuário, log limpo. No mesmo teste: o **botão voltar do
Android fechava o app de qualquer tela** (inclusive no meio do jogo); agora volta para
a tela anterior/Simulação e não faz nada dentro do jogo.

### 3D — quadra do time, torcida, locutor, jogadas — FEITO (2026-10-12, `753906e`, `7b72398`)

Pedido do usuário (itens 1, 2, 4 e 5 da lista "o que dá pra melhorar no 3D" + lapidar
movimentação, física e jogadas):
- **Quadra do time**: apelido no meio da quadra e nas linhas de fundo, cidade na lateral
  do lado oposto às câmeras (decalques Skia, `CourtDecals`), faixa na segunda cor em volta.
- **Torcida que reage**: de pé, pulando e de braços erguidos depois das cestas do seu time
  (shader de vértice sobre o `InstancedMesh`, `cheer`/`CrowdHype` em `Arena.tsx`).
- **Locutor** pt-BR pelo TTS do aparelho (`expo-speech`, `sound/announcer.ts`): bola ao
  alto, três, enterrada, virada no 4º Q, tempo, fim de quarto/jogo; botão "Locutor".
  **Removido em 2026-12-12** a pedido do usuário (não agregava valor): sem `expo-speech`,
  sem `announcer.ts`, sem o botão. Os sons da quadra e da torcida continuam.
- **Acessórios por jogador** (fixos pelo id): faixa, manga curta/longa, munhequeira,
  manga de perna ou joelheira, meia preta/branca, tênis próprio.
- **Jogadas** roteirizadas por etapa (`playSteps` no `watchDirector`): corta-luz com
  defensor preso, curl do pin-down, entrada no poste e back-down, isolação com lado
  limpo; defesa de ajuda e closeout; lance livre alinhado no garrafão; erro bate no aro e
  vira rebote disputado. Trajetórias em curva (Hermite) sem parar a cada etapa.
- **Física**: bola voa no tempo real (três ~1 s), cai pela rede e quica, fica na mão de quem
  dribla; som do quique e chiado de tênis saem do 3D. Corpos giram, correm de frente,
  defensores deslizam e andam de costas.
- Quarto passou de ~172 para ~194 s reais em 1x (`check_watch_director` todo verde).
Conferido no Galaxy (APK `574cc94a`): decalques, bola na mão, torcida, quadro 8-10 ms,
~400 MB, log limpo; locutor, quique/chiado e movimento confirmados pelo usuário.
Depois do APK: o som da arena pausa quando o app sai da frente (`7b72398`, sem APK ainda).

### Auditoria no aparelho 3 — FEITA (2026-10-17, APK `1002` do GitHub Actions)

Galaxy A57 (SM-A576B) por adb, com o save real do usuário (Clippers 4-4, que não foi
alterado: o jogo 3D foi fechado antes do fim).
- **Erros:** nenhum crash, ANR ou erro de JS do app. Os 10 crashes no buffer do aparelho
  são do app Soundcore. Ficam os avisos conhecidos: StatusBar ignorado (edge-to-edge),
  `pixelStorei` do EXGL e `THREE.Clock`.
- **3D:** quadros da superfície pelo SurfaceFlinger, amostrados por 30 s. Nenhum intervalo
  acima de 40 ms em 2.772 (TV) e 2.267 (Perto): as engasgadas periódicas sumiram. TV ~85
  qps e Perto ~98 qps numa tela de 120 Hz. O atraso que sobra (17-22% pelo `gfxinfo`) é
  custo de desenho na GPU, não travada.
- **Memória:** ~390 MB no jogo e ~200 MB fora dele, sem vazamento.
- **Visual, corrigido depois:**
  - "2 derrotas seg..." cortado no topo da Simulação (agora quebra em 2 linhas);
  - Locutor escondido atrás do painel do intervalo (o HUD do topo passou para a frente);
  - telão embaixo do placar do HUD nas câmeras TV e Perto do celular (sai de cena nessas
    duas);
  - "Jr." no lugar do sobrenome no painel Em quadra e no botão do draft
    (`playerLastName`);
  - as frases do Staff usavam vírgula decimal, enquanto o app inteiro usa ponto.
- **Não era bug:** o "Banco · 13 jogadores" em Meu Time estava só na borda da rolagem.

### Eras: posições, altura e peso reais — FEITO (2026-10-18)

Pedido do usuário: no Lakers da era Bird x Magic não havia armador nem ala-pivô.
- **A causa:** as eras vinham das posições genéricas da nba_api ("Guard / Forward /
  Center"), então todo armador era SG, todo ala era SF, e PG e PF quase não existiam
  (1984-85 tinha 2 PG e 1 PF na liga inteira; Magic Johnson aparecia como SG, Kurt
  Rambis como SF). A altura era a média da posição: todo SG com 196 cm, todo SF com 201,
  todo C com 211.
- **A correção:** posição da própria temporada e altura/peso reais, do
  Basketball-Reference.
  - `scripts/fetch_bbref_positions.py` usa o `curl_cffi`, porque o site recusa
    clientes HTTP comuns. Lê 41 páginas de temporada e 26 do índice de jogadores, com
    cache em `.bbref-cache/` e uma requisição a cada 3,6 s, e grava
    `scripts/fixtures/bbref_positions.json`.
  - `scripts/sync_era_positions.js` aplica um patch de texto só nas linhas
    `pos`/`positions`/`heightCm`/`weightKg`. Rodar de novo dá o mesmo resultado.
- **Casamento:** pelo nome na temporada, desempatado pelo time (siglas históricas
  KCK/SEA/NJN/CHH/VAN... mapeadas para a franquia). Quem passou o ano lesionado é
  procurado na temporada vizinha. Nomes com grafia diferente casam por sobrenome + 3
  letras quando isso é único.
- **Resultado:** 96,6-100% dos jogadores encontrados por era, e as eras ficam com PG/SG/SF/PF/C
  equilibrados (1984-85: PG 59, SG 64, SF 73, PF 56, C 68). Magic PG com 2,06 m,
  McHale e Rambis PF, Rodman PF, Kerr e Harper PG.
- **`check_eras` (14 eras):** r médio 0,86-0,88 contra 0,88 antes, dentro do ruído.

### Eras: escudos de época, TV antiga e fotos que faltavam — FEITO (2026-10-18)

Pedido do usuário: Sonics, Vancouver e New Jersey apareciam com o escudo de hoje; um
filtro de TV antiga nas eras mais velhas; fotos dos jogadores antigos.
- **Identidade por temporada** (`src/eraIdentity.ts`): sigla, cidade, apelido e cores de
  época para as 8 identidades que mudaram.
  - As identidades: Seattle SuperSonics até 2007-08, New Jersey Nets até 2011-12,
    Washington Bullets até 1996-97, Vancouver Grizzlies até 2000-01, Kansas City Kings
    até 1984-85, San Diego Clippers até 1983-84, New Orleans (e NO/OKC) Hornets de
    2002-03 a 2012-13 e Charlotte Bobcats de 2004-05 a 2013-14.
  - **Onde vale:** `getTeamAccent`, `getTeamTricode`/`tricodeOf`, `getTeamCity` e
    `getTeamNickname` leem o ano da temporada na tela (`setEraYear`, em `App`/`CareerApp`
    a partir de `src/eraYear.ts`; na escolha de franquia, o ano da era escolhida). Valem
    no app inteiro e no 3D: o piso do Sonics fica verde e dourado. As 16 siglas montadas à
    mão a partir do id (`id.toUpperCase()`) passaram para `tricodeOf`.
  - **Avanço do save:** ao avançar, o time troca de nome no ano certo
    (`startOffseason`: o Sonics vira Thunder em 2008-09).
- **Logos de época de todas as franquias, ano a ano,** do thebasketballdatabase.com,
  incluídos no app (`scripts/fetch_era_logos.js`, `assets/era-logos/`, `src/eraLogos.ts`):
  - 1.160 franquia-temporadas e 121 imagens distintas (1,4 MB);
  - as 70 que faltam são anos em que o time não existia;
  - o `TeamLogo` usa o logo da temporada quando há um.
- **Filtro de TV antiga no 3D** (`components/court3d/EraTVFilter.tsx`): só camadas por
  cima da quadra (linhas de varredura, vinheta, tom lavado), sem custo no quadro.
  - Forte até 1989-90, leve nos anos 90, nenhum de 2000-01 em diante.
- **Fotos** (`scripts/sync_era_photo_gaps.js`): a CDN da NBA devolve uma silhueta cinza
  genérica (sempre o mesmo arquivo de 4.937 bytes) para 1.941 dos 2.242 jogadores com
  foto "latest", até Jason Kidd e Tim Hardaway.
  - **ESPN:** a busca dela deu foto para 231 jogadores, quase todos dos anos 2000.
  - **Avatar:** os outros 1.710 ganham `photoMissing`, e o `PlayerPhoto` desenha um
    avatar com iniciais e número numa cor fixa por jogador, no lugar da silhueta.
  - **Fotos do Basketball-Reference não foram usadas:** são fotos com direito autoral, e
    o thebasketballdatabase só tem a silhueta.
- **De quebra:** no intervalo do 3D no celular, a coluna de câmeras não aparece (em tela
  baixa ela cobria as opções; volta com o jogo rolando).
- **Conferido no navegador com o Bulls de 1995-96:**
  - escolha de franquia com SEA verde "SuperSonics", WSB "Bullets", CHA "Hornets" e os
    logos de 1996;
  - quinteto Kerr PG, Jordan SG, Pippen SF, Rodman PF, Longley C (avatar);
  - TV antiga no 3D.
  - `check_eras` r médio 0,88.

### 3. Ratings de veteranos (L) — FEITO (2026-10-12)

O caso que abriu o item (T.J. McConnell 88 aos 34) já tinha sido corrigido pela
passada do Basketball-Reference de 2026-10-06 (ele estava 82). O que sobrava não era
idade, era amostra pequena: reservas com poucos minutos e BPM quente ao lado de
titulares (Paul Reed 84 com 13,9 min, Thybulle e Toppin 82 com ~450 min).
`apply_bbref.py` agora ordena o OVR com o BPM regredido mais forte (`K_RANK` 1000 em
vez de 500) e o peso de minutos subiu de 0,08 para 0,12. off/def não mudam (o motor
transforma eles em pontos). 284 OVRs mudaram de −4 a +5; o top 12 é o mesmo.
Backtest: força do elenco x vitórias reais r 0,818 → 0,879, vitórias simuladas
0,816 → 0,830, todas as linhas de jogador melhores; OVR x BPM 0,918 → 0,882 (o efeito
pretendido: menos peso para BPM de pouca amostra). Ficou exposto um limite do motor,
ver item 12: jogadores com 20+ PPG caíram de ~30,5 para ~29,5 (piso do portão 30).

### 4. Redesign do celular — RISCADO (2026-10-12)

O item veio de uma anotação de 5/10 ("usuário insatisfeito com a UI, vai levar ao
Claude Design") que já tinha sido resolvida: o celular recebeu o redesign
"Transmissão" do handoff em 5-6/10 (commits `1705823`..`7171561`) e o PC o seu
layout em 8/10 (`9608dd2`). Não havia handoff novo pendente. Riscado pelo usuário.
Se o visual voltar a incomodar, entra como item novo e concreto.

### 5. Histórico da liga e da franquia (N) — FEITO junto com o 10 (2026-10-12)

Tela nova **Legado** (menu Mais / barra lateral), com quatro abas: Conquistas,
Temporadas, Recordes e Hall da Fama. A base é `SeasonState.seasonHistory`: um
`SeasonRecord` por temporada, gravado quando o campeão é coroado (campanha, seed,
até onde o usuário foi, folha, mandato, campeão e vice, melhor campanha da liga e os
líderes de PTS/REB/AST com 50+ jogos). Saves antigos começam a contar da próxima
temporada. Também novos: `draftInfo.teamId` (quem draftou) e `retiredFrom` (de qual
time ele se aposentou). Tudo em `services/historyService.ts`, derivado, nada pelo feed.
- **Recordes:** da franquia com o usuário, de uma temporada (liga) e de carreira
  (top 5 de PTS/REB/AST entre os jogadores da liga, com as carreiras reais semeadas).
- **Hall da Fama:** derivado na hora; entra o aposentado com pontuação ≥ 25 (MVP 10,
  MVP das Finais 6, DPOY 4, All-NBA 3, All-Star 1,5, título 2, prêmios menores 1,
  1 a cada 2.000 pontos). Em 10 temporadas simuladas entram ~20 (LeBron 191, Curry 99);
  Lowry (22) e Horford (20) ficam de fora.
- **Camisas aposentadas:** decisão do usuário. Candidato = quem se aposentou com a
  camisa do time dele.
- `scripts/check_history.ts [time] [temporadas] [save.json]` roda uma carreira com
  playoffs de verdade e confere o histórico; com o terceiro argumento grava um save
  pronto para o preview web.

### 6. Eras no modelo novo (L) — FEITO (2026-10-12)

As 41 eras agora têm ovr/off/def/usage/ts do Basketball-Reference, pelo mesmo
`apply_bbref.py --ratings --teams` da liga atual (BPM regredido por minutos, com a
temporada anterior pela metade; OVR mapeado na distribuição da própria era).
- `fetch_bbref.py --ratings-only` baixa só as páginas advanced (temporada e anterior)
  e `--standings-only` a classificação; `bbref_join` pula as páginas de dinheiro que
  uma era não tem.
- Nomes: `norm_name` não tira mais "JR" do começo (JR Smith), traduz letras que o NFKD
  não decompõe (Aşık, Guðmundsson), e há aliases para os apelidos da nba_api antiga
  (World B. Free, Tiny Archibald, Fat Lever, Flip Murray...). Um fallback casa
  sobrenome + 3 letras do primeiro nome quando é único. A liga atual sai idêntica.
- Salários continuam sintéticos na escala do teto atual (`compute_salary`), só que
  recalculados pelo OVR novo (12.911 jogadores).
- `pipeline/export_era_records.py` grava `scripts/fixtures/era_records.json` (vitórias
  reais por time), e o `check_eras` mede a correlação. **Vitórias simuladas x reais:
  r médio 0,54 → 0,86** (pior era 0,35 → 0,73), e as 41 melhoraram. Forma da liga
  dentro do real (dp 12,3, melhor 62, pior 17).

### 7. Desenvolvimento ativo (N) — FEITO (2026-10-12)

No cartão do jogador (Meu Time), seção **Treino**:
- **Foco** (Equilibrado / Arremesso / Defesa / Físico), `Player.trainingFocus`, lido
  por `runPlayerProgression` só enquanto ele está no time do usuário. Arremesso e
  Defesa concentram o mesmo ganho num lado (jovem: off +3,9 / def +0,9 contra +2,3 /
  +2,3), e esse é o off/def que o motor transforma em pontos. Físico: jovem evolui um
  pouco menos (×0,88); depois dos 28 tira 1 ponto de metade das quedas, mas zera o
  +1 do platô (veterano −1,74 → −1,31 por ano).
- **Promessa de minutos** (`services/developmentService.ts`): uma por temporada,
  para jogador de até 23 anos, até o jogo 15 ou durante draft/mercado. Cobrada no
  `startOffseason`: 24+ mpg cumpre (desenvolvimento ×1,25 e moral +12), menos que isso
  quebra (moral cai para no máximo 30, perto do pedido de troca em 25).
- **Técnico de desenvolvimento:** `developmentMultiplier` de /100 para /60 (0,65–1,4).
  Em 3 anos, técnico 95 = +0,7 OVR sobre o neutro, técnico 58 = −1,6 (era +0,45/−0,8).
- **Erosão do topo resolvida** (veio do item 12): veterano 34+ cai mais rápido (−1 a
  −4, chance 0,7+), a faixa 24-27 cresce mais (0,55 + potencial, +2 mais frequente) e
  o jovem um pouco mais. Em 12 anos o top-100 fica estável (86,4 → 86,1 e 86,5 → 86,4;
  antes 86,4 → 85,2).
- `scripts/check_development.ts` confere tudo isso.

### 8. 3D — Etapas 1 a 8 restantes (L)

Ver [PLANO-3D.md](PLANO-3D.md). Confirmar com o usuário ao fim de cada etapa.

### 9. Jogo decisivo no 3D (L) — FEITO (2026-10-12)

O Jogo 7 do usuário agora é jogado na quadra 3D ("Jogar o jogo 7 · Na quadra 3D" na
tela de Playoffs). O intervalo do 3D ganha, só nesse jogo, a **tática do quarto**
(Nenhuma / Fechar a defesa / Acelerar o ritmo / Bola na estrela), escolhida de novo a
cada quarto e somada à jogada e ao tempo pedido em `planQuarter`. A tela por quartos
(`LiveGameScreen`, `advanceLiveQuarter`, `startLiveGame`, `LiveGameState`,
`SeasonState.liveGame`) foi apagada; o estado do jogo pendente é só o
`playoff.pendingDecider`, então fechar o app no meio só faz o jogo recomeçar.
As táticas viraram perfil de risco: na tela antiga "isolar" dava +4 sem custo e era
sempre a resposta. Agora (margem por quarto, `check_watch_director`): nenhuma
+3,6 ±7,0, defesa +5,6 ±5,0 (segurar vantagem), ritmo +4,3 ±8,9, estrela +5,6 ±9,9
(correr atrás). Testado no navegador: Jogo 7 das Finais até a coroação do campeão.

### 10. Objetivos e conquistas de GM (N) — FEITO (2026-10-12)

12 conquistas derivadas do `seasonHistory`/`awardHistory`, com progresso quando dá:
Primeiro anel, Bicampeão, Dinastia (3 em 5), Reconstrução (≤30 vitórias → final de
conferência em até 3 temporadas), Título econômico (folha ≤ teto), Cria da casa (MVP
draftado por você), Olho bom (ROY draftado por você), 60 vitórias, Melhor campanha,
Zebra (Finais saindo do 5º ou pior), Presença garantida (5 playoffs seguidos),
Longevidade (10 temporadas). Na aba Conquistas da tela Legado.

### 11. Staff além do técnico (N) — FEITO (fase 3 em 2026-11-08)

Fase 3: traços, renovação antecipada, perda de profissionais para a CPU e staff no
Minha Carreira. Números e o que mudou do plano em [PLANO-STAFF.md](PLANO-STAFF.md).

Plano em [PLANO-STAFF.md](PLANO-STAFF.md) (2026-10-13): quatro cargos (preparador físico,
olheiro-chefe, analista de desempenho, assistente de vestiário), orçamento rígido, efeito
medido contra o profissional médio para não descalibrar a liga.

Assistentes, preparador físico (risco de lesão e carga) e olheiros (precisão do
relatório do draft). É grande porque cada um mexe num sistema já calibrado:
re-medir `check_coaches` e `diagnose_season`.

### 12. Ajustes técnicos menores (L) — FEITO em parte (2026-10-12)

- **Pontuação achatada — FEITO.** A NBA real de 2025-26 teve 46 jogadores com
  20+ PPG; a sim dava ~30. A fórmula (usage × TS × minutos) bate com a realidade
  (expoente 1,01 nos dois), então eram duas entradas erradas:
  - os titulares recebiam a curva de minutos na ordem da quadra (PG..C), e todo
    pivô ficava com 28 min (Jokić 28,2, real 34,8). `getRotationWeights` agora
    ordena os titulares por qualidade;
  - o `apply_bbref.py` puxava o usage dos astros para 17% (`K_RATE` 300 → 100;
    Dončić 38,1 → 35,2 antes).
  Os pivôs jogando mais levaram o líder de rebotes a 16; o expoente de rebote caiu
  de 1,0 para 0,8. Resultado: 20+ PPG 41,8, todos os 23 itens do `diagnose_season`
  na faixa, backtest vitórias r 0,855 e força x reais 0,887, PPG por jogador 0,895.
- **Erosão do topo — FEITO no item 7** (top-100 estável em 12 anos).
- `diagnose_season.ts` não responde às decisões (só simula). Sem mudança.
- `check_personality` ("elenco com líder termina com moral mais alta") e
  `check_decisions` eram instáveis: falhavam ~1 vez em 2 com ou sem mudança.
  **Resolvido em 2026-10-28** (`7e077d5`, semente fixa e amostras maiores; `a3beed5`,
  o teste do líder mede o mesmo time). Ver a [REVISAO-2026-10-25.md](REVISAO-2026-10-25.md), itens 33 e 35.

---

## 0. Rodar um APK — FEITO (2026-10-04)

Último APK testado pelo usuário: `609f0b0c` (tudo até `3e07c3f` — item 4
completo, elencos 2026-27, 3D novo), sem problemas.

**Ratings, salários e simulação recalibrados contra a temporada real (2026-10-06)**,
a pedido do usuário. Com 2025-26 encerrada, o pipeline (`nba-gm-simulator/pipeline`:
`fetch_bbref.py` → `export_reality.py` → `apply_bbref.py --ratings --salaries --teams`)
lê o Basketball-Reference e:
- **OVR/off/def** vêm do BPM/OBPM/DBPM reais, regredidos por minutos (com 2024-25
  como base para quem se machucou). off/def são lineares no BPM; o OVR usa a
  mesma distribuição de antes, só reordenada. OVR x BPM real: 0,85 → 0,96.
- **Salários reais** de 2025-26, anos restantes reais e extensões já assinadas
  em `nextSalary`; curva de mercado (`expectedSalary`) reajustada nos salários
  reais, sem desconto de juventude.
- **Uso (USG%) e aproveitamento (TS%) reais** em `Player.usage/ts`; os pontos de
  cada jogador saem de uso × TS × minutos (explica 99,7% do real).
- Motor: `matchupStrength` 1,15 → 1,8 (nova escala de off/def), modificadores
  de perfil do elenco a 35% (contavam em dobro o que o BPM mede), tocos mais
  concentrados.
- Medido em `scripts/backtest_season.ts` (vitórias sim x reais r 0,45 → 0,80;
  força do elenco x vitórias reais 0,42 → 0,79; PPG r 0,79 → 0,82) e
  `scripts/check_coaches.ts` (técnico elite +8,7 vitórias, fraco −6,2, contra
  um neutro). `diagnose_season` 0 de 23 fora da faixa.
- Visual (mesmo dia): rosto do jogador no Scout (`PlayerFace`), sigla + escudo +
  nome nas listas de times (`TeamLogo`), escudo translúcido no topo de Confirmar,
  troféu (silhueta Larry O'Brien, `components/Trophy.tsx`) sobre as Finais. Eras checadas em
  `scripts/check_eras.ts` (continuam no formato real).
- ~~Pendente: as eras ainda usam o modelo antigo de rating~~ — feito no item 6
  (2026-10-12). Resta nas eras: altura/peso por posição (não os reais) e pele pela
  foto só em 44% dos jogadores.

**Elenco padrão de volta a 2025-26 (2026-10-05)**, a pedido do usuário depois de
jogar: os elencos 2026-27 (pré-temporada, avaliados pelas estatísticas de
2025-26, calouros pela posição no draft) bagunçaram salários, OVR e
estatísticas. Voltaram os dados 2025-26 originais, com as 27 mudanças reais da
offseason de 2026 replayadas na passagem para a 2ª temporada. O pipeline
continua sabendo gerar a pré-temporada (`fetch_data.py --stats-season`).

**Sem replay da offseason real no save atual (2026-10-05)**, também a pedido do
usuário: engessava, e ele quer o "e se...". Da primeira offseason em diante, as
trocas e assinaturas da liga são da simulação (agência livre, trocas da CPU,
draft). `data/offseason_moves.json` e o flag `offseasonMovesApplied` saíram; as
eras históricas continuam encadeando a história real.

Build `ab6933d3` (tudo até a rodada de UI/UX, SDK 57.0.26) instalado e testado
pelo usuário no celular: sem problemas, inclusive em sessão longa. A correção do
Hermes V1 (`806f0d2`) está confirmada fora do navegador.

---

## 1. Ciclo de contratos — FEITO (2026-10-04)

Ver [PLANO-CONTRATOS.md](PLANO-CONTRATOS.md). Teto flexível com os números
reais de 2025-26, preço de mercado em todo contrato novo, direito de renovação,
exceção de nível médio, mercado que esfria, extensão na fila de decisões e
imposto cobrado pelo dono. Medido em `scripts/check_contracts.ts`.

Dinheiro morto ao dispensar: FEITO (2026-10-04) — o salário de quem é
dispensado sob contrato fica na folha (`Team.deadMoney`, somado em
`getTeamSalary`) até o contrato acabar, e a confirmação diz o preço antes.

## 2. Substituições e fadiga ao vivo no "Assistir ao Jogo" — FEITO (2026-10-04)

Ver [PLANO-BANCO.md](PLANO-BANCO.md). Energia por jogador, rotação automática
que roda o banco em minutos de NBA, aba **Quinteto** no huddle (trocas por
toque, rotação automática liga/desliga), energia dos seus cinco ao vivo com
aviso de exausto, e os minutos jogados na tela vão para o box score e para a
carga — segurar o titular o jogo todo custa no risco de lesão do jogo seguinte.

## 2b. O 3D refeito — FEITO (2026-10-04)

Pedido do usuário: o "Assistir ao Jogo" parecia protótipo. Refeito do zero em
`components/court3d/` — piso de madeira com a quadra pintada nas cores do
mandante (texturas geradas por código, `textures.ts`), arena com ~3.300
torcedores instanciados, placas de LED, mesa, bancos e telão (`Arena.tsx`),
cestas com vidro, rede e relógio de posse, e jogadores articulados com camisa e
número que correm, defendem, driblam e sobem pro arremesso (`PlayerRig.ts`).
Câmera nova "Perto" segue a bola. ~280 draw calls e ~250k triângulos, texturas
montadas em ~120 ms (V8) ao abrir a tela. Testado no celular pelo usuário no
APK `609f0b0c` (2026-10-04): tudo certo.

## 3. Tornar visível o que já existe — FEITO (2026-10-04)

Os quatro itens entraram juntos com uma rodada de acessibilidade e legibilidade:

- Tanking da CPU marcado em `TeamsList` (etiqueta "Loteria") e `TeamDetail`.
- Propostas expiram em `OFFER_TTL` (8 jogos), com contagem no card; a caixa vai
  a 3. Medido: 3,9 propostas por temporada (eram ~2).
- `Screen` ganhou `stickyHeader`; a Simulação mostra time, campanha, jogo e o
  humor do dono quando o hero sai da tela.
- A fase aberta (Draft / Agência Livre) ocupa o lugar de Playoffs na barra.

De quebra: todo `Pressable` declara papel (eram 62 sem — leitor de tela via
"genérico"), estados vão por `aria-*` (o `accessibilityState` não chegava ao
web), o `CtaButton` desabilitado mantém o `sub` que explica o porquê, rótulos
nunca abaixo de 9px (`MIN_LABEL_SIZE`; eram 186 entre 7 e 9,5px), barra de baixo
em 10px, `pointerEvents` movido para `style` (aviso de depreciação), e o SDK 57
alinhado nos patches (`expo-doctor` 21/21).

## 4. Imprensa e storylines — FEITO (2026-10-04)

O último item da camada de fantasia. Coletivas, manchetes, rivalidades, jogos de
revanche, marcos de carreira.

Ficou por último de propósito e continua fazendo sentido: ele precisava de uma
**superfície de decisão** pra grudar, e agora ela existe. A personalidade já
mostrou o caminho — o arquétipo não virou texto no card, virou como o jogador
responde à sua escolha. Imprensa tem que passar pelo mesmo teste.

**Restrição dura:** nada disso pode ser anunciado pelo feed `season.events`. O
buffer é de 50, a tela mostra 6, e uma offseason empurra centenas.

Fases: **coletiva** → rivalidades e jogos de revanche → manchetes e marcos de
carreira.

### 4a. Coletiva — FEITO (2026-10-04)

`services/pressService.ts`. A coletiva é uma decisão da fila (tipo
`press_conference`), chamada depois de 6 derrotas ou 7 vitórias seguidas — no
máximo 2 por temporada, 15 jogos de intervalo, nenhuma antes do jogo 10. Medido:
~1 por temporada, e a fila ficou em 6-7 decisões (dentro do orçamento de 4-8).

Cada resposta mexe em número que o motor lê:

- **Má fase:** bancar o elenco (ânimo da rotação +8, dono −3), cobrar o mais bem
  pago do quinteto (o dono gosta, +3; quanto o ânimo dele cai depende do
  arquétipo — o Líder aguenta e o time ganha embalo, o Imprevisível pode explodir
  e pedir para sair) ou garantir os playoffs.
- **Boa fase:** um jogo de cada vez (nada muda), dizer que é candidato (promessa
  de final de conferência; a Estrela adora) ou dar o crédito a um coadjuvante (o
  ânimo dele sobe, e uma Estrela na rotação fica incomodada).
- **Promessa pública:** uma por temporada, guardada em `owner.press`, aparece no
  painel do dono na Simulação e é cobrada em `evaluateSeasonOutcome`: cumprida
  +5, quebrada −12, e o dono cita a coletiva no veredito.

Medido em `scripts/check_decisions.ts`. A coletiva cede quando a temporada já
parou 7 vezes (`PRESS_QUEUE_CEILING`), para não estourar o teto da fila.

### 4b. Rivalidades e jogos de revanche — FEITO (2026-10-04)

`services/rivalryService.ts`.

- **Revanche:** quem trocou de time ganha +4 de OVR (o mesmo efeito "em
  chamas" que o motor já usa) no primeiro jogo contra o ex-time — vale para o
  craque que você trocou e volta para te castigar, e para o que você tirou de
  um rival. Quem mudou é derivado comparando os elencos dia a dia
  (`rosterSnapshot`), então toda rota de mudança entra. As mudanças da offseason
  real que levou ao elenco padrão vêm marcadas no `players.json` (`formerTeam`,
  gerado por `nba-gm-simulator/pipeline/sync_former_teams.py`) e viram revanche
  já na primeira temporada (~78 com o elenco 2025-26). Medido: ~46-56 noites de
  revanche por temporada na liga, ~2,5 envolvendo o seu time.
- **Rivalidades do seu time:** esquentam com eliminação nos playoffs (quem te
  eliminou vira rival na hora) e com jogos decididos por até 5 pontos; esfriam
  pela metade a cada verão; no máximo 3 rivais. Vencer um rival dá ânimo (+4) e
  embalo à rotação, perder tira (−3). Medido: ~2 rivais e ~2-3 jogos contra
  rival por temporada.
- Aparece no card do próximo jogo (Rival / Revanche, com o motivo e o efeito),
  na etiqueta "Rival" da lista de franquias e na página do time. Nada no feed.

Medido em `scripts/check_rivalry.ts` (carreiras com playoffs reais).

### 4c. Marcos de carreira e manchetes — FEITO (2026-10-04)

- **Carreiras reais:** `nba-gm-simulator/pipeline/sync_careers.py` grava em
  `players.json` os totais reais de carreira (jogos, pontos, rebotes,
  assistências, roubos, tocos) e os prêmios (títulos, MVPs, All-Star, All-NBA…)
  de cada jogador, com `career.seeded`. A ficha do jogador mostra a carreira
  real e o próximo marco. Com `--through` a carreira para na temporada anterior
  ao elenco (elenco 2025-26 → `--through 2024-25`), senão o ano que o save vai
  jogar contaria duas vezes.
- **Marcos** (`services/milestoneService.ts`): 5 mil a 50 mil pontos, rebotes,
  assistências, roubos, tocos e jogos. Na noite do marco o ânimo do jogador sobe
  (+10). Um veterano a uma temporada de um marco grande adia a aposentadoria
  (chance × 0,35) — o recorde segura o jogador na liga. Só contam carreiras reais
  ou de quem foi draftado dentro do save (numa era antiga a carreira começa do
  zero, e os marcos seriam falsos).
- **Manchetes** (`services/headlineService.ts`): a primeira página da
  temporada, derivada do estado a cada leitura — marco atingido, marco perto,
  corrida ao MVP (a mesma conta do prêmio, `mvpScore`), maior sequência da liga,
  cadeira quente do dono e a promessa da coletiva. Nenhuma manchete é mecânica
  nova: cada uma é a cara de algo que o motor já faz. Painel na Simulação, nunca
  o feed.

Medido em `scripts/check_milestones.ts`.

**Item 4 concluído.**

---

## 4c. Correções do teste no celular (adb) — FEITO (2026-10-07)

Percurso completo no Galaxy A57 pelo adb, sem nenhum erro de JS ou travamento.
Corrigidos, na ordem de gravidade:
1. Draft: o destaque troca de jogador depois de "Observar". Agora fica preso no observado, e o botão diz o nome.
2. Câmeras na tela em pé seguem o centro da jogada e acompanham mais.
3. Uniforme branco para o visitante quando as cores colidem.
4. Salário do time atual, não do maior pagador (Clarkson: buyout do Utah).
5. OVR ranqueado por BPM + uso + minutos (Booker voltou a titular); off/def continuam BPM puro.
6. Calouro do Ano limitado a até 24 anos.
7. Posição na conferência no Meu Time usa os mesmos desempates da Classificação.
8. Motivo de troca bloqueada mostrado por inteiro.
9. Pico de OVR coerente com o OVR atual.
10. Sigla do piso desvirada no celular: o expo-gl ignora o `pixelStorei`.
11. Seleção de franquia ordenada pelo número mostrado; escudos com fundo claro.
12. Parceiros de troca com escudo e em ordem alfabética; botão "Pronto" na folha.
13. Ritmo só depois de 5 jogos; barra de chance com cores distintas.
14. Plural de "jogo", etiquetas de playoff só depois de 10 jogos, "Final/FIM" duplicado.

`matchupStrength` 1,75. Backtest: vitórias r 0,80, força x reais 0,82, PPG 0,86, MPG 0,64.

## 5. Melhoria do 3D — FEITO (2026-10-11; aprovado pelo usuário em 2026-10-06)

Plano completo em [PLANO-3D.md](PLANO-3D.md), reescrito em cima do código atual
de `components/court3d/`. Etapas:
- 0: branch `melhoria-3d` e medição de referência
- 4b: ritmo da partida (transições com tempo real, compacto de posses)
- 1: piso e marcações oficiais
- 2: iluminação de arena simulada (APK #1)
- 3: tabela, aro e rede
- 4: jogadores com `action` vinda do `watchDirector` (APK #2)
- 5: placar e relógios ao vivo
- 6: bola
- 7: câmeras
- 8: desempenho

Regras:
- fora do 3D, só acréscimos opcionais em `watchDirector.ts` e na `WatchGameScreen`;
- os 5 modos de câmera continuam;
- nenhuma sombra em tempo real por padrão.

Depois do teste no celular (2026-10-07), entrou a **Etapa 4b (ritmo da partida)**, logo depois da 0. Os jogadores atravessam a quadra em menos de meio segundo e a câmera filma o vazio; sem ritmo jogável, o resto passa despercebido. Também entrou o restante das câmeras na tela em pé (Etapa 7).

**Começar pela Etapa 0** e confirmar com o usuário ao fim de cada etapa.

## Menor, ou fora de escopo por decisão

- **Feed ainda é 62% lesão — RESOLVIDO de outro jeito (2026-10-10).** O feed e os
  avisos na tela passaram a mostrar só o time do usuário (`Event.teamIds`), então o
  ruído de lesão da liga sumiu sem mexer no balanceamento. De quebra: as trocas
  aleatórias de prazo da CPU não pegam mais o time do usuário (`5befd04`, `3522743`).
- **Aposentadoria + curva de evolução — FEITO (2026-10-04).** Não havia
  aposentadoria e a liga envelhecia: o top-8 médio caía 4,5 de OVR em 10 anos.
  Medindo por faixa de idade apareceu a causa real — os calouros chegavam a ~68
  e não evoluíam (a evolução dependia quase só de minutos, que calouro não tem)
  e quem tinha 24-28 ganhava ~+0,1 por ano. `retirementService.ts` aposenta
  ~37 por temporada (painel próprio na tela de Simulação, nunca o feed), e a
  curva em `runPlayerProgression` foi recalibrada. Em 10 anos: top-100 86,4 →
  85,6 (era 86,0 → 81,7), top-8 81,9 → 80,0. Resta uma erosão lenta depois do
  7º ano; o `check_contracts` tem portão para ela não voltar a crescer.
- **Ratings de veteranos no pipeline — FEITO (2026-10-12),** ver item 3 acima.
- **`diagnose_season.ts` não responde às decisões** — só simula. Como decisões
  só afetam o time do usuário (1 de 30), as métricas de liga não se movem, mas é
  uma inconsistência.
- **Filtro de TV / uniformes de época** — cosmético, fora de escopo por decisão
  do usuário.
- **Regras de simulação variáveis por era** (ex. sem linha de 3) — o motor não
  tem engine de faltas em lugar nenhum, e nenhuma era alcançável precisaria.

---

## O que eu **não** faria

**Reescrever o motor em posses.** A calibração tornou isso desnecessário: o
modelo de pontos esperados produz 0 de 23 métricas fora da faixa real da NBA.
Seriam meses pra ganhar realismo que já existe.

**Refazer a UI inteira de novo.** A tentativa de paisagem foi construída,
avaliada e descartada em 2026-09-09. O que sobrou dela está no item 3.
