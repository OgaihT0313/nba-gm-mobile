# Plano de Ação 3D v2: modelos, jogadas e ambiente (NBA Manager)

**Situação:** proposta, escrita em 2026-12-10. **Nada daqui foi executado.** Pela regra do
[ROADMAP.md](ROADMAP.md), nenhuma fase começa sem pedido explícito do usuário.

Este plano dá sequência ao [PLANO-3D.md](PLANO-3D.md) (etapas 0 a 8, otimizações de
outubro) e ao commit `bd3b874` (arena PBR, tabela hidráulica, perfis de qualidade e rig
atlético, 2026-12-06). Ele trata de três coisas:
1. a modelagem 3D dos jogadores e da arena;
2. as jogadas, isto é, a animação das posses de bola;
3. o ambiente das quadras.

Também avalia se vale usar um modelo de IA que gere modelos 3D.

### Decisões do usuário (2026-12-10)

1. **Semelhança:** manter no 3D o sobrenome na camisa, a altura, o peso e o tom de pele
   reais. Rostos e corpos continuam genéricos: nada de foto de jogador real como entrada
   de IA.
2. **Uso pessoal.** O app não será publicado. As licenças "não comercial" dos planos
   grátis passam a servir (seção 2.6).
3. **Sem gasto extra.** O usuário assina o Claude e o Google AI Pro (Gemini, com o
   Antigravity). O plano usa essas assinaturas e os planos grátis; nenhuma ferramenta
   paga nova.
4. **Um perfil só (2026-12-12):** o botão `3D · …` saiu do jogo assistido. O 3D roda
   sempre no perfil do meio (Alto), no celular e na web. Os perfis Ultra e Leve
   continuam no código, só para teste. Onde este plano fala em "Leve como rede de
   segurança", isso agora é uma decisão de código, não uma opção do jogador.

---

## Resumo em 5 linhas

1. O que mais limita o visual hoje é o **jogador**: um boneco de ~30 peças rígidas por
   corpo, sem malha contínua nem esqueleto, animado por 13 ângulos calculados no código.
   Isso aparece nas juntas, nas mãos e na falta de variedade de movimento. Também custa
   cerca de 300 draw calls só nos dez jogadores.
2. O caminho recomendado é um **corpo base genérico com esqueleto** (glTF, licença CC0 ou
   feito no Blender) e uma **biblioteca de animações** (CC0 ou Mixamo), misturadas pelo
   que o `watchDirector` já manda (`action`/`actionT`).
3. A **IA de geração 3D não serve para o corpo principal**: não entrega topologia que
   deforma bem nem as áreas de material separadas que o uniforme do time precisa. Ela
   serve para **objetos de cena** (câmeras de TV, cadeiras, mesa, cooler, troféus) e para
   **variações de cabeça e cabelo** geradas só por texto.
4. **Primeira fase: medir e provar.** O `bd3b874` ligou PBR no perfil padrão do celular
   (Alto) e nunca foi medido no aparelho. Antes de trocar o boneco, é preciso medir isso e
   provar, num teste isolado, que um GLB com esqueleto carrega e anima no Android com o
   Expo 57.
5. **Semelhança:** o 3D mantém o sobrenome, a altura, o peso e o tom de pele reais
   (decisão do usuário, uso pessoal). Rostos e corpos novos são genéricos. Nunca usar
   foto de jogador real como entrada de uma IA.

---

## 1. Diagnóstico do estado atual

### 1.1 Stack e entrega

- Expo SDK 57 (`expo` ~57.0.26), React Native 0.86, React 19.
- `three` 0.185, `@react-three/fiber` 9.7 (entrada `/native`), `expo-gl` ~57.0.2.
- `@shopify/react-native-skia` 2.6.2 pinta as camisas, os decalques e o telão
  (`painter.ts`, com versão web em `painter.web.ts`).
- **Não há nenhum arquivo de modelo 3D no projeto.** Tudo é geometria procedural
  (`LatheGeometry`, elipsoides esculpidos, `mergeParts`) e textura gerada em código
  (`DataTexture` em `textures.ts`, Skia em `richTextures.ts`). A pasta `assets/` tem
  4,3 MB, sem GLB nem HDRI. O bundle web já tem 12,5 MB.

### 1.2 Jogadores (`PlayerRig.ts`, 1.163 linhas)

- **Como são feitos:** uma hierarquia de `THREE.Group` (quadril → coluna → pescoço,
  ombros → cotovelos, quadris → joelhos). Em cada grupo estão presas malhas rígidas:
  - tronco, braço e coxa torneados e esculpidos (`lathe` + `sculpt`);
  - mão com palma, dedos e polegar em elipsoides, sem dedos separados nem pulso;
  - cabeça com olhos, sobrancelhas, nariz e boca;
  - cabelos e barbas trocáveis, tênis em várias peças, bermuda, meias;
  - acessórios fixos pelo id: faixa, manga, munhequeira, joelheira.
- **Não usa malha com esqueleto** (`SkinnedMesh`): não há `Bone`, `AnimationMixer` nem
  glTF em `components/` ou `screens/`. As juntas são esferas que escondem a emenda entre
  as peças.
- **Animação procedural:** 13 ângulos (`Pose`: inclinação, quadris, joelhos, ombros,
  cotovelos) calculados a cada quadro a partir da velocidade, da `action` e do `actionT`.
  Por cima disso:
  - saltos por tipo de ação (`LEAP`);
  - cabeça seguindo a bola (limite ±70°);
  - giro do corpo com taxa limitada;
  - chiado do tênis.
- **Dados reais no corpo:**
  - altura e peso escalam o boneco (`heightCm`/`weightKg`);
  - a cor da pele sai da foto oficial (`skinTone`);
  - a camisa traz número e **sobrenome** (`paintRichJersey`).
- **Custo:** ~29 chamadas a `mesh(` no `createRig`, algumas dentro de laços. São cerca de
  30 malhas, ou 30 draw calls, por jogador, e cerca de 300 nos dez. No Galaxy, os
  jogadores custavam 5-6 ms de GPU (medição de 2026-10-11, antes dos corpos com anatomia
  de `a91dfcf`).
- **Limites visíveis:**
  - o corpo não deforma (ombro e joelho dobram como dobradiças);
  - a mão não segura a bola;
  - os movimentos saem de um só conjunto de curvas: todo arremesso e todo drible são
    iguais, só mudam a altura e o tempo;
  - acrescentar um movimento novo, como crossover, *step-back* ou *box-out*, custa
    dezenas de linhas de trigonometria.

### 1.3 Jogadas (`services/watchDirector.ts`, 1.720 linhas)

- O diretor monta cada posse como uma lista de **batidas** (`Beat`): as posições dos 10,
  a bola, quem tem a bola, passe, corta-luz, soltura e rebote.
