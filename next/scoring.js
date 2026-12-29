// Scoring and game rules. No screen or network code here.
export const RULES = 'v0.8', APP = 'tabletop-scorekeeper-1', ROUNDS = 10, CAP = 100;
const hasMult = d => new Set(d).size < d.length;
const sum = d => d.reduce((a, b) => a + b, 0);
const zeroed = g => new Set(g.rolloffs.filter(r => r.zeroedTurn != null).map(r => r.zeroedTurn));
// A 'bushed' turn always counts 0 (older saves stored it as −911).
const effScore = (g, i, z) => (z || zeroed(g)).has(i) || g.turns[i].result === 'bushed' ? 0 : g.turns[i].score;
const totals = g => { const z = zeroed(g), t = g.players.map(() => 0); g.turns.forEach((tn, i) => { t[tn.p] += effScore(g, i, z); }); return t; };
const bests = g => { const z = zeroed(g), b = g.players.map(() => null); g.turns.forEach((tn, i) => { const s = effScore(g, i, z); if (b[tn.p] === null || s < b[tn.p]) b[tn.p] = s; }); return b; };
function standings(g) {
  const t = totals(g), b = bests(g);
  const bw = g.endReason === 'bushed' ? g.winner : -1; // the 'bushed' player wins outright
  return g.players.map((p, i) => ({i, name: p, total: t[i], best: b[i] ?? Infinity})).sort((a, c) => (c.i === bw) - (a.i === bw) || a.total - c.total || a.best - c.best);
}
// Which online player each person in the game is, in the order of g.players, or null. g.ids follows the seats around the
// table (g.clockwise), which is fixed before the opening roll decides who starts. The online game has its own copy of this.
function playerIds(g) {
  const n = g.players.length, ids = Array.isArray(g.ids) ? g.ids : [], rounds = (g.opening && g.opening.rounds) || [];
  let w = 0;
  if (Array.isArray(g.clockwise) && g.status !== 'opening' && rounds.length) { const r = rounds[rounds.length - 1].rolls; w = r.reduce((a, x) => x.t > a.t ? x : a).p; }
  return g.players.map((_, i) => ids[(i + w) % n] || null);
}
// The same people, listed the way g.ids is.
const seatNames = g => Array.isArray(g.clockwise) ? g.clockwise : g.players;
function entryScore(e) {
  if (!e.result) return null;
  if (e.result === 'bushed') return {score: 0, why: 'Instant win · the turn scores nothing'};
  if (e.result === 'pentagon') return {score: 0, why: 'All six anchors on the first roll'};
  if (e.result === 'twin') return {score: -24, why: 'Flat −24'};
  if (e.result === 'fill') return e.dice.length === 4 ? {score: sum(e.dice), why: 'Total of the 4 extras'} : null;
  if (e.result === 'f93') {
    if (!e.num) return null;
    if (e.num < 5 || e.gamble === false) return {score: 0, why: e.num < 5 ? `Five ${e.num}s` : 'Took the safe 0'};
    if (e.gamble !== true) return null;
    const need = e.phase === 'mid' ? 4 : null;
    if (need ? e.dice.length !== 4 : e.dice.length < 4) return null;
    return hasMult(e.dice) ? {score: -sum(e.dice), why: 'Multiples: minus the total'} : {score: sum(e.dice), why: 'All different: plus the total'};
  }
  return null;
}
function finish(g, reason) {
  g.endReason = reason;
  const st = standings(g), lead = st.filter(x => x.total === st[0].total && x.best === st[0].best);
  if (lead.length > 1) { g.status = 'tiebreak'; g.tied = lead.map(x => x.i); return; }
  g.status = 'over'; g.winner = st[0].i; g.finishedAt = new Date().toISOString();
}
function nextRound(g) { if (g.round >= ROUNDS) return finish(g, 'rounds'); g.round++; g.turnIdx = 0; }
// Exact-0 turns in a row (across rounds), counted since the last roll-off.
function zeroStreak(g) {
  let from = g.streakFrom;
  if (from == null) { const last = g.rolloffs.slice(-1)[0]; from = last ? g.turns.findIndex(t => t.round > last.round) : 0; if (from < 0) from = g.turns.length; }
  let n = 0; for (let i = g.turns.length - 1; i >= from && g.turns[i].score === 0; i--) n++;
  return n;
}
export { playerIds, seatNames, hasMult, sum, zeroed, effScore, totals, bests, standings, entryScore, finish, nextRound, zeroStreak };
