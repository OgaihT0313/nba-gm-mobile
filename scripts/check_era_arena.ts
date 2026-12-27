// Era-specific 3D arena rules (components/court3d/eraArena) and historical
// floor markings (components/court3d/textures.buildFloorTexture), headless.
//
// What it gates:
//   · eraArenaFor band boundaries 1990/1991, 2000/2001, 2002/2003, 2012/2013,
//     2020/2021 (coach attire) and null === now, plus frozen-constant parity;
//   · restricted-area arc (1998+) and 22 ft vs 23.75 ft three-point arc
//     (1995-1997 vs all other years) verified by pixel sampling on
//     buildFloorTexture for 1990, 1996, 1998 and null;
//   · year: null returns byte-for-byte identical floor pixels to year omitted;
//   · benchFor selects up to 7 real active reserves in rotation order without
//     ever repeating on-court or absent/injured players.
//
//   npm run check -- era_arena
import './harness';
import { benchFor, coachPersonFor, MAX_BENCH_RESERVES } from '../components/court3d/benchRoster';
import { eraArenaFor, hasRestrictedArc, threePointRadius } from '../components/court3d/eraArena';
import { buildFloorTexture, FLOOR_L, FLOOR_W } from '../components/court3d/textures';

let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  if (!ok) { failures++; console.log(`  FAIL ${label} ${detail}`); } else console.log(`  ok   ${label}`);
};

console.log('Fronteiras e referencias de eraArenaFor');
{
  const e85 = eraArenaFor(1985);
  const e90 = eraArenaFor(1990);
  const e91 = eraArenaFor(1991);
  const e00 = eraArenaFor(2000);
  const e01 = eraArenaFor(2001);
  const e02 = eraArenaFor(2002);
  const e03 = eraArenaFor(2003);
  const e12 = eraArenaFor(2012);
  const e13 = eraArenaFor(2013);
  const e20 = eraArenaFor(2020);
  const e21 = eraArenaFor(2021);
  const eNow = eraArenaFor(null);

  check('mesma referencia na faixa 80s (1985 === 1990)', e85 === e90 && e90.band === '80s');
  check('mesma referencia na faixa 90s (1991 === 2000)', e91 === e00 && e00.band === '90s');
  check('mesma referencia em 2000s inicial (2001 === 2002)', e01 === e02 && e02.band === '2000s');
  check('mesma referencia em 2000s tardio (2003 === 2012)', e03 === e12 && e12.band === '2000s');
  check('mesma referencia em now com terno (2013 === 2020)', e13 === e20 && e13.band === 'now');
  check('null e igual a now e a 2021+ (null === 2021)', eNow === e21 && eNow.band === 'now');

  // 1990 -> 1991 (80s -> 90s)
  check(
    'fronteira 1990/1991: placas, feixes, mesa, cameras, placar e telao',
    e90.band === '80s'
      && e91.band === '90s'
      && e90.courtsideBoard === 'wood_painted'
      && e91.courtsideBoard === 'backlit_roll'
      && !e90.courtsideFlare
      && !e91.courtsideFlare
      && e90.spotBeamsStrength === 0
      && e91.spotBeamsStrength > 0
      && e91.spotBeamsStrength < eNow.spotBeamsStrength
      && e90.tableScreens === 'none'
      && e91.tableScreens === 'crt'
      && e90.tvCameraCount === 2
      && e91.tvCameraCount === 4
      && e90.vipChairStyle === 'bench_dark'
      && e91.vipChairStyle === 'bench_team_dark'
      && e90.scoreboard.rings === 'none'
      && e91.scoreboard.rings === 'single_primary'
      && e90.jumboStyle === 'mono_amber'
      && e91.jumboStyle === 'tri_color',
  );

  // 2000 -> 2001 (90s -> 2000s)
  check(
    'fronteira 2000/2001: LED grosso, flare, relogio, telao e VIP modernos',
    e00.band === '90s'
      && e01.band === '2000s'
      && e01.courtsideBoard === 'led_coarse'
      && e01.courtsideFlare
      && e01.courtsideScrollBase > 0
      && e01.courtsideScrollBase < eNow.courtsideScrollBase
      && e01.upperFascia === 'led_coarse'
      && !e00.clockTopLed
      && e01.clockTopLed
      && !e01.backboardLed
      && e01.jumboStyle === 'modern'
      && e01.tableScreens === 'modern'
      && e01.vipChairStyle === 'vip'
      && e01.lights === eNow.lights
      && e01.floorVarnish === eNow.floorVarnish,
  );

  // 2002 -> 2003 (red backboard LED debut)
  check(
    'fronteira 2002/2003: borda vermelha da tabela so a partir de 2003',
    e02.band === '2000s'
      && e03.band === '2000s'
      && !e02.backboardLed
      && e03.backboardLed,
  );

  // 2012 -> 2013 (2000s -> now arena)
  check(
    'fronteira 2012/2013: LED moderno e brilho cheio no placar',
    e12.band === '2000s'
      && e13.band === 'now'
      && e12.courtsideBoard === 'led_coarse'
      && e13.courtsideBoard === 'led'
      && e12.scoreboard.screenEmissive < e13.scoreboard.screenEmissive
      && e12.scoreboard.trimEmissive < e13.scoreboard.trimEmissive
      && e13.scoreboard === eNow.scoreboard
      && e13.lights === eNow.lights
      && e13.floorVarnish === eNow.floorVarnish,
  );

  // Roupas por epoca e fronteira 2020/2021 (terno -> blusa de meio ziper)
  check(
    'roupas do banco e tecnicos por epoca (80s, 90s, 2000s..2020, 2021+/null)',
    e90.benchAttire.coachStyle === 'suit_80s'
      && e90.benchAttire.warmupTwoTone === true
      && e91.benchAttire.coachStyle === 'suit_90s'
      && e91.benchAttire.warmupTwoTone === false
      && e01.benchAttire.coachStyle === 'suit_dark'
      && e13.benchAttire.coachStyle === 'suit_dark'
      && e20.benchAttire.coachStyle === 'suit_dark'
      && e21.benchAttire.coachStyle === 'pullover'
      && eNow.benchAttire.coachStyle === 'pullover',
  );

  // Pure year-based court line helpers
  check(
    'regras de linhas por ano (semicirculo 1998+, tres curto 1995-1997)',
    !hasRestrictedArc(1990)
      && !hasRestrictedArc(1997)
      && hasRestrictedArc(1998)
      && hasRestrictedArc(null)
      && threePointRadius(1990) === 23.75
      && threePointRadius(1994) === 23.75
      && threePointRadius(1995) === 22
      && threePointRadius(1996) === 22
      && threePointRadius(1997) === 22
      && threePointRadius(1998) === 23.75
      && threePointRadius(null) === 23.75,
  );
}