- **Quatro jogadas de ataque** (`WatchPlay`): `pick_roll`, `pindown`, `post_up`, `iso`,
  mais lance livre. As trajetórias são curvas Hermite, sem parar a cada batida.
- **Ações por jogador** (`PlayerAction`): `dribble`, `pass`, `shot`, `layup`, `dunk`,
  `contest`, `screen`, `rebound`, `idle`. A finalização (`Finish`) pode ser arremesso,
  bandeja ou enterrada.
- O ritmo de tela (`advanceClock`) corta a transição entre posses. Por isso **não se vê
  contra-ataque nem a bola subindo a quadra**: cada posse entra já armada.
- **Pontos fortes:** tudo é puro e testado (`check_watch_director`). O 3D só lê o
  `CourtState`, então animações novas podem chegar por campos opcionais sem mexer no
  motor nem no placar.
- **O que falta para parecer basquete de TV:**
  - variedade de drible (troca de mão, hesitação, *between the legs*);
  - passe quicado, por cima e ponte aérea animados como tais (o `lob` existe no `Step`,
    mas o corpo faz o mesmo passe de peito);
  - recepção antes do arremesso (*catch-and-shoot*) e finta;
  - *box-out* na disputa do rebote;
  - defesa de ajuda com o corpo virado;
  - comemoração e reação depois da cesta;
  - rotina do lance livre;
  - de vez em quando, um contra-ataque inteiro na tela.

### 1.4 Arena e ambiente (`Arena.tsx`, `Hoop3D.tsx`, `arenaEnv.ts`, `textures.ts`)

- **Arquibancada** (`Bowl`): anel inferior de 14 fileiras e, nos perfis Ultra e Alto,
  anel superior de 8 fileiras com camarotes e faixa de LED.
  - A torcida é instanciada, com shader de vértice: fica de pé e pula nas cestas
    (`CrowdHype`).
  - As cadeiras a menos de 48 pés da lente viram um ponto, sem área nem pixel.
  - A torcida é feita de **caixas** (corpo, braços, cadeira), não de pessoas.
- **Beira da quadra:** mesa, bancos, placas de LED e, nos perfis Ultra e Alto, banco de
  reservas sentado, técnicos, cadeiras VIP e câmeras de TV.
- **Ambiente do ginásio:** placar central ao vivo, telão com replays, banners de título,
  treliças do teto (Ultra e Alto), fachos de luz pintados e flashes na torcida.
- **Tabela hidráulica** detalhada (`Hoop3D.tsx`): estrutura de aço, pistões cromados,
  quadro de alumínio. Nos perfis Ultra e Alto, a rede é trançada em 3D.
- **Piso:** textura gerada (tábuas, verniz pintado, marcações oficiais, decalques do time
  em Skia). Nos perfis Ultra e Alto ganha `normalMap` e `roughnessMap` gerados.
- **Iluminação:**
  - luz hemisférica, ambiente e direcionais;
  - tom ACES com PBR;
  - sombras em tempo real (PCF soft, mapa de 2048) **só no Ultra**;
  - `envMap` procedural (`arenaEnv.ts`, PMREM de uma cena falsa com bancos de luz e
    faixa nas cores do time), sem HDRI.
- **Filtro de TV de época** num shader só (`EraTVFilter.tsx`).

### 1.5 Perfis de qualidade (`quality.ts`) e orçamento no celular

| Perfil | PBR + envMap | Sombra | Anel superior, teto, rede 3D, beira de quadra | Escala do GLView | Padrão em |
|---|---|---|---|---|---|
| Ultra | sim | 2048 | sim | 0,85 | web |
| Alto | sim | não | sim | 0,72 | **celular** |
| Leve | não (Lambert/Phong) | não | não | 0,65 | — |

**Regra do 3D no celular: 60 quadros por segundo estáveis.** Ela vem da Otimização 2 do
[PLANO-3D.md](PLANO-3D.md), de 2026-10-18, que usou estas ferramentas:
- `framePacer.ts`, um relógio único de 60 Hz;
- `frameloop="never"` mais `advance`;
- GLView a 65% da tela;
- nenhum material PBR.

Medidas de referência, todas no Galaxy A57 (tela de 120 Hz, 1080×2340):

| Quando | Câmera | Medida |
|---|---|---|
| 2026-10-11 | TV | mediana de 7 ms, p95 de 13 ms, 7% de quadros atrasados |
| 2026-10-11 | Perto | mediana de 6 ms, p95 de 11 ms, 9% de quadros atrasados |
| 2026-10-11 | cena inteira | 28-32 ms forçados no Chrome do celular; torcida 3-4 ms, jogadores 5-6 ms, luzes ~7 ms |
| 2026-10-18, antes da Otimização 2 | TV | 74 qps, 48% de quadros irregulares |
| 2026-10-18, antes da Otimização 2 | Livre | 92 qps, 23% de quadros irregulares |

**Ponto de atenção:** o `bd3b874` mudou bastante desde essas medidas.
- Voltou a ligar `MeshStandardMaterial` e `envMap` no perfil **Alto, o padrão do
  celular**.
- Subiu a escala do GLView para 0,72 (eram 0,65 depois da Otimização 2).
- Acrescentou anel superior, treliças e rede 3D.

**Nenhuma medida no aparelho foi registrada depois dele.** É possível que o padrão do
celular hoje já esteja fora do orçamento de 60 qps. Por isso a Fase 0 começa medindo.

**Resolvido na Fase 0 (2026-12-10):** no Galaxy, o perfil Alto deu 60 qps nas câmeras
TV e Perto (seção 4, Fase 0).

---

## 2. Opções para os modelos

### 2.1 O que o jogo precisa de um modelo de jogador

Um modelo de jogador só serve se cumprir tudo isto:
1. **Malha contínua com esqueleto humanoide** de ~20-30 ossos. O fórum do three.js cita
   ~30 como o recomendado para celular; o custo está em atualizar os ossos na CPU.
2. **Áreas de material separadas:**
   - pele;
   - camisa, que recebe a textura do time pintada pelo Skia, como hoje;
   - bermuda;
   - meias e tênis;
   - cabelo.

   As cores vêm dos times, nunca fixas, como já é regra no PLANO-3D.
3. **UV limpa na camisa**, para número e nome.
4. **Orçamento:** ~5-8 mil triângulos por jogador no nível mais próximo e 1 a 3 draw
   calls por jogador. Hoje são ~30.
5. **Formato glTF/GLB**, que é o que o `GLTFLoader` do three lê.
6. **Licença que permita uso comercial** e embutir o arquivo no app.
7. **Aparência genérica**, que não lembre ninguém real (ver a seção 3).

### 2.2 Ferramentas de IA de texto ou imagem para 3D

