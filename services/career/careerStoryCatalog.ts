// Catálogo das 38 histórias de Minha Carreira (puro, sem React):
//   - 4 arcos de origem x 3 capítulos (12)
//   - 4 arcos universais x 3 capítulos (12)
//   - 14 histórias avulsas ligadas a fatos reais da temporada (14)
//
// Regras de escrita seguidas em todas:
//   - pt-BR direto, segunda pessoa, 2 a 3 frases curtas (<= 210 caracteres),
//     sem clichê e sem travessão.
//   - Escolhas começam por verbo, <= 28 caracteres, nenhuma escolha dominada.
//   - Pessoas reais entram só com fatos do jogo (nome, idade, números, time);
//     falas só de "o técnico", "um repórter", "seu agente", "um assistente".
//   - Marcas sempre inventadas (Vértice, Pulso).
//   - Eras antigas sem nada anacrônico (sem redes, internet, celular ou vídeo).
import { getTeamNickname } from '../../constants';
import { tradeDeadlineGame } from '../tradeService';
import { gameScore, expectedGameScore, roleOf } from './careerTrust';
import type { CareerState } from './careerTypes';
import type { StoryChoiceDraft, StoryHelpers, StoryTemplate } from './careerStories';

const fmt1 = (n: number) => n.toFixed(1).replace('.', ',');

const flagOf = (s: CareerState, key: string) => s.stories?.flags?.[key];

const recentWinRate = (s: CareerState, n: number): { count: number; wins: number } => {
  const slice = s.games.slice(-n);
  return { count: slice.length, wins: slice.filter((g) => g.teamScore > g.oppScore).length };
};

const recentPerfDiff = (s: CareerState, n: number): number | null => {
  const p = s.league.players[s.meId];
  if (!p) return null;
  const played = s.games.slice(-n).filter((g) => g.line && g.line.min > 0);
  if (played.length < 3) return null;
  const sum = played.reduce((acc, g) => acc + (gameScore(g.line!) - expectedGameScore(p.ovr, g.line!.min)), 0);
  return sum / played.length;
};