console.log('Amostra de pixels de buildFloorTexture (1990, 1996, 1998, null)');
{
  const baseOpts = {
    wood: '#caa271',
    primary: '#1d428a',
    secondary: '#ffc72c',
    label: 'NBA',
    flipRows: true,
    pixelText: false,
  };

  const t1990 = buildFloorTexture({ ...baseOpts, year: 1990 });
  const t1996 = buildFloorTexture({ ...baseOpts, year: 1996 });
  const t1998 = buildFloorTexture({ ...baseOpts, year: 1998 });
  const tNull = buildFloorTexture({ ...baseOpts, year: null });
  const tOmit = buildFloorTexture({ ...baseOpts });

  const sampleRgb = (tex: ReturnType<typeof buildFloorTexture>, x: number, z: number): [number, number, number] => {
    const W = tex.image.width as number;
    const H = tex.image.height as number;
    const data = tex.image.data as Uint8Array;
    const col = Math.max(0, Math.min(W - 1, Math.round(((x + FLOOR_L / 2) / FLOOR_L) * W - 0.5)));
    const row = Math.max(0, Math.min(H - 1, Math.round(((-z + FLOOR_W / 2) / FLOOR_W) * H - 0.5)));
    const i = (row * W + col) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };

  // White paint lines sit above ~220 on all three channels; blue lane has r < 100, maple has b < 150.
  const isLine = (tex: ReturnType<typeof buildFloorTexture>, x: number, z: number) => {
    const [r, g, b] = sampleRgb(tex, x, z);
    return r > 215 && g > 215 && b > 210;
  };

  // Restricted area arc apex (4 ft from rim at x = 41.75 -> x = 37.75, z = 0)
  // and straight tab back to backboard (x = 42.375, z = 4.0).
  check('1990 sem semicirculo nem traco ate a tabela', !isLine(t1990, 37.75, 0) && !isLine(t1990, 42.375, 4));
  check('1996 sem semicirculo nem traco ate a tabela', !isLine(t1996, 37.75, 0) && !isLine(t1996, 42.375, 4));
  check('1998 com semicirculo e traco ate a tabela', isLine(t1998, 37.75, 0) && isLine(t1998, 42.375, 4));
  check('null com semicirculo e traco ate a tabela', isLine(tNull, 37.75, 0) && isLine(tNull, 42.375, 4));

  // Top of 3-point arc: 22 ft -> x = 19.75, z = 0; 23.75 ft -> x = 18.0, z = 0.
  check('1990 tem arco em 23,75 pes e nao em 22 pes', isLine(t1990, 18.0, 0) && !isLine(t1990, 19.75, 0));
  check('1996 tem arco em 22 pes e nao em 23,75 pes', isLine(t1996, 19.75, 0) && !isLine(t1996, 18.0, 0));
  check('1998 volta ao arco de 23,75 pes', isLine(t1998, 18.0, 0) && !isLine(t1998, 19.75, 0));
  check('null usa arco de 23,75 pes', isLine(tNull, 18.0, 0) && !isLine(tNull, 19.75, 0));

  // Corner 3 straight segments at z = 22:
  // near baseline (x = 44) exists in all years; x = 36 is straight in 23.75-ft years and curved inward in 1996.
  check(
    'linha reta do canto a 22 pes do eixo junto ao fundo em todos os anos',
    isLine(t1990, 44.0, 22.0) && isLine(t1996, 44.0, 22.0) && isLine(t1998, 44.0, 22.0) && isLine(tNull, 44.0, 22.0),
  );
  check(
    'em 1996 o arco dobra antes do canto (x=36, z=22 fora da linha); demais anos seguem retos',
    isLine(t1990, 36.0, 22.0) && !isLine(t1996, 36.0, 22.0) && isLine(t1998, 36.0, 22.0) && isLine(tNull, 36.0, 22.0),
  );

  // Byte-for-byte identity between year: null and year omitted.
  const a = tNull.image.data as Uint8Array;
  const b = tOmit.image.data as Uint8Array;
  let diffAt = -1;
  if (a.length !== b.length) diffAt = 0;
  else {
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) { diffAt = i; break; }
    }
  }
  check('year: null devolve bytes identicos a year omitido', diffAt === -1, diffAt >= 0 ? `diff@${diffAt}` : '');

  [t1990, t1996, t1998, tNull, tOmit].forEach((t) => t.dispose());
}