| Ferramenta | Qualidade para este uso | Rig e animação | Formato | Polígonos | Licença e uso comercial | Custo | Encaixe no three.js/R3F em Expo |
|---|---|---|---|---|---|---|---|
| **Meshy** (Meshy 5/6) | Boa para objetos e personagens estáticos; textura com luz embutida; malha triangulada | **Sim:** rig automático de humanoides texturizados e biblioteca de mais de 600 animações (andar e correr, ações do dia a dia, dança, luta, movimentos do corpo). Não achei basquete; há texto→movimento pago em créditos | GLB, FBX, OBJ, USDZ | Ajustável (*remesh*) | Plano grátis: CC BY 4.0 (exige atribuição). Pagos (Pro e acima): licença privada, uso comercial | Pro ~US$ 20/mês (fontes de terceiros); rig e animação a 0 crédito; texto→3D 20 créditos (Meshy 6) | GLB direto; precisa limpar no Blender (separar materiais, refazer UV da camisa, reduzir polígonos) |
| **Tripo** (Tripo Studio) | Boa; segmentação em partes ajuda a separar roupa e corpo | **Sim:** rig automático e exportação em pose T | GLB, FBX, OBJ, USD, STL, 3MF | Sem número publicado | Grátis: **sem uso comercial**. Pago (Professional): comercial | Professional ~¥1.800/mês com 3.000 créditos (CGWorld); ~US$ 20/mês em diretórios | Mesmo trabalho que o Meshy |
| **Rodin / Hyper3D** (Gen-2, Gen-2.5) | A melhor topologia do grupo: **malha em quads**, de 1.000 a 200 mil faces | Não encontrei rig próprio | GLB, FBX, OBJ, USDZ, STL | Controlável (1k-200k faces em quads) | Comercial claro **só no plano Business**; nos planos Free e Creator, ler os termos | Por assinatura; ~US$ 0,40 por geração em marketplaces de API | Quads facilitam o rig no Blender; ainda precisa de rig e UV da camisa |
| **Hunyuan3D** (Tencent, 2.x) | Boa, de código aberto, roda local com GPU | Não | GLB, OBJ | Variável | Tencent Community License: **não vale na UE, no Reino Unido nem na Coreia do Sul**; acima de 1 mi de usuários mensais, negociar; proíbe usar a saída para treinar outra IA. Algumas versões são não comerciais | Grátis local (GPU própria) ou por API de terceiros | Possível, mas a licença complica e a instalação é pesada |
| **TRELLIS.2** (Microsoft, dez/2025) | Alta para objetos; imagem→3D | Não | GLB | Alta, precisa reduzir | **MIT** (código e pesos); dependências como `nvdiffrast` e DINOv3 têm licença própria | Grátis, mas pede Linux e ~24 GB de VRAM | Só como gerador de objetos no PC; não roda no app |
| **Luma Genie** | — | — | — | — | — | — | **Encerrado em 2026-01-01.** Fora de questão |

O que vale para todas:
- Geram uma **estátua**: malha única, com a textura "assada" e a luz embutida.
- Não separam a camisa num material próprio com UV limpa para o número.
- Pedem limpeza no Blender: reduzir polígonos, refazer a UV, separar materiais, conferir
  pesos do rig nos ombros e joelhos.
- Com foto como entrada, **reproduzem a pessoa da foto**. Isso é proibido aqui (seção 3).

### 2.3 IA para animação (o que mais importa para as jogadas)

| Opção | O que faz | Licença | Custo | Observação |
|---|---|---|---|---|
| **Meshy**: animações prontas e texto→movimento | Biblioteca humanoide e movimento a partir de texto | Mesma do Meshy | Animações prontas sem crédito; texto→movimento consome créditos | Testar prompts de drible, arremesso, bandeja e *box-out*. A qualidade em movimentos de esporte não está confirmada |
| **DeepMotion** (Animate 3D / SayMotion) | Captura de movimento a partir de vídeo, ou movimento a partir de texto | Grátis: **não comercial**. Pago: comercial, mas proíbe revender o movimento como arquivo solto | Starter ~US$ 9-15/mês (fontes divergem) | Usar **vídeo gravado pelo próprio usuário** (arremessando numa quadra, por exemplo). **Nunca** vídeo de transmissão da NBA, que tem direito autoral e mostra pessoas reais |

### 2.4 Alternativas sem IA

| Opção | O que dá | Licença | Custo | Observação |
|---|---|---|---|---|
| **Quaternius:** Universal Base Characters + Universal Animation Library 1 e 2 | Corpos base humanoides (~13 mil triângulos em média) e 120 + 130 animações no **mesmo esqueleto** | **CC0** (domínio público) | Grátis; o arquivo-fonte .blend da biblioteca 2 é pague-quanto-quiser (sugestão de US$ 14,99) | **Melhor ponto de partida:** glTF pronto, licença sem atrito, esqueleto único para corpo e clipes. Precisa de clipes de basquete feitos à parte |
| **Mixamo** (Adobe) | Rig automático e uma biblioteca grande de animações humanoides | Uso comercial em jogos sem royalties nem atribuição, **desde que embutido**: não pode redistribuir os FBX soltos | Grátis (conta Adobe) | Bom para completar clipes. Exporta FBX; converter para GLB no Blender. Conferir o FAQ oficial antes de publicar |
| **Ready Player Me** | — | — | — | **Encerrado em 2026-01-31** (comprado pela Netflix); APIs e SDKs fora do ar. Fora de questão |
| **Blender** | Modelar, refazer topologia, rig (Rigify), ajustar pesos, assar luz e AO, exportar glTF | GPL (a ferramenta; o que você faz nela é seu) | Grátis | Ferramenta de montagem para qualquer caminho acima |
| **glTF-Transform** (linha de comando) | Reduzir polígonos, quantizar, juntar texturas e materiais | MIT | Grátis | Usar só **quantização** (`KHR_mesh_quantization`, sem decodificador). Draco, meshopt e KTX2 dependem de WASM e workers e têm relatos de falha no React Native |

### 2.5 Veredito sobre a IA de geração

| Uso | Vale? | Por quê |
|---|---|---|
| Corpo principal do jogador | **Não** | Não sai com topologia de deformação, áreas de material por time nem UV de camisa; o retrabalho no Blender é maior do que partir de um corpo CC0 com esqueleto |
| Variações de cabeça, cabelo e rosto genéricos | **Sim, com cuidado** | Só por texto, nunca por foto; 6 a 10 variações reduzidas no Blender e encaixadas no pescoço do corpo base |
| Objetos da arena (câmeras de TV, cadeiras, mesa, cooler, garrafas, troféu, placar antigo por era) | **Sim** | Objeto estático é onde a IA mais acerta, e não tem risco de semelhança |
| Animações de basquete que faltarem | **Talvez** | Testar o texto→movimento do Meshy, ou o DeepMotion com vídeo próprio, **depois** de esgotar os clipes CC0 e Mixamo |