export const createStoryCatalog = (h: StoryHelpers): StoryTemplate[] => {
  const nick = (s: CareerState) => {
    const t = h.myTeamOf(s);
    return t ? getTeamNickname(t) : 'seu time';
  };
  const oppNick = (s: CareerState) => {
    const o = h.nextOpponentOf(s);
    return o ? getTeamNickname(o) : 'o próximo rival';
  };
  const isTomorrow = (s: CareerState) => {
    const ng = h.nextGameOf(s);
    return !!ng && ng.day === s.league.gamesPlayed + 1;
  };
  const nextWhen = (s: CareerState) => (isTomorrow(s) ? 'Amanhã' : 'No próximo jogo');
  const nextWhenLow = (s: CareerState) => (isTomorrow(s) ? 'amanhã' : 'no próximo jogo');
  const sponsorNegMult = (s: CareerState) =>
    flagOf(s, 'sponsor_1') === 'hard' && !flagOf(s, 'sponsor_cold') ? 1.25 : 1;

  /* ================================================================ */
  /* 1. ARCOS DE ORIGEM (4 x 3 = 12 histórias)                        */
  /* ================================================================ */

  const streetArc: StoryTemplate[] = [
    {
      id: 'street_1',
      arc: 'street',
      chapter: 1,
      eyebrow: () => 'Capítulo 1 · Quadra de rua',
      title: 'O torneio do bairro',
      when: (s) => s.creation.origin === 'street' && s.games.length >= 6,
      text: () =>
        'O pessoal da sua antiga quadra organiza o torneio do bairro neste fim de semana. Pediram para você aparecer na abertura. O técnico marcou treino fechado cedo.',
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          {
            id: 'go',
            label: 'Aparecer no torneio',
            effects: { fame: 5, locker: 2, trust: -3, stamina: -6 },
            outcome: 'Você passou no bairro, tirou fotos e chegou cansado ao treino.',
            flag: { key: 'street_1', value: 'went' },
            next: { storyId: 'street_2', waitDays: 10 },
          },
          cash >= 25_000
            ? {
                id: 'fund',
                label: 'Bancar bolas e coletes',
                effects: { money: -25_000, fame: 4, front: 2, trust: 1 },
                outcome: 'Você mandou material novo para o bairro sem perder o treino.',
                flag: { key: 'street_1', value: 'funded' },
                next: { storyId: 'street_2', waitDays: 10 },
              }
            : {
                id: 'call',
                label: 'Mandar recado e treinar',
                effects: { devPoints: 1, stamina: 4, fame: -2 },
                outcome: 'Você ficou no ginásio e mandou um recado curto para o pessoal.',
                fallback: true,
                flag: { key: 'street_1', value: 'skipped' },
                next: { storyId: 'street_2', waitDays: 10 },
              },
          ...(cash >= 25_000
            ? [{
                id: 'skip',
                label: 'Ficar no treino do time',
                effects: { stamina: 6, locker: 3, fame: -2 },
                outcome: 'Você priorizou o treino fechado e deixou a visita para depois.',
                fallback: true,
                flag: { key: 'street_1', value: 'skipped' },
                next: { storyId: 'street_2', waitDays: 10 },
              }]
            : []),
        ];
      },
    },
    {
      id: 'street_2',
      arc: 'street',
      chapter: 2,
      eyebrow: () => 'Capítulo 2 · Quadra de rua',
      title: 'O primeiro técnico',
      when: (s) => s.creation.origin === 'street',
      text: (s) => {
        const prev = flagOf(s, 'street_1');
        if (prev === 'went' || prev === 'funded') {
          return 'O homem que te ensinou a arremessar no asfalto viu seu apoio no torneio. Ele veio à cidade e quer te assistir de perto no ginásio.';
        }
        return 'O homem que te ensinou a arremessar no asfalto está na cidade. Ele mandou recado dizendo que sente falta de te ver jogar com alegria.';
      },
      choices: (s): StoryChoiceDraft[] => {
        const pts = h.promiseTargetFor(s, 'pts_next');
        return [
          {
            id: 'promise',
            label: `Prometer ${pts} pts no jogo`,
            effects: { fame: 2, trust: -1 },
            promise: {
              kind: 'pts_next',
              label: `${pts} pontos no próximo jogo`,
              target: pts,
              gamesNeeded: 1,
              reward: { trust: 4, fame: 4, devPoints: 1 },
              penalty: { trust: -3, fame: -2 },
            },
            outcome: `Você reservou ingresso para ele e prometeu ${pts} pontos.`,
            flag: { key: 'street_2', value: 'promised' },
            next: { storyId: 'street_3', waitDays: 12 },
          },
          {
            id: 'session',
            label: 'Treinar arremesso com ele',
            effects: { devPoints: 1, stamina: -8, trust: 2 },
            outcome: 'Vocês passaram uma hora corrigindo seu equilíbrio no arremesso.',
            flag: { key: 'street_2', value: 'trained' },
            next: { storyId: 'street_3', waitDays: 12 },
          },
          {
            id: 'dinner',
            label: 'Convidar para um jantar',
            effects: { locker: 2, stamina: 4, fame: -1 },
            outcome: 'A conversa foi leve e tirou o peso da rotina da temporada.',
            fallback: true,
            flag: { key: 'street_2', value: 'dinner' },
            next: { storyId: 'street_3', waitDays: 12 },
          },
        ];
      },
    },
    {
      id: 'street_3',
      arc: 'street',
      chapter: 3,
      eyebrow: () => 'Capítulo 3 · Quadra de rua',
      title: 'A quadra reformada',
      when: (s) => s.creation.origin === 'street',
      text: (s) => {
        const prev = flagOf(s, 'street_2');
        return prev === 'trained'
          ? 'A prefeitura quer fechar a quadra onde você cresceu por falta de verba. Seu antigo professor perguntou se você entra na campanha pela reforma.'
          : 'A quadra onde você cresceu está com o piso rachado e quase fechando. A associação do bairro pediu seu nome para salvar o espaço.';
      },
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          cash >= 40_000
            ? {
                id: 'pay',
                label: 'Pagar a reforma do bolso',
                effects: { money: -40_000, fame: 9, locker: 4, front: 3 },
                outcome: 'Você bancou o piso e os aros novos. O bairro inteiro comentou.',
              }
            : {
                id: 'clinic',
                label: 'Organizar jogo beneficente',
                effects: { fame: 7, locker: 3, stamina: -12, trust: -2 },
                outcome: 'O jogo lotou e levantou a verba, mas suas pernas sentiram.',
              },
          {
            id: 'brand',
            label: 'Chamar marca parceira',
            effects: { fame: 4, front: 3, locker: -2 },
            outcome: 'Uma empresa assumiu a obra com seu nome na placa. Alguns torceram o nariz.',
            fallback: true,
          },
          {
            id: 'focus',
            label: 'Deixar para o verão',
            effects: { trust: 3, stamina: 6, fame: -4 },
            outcome: 'Você segurou o plano para o verão e manteve a cabeça no campeonato.',
          },
        ];
      },
    },
  ];

  const legacyArc: StoryTemplate[] = [
    {
      id: 'legacy_1',
      arc: 'legacy',
      chapter: 1,
      isPress: true,
      eyebrow: () => 'Capítulo 1 · Sobrenome',
      title: 'O sobrenome',
      when: (s) => s.creation.origin === 'legacy' && s.games.length >= 6,
      text: () =>
        'Um repórter pergunta se você só chegou até aqui pelo sobrenome do seu pai. Os microfones esperam sua resposta no corredor do ginásio.',
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'defiant',
          label: 'Rebater a pergunta na hora',
          effects: { fame: 5, locker: 2, trust: -4, front: -4 },
          outcome: 'Sua resposta firme correu as redações e incomodou a diretoria.',
          flag: { key: 'legacy_1', value: 'defiant' },
          next: { storyId: 'legacy_2', waitDays: 10 },
        },
        {
          id: 'calm',
          label: 'Responder só em quadra',
          effects: { front: 3, stamina: 4, fame: -2 },
          outcome: 'Você cortou o assunto sem polêmica e voltou para o vestiário.',
          fallback: true,
          flag: { key: 'legacy_1', value: 'calm' },
          next: { storyId: 'legacy_2', waitDays: 10 },
        },
        {
          id: 'honor',
          label: 'Assumir o peso do nome',
          effects: { fame: 3, front: 4, locker: -4 },
          outcome: 'Você elogiou a história da família, mas parte do elenco achou distante.',
          flag: { key: 'legacy_1', value: 'honor' },
          next: { storyId: 'legacy_2', waitDays: 10 },
        },
      ],
    },
    {
      id: 'legacy_2',
      arc: 'legacy',
      chapter: 2,
      isPress: true,
      eyebrow: () => 'Capítulo 2 · Sobrenome',
      title: 'A comparação',
      when: (s) => s.creation.origin === 'legacy',
      text: (s) => {
        const year = h.currentYearOf(s);
        const media = year >= 2010 ? 'um programa esportivo' : 'uma revista esportiva';
        const prev = flagOf(s, 'legacy_1');
        return prev === 'defiant'
          ? `Depois da sua resposta dura, ${media} colocou seus números lado a lado com os do seu pai no primeiro ano. O debate esquentou.`
          : `Nesta semana, ${media} publicou um quadro comparando seu início de carreira com o do seu pai. Todos querem sua reação.`;
      },
      choices: (s): StoryChoiceDraft[] => {
        const pts = h.promiseTargetFor(s, 'pts_next');
        return [
          {
            id: 'bet',
            label: `Prometer ${pts} pontos no jogo`,
            effects: { fame: 4, trust: -2 },
            promise: {
              kind: 'pts_next',
              label: `${pts} pontos no próximo jogo`,
              target: pts,
              gamesNeeded: 1,
              reward: { fame: 5, trust: 4, front: 3 },
              penalty: { fame: -4, trust: -4 },
            },
            outcome: `Você bancou a aposta em voz alta: ${pts} pontos no próximo jogo.`,
            flag: { key: 'legacy_2', value: 'bet' },
            next: { storyId: 'legacy_3', waitDays: 12 },
          },
          {
            id: 'work',
            label: 'Usar a crítica no treino',
            effects: { devPoints: 1, trust: 3, stamina: -8 },
            outcome: 'Você ignorou o barulho e dobrou a carga na quadra.',
            flag: { key: 'legacy_2', value: 'work' },
            next: { storyId: 'legacy_3', waitDays: 12 },
          },
          {
            id: 'laugh',
            label: 'Levar na esportiva',
            effects: { locker: 3, stamina: 4, fame: -2 },
            outcome: 'Você brincou com o quadro no vestiário e tirou a tensão.',
            fallback: true,
            flag: { key: 'legacy_2', value: 'laugh' },
            next: { storyId: 'legacy_3', waitDays: 12 },
          },
        ];
      },
    },
    {
      id: 'legacy_3',
      arc: 'legacy',
      chapter: 3,
      isPress: true,
      eyebrow: () => 'Capítulo 3 · Sobrenome',
      title: 'A entrevista do pai',
      when: (s) => s.creation.origin === 'legacy',
      text: (s) => {
        const prev = flagOf(s, 'legacy_2');
        return prev === 'bet'
          ? 'Seu pai deu entrevista dizendo que o técnico do time te segura demais. Um repórter chega no treino querendo saber se você concorda.'
          : 'Seu pai deu uma entrevista criticando como o time tem usado você em quadra. O técnico ainda não falou nada, mas o assunto dominou o ginásio.';
      },
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'coach',
          label: 'Defender o plano do técnico',
          effects: { trust: 2, locker: 4, fame: -4 },
          outcome: 'Você bancou o técnico em público e esfriou a crise no vestiário.',
          fallback: true,
        },
        {
          id: 'father',
          label: 'Concordar com seu pai',
          effects: { fame: 6, front: -4, trust: -4 },
          outcome: 'Você disse que merece mais bola. Ganhou manchete e perdeu ponto com o técnico.',
        },
        {
          id: 'private',
          label: 'Pedir conversa fechada',
          effects: { front: 4, trust: 3, stamina: -6 },
          outcome: 'Você chamou o técnico e o agente para acertar tudo fora dos microfones.',
        },
      ],
    },
  ];

  const collegeArc: StoryTemplate[] = [
    {
      id: 'college_1',
      arc: 'college',
      chapter: 1,
      eyebrow: () => 'Capítulo 1 · Universidade',
      title: 'O antigo técnico',
      when: (s) => s.creation.origin === 'college' && s.games.length >= 6,
      text: () =>
        'Seu antigo técnico da universidade mandou anotações sobre sua leitura defensiva na liga. Um assistente do time notou e perguntou se você vai seguir o método antigo.',
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          {
            id: 'blend',
            label: 'Misturar os dois métodos',
            effects: { devPoints: 1, trust: 2, stamina: -7 },
            outcome: 'Você ficou depois do treino ajustando o pé de apoio com o assistente.',
            flag: { key: 'college_1', value: 'blend' },
            next: { storyId: 'college_2', waitDays: 11 },
          },
          cash >= 30_000
            ? {
                id: 'hire',
                label: 'Chamar preparador antigo',
                effects: { money: -30_000, devPoints: 2, trust: -2 },
                outcome: 'Seu preparador antigo veio por três dias. Seu jogo cresceu, o técnico torceu o nariz.',
                flag: { key: 'college_1', value: 'hire' },
                next: { storyId: 'college_2', waitDays: 11 },
              }
            : {
                id: 'pro',
                label: 'Seguir só o sistema do time',
                effects: { locker: 3, stamina: 5, fame: -2 },
                outcome: 'Você fechou o caderno antigo e abraçou de vez a cartilha do elenco.',
                fallback: true,
                flag: { key: 'college_1', value: 'pro' },
                next: { storyId: 'college_2', waitDays: 11 },
              },
          ...(cash >= 30_000
            ? [{
                id: 'pro',
                label: 'Seguir só o sistema do time',
                effects: { locker: 3, stamina: 5, fame: -2 },
                outcome: 'Você fechou o caderno antigo e abraçou de vez a cartilha do elenco.',
                fallback: true,
                flag: { key: 'college_1', value: 'pro' },
                next: { storyId: 'college_2', waitDays: 11 },
              }]
            : []),
        ];
      },
    },
    {
      id: 'college_2',
      arc: 'college',
      chapter: 2,
      eyebrow: () => 'Capítulo 2 · Universidade',
      title: 'A camisa aposentada',
      when: (s) => s.creation.origin === 'college',
      text: (s) => {
        const prev = flagOf(s, 'college_1');
        return prev === 'pro'
          ? 'Mesmo com a agenda cheia, sua universidade quer aposentar sua camisa no ginásio do campus na próxima folga. O voo bate e volta é puxado.'
          : 'Sua universidade anunciou que vai subir sua camisa ao teto do ginásio. A cerimônia cai bem na véspera de uma viagem do seu time.';
      },
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'attend',
          label: 'Voar para a cerimônia',
          effects: { fame: 7, locker: 2, stamina: -10, trust: -3 },
          outcome: 'O ginásio lotou para aplaudir sua camisa. A volta de madrugada pesou.',
          flag: { key: 'college_2', value: 'went' },
          next: { storyId: 'college_3', waitDays: 12 },
        },
        {
          id: 'postpone',
          label: 'Remarcar para o verão',
          effects: { stamina: 7, front: 1, fame: -3 },
          outcome: 'A faculdade topou adiar a homenagem. A comissão elogiou seu foco.',
          fallback: true,
          flag: { key: 'college_2', value: 'postponed' },
          next: { storyId: 'college_3', waitDays: 12 },
        },
        {
          id: 'speech',
          label: 'Mandar carta para os alunos',
          effects: { fame: 3, front: 2, trust: -1 },
          outcome: 'Sua carta foi lida no intervalo do jogo universitário e repercutiu bem.',
          flag: { key: 'college_2', value: 'letter' },
          next: { storyId: 'college_3', waitDays: 12 },
        },
      ],
    },
    {
      id: 'college_3',
      arc: 'college',
      chapter: 3,
      eyebrow: () => 'Capítulo 3 · Universidade',
      title: 'A formatura',
      when: (s) => s.creation.origin === 'college',
      text: (s) => {
        const prev = flagOf(s, 'college_2');
        return prev === 'went'
          ? 'Depois da homenagem da camisa, faltam poucas matérias para você fechar o diploma. A turma da faculdade quer você no palco da formatura.'
          : 'Faltam dois trabalhos para você concluir seu diploma universitário ainda este ano. A rotina de jogos deixa quase nenhum tempo livre.';
      },
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'finish',
          label: 'Estudar à noite e formar',
          effects: { fame: 5, front: 5, stamina: -10 },
          outcome: 'Você virou noites no hotel, fechou o diploma e ganhou respeito na liga.',
        },
        {
          id: 'tutor',
          label: 'Dividir as aulas no ano',
          effects: { front: 2, stamina: 4, fame: -1 },
          outcome: 'Você combinou um ritmo mais calmo com a faculdade sem perder sono.',
          fallback: true,
        },
        {
          id: 'pause',
          label: 'Trancar e focar na quadra',
          effects: { devPoints: 1, trust: 3, front: -3 },
          outcome: 'Você pausou os estudos para ganhar tempo extra de quadra e estudo tático.',
        },
      ],
    },
  ];

  const abroadArc: StoryTemplate[] = [
    {
      id: 'abroad_1',
      arc: 'abroad',
      chapter: 1,
      eyebrow: () => 'Capítulo 1 · Veio de fora',
      title: 'A língua',
      when: (s) => s.creation.origin === 'abroad' && s.games.length >= 6,
      text: () =>
        'Nos tempos pedidos, as chamadas rápidas em inglês ainda escapam no barulho da arena. Um assistente percebeu sua hesitação na última jogada.',
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          cash >= 20_000
            ? {
                id: 'teacher',
                label: 'Contratar aula de inglês',
                effects: { money: -20_000, locker: 6, trust: 3 },
                outcome: 'Com aulas diárias no hotel, você passou a se soltar no vestiário.',
                flag: { key: 'abroad_1', value: 'teacher' },
                next: { storyId: 'abroad_2', waitDays: 10 },
              }
            : {
                id: 'study',
                label: 'Estudar o livro de jogadas',
                effects: { trust: 4, devPoints: 1, stamina: -7 },
                outcome: 'Você decorou cada chamada antes do treino e ganhou moral com o técnico.',
                flag: { key: 'abroad_1', value: 'study' },
                next: { storyId: 'abroad_2', waitDays: 10 },
              },
          {
            id: 'locker',
            label: 'Puxar conversa no vestiário',
            effects: { locker: 5, fame: 2, trust: -2 },
            outcome: 'Os erros viraram risada boa e o vestiário finalmente se abriu para você.',
            flag: { key: 'abroad_1', value: 'locker' },
            next: { storyId: 'abroad_2', waitDays: 10 },
          },
          {
            id: 'court',
            label: 'Falar só dentro de quadra',
            effects: { stamina: 6, front: 1, locker: -2 },
            outcome: 'Você ficou quieto na roda, descansou bem, mas continuou distante do grupo.',
            fallback: true,
            flag: { key: 'abroad_1', value: 'quiet' },
            next: { storyId: 'abroad_2', waitDays: 10 },
          },
        ];
      },
    },
    {
      id: 'abroad_2',
      arc: 'abroad',
      chapter: 2,
      eyebrow: () => 'Capítulo 2 · Veio de fora',
      title: 'A saudade',
      when: (s) => s.creation.origin === 'abroad',
      text: (s) => {
        const prev = flagOf(s, 'abroad_1');
        return prev === 'locker' || prev === 'teacher'
          ? 'A adaptação melhorou, mas o inverno longe de casa bateu forte. Sua família faz aniversário em outro fuso justamente antes de uma viagem.'
          : 'Semanas de hotel e inverno longe de casa começam a pesar. A saudade da família apareceu na véspera de uma sequência fora.';
      },
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        const callLabel = h.currentYearOf(s) >= 2010 ? 'Fazer longa chamada em casa' : 'Ligar por horas para casa';
        return [
          cash >= 25_000
            ? {
                id: 'fly',
                label: 'Trazer a família ao ginásio',
                effects: { money: -25_000, stamina: 8, locker: 3, fame: 2 },
                outcome: 'Ver gente de casa na arquibancada renovou seu ânimo no vestiário.',
                flag: { key: 'abroad_2', value: 'flew' },
                next: { storyId: 'abroad_3', waitDays: 12 },
              }
            : {
                id: 'call',
                label: callLabel,
                effects: { stamina: -5, locker: 4, trust: 1 },
                outcome: 'Você dormiu menos, mas acordou mais leve e conversou mais com o grupo.',
                flag: { key: 'abroad_2', value: 'called' },
                next: { storyId: 'abroad_3', waitDays: 12 },
              },
          {
            id: 'gym',
            label: 'Descontar tudo no ginásio',
            effects: { devPoints: 1, trust: 3, stamina: -8 },
            outcome: 'Você descontou tudo nos arremessos extras e impressionou a comissão.',
            flag: { key: 'abroad_2', value: 'gym' },
            next: { storyId: 'abroad_3', waitDays: 12 },
          },
          {
            id: 'rest',
            label: 'Seguir a rotina e descansar',
            effects: { stamina: 7, front: 2, locker: -2 },
            outcome: 'Você fechou a porta do quarto cedo e guardou energia para o jogo.',
            fallback: true,
            flag: { key: 'abroad_2', value: 'rest' },
            next: { storyId: 'abroad_3', waitDays: 12 },
          },
        ];
      },
    },
    {
      id: 'abroad_3',
      arc: 'abroad',
      chapter: 3,
      eyebrow: () => 'Capítulo 3 · Veio de fora',
      title: 'A convocação da seleção',
      when: (s) => s.creation.origin === 'abroad',
      text: (s) => {
        const prev = flagOf(s, 'abroad_2');
        return prev === 'gym'
          ? 'Sua evolução chegou à federação do seu país. Eles querem sua palavra hoje para a seleção nas férias, mas a diretoria do time pede cautela.'
          : 'A federação do seu país te convocou para defender a seleção nas próximas férias. A diretoria do seu time prefere que você descanse o corpo.';
      },
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'accept',
          label: 'Aceitar ir para a seleção',
          effects: { fame: 8, locker: 3, front: -4, stamina: -4 },
          outcome: 'A notícia virou festa no seu país. A diretoria não escondeu a preocupação.',
        },
        {
          id: 'decline',
          label: 'Ficar descansando no clube',
          effects: { front: 6, stamina: 7, fame: -5 },
          outcome: 'Você avisou que fica se preparando no clube. Parte da torcida lá fora chiou.',
          fallback: true,
        },
        {
          id: 'limit',
          label: 'Negociar limite de minutos',
          effects: { fame: 4, front: 2, trust: -2 },
          outcome: 'Seu agente costurou um acordo de minutos com a federação e o clube.',
        },
      ],
    },
  ];

  /* ================================================================ */
  /* 2. ARCOS UNIVERSAIS (4 x 3 = 12 histórias)                       */
  /* ================================================================ */

  const sponsorArc: StoryTemplate[] = [
    {
      id: 'sponsor_1',
      arc: 'sponsor',
      chapter: 1,
      eyebrow: () => 'Capítulo 1 · Patrocínio',
      title: 'O primeiro aceno',
      when: (s) => s.games.length >= 6 && (h.fameOf(s) >= 15 || s.games.length >= 12),
      text: () =>
        'Seu agente recebeu um contato da Vértice, marca esportiva em alta. Eles querem testar sua imagem antes de colocar um contrato grande na mesa.',
      choices: (s): StoryChoiceDraft[] => {
        const pay = h.sponsorPay(s, 80_000);
        return [
          {
            id: 'deal',
            label: 'Fechar parceria de teste',
            effects: { money: pay, fame: 4, stamina: -6 },
            outcome: 'Você assinou o acordo inicial e gravou as primeiras fotos da campanha.',
            flag: { key: 'sponsor_1', value: 'warm' },
            next: { storyId: 'sponsor_2', waitDays: 10, teamBound: true },
          },
          {
            id: 'push',
            label: 'Pedir contrato maior agora',
            effects: { fame: 3, front: 2 },
            arcNote: { text: 'Contrato maior depois', tone: 'good' },
            risk: {
              chance: 0.35,
              label: 'A marca esfria',
              effects: { fame: -2 },
              outcome: 'Os executivos acharam cedo demais e deram um passo atrás.',
              flag: { key: 'sponsor_cold', value: true },
            },
            outcome: 'Seu agente subiu o tom na mesa e negociou valores maiores para a próxima oferta.',
            flag: { key: 'sponsor_1', value: 'hard' },
            next: { storyId: 'sponsor_2', waitDays: 10, teamBound: true },
          },
          {
            id: 'wait',
            label: 'Esperar mais jogos antes',
            effects: { stamina: 6, locker: 2, fame: -1 },
            outcome: 'Você pediu calma para focar na quadra. A Vértice continuou observando.',
            fallback: true,
            flag: { key: 'sponsor_1', value: 'cautious' },
            next: { storyId: 'sponsor_2', waitDays: 10, teamBound: true },
          },
        ];
      },
    },
    {
      id: 'sponsor_2',
      arc: 'sponsor',
      chapter: 2,
      teamBound: true,
      eyebrow: (s) => (isTomorrow(s) ? `Capítulo 2 · Véspera de ${oppNick(s)}` : `Capítulo 2 · Antes de ${oppNick(s)}`),
      title: 'Convite na véspera do jogo',
      when: (s) => !!h.nextOpponentOf(s),
      // Texto fiel ao desenho aprovado (.desenho/carreira-1.jpg).
      text: () =>
        'Uma marca de tênis quer você num evento hoje à noite. O contrato pode sair ali mesmo. Mas o voo é cedo, e o técnico já avisou que quer o time descansado.',
      choices: (s): StoryChoiceDraft[] => {
        const pay = h.sponsorPay(s, Math.round(400_000 * sponsorNegMult(s)));
        const videoLabel = h.currentYearOf(s) >= 2008 ? 'Mandar um vídeo' : 'Falar por telefone';
        return [
          {
            id: 'go_event',
            label: 'Ir ao evento',
            effects: { money: pay, fame: 6, stamina: -12, trust: -4 },
            outcome: 'Você brilhou no evento e assinou na hora, mas embarcou sem dormir direito.',
            flag: { key: 'sponsor_2', value: 'went' },
            next: { storyId: 'sponsor_3', waitDays: 12 },
          },
          {
            id: 'send_video',
            label: videoLabel,
            effects: { fame: 3, trust: -1 },
            risk: {
              chance: 0.35,
              label: 'A marca esfria',
              effects: { fame: -2 },
              outcome: 'A Vértice esperava sua presença e esfriou a negociação.',
              flag: { key: 'sponsor_cold', value: true },
            },
            outcome: 'Você apareceu à distância para o evento e manteve a noite sob controle.',
            flag: { key: 'sponsor_2', value: 'remote' },
            next: { storyId: 'sponsor_3', waitDays: 12 },
          },
          {
            id: 'rest',
            label: 'Recusar e descansar',
            effects: { trust: 1, stamina: 9 },
            risk: {
              chance: 0.45,
              label: 'Patrocínio em risco',
              effects: { fame: -2 },
              outcome: 'A Vértice não gostou da recusa e colocou o contrato em dúvida.',
              flag: { key: 'sponsor_cold', value: true },
            },
            outcome: 'Você ficou no hotel descansando. O técnico notou seu compromisso.',
            fallback: true,
            flag: { key: 'sponsor_2', value: 'rested' },
            next: { storyId: 'sponsor_3', waitDays: 12 },
          },
        ];
      },
    },
    {
      id: 'sponsor_3',
      arc: 'sponsor',
      chapter: 3,
      eyebrow: () => 'Capítulo 3 · Patrocínio',
      title: 'A linha de tênis',
      when: () => true,
      text: (s) => {
        const cold = !!flagOf(s, 'sponsor_cold');
        const ev = flagOf(s, 'sponsor_2');
        if (ev === 'went' && !cold) {
          return 'Depois da noite no evento, a Vértice trouxe o contrato final para lançar sua cor exclusiva de tênis. Seu agente diz que é a chance de multiplicar o acordo.';
        }
        if (ev === 'remote') {
          return 'Depois da sua participação à distância no evento, a Vértice voltou à mesa. Eles fecham o contrato se você assumir metas em quadra ou presença em ações.';
        }
        return 'Mesmo depois da sua recusa ao evento, a Vértice voltou à mesa. Eles aceitam assinar se você entregar metas em quadra ou agenda de divulgação.';
      },
      choices: (s): StoryChoiceDraft[] => {
        const cold = !!flagOf(s, 'sponsor_cold');
        const bigPay = h.sponsorPay(s, Math.round((cold ? 220_000 : 350_000) * sponsorNegMult(s)));
        const pts = h.promiseTargetFor(s, 'pts_next');
        return [
          {
            id: 'sign_big',
            label: 'Assinar campanha completa',
            effects: { money: bigPay, fame: 7, stamina: -10, trust: -2 },
            outcome: 'Você fechou o contrato cheio e encarou uma maratona de fotos e eventos.',
          },
          {
            id: 'performance',
            label: `Atrelar bônus a ${pts} pts`,
            effects: { money: Math.round(bigPay * 0.4 / 10_000) * 10_000, trust: 2 },
            promise: {
              kind: 'pts_next',
              label: `${pts} pontos no próximo jogo`,
              target: pts,
              gamesNeeded: 1,
              reward: { money: Math.round(bigPay * 0.7 / 10_000) * 10_000, fame: 6 },
              penalty: { fame: -3 },
            },
            outcome: `Você trocou eventos por cláusula de quadra: ${pts} pontos no próximo jogo.`,
          },
          {
            id: 'keep_clean',
            label: 'Assinar acordo só de quadra',
            effects: { money: Math.round(bigPay * 0.35 / 10_000) * 10_000, front: 2, stamina: 6 },
            outcome: 'Você aceitou menos dinheiro para ficar livre de compromissos fora de quadra.',
            fallback: true,
          },
        ];
      },
    },
  ];

  const mentorArc: StoryTemplate[] = [
    {
      id: 'mentor_1',
      arc: 'mentor',
      chapter: 1,
      teamBound: true,
      eyebrow: () => 'Capítulo 1 · Veterano',
      title: 'A rotina do veterano',
      when: (s) => s.games.length >= 8 && !!h.findVeteranMentor(s),
      text: (s) => {
        const vet = h.findVeteranMentor(s);
        const label = vet ? `${vet.name}, de ${vet.age} anos,` : 'um veterano do elenco';
        return `No vestiário do ${nick(s)}, ${label} segue uma rotina rígida antes de todo jogo. Um assistente sugere que você cole nesse preparo.`;
      },
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          {
            id: 'early',
            label: 'Chegar duas horas mais cedo',
            effects: { trust: 3, locker: 3, stamina: -7 },
            outcome: 'Você acompanhou a rotina cedo no ginásio e ganhou respeito no elenco.',
            flag: { key: 'mentor_1', value: 'early' },
            next: { storyId: 'mentor_2', waitDays: 11, teamBound: true },
          },
          cash >= 20_000
            ? {
                id: 'dinner',
                label: 'Pagar jantar aos veteranos',
                effects: { money: -20_000, locker: 6, fame: 1 },
                outcome: 'Você bancou a conta do jantar na viagem e quebrou o gelo no elenco.',
                flag: { key: 'mentor_1', value: 'dinner' },
                next: { storyId: 'mentor_2', waitDays: 11, teamBound: true },
              }
            : {
                id: 'observe',
                label: 'Observar de perto no treino',
                effects: { devPoints: 1, stamina: 4, locker: -1 },
                outcome: 'Você anotou detalhes sem invadir o espaço de ninguém.',
                fallback: true,
                flag: { key: 'mentor_1', value: 'observe' },
                next: { storyId: 'mentor_2', waitDays: 11, teamBound: true },
              },
          ...(cash >= 20_000
            ? [{
                id: 'own',
                label: 'Manter seu próprio ritmo',
                effects: { stamina: 6, trust: -1, locker: -2 },
                outcome: 'Você guardou energia na sua rotina de sempre.',
                fallback: true,
                flag: { key: 'mentor_1', value: 'own' },
                next: { storyId: 'mentor_2', waitDays: 11, teamBound: true },
              }]
            : []),
        ];
      },
    },
    {
      id: 'mentor_2',
      arc: 'mentor',
      chapter: 2,
      teamBound: true,
      eyebrow: () => 'Capítulo 2 · Veterano',
      title: 'Leitura de jogo',
      when: (s) => !!h.findVeteranMentor(s),
      text: (s) => {
        const vet = h.findVeteranMentor(s);
        const name = vet ? vet.name : 'o veterano';
        const prev = flagOf(s, 'mentor_1');
        return prev === 'early' || prev === 'dinner'
          ? `Depois da aproximação com ${name}, a comissão abriu uma sessão extra para estudar lances da defesa rival. A sessão entra no seu horário de descanso.`
          : `Um assistente marcou revisão de lances com o grupo de ${name} para corrigir erros de marcação. Você pode entrar ou recuperar o físico.`;
      },
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'study',
          label: 'Estudar os lances até o fim',
          effects: { devPoints: 1, trust: 3, stamina: -8 },
          outcome: 'Você saiu da sala lendo duas jogadas antes dos adversários.',
          flag: { key: 'mentor_2', value: 'studied' },
          next: { storyId: 'mentor_3', waitDays: 12, teamBound: true },
        },
        {
          id: 'half',
          label: 'Rever pouco e descansar',
          effects: { locker: 2, stamina: 4, trust: -1 },
          outcome: 'Você pegou o essencial e foi descansar sem forçar o corpo.',
          fallback: true,
          flag: { key: 'mentor_2', value: 'short' },
          next: { storyId: 'mentor_3', waitDays: 12, teamBound: true },
        },
        {
          id: 'court',
          label: 'Trocar a sala por quadra',
          effects: { devPoints: 1, fame: 2, locker: -2, stamina: -6 },
          outcome: 'Você preferiu treinar finalizações sozinho enquanto o grupo revisava a tática.',
          flag: { key: 'mentor_2', value: 'solo' },
          next: { storyId: 'mentor_3', waitDays: 12, teamBound: true },
        },
      ],
    },
    {
      id: 'mentor_3',
      arc: 'mentor',
      chapter: 3,
      teamBound: true,
      eyebrow: () => 'Capítulo 3 · Veterano',
      title: 'Espaço na rotação',
      when: (s) => !!h.findVeteranMentor(s),
      text: (s) => {
        const vet = h.findVeteranMentor(s);
        const name = vet ? `${vet.name} (${vet.age} anos)` : 'o veterano';
        const prev = flagOf(s, 'mentor_2');
        return prev === 'studied'
          ? `O técnico pensa em reduzir minutos de ${name} para te dar a reta final do próximo jogo. A escolha mexe direto no clima do vestiário.`
          : `Com a temporada avançada, o técnico avalia dividir minutos de ${name} com você nos minutos decisivos. Ele quer sentir sua postura.`;
      },
      choices: (s): StoryChoiceDraft[] => {
        const ast = h.promiseTargetFor(s, 'ast_streak');
        return [
          {
            id: 'lead',
            label: 'Pedir a bola no fim do jogo',
            effects: { trust: 4, fame: 3, locker: -3 },
            outcome: 'Você assumiu a responsabilidade. O técnico gostou, o vestiário ficou atento.',
          },
          {
            id: 'share',
            label: `Prometer ${ast} ast por 3 jogos`,
            effects: { locker: 3, trust: 1 },
            promise: {
              kind: 'ast_streak',
              label: `3 jogos seguidos com ${ast}+ assistências`,
              target: ast,
              gamesNeeded: 3,
              reward: { locker: 6, trust: 4, devPoints: 1 },
              penalty: { locker: -3, trust: -2 },
            },
            outcome: `Você se comprometeu a fazer o time jogar por 3 partidas seguidas.`,
          },
          {
            id: 'respect',
            label: 'Apoiar o veterano na quadra',
            effects: { locker: 5, stamina: 4, fame: -2 },
            outcome: 'Você cedeu o holofote e fechou o vestiário em torno do time.',
            fallback: true,
          },
        ];
      },
    },
  ];

  const rivalArc: StoryTemplate[] = [
    {
      id: 'rival_1',
      arc: 'rival',
      chapter: 1,
      isPress: true,
      eyebrow: () => 'Capítulo 1 · Rival de draft',
      title: 'A comparação da classe',
      when: (s) => s.games.length >= 10 && !!h.findDraftRival(s),
      text: (s) => {
        const r = h.findDraftRival(s);
        const mePpg = fmt1(h.meOf(s)?.seasonStats?.ppg ?? 0);
        const rPpg = fmt1(r?.player.seasonStats?.ppg ?? 0);
        const rName = r ? `${r.player.name} (${r.pick}ª escolha)` : 'outro calouro';
        return `Um repórter compara seus ${mePpg} pts/j com os ${rPpg} pts/j de ${rName}. Ele pergunta quem foi a melhor escolha do draft.`;
      },
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'claim',
          label: 'Dizer que você é o melhor',
          effects: { fame: 6, trust: -4, locker: -4 },
          outcome: 'A frase virou manchete na liga inteira e aumentou a cobrança sobre você.',
          flag: { key: 'rival_1', value: 'bold' },
          next: { storyId: 'rival_2', waitDays: 12 },
        },
        {
          id: 'team',
          label: 'Falar só em ajudar o time',
          effects: { locker: 4, stamina: 4, fame: -2 },
          outcome: 'Você fugiu da comparação individual e ganhou pontos com o vestiário.',
          fallback: true,
          flag: { key: 'rival_1', value: 'humble' },
          next: { storyId: 'rival_2', waitDays: 12 },
        },
        {
          id: 'respect',
          label: 'Elogiar a classe e treinar',
          effects: { front: 3, trust: 1, fame: 2, stamina: -5 },
          outcome: 'Você valorizou o draft e saiu direto para o ginásio treinar mais.',
          flag: { key: 'rival_1', value: 'respect' },
          next: { storyId: 'rival_2', waitDays: 12 },
        },
      ],
    },
    {
      id: 'rival_2',
      arc: 'rival',
      chapter: 2,
      eyebrow: () => 'Capítulo 2 · Rival de draft',
      title: 'A disputa nos números',
      when: (s) => !!h.findDraftRival(s),
      text: (s) => {
        const r = h.findDraftRival(s);
        const rTeam = r?.team ? getTeamNickname(r.team) : 'outra franquia';
        const rPpg = fmt1(r?.player.seasonStats?.ppg ?? 0);
        const prev = flagOf(s, 'rival_1');
        return prev === 'bold'
          ? `Depois da sua declaração, ${r?.player.name ?? 'seu rival'} do ${rTeam} aparece com ${rPpg} pts/j no ano. Os jornalistas cobram resposta em quadra.`
          : `O boletim da classe destacou ${r?.player.name ?? 'seu rival'} no ${rTeam}, com ${rPpg} pts/j no ano. Seu agente pergunta se você quer puxar os holofotes.`;
      },
      choices: (s): StoryChoiceDraft[] => {
        const pts = h.promiseTargetFor(s, 'pts_next');
        return [
          {
            id: 'promise',
            label: `Prometer ${pts} pts no próximo`,
            effects: { fame: 3, trust: -1 },
            promise: {
              kind: 'pts_next',
              label: `${pts} pontos no próximo jogo`,
              target: pts,
              gamesNeeded: 1,
              reward: { fame: 6, trust: 4, front: 3 },
              penalty: { fame: -3, trust: -2 },
            },
            outcome: `Você bancou a meta em público: ${pts} pontos já na próxima partida.`,
            flag: { key: 'rival_2', value: 'promised' },
            next: { storyId: 'rival_3', waitDays: 12 },
          },
          {
            id: 'grind',
            label: 'Fazer sessão extra de chute',
            effects: { devPoints: 1, stamina: -8, trust: 2 },
            outcome: 'Você respondeu no silêncio do treino até a mão calibrar.',
            flag: { key: 'rival_2', value: 'grind' },
            next: { storyId: 'rival_3', waitDays: 12 },
          },
          {
            id: 'ignore',
            label: 'Ignorar essa comparação',
            effects: { stamina: 5, locker: 2, fame: -2 },
            outcome: 'Você tirou o foco da comparação e poupou energia para o elenco.',
            fallback: true,
            flag: { key: 'rival_2', value: 'ignored' },
            next: { storyId: 'rival_3', waitDays: 12 },
          },
        ];
      },
    },
    {
      id: 'rival_3',
      arc: 'rival',
      chapter: 3,
      isPress: true,
      eyebrow: () => 'Capítulo 3 · Rival de draft',
      title: 'O veredito do ano',
      when: (s) => !!h.findDraftRival(s),
      text: (s) => {
        const r = h.findDraftRival(s);
        const mePpg = fmt1(h.meOf(s)?.seasonStats?.ppg ?? 0);
        const rPpg = fmt1(r?.player.seasonStats?.ppg ?? 0);
        const rName = r?.player.name ?? 'seu rival';
        const prev = flagOf(s, 'rival_2');
        return prev === 'promised'
          ? `Na reta final, a imprensa coloca seus ${mePpg} pts/j contra os ${rPpg} pts/j de ${rName}. Um repórter pede um balanço dessa disputa.`
          : `Um repórter fecha a matéria da classe comparando seus ${mePpg} pts/j com os ${rPpg} pts/j de ${rName}. Ele quer uma frase de encerramento.`;
      },
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'campaign',
          label: 'Defender seu ano em quadra',
          effects: { fame: 6, front: 3, trust: -4 },
          outcome: 'Você listou seus números diante das câmeras e ganhou moral fora de quadra.',
        },
        {
          id: 'credit',
          label: 'Dividir mérito com o elenco',
          effects: { locker: 5, stamina: 4, fame: -4 },
          outcome: 'Você jogou o crédito para os companheiros e fortaleceu o vestiário.',
          fallback: true,
        },
        {
          id: 'challenge',
          label: 'Prometer evoluir ainda mais',
          effects: { fame: 3, devPoints: 1, trust: 1, stamina: -6 },
          outcome: 'Você prometeu voltar ainda mais forte e seguiu direto para a quadra.',
        },
      ],
    },
  ];

  const familyArc: StoryTemplate[] = [
    {
      id: 'family_1',
      arc: 'family',
      chapter: 1,
      eyebrow: () => 'Capítulo 1 · Família',
      title: 'O primeiro pedido',
      when: (s) => s.games.length >= 10,
      text: () =>
        'Um primo próximo montou um pequeno negócio na sua cidade e pediu sua ajuda para divulgar e segurar as contas iniciais. Seu agente recomenda cautela.',
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          cash >= 30_000
            ? {
                id: 'invest',
                label: 'Ajudar com parte da renda',
                effects: { money: -30_000, fame: 4, locker: 2, stamina: 4 },
                outcome: 'Você ajudou a família sem se envolver na gestão e ficou em paz.',
                flag: { key: 'family_1', value: 'helped' },
                next: { storyId: 'family_2', waitDays: 12 },
              }
            : {
                id: 'promote',
                label: 'Divulgar o negócio na folga',
                effects: { fame: 4, stamina: -8, trust: -2 },
                outcome: 'Você usou sua folga para ajudar o primo e voltou um pouco cansado.',
                flag: { key: 'family_1', value: 'promoted' },
                next: { storyId: 'family_2', waitDays: 12 },
              },
          {
            id: 'agent',
            label: 'Pedir análise ao agente',
            effects: { front: 3, stamina: 3, fame: -1 },
            outcome: 'Seu agente organizou um contrato limpo e evitou dor de cabeça.',
            fallback: true,
            flag: { key: 'family_1', value: 'agent' },
            next: { storyId: 'family_2', waitDays: 12 },
          },
          {
            id: 'refuse',
            label: 'Recusar e manter foco total',
            effects: { trust: 3, devPoints: 1, fame: -3 },
            outcome: 'A conversa foi difícil, mas sua cabeça ficou inteira no basquete.',
            flag: { key: 'family_1', value: 'refused' },
            next: { storyId: 'family_2', waitDays: 12 },
          },
        ];
      },
    },
    {
      id: 'family_2',
      arc: 'family',
      chapter: 2,
      teamBound: true,
      eyebrow: () => 'Capítulo 2 · Família',
      title: 'Casa cheia na arquibancada',
      when: (s) => !!h.nextOpponentOf(s),
      text: (s) => {
        const prev = flagOf(s, 'family_1');
        return prev === 'refused'
          ? `Mesmo depois da conversa dura, sua família viajou para ver o jogo contra o ${oppNick(s)}. Eles querem jantar juntos na véspera.`
          : `Sua família inteira veio à cidade para te ver contra o ${oppNick(s)}. O clima é de festa antes de um duelo importante.`;
      },
      choices: (s): StoryChoiceDraft[] => {
        const pts = h.promiseTargetFor(s, 'pts_next');
        return [
          {
            id: 'dedicate',
            label: `Dedicar ${pts} pontos a eles`,
            effects: { fame: 2, locker: 1 },
            promise: {
              kind: 'pts_next',
              label: `${pts} pontos no próximo jogo`,
              target: pts,
              gamesNeeded: 1,
              reward: { fame: 5, trust: 4, stamina: 6 },
              penalty: { trust: -2, fame: -2 },
            },
            outcome: `Você avisou a família que vai buscar ${pts} pontos diante deles.`,
            flag: { key: 'family_2', value: 'dedicated' },
            next: { storyId: 'family_3', waitDays: 12 },
          },
          {
            id: 'host',
            label: 'Jantar longo com a família',
            effects: { stamina: -6, locker: 3, fame: 3 },
            outcome: 'A noite foi especial, mesmo indo dormir mais tarde que o normal.',
            flag: { key: 'family_2', value: 'dinner' },
            next: { storyId: 'family_3', waitDays: 12 },
          },
          {
            id: 'brief',
            label: 'Ver rápido e descansar',
            effects: { stamina: 8, front: 2, fame: -1 },
            outcome: 'Você abraçou todos no saguão e subiu cedo para dormir.',
            fallback: true,
            flag: { key: 'family_2', value: 'brief' },
            next: { storyId: 'family_3', waitDays: 12 },
          },
        ];
      },
    },
    {
      id: 'family_3',
      arc: 'family',
      chapter: 3,
      eyebrow: () => 'Capítulo 3 · Família',
      title: 'Rotina fora de casa',
      when: () => true,
      text: (s) => {
        const prev = flagOf(s, 'family_2');
        return prev === 'brief'
          ? 'Sua mãe notou o quanto a rotina de jogos tem te desgastado. Ela sugeriu reorganizar sua casa e sua alimentação para o resto do ano.'
          : 'Depois da visita, sua família quer ajudar você a cuidar melhor do corpo e da agenda fora da quadra. Você decide como montar sua estrutura.';
      },
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          cash >= 35_000
            ? {
                id: 'chef',
                label: 'Contratar chef particular',
                effects: { money: -35_000, stamina: 14, trust: 2 },
                outcome: 'Com alimentação sob medida todos os dias, seu fôlego deu um salto.',
              }
            : {
                id: 'routine',
                label: 'Cortar saídas e dormir mais',
                effects: { stamina: 12, trust: 2, fame: -3 },
                outcome: 'Você fechou a agenda fora do ginásio e sentiu o corpo responder.',
              },
          {
            id: 'trainer',
            label: 'Montar treino em casa',
            effects: { devPoints: 2, stamina: -8, front: 2 },
            outcome: 'Você transformou parte da rotina em trabalho técnico extra.',
          },
          {
            id: 'keep',
            label: 'Usar o suporte do clube',
            effects: { front: 3, locker: 2, stamina: 4 },
            outcome: 'Você se apoiou na estrutura do time e agradou à diretoria.',
            fallback: true,
          },
        ];
      },
    },
  ];

  /* ================================================================ */
  /* 3. 14 HISTÓRIAS AVULSAS LIGADAS A FATOS REAIS DA TEMPORADA       */
  /* ================================================================ */

  const oneShots: StoryTemplate[] = [
    // 1. Banco
    {
      id: 'os_bench',
      teamBound: true,
      eyebrow: () => 'História · Rotação',
      title: 'Poucos minutos no banco',
      when: (s) => s.games.length >= 6 && roleOf(s).rank >= 2 && roleOf(s).label !== 'Lesionado',
      text: (s) => {
        const mpg = fmt1(h.meOf(s)?.seasonStats?.mpg ?? 0);
        return `Com ${mpg} minutos por jogo no ${nick(s)}, você passa boa parte das noites no banco. O técnico ainda não abriu espaço na rotação.`;
      },
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'ask',
          label: 'Conversar com o técnico',
          effects: { trust: 3, stamina: -5, locker: -1 },
          outcome: 'Você ouviu o que ele quer ver na defesa e mostrou disposição.',
        },
        {
          id: 'extra',
          label: 'Treinar mais após os jogos',
          effects: { devPoints: 1, trust: 2, stamina: -9 },
          outcome: 'Você ficou arremessando no ginásio vazio enquanto todos saíam.',
        },
        {
          id: 'support',
          label: 'Puxar energia do banco',
          effects: { locker: 4, stamina: 6, fame: -1 },
          outcome: 'Você virou a voz mais alta do banco e descansou o corpo.',
          fallback: true,
        },
      ],
    },

    // 2. Sequência ruim
    {
      id: 'os_slump',
      teamBound: true,
      eyebrow: () => 'História · Momento',
      title: 'Sequência difícil',
      when: (s) => {
        const r = recentWinRate(s, 3);
        const perf = recentPerfDiff(s, 4);
        return (r.count >= 3 && r.wins <= 1) || (perf !== null && perf <= -2.2);
      },
      text: (s) => {
        const r = recentWinRate(s, 3);
        if (r.count >= 3 && r.wins <= 1) {
          return `O ${nick(s)} perdeu ${r.count - r.wins} dos últimos ${r.count} jogos e o vestiário fechou o semblante. A cobrança subiu antes da próxima rodada.`;
        }
        return `Seus últimos jogos ficaram abaixo do seu nível no ${nick(s)}. O clima pesou e a cobrança subiu antes da próxima rodada.`;
      },
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          cash >= 20_000
            ? {
                id: 'rally',
                label: 'Chamar o elenco para jantar',
                effects: { money: -20_000, locker: 6, trust: 2 },
                outcome: 'O jantar tirou o peso das derrotas e reaproximou os titulares e reservas.',
              }
            : {
                id: 'meeting',
                label: 'Chamar reunião no vestiário',
                effects: { locker: 5, trust: 2, stamina: -5 },
                outcome: 'A conversa franca limpou o clima antes do treino da manhã.',
              },
          {
            id: 'film',
            label: 'Rever erros com a comissão',
            effects: { trust: 4, devPoints: 1, stamina: -7 },
            outcome: 'Você apontou os próprios erros e ganhou respeito do técnico.',
          },
          {
            id: 'reset',
            label: 'Descansar e limpar a mente',
            effects: { stamina: 9, trust: -1, locker: -1 },
            outcome: 'Você saiu do ginásio cedo para resetar o corpo e a mente.',
            fallback: true,
          },
        ];
      },
    },

    // 3. Sequência boa
    {
      id: 'os_hot',
      teamBound: true,
      eyebrow: () => 'História · Grande fase',
      title: 'Embalado na temporada',
      when: (s) => {
        const r = recentWinRate(s, 3);
        const perf = recentPerfDiff(s, 4);
        return (r.count >= 3 && r.wins >= 2) || (perf !== null && perf >= 2.2);
      },
      text: (s) => {
        const r = recentWinRate(s, 3);
        if (r.count >= 3 && r.wins >= 2) {
          return `O ${nick(s)} soma ${r.wins} vitórias nos últimos ${r.count} jogos e seu nome entrou na pauta da liga. Seu agente trouxe convites de mídia.`;
        }
        return `Você emplacou bons jogos seguidos pelo ${nick(s)} e seu nome entrou na pauta da liga. Seu agente trouxe convites de mídia.`;
      },
      choices: (s): StoryChoiceDraft[] => {
        const pts = h.promiseTargetFor(s, 'pts_streak');
        return [
          {
            id: 'streak',
            label: `Prometer ${pts} pts por 2 jogos`,
            effects: { fame: 3, trust: -1 },
            promise: {
              kind: 'pts_streak',
              label: `2 jogos seguidos com ${pts}+ pontos`,
              target: pts,
              gamesNeeded: 2,
              reward: { fame: 6, trust: 4, devPoints: 1 },
              penalty: { fame: -3, trust: -2 },
            },
            outcome: `Você assumiu o desafio: manter ${pts}+ pontos nas próximas duas partidas.`,
          },
          {
            id: 'media',
            label: 'Aproveitar os convites',
            effects: { money: h.sponsorPay(s, 50_000), fame: 6, stamina: -8 },
            outcome: 'Você fechou uma aparição rápida e multiplicou sua visibilidade.',
          },
          {
            id: 'humble',
            label: 'Manter os pés no chão',
            effects: { locker: 4, stamina: 6, fame: -2 },
            outcome: 'Você recusou distrações e manteve a concentração do elenco.',
            fallback: true,
          },
        ];
      },
    },

    // 4. Voltando de lesão
    {
      id: 'os_injury_return',
      teamBound: true,
      eyebrow: () => 'História · Retorno',
      title: 'De volta à quadra',
      when: (s) => {
        const t = h.myTeamOf(s);
        if (!t || t.playerAbsences?.[s.meId]) return false;
        const recent = s.games.slice(-4);
        return recent.some((g) => !g.line || g.line.min === 0) && recent.some((g) => g.line && g.line.min > 0);
      },
      text: () =>
        'Depois de ficar fora de quadra recentemente, você voltou ao ritmo da rotação. O preparador pede atenção redobrada na carga desta semana.',
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          cash >= 25_000
            ? {
                id: 'physio',
                label: 'Pagar recuperação extra',
                effects: { money: -25_000, stamina: 15, trust: 2 },
                outcome: 'Sessões extras de fisioterapia deixaram suas pernas novas.',
              }
            : {
                id: 'pace',
                label: 'Seguir limite de carga',
                effects: { stamina: 12, front: 2, trust: -1 },
                outcome: 'Você respeitou a recomendação médica e evitou novo desgaste.',
                fallback: true,
              },
          {
            id: 'push',
            label: 'Pedir minutos normais já',
            effects: { trust: 4, locker: 2, stamina: -10 },
            outcome: 'Você mostrou fome de jogo e o técnico te soltou em quadra.',
          },
          ...(cash >= 25_000
            ? [{
                id: 'pace',
                label: 'Seguir limite de carga',
                effects: { stamina: 10, front: 2, trust: -1 },
                outcome: 'Você dosou o ritmo nos treinos para voltar inteiro.',
                fallback: true,
              }]
            : []),
        ];
      },
    },

    // 5. Cansaço alto
    {
      id: 'os_fatigue',
      teamBound: true,
      eyebrow: () => 'História · Desgaste',
      title: 'Pernas pesadas',
      when: (s) => s.games.length >= 10 && h.staminaOf(s) <= 48,
      text: (s) =>
        `A maratona de jogos derrubou seu fôlego para ${h.staminaOf(s)}%. O técnico quer o elenco inteiro no próximo treino, mas seu corpo pede freio.`,
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          cash >= 30_000
            ? {
                id: 'chef',
                label: 'Pagar recuperação privada',
                effects: { money: -30_000, stamina: 16, trust: 1 },
                outcome: 'Massagem, gelo e dieta sob medida devolveram seu gás.',
              }
            : {
                id: 'rest',
                label: 'Pedir treino mais leve',
                effects: { stamina: 14, trust: -2, front: 1 },
                outcome: 'Você saiu mais cedo do treino e recuperou boa parte do fôlego.',
                fallback: true,
              },
          {
            id: 'grit',
            label: 'Aguentar o treino completo',
            effects: { trust: 4, locker: 3, stamina: -8 },
            outcome: 'Você foi até o fim do treino. O grupo respeitou, mas o desgaste aumentou.',
          },
          ...(cash >= 30_000
            ? [{
                id: 'rest',
                label: 'Pedir treino mais leve',
                effects: { stamina: 12, trust: -2, locker: 1 },
                outcome: 'Você dosou a carga no ginásio e poupou o corpo sem gastar nada.',
                fallback: true,
              }]
            : []),
        ];
      },
    },

    // 6. Véspera de time forte
    {
      id: 'os_tough_opp',
      teamBound: true,
      eyebrow: (s) => `História · Véspera de ${oppNick(s)}`,
      title: 'Teste contra time forte',
      when: (s) => {
        const opp = h.nextOpponentOf(s);
        if (!opp) return false;
        const gp = (opp.wins ?? 0) + (opp.losses ?? 0);
        return gp >= 6 && (opp.wins ?? 0) / gp >= 0.52;
      },
      text: (s) => {
        const opp = h.nextOpponentOf(s);
        if (!opp) return `${nextWhen(s)}, o ${nick(s)} encara um dos melhores times da conferência. É o tipo de noite que mede seu nível na liga.`;
        return `${nextWhen(s)}, o ${nick(s)} encara o ${getTeamNickname(opp)}, dono de ${opp.wins ?? 0} vitórias e ${opp.losses ?? 0} derrotas. É o tipo de noite que mede seu nível na liga.`;
      },
      choices: (s): StoryChoiceDraft[] => {
        const opp = h.nextOpponentOf(s);
        return [
          {
            id: 'win_promise',
            label: 'Prometer vitória ao grupo',
            effects: { locker: 2, fame: 2 },
            promise: {
              kind: 'win_next',
              label: `Vencer o ${oppNick(s)}`,
              target: 1,
              gamesNeeded: 1,
              opponentId: opp?.id,
              reward: { trust: 5, locker: 5, fame: 5 },
              penalty: { locker: -3, fame: -2 },
            },
            outcome: `Você inflamou o grupo antes de enfrentar o ${oppNick(s)}.`,
          },
          {
            id: 'scout',
            label: 'Estudar o rival até tarde',
            effects: { trust: 3, devPoints: 1, stamina: -7 },
            outcome: 'Você decorou as tendências do adversário antes de ir dormir.',
          },
          {
            id: 'calm',
            label: 'Tratar como jogo normal',
            effects: { stamina: 8, front: 1, fame: -1 },
            outcome: 'Você baixou a ansiedade e guardou perna para os 48 minutos.',
            fallback: true,
          },
        ];
      },
    },

    // 7. Fim de contrato
    {
      id: 'os_contract_end',
      teamBound: true,
      isPress: true,
      eyebrow: () => 'História · Contrato',
      title: 'Último ano de contrato',
      when: (s) => {
        const p = h.meOf(s);
        return !!p && p.contractYears === 1 && p.nextSalary === undefined && s.games.length >= 12;
      },
      text: (s) =>
        `Seu contrato com o ${nick(s)} termina neste verão. Um repórter aborda você após o treino perguntando se sua cabeça já está no mercado.`,
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'loyalty',
          label: 'Dizer que quer ficar aqui',
          effects: { front: 6, locker: 3, fame: -2 },
          outcome: 'A diretoria gostou do sinal público de lealdade ao projeto.',
        },
        {
          id: 'value',
          label: 'Dizer que ouvirá ofertas',
          effects: { fame: 5, front: -4, trust: -2 },
          outcome: 'Você valorizou seu passe na liga, mas o clima esfriou nos escritórios.',
        },
        {
          id: 'focus',
          label: 'Deixar tudo com o agente',
          effects: { trust: 1, stamina: 5, front: 2, fame: -1 },
          outcome: 'Você tirou o assunto da mesa e voltou o foco para o campeonato.',
          fallback: true,
        },
      ],
    },

    // 8. Prazo de trocas
    {
      id: 'os_trade_deadline',
      teamBound: true,
      eyebrow: () => 'História · Prazo de trocas',
      title: 'Semana de rumores',
      when: (s) => {
        const dl = tradeDeadlineGame();
        const d = s.league.gamesPlayed;
        return d >= dl - 16 && d <= dl + 4;
      },
      text: (s) =>
        `Falta pouco para o prazo de trocas fechar e o telefone nos escritórios do ${nick(s)} não para. O vestiário está tenso com os boatos.`,
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'talk_fo',
          label: 'Conversar com a diretoria',
          effects: { front: 4, trust: 1, locker: -2 },
          outcome: 'Você foi direto perguntar sobre o plano do time para a reta final.',
        },
        {
          id: 'unite',
          label: 'Blindar o vestiário',
          effects: { locker: 5, stamina: -4 },
          outcome: 'Você reuniu os colegas para tirar os boatos da cabeça antes do jogo.',
          fallback: true,
        },
        {
          id: 'showcase',
          label: 'Jogar para aparecer na liga',
          effects: { fame: 5, devPoints: 1, locker: -4, trust: -2 },
          outcome: 'Você aumentou a intensidade individual, mas o grupo sentiu egoísmo.',
        },
      ],
    },

    // 9. Time em último
    {
      id: 'os_last_place',
      teamBound: true,
      eyebrow: () => 'História · Campanha',
      title: 'Lá embaixo na tabela',
      when: (s) => {
        const t = h.myTeamOf(s);
        if (!t || s.games.length < 12) return false;
        const confCount = s.league.teams.filter((x) => x.conference === t.conference).length;
        return h.standingOf(s) >= Math.max(1, confCount - 4);
      },
      text: (s) => {
        const t = h.myTeamOf(s);
        const pos = h.standingOf(s);
        return `O ${nick(s)} ocupa o ${pos}º lugar da conferência com ${t?.wins ?? 0} vitórias e ${t?.losses ?? 0} derrotas. A arquibancada começa a cobrar reação.`;
      },
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'develop',
          label: 'Usar os jogos para evoluir',
          effects: { devPoints: 2, stamina: -8, front: 2 },
          outcome: 'Você transformou o ano difícil em laboratório para o seu jogo.',
        },
        {
          id: 'pride',
          label: 'Cobrar entrega no vestiário',
          effects: { trust: 4, locker: 3, stamina: -6 },
          outcome: 'Você subiu o tom pela competitividade e ganhou o respeito do técnico.',
        },
        {
          id: 'save',
          label: 'Poupar o corpo no fim',
          effects: { stamina: 10, trust: -2, locker: -2 },
          outcome: 'Você segurou o ritmo para não se desgastar sem necessidade.',
          fallback: true,
        },
      ],
    },

    // 10. Novato vira titular
    {
      id: 'os_rookie_starter',
      teamBound: true,
      eyebrow: () => 'História · Calouro',
      title: 'Novato no quinteto inicial',
      when: (s) => s.seasons.length === 0 && s.games.length >= 6 && roleOf(s).rank <= 1,
      text: (s) =>
        `Ainda no seu primeiro ano, você conquistou vaga entre os cinco iniciais do ${nick(s)}. Os veteranos do vestiário e a imprensa observam seu próximo passo.`,
      choices: (s): StoryChoiceDraft[] => {
        const ast = h.promiseTargetFor(s, 'ast_next');
        return [
          {
            id: 'serve',
            label: `Prometer ${ast} ast para o time`,
            effects: { locker: 2, trust: 1 },
            promise: {
              kind: 'ast_next',
              label: `${ast} assistências no próximo jogo`,
              target: ast,
              gamesNeeded: 1,
              reward: { locker: 6, trust: 4, fame: 3 },
              penalty: { locker: -3 },
            },
            outcome: `Você avisou que vai alimentar os titulares: meta de ${ast} assistências.`,
          },
          {
            id: 'spotlight',
            label: 'Aproveitar os holofotes',
            effects: { fame: 6, money: h.sponsorPay(s, 40_000), trust: -2, locker: -2 },
            outcome: 'Você fechou uma ação rápida como calouro titular e cresceu em fama.',
          },
          {
            id: 'listen',
            label: 'Ouvir o técnico sem barulho',
            effects: { trust: 1, stamina: 6, fame: -2 },
            outcome: 'Você tratou a titularidade com calma e segurou sua vaga.',
            fallback: true,
          },
        ];
      },
    },

    // 11. Jogo contra o ex-time
    {
      id: 'os_former_team',
      teamBound: true,
      eyebrow: (s) => `História · Reencontro`,
      title: 'Reencontro com o ex-time',
      when: (s) => {
        const former = h.formerTeamIdOf(s);
        const opp = h.nextOpponentOf(s);
        return !!former && !!opp && former === opp.id;
      },
      text: (s) =>
        `${nextWhen(s)}, você enfrenta o ${oppNick(s)}, sua antiga casa. Repórteres já cercam seu armário esperando algum recado antes do reencontro.`,
      choices: (s): StoryChoiceDraft[] => {
        const opp = h.nextOpponentOf(s);
        return [
          {
            id: 'win',
            label: 'Prometer vencer o ex-time',
            effects: { fame: 4, locker: 2 },
            promise: {
              kind: 'win_next',
              label: `Vencer o ${oppNick(s)}`,
              target: 1,
              gamesNeeded: 1,
              opponentId: opp?.id,
              reward: { fame: 6, trust: 4, locker: 4 },
              penalty: { fame: -4, trust: -2 },
            },
            outcome: `Você não escondeu a vontade de vencer o ${oppNick(s)} ${nextWhenLow(s)}.`,
          },
          {
            id: 'class',
            label: 'Agradecer o tempo lá',
            effects: { front: 4, stamina: 4, fame: -2 },
            outcome: 'Você elogiou o ex-clube com elegância e manteve o clima tranquilo.',
            fallback: true,
          },
          {
            id: 'lock_in',
            label: 'Treinar até mais tarde hoje',
            effects: { devPoints: 1, trust: 2, stamina: -8 },
            outcome: 'Você transformou o reencontro em combustível no treino.',
          },
        ];
      },
    },

    // 12. Briga por vaga nos playoffs
    {
      id: 'os_playoff_race',
      teamBound: true,
      eyebrow: () => 'História · Reta final',
      title: 'Briga pela vaga',
      when: (s) => {
        const pos = h.standingOf(s);
        return s.league.gamesPlayed >= 30 && pos >= 4 && pos <= 12;
      },
      text: (s) => {
        const pos = h.standingOf(s);
        return `O ${nick(s)} está em ${pos}º lugar na conferência com a reta final aberta. Cada jogo agora vale vaga direta nos playoffs.`;
      },
      choices: (s): StoryChoiceDraft[] => {
        const reb = h.promiseTargetFor(s, 'reb_next');
        return [
          {
            id: 'hustle',
            label: `Prometer ${reb} rebotes e raça`,
            effects: { trust: 2, locker: 2 },
            promise: {
              kind: 'reb_next',
              label: `${reb} rebotes no próximo jogo`,
              target: reb,
              gamesNeeded: 1,
              reward: { trust: 5, locker: 5, front: 3 },
              penalty: { trust: -3 },
            },
            outcome: `Você puxou a briga física do time com meta de ${reb} rebotes.`,
          },
          {
            id: 'all_in',
            label: 'Pedir minutos no limite',
            effects: { trust: 4, front: 3, stamina: -11 },
            outcome: 'Você se colocou à disposição para jogar no limite pela vaga.',
          },
          {
            id: 'smart',
            label: 'Dosar energia para o fim',
            effects: { stamina: 10, front: -1 },
            outcome: 'Você manteve o corpo inteiro para chegar vivo aos jogos decisivos.',
            fallback: true,
          },
        ];
      },
    },

    // 13. Treino extra
    {
      id: 'os_extra_workout',
      eyebrow: () => 'História · Preparo',
      title: 'Treino fora de hora',
      when: (s) => s.games.length >= 6,
      text: () =>
        'Sobrou uma tarde livre no calendário do time. Você pode investir em um treino pesado, estudar a tática com a comissão ou recuperar o fôlego.',
      choices: (s): StoryChoiceDraft[] => {
        const cash = h.moneyOf(s);
        return [
          cash >= 35_000
            ? {
                id: 'private',
                label: 'Contratar preparador',
                effects: { money: -35_000, devPoints: 2, stamina: -5 },
                outcome: 'O treino individual rendeu ajustes finos no seu arremesso e drible.',
              }
            : {
                id: 'solo',
                label: 'Fazer treino pesado sozinho',
                effects: { devPoints: 1, stamina: -9, trust: 1 },
                outcome: 'Você suou a camisa na quadra vazia e ganhou confiança no movimento.',
              },
          {
            id: 'tactics',
            label: 'Rever jogadas com o técnico',
            effects: { trust: 4, locker: 1, stamina: -4 },
            outcome: 'O técnico gostou da iniciativa e te explicou novas leituras de ataque.',
          },
          {
            id: 'recover',
            label: 'Descansar a tarde toda',
            effects: { stamina: 10, trust: -1 },
            outcome: 'Você desligou do ginásio e acordou com as pernas bem mais leves.',
            fallback: true,
          },
        ];
      },
    },

    // 14. Boato na internet (com versão de época para eras antigas!)
    {
      id: 'os_rumor',
      isPress: true,
      eyebrow: (s) => (h.currentYearOf(s) >= 2005 ? 'História · Mídia' : 'História · Imprensa'),
      title: (s) => {
        const y = h.currentYearOf(s);
        if (y >= 2010) return 'Boato nas redes';
        if (y >= 2005) return 'Boato na internet';
        return 'Boato nos jornais';
      },
      when: (s) => s.games.length >= 9,
      text: (s) => {
        const y = h.currentYearOf(s);
        if (y >= 2010) {
          return 'Um boato nas redes diz que você estaria insatisfeito com o papel no elenco. O assunto cresceu rápido e chegou aos repórteres do vestiário.';
        }
        if (y >= 2005) {
          return 'Um boato na internet diz que você estaria insatisfeito com o papel no elenco. O assunto se espalhou e chegou aos repórteres do vestiário.';
        }
        return 'Uma coluna de jornal publicou que você estaria insatisfeito com o papel no elenco. O assunto correu o vestiário antes do aquecimento.';
      },
      choices: (s): StoryChoiceDraft[] => {
        const y = h.currentYearOf(s);
        const replyLabel = y >= 2010
          ? 'Responder direto nas redes'
          : y >= 2005
            ? 'Dar entrevista rebatendo'
            : 'Rebater nos microfones';
        return [
          {
            id: 'deny',
            label: 'Desmentir com calma',
            effects: { locker: 4, front: 2, fame: -2 },
            outcome: 'Você conversou com o elenco e esfriou o boato sem alimentar polêmica.',
            fallback: true,
          },
          {
            id: 'fire_back',
            label: replyLabel,
            effects: { fame: 6, trust: -4, front: -4 },
            risk: {
              chance: 0.3,
              label: 'Polêmica aumenta',
              effects: { locker: -4 },
              outcome: 'A troca de farpas ganhou mais espaço e irritou parte do elenco.',
            },
            outcome: 'Você respondeu em tom duro e virou o assunto do dia.',
          },
          {
            id: 'use_leverage',
            label: 'Usar a pauta com seu agente',
            effects: { money: h.sponsorPay(s, 45_000), fame: 3, front: -4 },
            outcome: 'Seu agente aproveitou o destaque para fechar uma aparição paga.',
          },
        ];
      },
    },

    // 15. Viagem longa fora de casa
    {
      id: 'os_road_trip',
      teamBound: true,
      eyebrow: () => 'História · Viagem',
      title: 'Sequência fora de casa',
      when: (s) => {
        const ng = h.nextGameOf(s);
        return !!ng && !ng.home && s.games.length >= 10;
      },
      text: (s) =>
        `O ${nick(s)} encara mais uma noite longe de casa, agora contra o ${oppNick(s)}. Entre hotéis e voos, o grupo sente o ritmo da estrada.`,
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'hangout',
          label: 'Reunir colegas no hotel',
          effects: { locker: 5, stamina: -5, trust: 1 },
          outcome: 'A noite de conversa no hotel levantou o ânimo do elenco na viagem.',
        },
        {
          id: 'sleep',
          label: 'Dormir cedo no quarto',
          effects: { stamina: 9, locker: -1 },
          outcome: 'Você priorizou o sono e acordou com as pernas prontas para a quadra.',
          fallback: true,
        },
        {
          id: 'gym',
          label: 'Treinar chute no ginásio',
          effects: { devPoints: 1, trust: 2, stamina: -7 },
          outcome: 'Você pediu chave do ginásio cedo para se adaptar ao aro visitante.',
        },
      ],
    },

    // 16. Noite em casa diante da torcida
    {
      id: 'os_home_crowd',
      teamBound: true,
      eyebrow: () => 'História · Casa cheia',
      title: 'Arena lotada em casa',
      when: (s) => {
        const ng = h.nextGameOf(s);
        return !!ng && ng.home && s.games.length >= 12;
      },
      text: (s) =>
        `Os ingressos esgotaram na arena do ${nick(s)} para receber o ${oppNick(s)}. A equipe de marketing do clube pediu alguns minutos com você antes do jogo.`,
      choices: (s): StoryChoiceDraft[] => [
        {
          id: 'fans',
          label: 'Atender fãs na entrada',
          effects: { fame: 5, front: 3, stamina: -6 },
          outcome: 'Você autografou camisas na entrada e ganhou carinho da arquibancada.',
        },
        {
          id: 'sponsor_spot',
          label: 'Fazer ação rápida do clube',
          effects: { money: h.sponsorPay(s, 35_000), front: 2, trust: -2 },
          outcome: 'Você gravou a ação do patrocinador local e engordou sua reserva.',
        },
        {
          id: 'warmup',
          label: 'Ficar só no aquecimento',
          effects: { stamina: 6, locker: 2, fame: -2 },
          outcome: 'Você recusou a ação e entrou focado direto no aquecimento.',
          fallback: true,
        },
      ],
    },

    // 17. Meio da temporada
    {
      id: 'os_midseason',
      eyebrow: () => 'História · Metade do ano',
      title: 'Balanço no meio do ano',
      when: (s) => s.league.gamesPlayed >= 34 && s.league.gamesPlayed <= 54,
      text: (s) => {
        const p = h.meOf(s);
        const ppg = fmt1(p?.seasonStats?.ppg ?? 0);
        return `Na virada do campeonato, você soma ${ppg} pontos por jogo. Seu agente senta com você para definir a prioridade da segunda metade.`;
      },
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'body',
          label: 'Focar em fôlego e saúde',
          effects: { stamina: 11, front: 1, fame: -1 },
          outcome: 'Você ajustou a rotina para chegar inteiro aos jogos mais pesados.',
          fallback: true,
        },
        {
          id: 'brand',
          label: 'Abrir agenda de imagem',
          effects: { fame: 6, front: 2, stamina: -7, trust: -2 },
          outcome: 'Seu nome cresceu fora da quadra, com custo no descanso da semana.',
        },
        {
          id: 'craft',
          label: 'Intensificar treino técnico',
          effects: { devPoints: 1, trust: 3, stamina: -8 },
          outcome: 'Você fechou foco total no arremesso e na defesa para subir de nível.',
        },
      ],
    },

    // 18. Noite de estudo de lances
    {
      id: 'os_film_night',
      teamBound: true,
      eyebrow: () => 'História · Tática',
      title: 'Ajuste de marcação',
      when: (s) => s.games.length >= 14,
      text: (s) =>
        `Um assistente do ${nick(s)} separou lances da defesa nas últimas partidas. Ele pergunta se você quer revisar tudo hoje ou deixar para amanhã.`,
      choices: (): StoryChoiceDraft[] => [
        {
          id: 'review',
          label: 'Revisar os lances hoje',
          effects: { trust: 4, locker: 2, stamina: -6 },
          outcome: 'Você anotou os ajustes de cobertura e agradou bastante à comissão.',
        },
        {
          id: 'tomorrow',
          label: 'Deixar para amanhã cedo',
          effects: { stamina: 7, trust: -1 },
          outcome: 'Você descansou a cabeça hoje e deixou os lances para a manhã.',
          fallback: true,
        },
        {
          id: 'debate',
          label: 'Sugerir ajustes no ataque',
          effects: { front: 3, devPoints: 1, trust: -2 },
          outcome: 'Você trouxe ideias próprias de ataque; o técnico ouviu com reserva.',
        },
      ],
    },
  ];

  return [
    ...streetArc,
    ...legacyArc,
    ...collegeArc,
    ...abroadArc,
    ...sponsorArc,
    ...mentorArc,
    ...rivalArc,
    ...familyArc,
    ...oneShots,
  ];
};
