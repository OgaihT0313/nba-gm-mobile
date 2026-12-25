# Plano: jogo em paisagem no celular

**Situação:** fase A concluída em 2026-12-25: o usuário aprovou o
[desenho das telas](https://claude.ai/artifact/CZKsP7wsGejTLXmchMh4j8) (Temporada, Meu time, Trocas,
Assistir ao jogo e tempo pedido). Fases B e C liberadas, num ramo separado, depois das cadeiras,
mesa e câmeras do 3D. O "Assistir ao jogo" espera o 3D terminar. Nenhuma outra tela muda no código
antes de o usuário aprovar o desenho dela.

**Pedido:** no celular, o jogo inteiro passa para paisagem. O "Assistir ao jogo" também será
refeito, depois que o 3D terminar.

## 1. Aparelho de referência: Galaxy A57

- Tela de 6,7", 1080 x 2340. Deitado, cerca de **832 x 384** unidades de layout. O número é
  estimado (densidade padrão de 450 dpi) e muda com o "zoom da tela" do Android.
  **Confirmar no aparelho no primeiro APK.**
- Sobra largura e falta altura. O furo da câmera fica numa das laterais, e a barra de gestos
  ocupa a base.

## 2. O que acontece hoje com o celular deitado

O `app.json` já deixa girar (`orientation: "default"`), mas as telas foram desenhadas em pé.
Conferido no navegador a 832 x 384, sem furo nem barra de gestos (no aparelho sobra menos):

| Tela | Problema |
|---|---|
| Temporada | Barras fixas tomam metade da altura; a dica cobre mais uma faixa. Sobram uns 36% |
| Meu time | O bloco da cor do time e os números ocupam tudo; nenhum jogador aparece |
| Mercado, trocas | Só aparece "Você envia"; o outro lado da troca fica fora da tela |
| Liga | Cabem duas ou três linhas da classificação, com um vazio enorme no meio |
| Assistir ao jogo | O painel de jogadas cobre a quadra e passa por baixo do placar |

## 3. A tentativa anterior

Em 2026-09-09 a paisagem foi construída e desfeita no mesmo dia: o usuário rodou e não gostou
(ver [PLANO-V2.md](PLANO-V2.md), Fase 3). O registro não diz o que desagradou.
O que muda desta vez:

1. **Desenho antes do código.** Imagens de cada tela para aprovar.
2. **Piloto no aparelho.** Três telas num APK antes de converter o resto.
3. **Retrato intacto até o fim.** O layout novo entra ao lado do atual, num ramo próprio.

## 4. Regras do layout novo

- **Menu na lateral esquerda** (cerca de 72 de largura, ícone e nome), no lugar da barra de
  baixo. Devolve 58 de altura.
- **Sem barra fixa embaixo.** O botão principal ("Simular 7 dias", "Propor troca") vai para o
  topo ou para a coluna da direita, ao alcance do polegar.
- **Duas colunas** com rolagem própria: lista de um lado, detalhe do outro.
- **Topo único de 44**, com título, abas e situação na mesma linha.
- **Folhas de baixo viram painéis da direita**, com altura inteira.
- Dica e avisos num canto, sem cobrir conteúdo. Toque mínimo de 44; textos não diminuem.
- Margens respeitam o furo da câmera nos dois lados em que o aparelho pode deitar.

O layout de computador não serve direto: foi desenhado para 1440 x 900, e só o menu lateral dele
(232) tomaria 28% da largura. Dá para reaproveitar a divisão em colunas.

## 5. Telas

| Grupo | Telas | Em paisagem |
|---|---|---|
| Piloto | Temporada | Próximo jogo e simular à esquerda; pendências e resultados à direita |
| Piloto | Meu time | Quinteto na quadra à esquerda; elenco à direita |
| Piloto | Trocas | Você envia e você recebe lado a lado; veredito e botão à direita |
| 2 | Scout, agência livre, draft, ficha do jogador, comparação | Lista e detalhe |
| 3 | Classificação, playoffs, líderes, All-Star, calendário | Leste e Oeste lado a lado; chave inteira na tela |
| 4 | Prêmios, legado, início, escolha de era e time, decisões, demissão | Imagem de um lado, texto e ação do outro |
| 5 | Minha carreira | Mesmas peças |
| Própria | Assistir ao jogo | Quadra na tela toda, placar compacto no topo, controles nos cantos |

## 6. Fases

| Fase | Entrega | Para seguir |
|---|---|---|
| A. Desenho | Imagens das 3 telas do piloto e do "Assistir ao jogo", a 832 x 384 | Usuário aprova |
| B. Estrutura | Escolha de layout, menu lateral, topo, painéis e colunas; retrato igual ao de hoje | Testes e comparação em retrato |
| C. Piloto | As 3 telas do piloto e um APK | Usuário testa no A57 e aprova |
| D. Demais telas | Grupos 2 a 5, um por vez, com imagens | Aprovação por grupo |
| E. Assistir ao jogo | Tela refeita, já deitada | 3D terminado; medir fluidez no A57 |
| F. Fechamento | Travar em paisagem, revisar todas as telas, APK final | Usuário libera o `main` |

Quem faz o quê: o Gemini escreve o código; o Claude desenha, passa as tarefas, revisa e testa.
As fases A a D não dependem do 3D. A fase E depende.

## 7. Pontos técnicos

- `useDesktop` só vale na web a partir de 1100 de largura e é usado em 34 arquivos. Criar uma escolha
  única (`retrato`, `paisagem`, `pc`) em vez de espalhar medidas pelas telas.
- `Screen`, `HubTabs`, `BottomSheet`, `Dock`, `ContextBar` e `BottomNav` concentram a moldura:
  mudam primeiro, e muitas telas melhoram junto.
- Travar é `orientation: "landscape"` no `app.json`. É configuração nativa e exige **APK novo**.
  Conferir se aceita os dois lados; se não aceitar, usar `expo-screen-orientation`.
- No Android 16, telas grandes (menor lado de 600 ou mais) podem ignorar a trava. O A57 não entra
  nesse caso; tablets e dobráveis abertos, sim.
- No site aberto pelo celular não há como garantir a trava: em pé, mostrar "vire o aparelho" ou
  manter o retrato.
- O 3D deitado desenha o mesmo número de pixels, mas mostra mais quadra e torcida. O teste que
  "ficou liso" não garante esse caso: medir de novo.

## 8. Decisões do usuário

1. O que não agradou na tentativa de setembro: ele não lembra; vale o desenho aprovado.
2. Paisagem travada (proposta deste plano) ou o jogo aceita os dois jeitos. Manter os dois dobra o
   trabalho de conferir cada tela daqui para a frente.