Custo: nenhum. Com uso pessoal e sem gasto extra, os planos grátis e as assinaturas
atuais bastam (seção 2.6).

### 2.6 Com o que o usuário já assina (decisão de 2026-12-10)

**Máquina do usuário:** RTX 3050 de 6 GB (notebook) e Blender 5.3 (instalado em
2026-12-10). No Antigravity do usuário está disponível o **Gemini 4 Neon**, que ele diz
poder usar.

| Ferramenta | Para que serve aqui | Limite |
|---|---|---|
| **Gemini: imagem (Nano Banana)** | Folhas de referência de um atleta **genérico** (frente, lado, costas, pose T), conceitos de cabeças, penteados e objetos da arena. Essas imagens alimentam as ferramentas de imagem→3D | Pedir sempre "pessoa fictícia", sem nome de jogador real. A imagem não é um modelo 3D |
| **Gemini 4 Argon no Antigravity** | Segundo as notícias, dirige o Blender por **Blender MCP** a partir de uma imagem, montando e refinando cenas 3D. Útil para objetos e para a arena | **Não achei fonte que diga que ele gera GLB direto.** O acesso no plano Pro é confuso: a Google anunciou para o Pro em 15/10, outras fontes dizem que é só Ultra, e uma nota fala em saída do Antigravity em 30/11. **Conferir no próprio Antigravity** se o Argon aparece |
| **Claude Code (esta sessão)** | Roda o Blender **sem janela** com scripts Python: reduzir polígonos, separar materiais (pele, camisa, bermuda, tênis), refazer a UV da camisa, aplicar o rig, reajustar clipes ao mesmo esqueleto e exportar o glTF. Depois, escreve o código do jogo | Precisa do Blender instalado. Rig e pesos feitos por script precisam de conferência visual (prints renderizados) |
| **Meshy grátis** | Imagem→3D, rig automático e biblioteca de animações | Licença CC BY 4.0 (exige atribuição: pôr os créditos numa tela de "Sobre"). Créditos mensais limitados: gerar poucas peças, escolhidas |
| **Tripo grátis** | Imagem→3D com segmentação em partes, rig automático | Sem uso comercial, o que serve para uso pessoal. Créditos limitados |
| **Hunyuan3D e TRELLIS.2 (demos web)** | Imagem→3D de objetos, grátis | Na máquina do usuário não rodam localmente (o TRELLIS.2 pede ~24 GB de VRAM). Usar as demonstrações online, com fila. A licença do Hunyuan3D vale no Brasil |
| **Quaternius (CC0) e Mixamo (grátis)** | Corpo base com esqueleto e animações | Continuam sendo a base do corpo e dos clipes |

**Fluxo sugerido sem gasto:**
1. Gemini gera a imagem de referência genérica.
2. Meshy ou Tripo grátis transformam a imagem em 3D, só para **objetos e cabeças**.
3. Claude Code limpa no Blender por script e exporta o GLB.
4. O corpo e as animações vêm do Quaternius e do Mixamo.

O veredito da seção 2.5 não muda: IA no corpo principal continua desaconselhada. O que
muda é que testar IA nos objetos e nas cabeças fica de graça.

---

## 3. Restrições

### 3.1 Marcas e semelhança de jogadores reais

- **Regra deste plano:** todo modelo novo é **genérico e original**. Não pode ter:
  - rosto, tatuagem, penteado marcante ou tênis assinado de jogador real;
  - logo da NBA nem de times;
  - foto de jogador real como entrada de IA.
- **O risco que já existe no jogo** (sinalizado aqui, não muda neste plano):

| Onde | O que usa de real | Risco |
|---|---|---|
| Outras telas | Nomes reais, fotos oficiais (*headshots*), siglas e cores dos times, "NBA" no nome do app | **Alto** se o app for distribuído. O direito de nome, imagem e semelhança dos jogadores é licenciado em grupo pelo sindicato (NBPA, hoje pela Plyrs Untd), e as marcas dos times pela NBA. Os jogos que usam isso, como a série NBA 2K, têm acordo pago com a liga e o sindicato |
| 3D: camisa | Número e **sobrenome** real | Médio. Junto com o time e a cor, identifica a pessoa |
| 3D: corpo | **Altura e peso reais** e **tom de pele tirado da foto oficial** | Médio. Aproxima o boneco da pessoa real; um corpo realista com cabeça detalhada aumenta esse risco |

- Enquanto o app for **de uso pessoal** (APK no próprio celular, como diz o PLANO-3D), o
  risco prático é baixo. Isto não é parecer jurídico.
- **Decisão (2026-12-10):** o app é de uso pessoal; ficam o sobrenome, a altura, o peso
  e o tom de pele reais. Se um dia houver plano de publicar, rever esta seção antes:
  trocar nomes e fotos por fictícios, ou tirar o sobrenome da camisa e sortear o tom de
  pele e o corpo pelo id.

### 3.2 Tamanho

- **Orçamento total de modelos e animações: até ~3 MB**, contados assim:
  - corpo base: ~0,5-1 MB;
  - animações: ~1 MB para 30-40 clipes;
  - cabeças: ~0,3 MB;
  - objetos de cena: ~0,5 MB.
- Os GLB entram como **arquivo de asset** (Metro `assetExts`), fora do JS. Mesmo assim
  aumentam o APK e o export web. Medir o tamanho do export web e do APK a cada fase.
- Texturas em PNG/JPEG de até 512 px. Camisa e decalques continuam no Skia, como hoje.
- Carregar só ao abrir "Assistir ao jogo", nunca no início do app.

### 3.3 Desempenho no celular

- 60 qps estáveis no Galaxy A57 no perfil padrão, medidos com `scripts/device_3d.sh` nas
  5 câmeras.
- **Meta de ganho:** jogadores de ~300 para ≤ 30 draw calls, com no máximo ~30 ossos cada.
- A atualização dos ossos roda na CPU. Com 10 jogadores × 30 ossos são ~300 matrizes por
  quadro, valor baixo. Os 300 corpos da torcida **não** podem virar malhas com esqueleto.
  Para a torcida, a opção é animação em textura (VAT) com instâncias, ou continuar como
  hoje.
- O `InstancedMesh` do three não anima malhas com esqueleto. Os 10 jogadores são
  `SkinnedMesh` separados, e isso cabe no orçamento.
- Material dos jogadores: Lambert ou Phong no perfil Leve e Standard só nos perfis acima,
  como hoje.

### 3.4 Expo SDK 57