console.log('Selecao pura de reservas (benchFor)');
{
  const players: Record<string, { ovr: number; heightCm?: number; skinTone?: string }> = {};
  const roster: string[] = [];
  for (let i = 1; i <= 15; i++) {
    const id = `p${i}`;
    roster.push(id);
    players[id] = {
      ovr: 95 - i * 2,
      heightCm: 190 + (i % 6) * 4,
      skinTone: i % 2 === 0 ? '#8d5a3b' : undefined,
    };
  }
  // Duplicate an id in roster to ensure benchFor deduplicates cleanly.
  roster.push('p6', 'ghost_missing');

  const onCourt = ['p1', 'p2', 'p3', 'p4', 'p5'];
  const absences = { p7: { reason: 'injury', duration: 5 }, p9: { reason: 'suspension', duration: 2 } };
  // Custom rotation order puts p11 and p8 ahead of p6.
  const order = ['p1', 'p2', 'p3', 'p4', 'p5', 'p11', 'p8', 'p7', 'p6'];

  const res = benchFor(roster, onCourt, absences, order, players);
  const resIds = res.map((p) => p.id);

  check('devolve no maximo 7 reservas', res.length === MAX_BENCH_RESERVES && MAX_BENCH_RESERVES === 7);
  check('nunca repete quem esta em quadra', resIds.every((id) => !onCourt.includes(id)));
  check('nunca inclui machucado ou ausente', resIds.every((id) => !(id in absences)));
  check('sem duplicatas mesmo com elenco duplicado', new Set(resIds).size === resIds.length);
  check(
    'respeita ordem de rotacao e depois OVR',
    resIds[0] === 'p11' && resIds[1] === 'p8' && resIds[2] === 'p6' && resIds[3] === 'p10',
    `got=${resIds.join(',')}`,
  );
  check(
    'preserva altura/tom de pele e preenche padroes determinísticos',
    res[2].heightCm === players.p6.heightCm
      && res[2].skinTone === '#8d5a3b'
      && typeof res[0].skinTone === 'string'
      && res[0].skinTone.startsWith('#'),
  );

  // Short roster with fewer than 7 healthy reserves.
  const shortRes = benchFor(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'], onCourt, absences, undefined, players);
  check('elenco curto devolve apenas os saudaveis disponiveis', shortRes.length === 1 && shortRes[0].id === 'p6');

  // Coach skin tone determinism.
  const c1 = coachPersonFor('coach_spoelstra', 0);
  const c2 = coachPersonFor('coach_spoelstra', 3);
  check('tom de pele do tecnico e deterministico pelo id/nome', c1.skinTone === c2.skinTone && c1.heightCm === c2.heightCm);
}

console.log(failures ? `\n${failures} falha(s).` : '\nSem falhas.');
