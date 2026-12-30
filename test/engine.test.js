import test from 'node:test';
import assert from 'node:assert/strict';
import { play, canTake, buildVals, newGame, nextDeal, mustTake, split, tgt } from '../public/engine.js';

const L = (...c) => c.map(x => ({ cards: [x] }));
const G = (h0, h1, table, turn = 0) => ({ phase: 'play', turn, build: true, hands: [h0, h1], table, taken: [[], []], sweeps: [0, 0], last: null, deck: [], scores: [0, 0], target: 21, rev: 0 });

test('ás tekur 14 og ás', () => {
  assert(canTake(G([], [], L('S7', 'H7')), 'S1', [0, 1]));
  assert(canTake(G([], [], L('S13', 'H1')), 'S1', [0, 1]));
  assert(canTake(G([], [], L('S7', 'H7', 'T1')), 'S1', [0, 1, 2]));
  assert(canTake(G([], [], L('H1')), 'S1', [0]));
  assert(canTake(G([], [], L('S9', 'H1')), 'S10', [0, 1]));
  assert(!canTake(G([], [], L('S7', 'H6')), 'S1', [0, 1]));
});
test('byggja 7 + 7 í ás, og tvo ása saman', () => {
  let g = play(G(['S7', 'S1'], ['S2', 'S3'], L('H7')), 0, 'S7', 'build', [0], 14);
  assert.equal(g.table[0].v, 14); assert(!g.table[0].m);
  g = play(G(['T1', 'S1'], ['S2', 'S3'], L('H1')), 0, 'T1', 'build', [0], 14);
  assert(g.table[0].m);
});
test('ekki byggja með spilinu sem tekur eigin bunka', () => {
  const t = [{ cards: ['S5', 'H3'], v: 8, o: 0 }, ...L('H2')];
  assert.deepEqual(buildVals(G(['S8', 'S10'], [], t), 0, 'S8', [1]), []);
  assert.deepEqual(buildVals(G(['S8', 'H8', 'S10'], [], t), 0, 'S8', [1]), [10]);
  assert.deepEqual(buildVals(G(['S8', 'S10'], [], [{ ...t[0], o: 1 }, t[1]]), 0, 'S8', [1]), [10]);
});
test('hækka stakan bunka mótspilara, ekki tvennu', () => {
  const b = { cards: ['S5', 'H3'], v: 8, o: 1 };
  assert.deepEqual(buildVals(G(['S2', 'S10'], [], [b]), 0, 'S2', [0]), [10]);
  assert.deepEqual(buildVals(G(['S2', 'S10'], [], [{ ...b, m: true }]), 0, 'S2', [0]), []);
});
test('bunkar með sama gildi sameinast', () => {
  const t = [{ cards: ['S8', 'H3'], v: 11, o: 1 }, ...L('H9')];
  const g = play(G(['S2', 'S11'], ['H11', 'S4'], t), 0, 'S2', 'build', [1], 11);
  assert.equal(g.table.length, 1); assert(g.table[0].m); assert.equal(g.table[0].o, 0); assert.equal(g.table[0].cards.length, 4);
});
test('eigin bunki fylgir með þegar síðasta spilið er notað', () => {
  const t = [{ cards: ['S8', 'H3'], v: 11, o: 0 }, ...L('T11')];
  let g = play(G(['S11', 'S2'], ['H4'], t), 0, 'S11', 'take', [1]);
  assert.equal(g.table.length, 0); assert.equal(g.sweeps[0], 1);
  g = play(G(['S11', 'H11'], ['H4'], t), 0, 'S11', 'take', [1]);
  assert.equal(g.table.length, 1);
});
test('bunki raðast í hópa', () => {
  assert.deepEqual(split(['S7', 'H5', 'L9', 'T7'], 14), [['S7', 'T7'], ['L9', 'H5']]);
  assert.deepEqual(split(['S1', 'H7', 'L7'], 14), [['S1'], ['H7', 'L7']]);
  assert.deepEqual(split(['S1', 'H13'], 14), [['H13', 'S1']]);
  assert.deepEqual(split(['S8', 'H5', 'T3'], 8), [['S8'], ['H5', 'T3']]);
});
test('slembileikir klárast með réttum stigum', () => {
  for (let n = 0; n < 200; n++) {
    let g = newGame(['a', 'b'], { target: 21, build: true });
    for (let k = 0; g.phase !== 'done'; k++) {
      assert(k < 2000);
      if (g.phase === 'sum') {
        const s = g.sum.tot[0] + g.sum.tot[1] - g.sweeps[0] - g.sweeps[1];
        assert.equal(new Set(g.taken.flat()).size, 52);
        assert.equal(s, g.taken[0].length === 26 ? 13 : 14);
        g = nextDeal(g); continue;
      }
      const p = g.turn, ms = [];
      for (const c of g.hands[p]) {
        for (let m = 1; m < 1 << Math.min(g.table.length, 6); m++) {
          const ix = [0, 1, 2, 3, 4, 5].filter(i => m >> i & 1);
          if (canTake(g, c, ix)) ms.push([c, 'take', ix]);
          for (const v of buildVals(g, p, c, ix)) ms.push([c, 'build', ix, v]);
        }
        g.table.forEach((t, i) => { if (canTake(g, c, [i])) ms.push([c, 'take', [i]]); });
        if (!mustTake(g, p)) ms.push([c, 'lay', []]);
      }
      assert(ms.length, 'spilari er fastur');
      g = play(g, p, ...ms[Math.floor(Math.random() * ms.length)]);
      assert(g);
      const vs = g.table.filter(t => t.v).map(t => t.v);
      assert.equal(new Set(vs).size, vs.length);
      if (g.phase === 'play') for (const t of g.table) if (t.v) assert(g.hands[t.o].some(c => tgt(c) === t.v), 'fastur bunki');
      for (const t of g.table) if (t.v) { const s = split(t.cards, t.v); assert.equal(s.flat().length, t.cards.length); assert.equal(s.length > 1, !!t.m); }
    }
  }
});
test('tölvan spilar alltaf löglega og sér ekki falin spil', async () => {
  const { choose, moves } = await import('../public/bot.js');
  for (let n = 0; n < 12; n++) {
    let g = newGame(['a', 'b'], { target: 21, build: n % 2 === 0 });
    while (g.phase !== 'done') {
      if (g.phase === 'sum') { g = nextDeal(g); continue; }
      const hid = JSON.parse(JSON.stringify(g)); hid.hands[1 - g.turn].fill(null); hid.deck.fill(null);
      const m = choose(hid, g.turn, n % 3, 5);
      g = play(g, g.turn, ...m); assert(g);
    }
  }
});