- **Antes de escrever qualquer código**, ler a documentação versionada em
  https://docs.expo.dev/versions/v57.0.0/ (regra do `AGENTS.md`), em especial `expo-gl`,
  `expo-asset` e a configuração do Metro para extensões de asset.
- Há relatos (2024) de GLB carregado por `Asset.fromModule` que **falha no Android** e
  funciona na web. Também há relatos de meshopt e KTX2 que não carregam no React Native.
  Por isso a Fase 0 tem uma prova técnica isolada antes de qualquer troca.
- O `three` continua numa cópia só (`metro.config.js`, Etapa 0 do PLANO-3D). O
  `GLTFLoader` vem de `three/examples/jsm`; conferir que não traz uma segunda cópia.

---

## 4. Plano em fases

Regras herdadas do PLANO-3D:
- **Mudanças aditivas** no `CourtState`: campos opcionais novos, nada muda de significado.
- **Placar e resultado intactos.**
- Uma fase por vez; no fim de cada fase:
  - `npx tsc --noEmit -p .`;
  - `npm run check` (inclui o `check_watch_director`);
  - conferência no navegador;
  - **APK medido no Galaxy**.
- Commit só quando o usuário pedir.
- O perfil **Leve** continua funcionando com o boneco atual até a Fase 5. É a rede de
  segurança.

### Fase 0: medir o presente e provar o caminho

- **O que muda:** nenhum visual.
  - Medir no Galaxy o estado depois do `bd3b874`, nos três perfis × 5 câmeras:
    - qps;
    - quadros irregulares;
    - p95;
    - draw calls e triângulos pela sonda `__court3d`, separados por jogadores, torcida,
      arena e cestas.
  - **Prova técnica isolada:** carregar um corpo CC0 (Quaternius) com um clipe de corrida
    numa cena de teste. Fazer o mesmo com 10 cópias, com `AnimationMixer`, no Android pelo
    Expo 57 e na web. Medir:
    - se carrega;
    - o tempo de carga;
    - o custo por quadro;
    - o tamanho no APK e no export web.
  - Escrever o orçamento final de triângulos, ossos e MB com base nos números.
- **Esforço:** P (1-2 sessões). **Risco:** baixo.
- **Como medir o ganho:** é a linha de base de todas as fases seguintes.
- **Decisões e ações do usuário:**
  - autorizar e instalar o APK de teste;
  - se o Alto estiver fora dos 60 qps, decidir entre voltar o padrão do celular para o
    Leve ou cortar itens do Alto;
  - instalar o Blender (grátis), para o Claude Code usá-lo por script a partir da
    Fase 1;
  - conferir no Antigravity se o Gemini 4 Argon aparece no plano Pro.

**ANDAMENTO (2026-12-10): feito no PC e no navegador; falta o Android.**

O que foi feito:
- **Pipeline no Blender por script:** `scripts/blender/make_spike_runner.py` (Blender 5.3,
  sem janela) gera `assets/models/spike-runner.glb`:
  - corpo genérico de malha contínua (modificador Skin + subdivisão);
  - 17 ossos com pesos automáticos;
  - 4 materiais por área (pele, camisa, bermuda, tênis);
  - clipes `run` e `idle`;
  - 6.736 triângulos, **230 KB**, sem imagens e sem Draco.

  Não baixou nada da internet.
- **Carregamento no jogo:** `components/court3d/glb.ts` lê os bytes. No celular usa
  `expo-asset` e `File.arrayBuffer` do `expo-file-system`; na web, `fetch`. Depois passa
  ao `GLTFLoader.parse`. O `metro.config.js` ganhou `glb` nas extensões de asset.
- **Teste na cena real:** `components/court3d/SkinnedSpike.tsx`, só em modo dev, parado
  até `__court3dSpike = 10` no console. Põe 10 corpos com esqueleto correndo em volta do
  círculo central, com `AnimationMixer`.

Medido no navegador do PC (tela de celular em pé 375×812, câmera Livre, 1º quarto):

| Perfil | Draw calls (total / jogadores) | Triângulos (total / jogadores) |
|---|---|---|
| Ultra | 667 / ~560 (a sombra desenha os jogadores de novo) | 1,04 mi / ~276 mil |
| Alto (padrão do celular) | 347-357 / ~275-285 | 892 mil / ~138 mil |
| Leve | 339 / ~283 | 600 mil / ~138 mil |

- **Os jogadores são ~80% dos draw calls** nos perfis Alto e Leve: 285 malhas visíveis,
  28,5 por jogador.
- **Com os 10 corpos com esqueleto no lugar dos bonecos** (perfil Alto): 90 draw calls
  no total, contra 347. Os jogadores caem de ~275 para ~33. Os triângulos caem de 892
  para 797 mil.
- **Carga do GLB:** 14 ms na web. A malha deforma contínua: joelho e cotovelo dobram sem
  emenda (conferido em print de perto).
- **O tempo de quadro no PC não diz nada:** fica preso nos 16,7 ms do vsync em todos os
  perfis. A comparação que vale é no Galaxy.

Achados para as próximas fases:
- **Um material = um esqueleto.** O `GLTFLoader` cria um esqueleto por parte da malha:
  10 corpos × 4 materiais = **40 esqueletos** atualizados por quadro. Na Fase 1, o corpo
  deve sair numa parte só, com as áreas de cor numa textura ou em cor por vértice: 1 draw
  call e 1 esqueleto por jogador.
- **Possível vazamento ao trocar de perfil** (já existia antes deste teste): as texturas
  vivas subiram de 29 para 51, 77 e 127 a cada troca de qualidade. Os bonecos são
  recriados e as texturas antigas aparentemente não são liberadas. **Corrigido em
  2026-12-10:**
  - os bonecos, o piso, os decalques, a bola, os aros e a arquibancada agora liberam o que
    construíram quando são refeitos (`components/court3d/dispose.ts`, `Rig.dispose`);
  - o mapa de reflexo da arena (PMREM, 768×1024) é liberado pelo render target, não só
    pela textura.

  Depois de 40 trocas, as texturas ficam entre 27 e 39 (o vaivém vem da pintura das
  camisas) e as geometrias param em 113–114 no Leve.
- As bordas entre materiais no corpo de teste saem serrilhadas, porque a separação foi
  feita por face. No corpo de verdade isso vem da UV.

**Falta no Android** (não há `adb` nem SDK Android nesta máquina, e o APK sai pelo
GitHub Actions):
1. Medir os três perfis no Galaxy, nas 5 câmeras.
2. Provar a carga do GLB no aparelho.

**APK de teste (2026-12-10):** branch `teste-3d-fase0` (commit `58b5fa0`). Ela parte do
`origin/main` (`5300102`), o mesmo commit do `apk-1007` instalado. Por isso o save passa
pelo mesmo código de hoje: os 5 commits locais do `main` (save, organização) **não** estão
nela. Nessa branch, e só nela, `SPIKE_ENABLED = true`, o que põe no 3D, logo abaixo do
placar:
- um **medidor**: quadros por segundo, p95 do intervalo entre quadros e % de quadros
  acima de 20 ms, sempre do último segundo;
- um **botão**: `BONECOS` ⇄ `ESQUELETO ✓`. Ele troca os 10 bonecos atuais por 10 corpos
  com esqueleto correndo em volta do círculo central e mostra o tempo de carga do GLB (ou
  o erro).

O medidor conta o intervalo entre quadros que o app desenha (o relógio de 60 Hz do
`framePacer`). Não mede a GPU por dentro, mas é o que o olho vê. No navegador ele bateu
com a sonda `__court3d`.

**Roteiro no Galaxy:**
1. Instalar o APK da página Releases por cima do atual (mesma assinatura; o save fica).
2. Abrir um jogo em "Assistir ao jogo".
3. Para cada perfil (botão `3D · …`, removido em 2026-12-12: Alto, que é o padrão, Leve e Ultra), em cada câmera
   (Livre, TV, Perto, Aérea, Cesta): esperar ~5 s e anotar o medidor com `BONECOS`.
   Depois tocar o botão, esperar ~5 s e anotar com `ESQUELETO ✓`.
4. Anotar se apareceu "GLB … ms" (carregou) ou "erro: …".

O mínimo que já responde à Fase 0: Alto e Leve, nas câmeras TV e Perto. São 8 leituras.

**Leituras no Galaxy (apk-1008, 2026-12-10, relatadas pelo usuário):**

| Perfil | Câmera | BONECOS | ESQUELETO ✓ |
|---|---|---|---|
| Alto | TV | 60 qps | 60 qps |
| Alto | Perto | 60 qps | 60 qps |

- **O GLB carregou no Android** ("GLB … ms" no medidor): `expo-asset` +
  `File.arrayBuffer` + `GLTFLoader.parse` funcionam no SDK 57.
- O p95 e o % acima de 20 ms não foram anotados; o Leve não foi medido. Com o Alto nos
  60 qps, ficaram dispensados.

**FASE 0 CONCLUÍDA (2026-12-10).** Respostas às duas perguntas:
1. **O perfil Alto do `bd3b874` cabe nos 60 qps do Galaxy**, nas câmeras TV e Perto. O
   padrão do celular continua Alto.
2. **Um GLB com esqueleto carrega e anima no Android com o Expo 57.** Dez corpos de
   ~6,7 mil triângulos com `AnimationMixer` não tiraram nenhum quadro do medidor. Eles
   substituíram ~275 draw calls dos bonecos por ~40 (4 materiais × 10; na Fase 1, 1 por
   jogador).

A Fase 1 está liberada do ponto de vista técnico e espera o pedido do usuário.

**Depois do teste:** a branch `teste-3d-fase0` pode ser apagada. No `main`, o teste
continua só em modo dev (`SPIKE_ENABLED = __DEV__`).

### Fase 1: jogador com malha e esqueleto

- **O que muda:** `PlayerRig.ts` ganha uma segunda implementação, que lê um GLB, mantendo
  a **mesma interface `Rig`** (`setPlayer`, `update`, `hands`, `yaw`). Assim o `Court3D`
  quase não muda.
  - **Corpo base genérico:** Quaternius CC0 ou modelado no Blender, reduzido a ~6-8 mil
    triângulos e ≤ 30 ossos.
  - **Materiais por área:**
    - pele (tom pelo id, ou pela foto, conforme a decisão da Fase 0);
    - camisa, com a textura Skia atual remapeada para a UV nova;
    - bermuda, meias, tênis e cabelo.
  - **Altura e peso** pela escala dos ossos, como hoje pela escala dos grupos.
  - **Os acessórios atuais** (faixa, manga, joelheira) presos aos ossos.
  - **Primeiro passo de animação:** os 13 ângulos atuais aplicados aos ossos. O
    movimento fica igual ao de hoje e só o corpo melhora; isso isola o risco.
  - O perfil **Alto**, o único do jogo desde 2026-12-12, usa o corpo novo; o boneco atual
    fica no código como reserva enquanto o corpo novo não estiver pronto.
- **Esforço:** G. **Risco:** médio (UV da camisa, pesos nos ombros, carga no Android).
- **Como medir o ganho:**
  - draw calls dos jogadores de ~300 para ≤ 30;
  - qps do Galaxy igual ou melhor que na Fase 0;
  - prints lado a lado nas câmeras TV e Perto;
  - tamanho do GLB dentro do orçamento.
- **Decisões e ações do usuário:**
  - aprovar a cara do corpo base em prints, antes de fazer a camisa;
  - nenhuma conta: o corpo vem do Quaternius (CC0) e a limpeza é por script no Blender.

### Fase 2: biblioteca de animações e mistura

- **O que muda:** o rig passa a tocar **clipes** com `AnimationMixer`, com transição
  suave (*crossfade*) dirigida pela `action`/`actionT` que o diretor já manda. A
  locomoção mistura parado, andar, correr e piques pela velocidade.
  - **Clipes-alvo (~30-40):**

    | Grupo | Clipes |
    |---|---|
    | Locomoção | parado e respirando, andar, correr, pique, correr de costas, deslize defensivo |
    | Drible | parado, em movimento, troca de mão, hesitação |
    | Finalização | arremesso, bandeja, enterrada com uma e com duas mãos |
    | Passe e recepção | passe de peito, quicado e por cima; recepção |
    | Defesa e rebote | contestação, *box-out*, rebote |
    | Outros | corta-luz, comemoração, rotina de lance livre |

  - **Ajustes procedurais por cima dos clipes:**
    - a cabeça segue a bola, como hoje;
    - a mão encaixa na bola por IK de dois ossos no braço;
    - os pés ficam presos ao chão nas paradas.
  - **De onde vêm os clipes, nesta ordem:**
    1. Quaternius CC0;
    2. Mixamo, convertido para GLB;
    3. Meshy texto→movimento ou DeepMotion com vídeo próprio, só para o que faltar.

    Todos são reajustados para o mesmo esqueleto no Blender.
- **Esforço:** G. **Risco:** médio. Achar clipes de basquete bons é a incerteza principal.
- **Como medir o ganho:**
  - `check_watch_director` verde;
  - checagem nova: toda `action` tem um clipe;
  - nenhum pé deslizando acima de um limite (medido no 3D pela sonda);
  - o usuário avalia um quarto gravado;
  - qps igual ao da Fase 1.
- **Decisões e ações do usuário:**
  - conta Adobe, se o Mixamo for usado (grátis);
  - se faltarem clipes, testar os créditos grátis do Meshy (texto→movimento) ou do
    DeepMotion (grátis é não comercial, o que serve para uso pessoal), com vídeo gravado
    pelo próprio usuário se for o caso.

### Fase 3: jogadas mais ricas (`watchDirector.ts`)

- **O que muda:** campos e ações **aditivos**, com o placar e o roteiro de pontos iguais.
  - **Novas `PlayerAction` opcionais:**
    - `crossover`, `hesitation`;
    - `catch`, `pump_fake`;
    - `bounce_pass`, `lob_pass`, `alley_oop`;
    - `box_out`, `help`, `closeout`;
    - `celebrate`.

    Algumas já têm o dado no diretor, como o `lob` do `Step` e a ajuda e o *closeout*
    das jogadas.
  - **Transição visível às vezes:** um contra-ataque inteiro na tela depois de roubo ou
    rebote longo, em vez do corte. É escolhido pelo diretor e limitado para não alongar
    demais o quarto em 1x (hoje ~194 s).
  - **Uma ou duas jogadas novas** além das quatro (por exemplo *handoff* e *drive and
    kick*). Elas entram no `CPU_PLAYS` e na tática só se o usuário quiser; senão são
    variações visuais das quatro atuais.
- **Esforço:** M a G. **Risco:** médio. O ritmo de tela e o `check_watch_director`
  precisam continuar verdes.
- **Como medir o ganho:**
  - contagem de ações diferentes por quarto (meta: ≥ 12 tipos);
  - duração do quarto em 1x dentro de ±10% da atual;
  - todas as checagens atuais verdes.
- **Decisões e ações do usuário:**
  - se jogadas novas viram opção tática ou só variedade visual;
  - quanto de contra-ataque vale mostrar.

### Fase 4: ambiente das quadras

- **O que muda:**
  - **Objetos de cena reais** em GLB no lugar das caixas, gerados por IA (Meshy, Tripo
    ou Rodin) e reduzidos no Blender, todos genéricos e sem marca:
    - câmeras de TV;
    - cadeiras da beira da quadra;
    - mesa de anotação;
    - cooler e toalhas;
    - escada e carrinho da tabela.
  - **Banco e técnicos** com o mesmo corpo da Fase 1 em nível de detalhe baixo e clipes
    simples (sentado, de pé, gesticulando).
  - **Torcida:** trocar as caixas por uma silhueta *low-poly* de pessoa (~100-200
    triângulos), instanciada, com o mesmo shader de vértice para pular. Nas primeiras
    fileiras perto da câmera, opcionalmente VAT com 2-3 animações (palmas, de pé,
    braços).
  - **Luz assada:** oclusão ambiente e luz pintada nas texturas da arena e da beira da
    quadra, assadas uma vez no Blender ou geradas em código. É profundidade sem luz
    extra.
  - **Ambiente por era:** variações de beira de quadra, placar e luz para as eras (anos
    80 e 90 mais amarelados, sem LED), reaproveitando o `visual` por era que já existe.
  - **Reflexo do piso:** continua o `envMap` mais o verniz pintado. Reflexo planar real
    está fora do orçamento.
- **Esforço:** M. **Risco:** baixo a médio.
- **Como medir o ganho:**
  - prints antes e depois nas 5 câmeras;
  - qps e quadros irregulares no Galaxy;
  - o custo da torcida (hoje 3-4 ms) não pode subir.
- **Decisões e ações do usuário:**
  - gerar as imagens de referência no Gemini, ou deixar o prompt pronto para o Claude
    Code passar;
  - escolher entre 2-3 variações de cada objeto em prints.

### Fase 5: nível de detalhe, limpeza e fechamento

- **O que muda:**
  - nível de detalhe (LOD) dos jogadores pela distância da câmera;
  - texturas juntas em atlas;
  - aposentar o boneco procedural antigo se o Leve aguentar o corpo novo; senão ele fica
    só no Leve;
  - revisar o perfil padrão do celular com os números finais;
  - atualizar este documento com o que foi feito, como o PLANO-3D.
- **Esforço:** P a M. **Risco:** baixo.
- **Como medir o ganho:** APK final comparado à Fase 0 nas 5 câmeras × 3 perfis, e
  tamanho final do APK e do export web.
- **Decisões e ações do usuário:**
  - aprovar o perfil padrão;
  - pedir o commit e a junção.

### Fase opcional: cabeças geradas por IA

Depois da Fase 2, se o corpo base parecer repetitivo:
- gerar 6 a 10 cabeças e penteados **só por texto** (Meshy ou Rodin);
- reduzir no Blender para ~1-1,5 mil triângulos;
- encaixar no osso do pescoço e escolher a cabeça fixa pelo id do jogador.

**Esforço:** M. **Risco:** médio (estilo diferente do corpo, semelhança acidental:
descartar qualquer cabeça que lembre alguém).

---

## 5. Ordem e recomendação

**Ordem:** 0 → 1 → 2 → 3 → 4 → 5. A cabeça por IA é opcional, depois da 2. As Fases 3 e
4 são independentes entre si: dá para inverter se o usuário preferir o ambiente antes das
jogadas.

**Recomendação:**
1. **Caminho:** corpo base genérico CC0 com esqueleto, mais animações CC0 e Mixamo, com a
   mistura dirigida pelo `watchDirector` atual.
2. **IA de geração 3D só onde ela acerta:** objetos da arena e, se preciso, cabeças por
   texto e alguns clipes de movimento. Nunca no corpo principal, nunca a partir de foto.
3. **Primeira fase: a Fase 0.** Ela custa pouco e responde às duas perguntas que decidem
   o resto:
   - o perfil Alto do `bd3b874` cabe nos 60 qps do Galaxy?
   - um GLB com esqueleto carrega e anima no Android com o Expo 57?

   Sem essas respostas, trocar o boneco é apostar.

**Decisões tomadas em 2026-12-10:** manter sobrenome, altura, peso e tom de pele reais;
uso pessoal; nenhum gasto além do Claude e do Google AI Pro (seção 2.6).

**O que ainda falta do usuário:** pedir a Fase 0, instalar o APK de teste, instalar o
Blender e conferir o Gemini 4 Argon no Antigravity.

---

## Fontes

Consultadas em 2026-12-10. Preços e licenças mudam: conferir a página oficial antes de
assinar ou publicar.

- Meshy: [preços e créditos (docs)](https://docs.meshy.ai/webapp/pricing), [página de preços](https://meshy.ai/pricing), [guia de animação](https://docs.meshy.ai/en/webapp/guides/animate), [biblioteca de animações (API)](https://docs.meshy.ai/api/animation-library), [rig e animação (API)](https://docs.meshy.ai/api/rigging-and-animation), [análise de preços 2026 (terceiro)](https://stacksheriff.com/ai-tools/meshy-ai-pricing/)
- Tripo: [rig para jogos indie](https://www.tripo3d.ai/game-development/rigging-ai-3d-models-for-indie-game-success), [TripoStudio, planos (CGWorld)](https://cgworld.jp/flashnews/01-202601-TripoStudio.html), [Toolradar](https://toolradar.com/tools/tripo-ai), [comparação 3D AI Studio](https://3daistudio.com/ai-3d-generator-comparison/tripo)
- Rodin / Hyper3D: [preços](https://hyper3d.ai/pricing), [topologia e polígonos do Gen-2 (Runware)](https://runware.ai/docs/models/hyper3d-rodin-gen-2/guides/topology-and-polygon-budget), [o essencial (Scenario)](https://help.scenario.com/en/articles/rodin-hyper3d-models-the-essentials/), [análise Gen-2.5 (Picasso IA)](https://blog.picassoia.com/rodin-gen-2-5-hyper3d-image-to-3d-pricing-and-quality)
- Hunyuan3D: [licença no Hugging Face](https://huggingface.co/tencent/Hunyuan3D-2/blob/main/LICENSE), [Tencent Hunyuan 3D 2.0 Community License](https://open.windriver.com/info/uni-license-list/licenses/tencent-hunyuan-3d-2.0-cla.html), [DeepWiki: licença e termos](https://deepwiki.com/Tencent/Hunyuan3D-2/9-license-and-terms)
- TRELLIS.2: [modelo no Hugging Face](https://huggingface.co/microsoft/trellis.2-4b), [README](https://huggingface.co/microsoft/TRELLIS.2-4B/blob/main/README.md)
- Luma Genie: [Luma encerra Flythroughs e Genie (Radiance Fields)](https://radiancefields.com/luma-ai-to-sunset-flythroughs-on-january-1-2026), [análise Luma AI 2026](https://fast.io/resources/luma-ai-review-2026/)
- DeepMotion: [preços do SayMotion](https://deepmotion.com/pricing-saymotion), [análise (WaveSpeed)](https://wavespeed.ai/blog/3d-model-access/deepmotion-review/), [ferramentas pagas de rig e animação 2026](https://app.cinevva.com/guides/paid-rigging-animation-tools-2026)
- Mixamo: [FAQ de licença (comunidade Adobe)](https://community.adobe.com/t5/mixamo-discussions/mixamo-faq-licensing-royalties-ownership-eula-and-tos/td-p/13234775), [personagens para jogos comerciais](https://community.adobe.com/t5/mixamo-discussions/mixamo-characters-for-commercial-games/td-p/11815020)
- Ready Player Me: [Netflix compra a Ready Player Me (TechCrunch)](https://techcrunch.com/2025/12/19/netflix-acquires-gaming-avatar-maker-ready-player-me/), [plano de ação para o encerramento (Genies)](https://genies.com/blog/ready-player-me-shutdown), [quem continua e quem saiu em 2026 (Avatar SDK)](https://avatarsdk.com/blog/2026/08/31/avatar-platforms-2026-whos-alive-whos-gone/)
- Quaternius: [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html), [Universal Animation Library 2](https://quaternius.com/packs/universalanimationlibrary2.html), [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html), [UAL 2 no itch.io](https://quaternius.itch.io/universal-animation-library-2)
- three.js e React Native:
  - [estado do R3F em React Native/Expo](https://trifonstatkov.medium.com/the-current-state-of-using-react-three-fiber-in-react-native-expo-c65918593eaf)
  - [GLB falha no Android](https://discourse.threejs.org/t/glb-asset-loading-fails-on-android-with-undefined-match-error/75180)
  - [meshopt no React Native](https://discourse.threejs.org/t/unable-to-load-meshopt-compressed-glb-file-in-react-native/70180)
  - [KTX2 no Expo](https://discourse.threejs.org/t/ktx2-texture-not-loading-in-expo-three-js-react-native/87148)
  - [pipeline de assets (quantização)](https://app.cinevva.com/guides/optimize-glb-for-web)
  - [muitas malhas com esqueleto (gargalo na CPU)](https://discourse.threejs.org/t/optimization-of-large-amounts-100-1000-of-skinned-meshes-cpu-bottlenecks/58196)
  - [instâncias de malhas com esqueleto](https://discourse.threejs.org/t/instancedmesh-animations-like-with-skinnedmesh/12388)
  - [instâncias de animação (VAT, Unity)](https://blog.unity.com/engine-platform/animation-instancing-for-skinnedmeshrenderer)
- Direito de imagem:
  - [NBPA lança a Plyrs Untd](https://www.contentgrip.com/plyrs-untd-nil-brand/)
  - [NBPA quer controlar o licenciamento dos jogadores (ESPN)](https://africa.espn.com/nba/story/_/id/18706559/national-basketball-players-association-focused-taking-control-players-licensing-rights)
  - [NBA e NBPA, acordo de licenciamento do NBA 2K (Bleacher Report)](https://bleacherreport.com/articles/2815972-nba-nbpa-reportedly-agree-to-11-billion-licensing-agreement-for-nba-2k-series)
  - [direito de imagem de atletas em videogames (Library of Congress)](https://blogs.loc.gov/law/2017/06/the-right-of-publicity-for-college-athletes-in-video-games/)
- Gemini 4 e Antigravity:
  - [Gemini 4 Argon (blog da Google)](https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-4-argon/)
  - [Argon chega ao Antigravity para o AI Pro (9to5Google)](https://9to5google.com/2026/10/15/gemini-4-argon-is-now-rolling-out-to-googles-antigravity-for-ai-pro-subscribers/)
  - [acesso ao Argon por plano (Let's Data Science)](https://letsdatascience.com/news/google-opens-gemini-4-argon-to-gemini-app-subscribers-6313cd7e)
  - [cota do Argon no Antigravity Pro (Magica)](https://magica.com/news/gemini-4-argon-antigravity-pro-weekly-quota)
  - [Argon com Blender MCP no Antigravity (Scalevise)](https://scalevise.com/resources/gemini-4-argon-antigravity-blender-workflows/)
  - [Gemini 4 Carbon e o 3D (Gizmodo Japão)](https://gizmodo.jp/article/2611-gemini-4-carbon-release)
- Expo: [documentação versionada do SDK 57](https://docs.expo.dev/versions/v57.0.0/), a ler antes de qualquer código.

Pontos que **não** consegui confirmar na pesquisa:
- preço atual exato do Meshy, do Tripo e do DeepMotion (as fontes de terceiros
  divergem);
- se o Meshy ou o Mixamo têm clipes específicos de basquete;
- se os problemas de GLB no Android com `expo-asset` foram resolvidos no SDK 57.

A Fase 0 e a consulta às páginas oficiais fecham essas lacunas.
