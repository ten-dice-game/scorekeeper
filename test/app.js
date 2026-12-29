// The Scorekeeper's screens. Scoring is in scoring.js, saving is in store.js, spreadsheet and backup files are in files.js.
const VERSION = document.documentElement.dataset.version;
const [{RULES, APP, ROUNDS, CAP, sum, zeroed, effScore, totals, bests, standings, entryScore, finish, nextRound, zeroStreak, playerIds, seatNames}, {openStore}, {toCsv, readFile}] =
  await Promise.all(['scoring', 'store', 'files'].map(f => import(`./${f}.js?v=${VERSION}`)));
// The test link keeps its own games, so nothing tried there can touch the real log.
const SIDE = (/\/(test|next)\/[^/]*$/.exec(location.pathname) || [])[1] || 'live'; // next: the preview of new features, which shares the test games
const ENV = SIDE === 'live' ? 'live' : 'test';
document.getElementById('testing').hidden = ENV !== 'test';
// Two themes, the same as the game's two versions: Original (the group's names, navy and red) and Generic (plain names, green felt).
// Each phone or TV picks its own; the page's first script applies the saved choice before anything is drawn.
const root = document.documentElement, THEMES = {original: '#14213d', generic: '#1f4d3a'};
// Plain names on this public page. A group's own names come from its private data and show in the Original theme.
const RES = {
  pentagon: {name: 'Full Set', hint: '0 · first roll'},
  f93: {name: 'Five Stack', hint: '0, or gamble in 5s/6s'},
  twin: {name: 'Ladder', hint: '−24'},
  fill: {name: 'Leftovers', hint: 'Sum of the 4 extras'},
  bushed: {name: 'Jackpot', hint: 'Instant win, scores nothing'}
};
const PLAIN = Object.fromEntries(Object.keys(RES).map(k => [k, RES[k].name])), OWN = {...PLAIN};
const setNames = () => { for (const k in RES) RES[k].name = (root.dataset.theme === 'generic' ? PLAIN : OWN)[k]; };
// PENTAGON on the buttons, Pentagon in the small print.
const small = k => esc(RES[k].name === RES[k].name.toUpperCase() ? RES[k].name.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()) : RES[k].name);
const app = document.getElementById('app'), meta = document.getElementById('meta');
let S = {game: null, watch: '', hist: [], names: ['Player 1', 'Player 2', 'Player 3', 'Player 4'], ids: [], e: {}};
let shown = '', dbState = 'connecting', online = false, logGames = [], logLoaded = false, store = null, key = '';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmt = n => n < 0 ? '−' + Math.abs(n) : String(n);
const PIPS = {1: [[20, 20]], 2: [[12, 12], [28, 28]], 3: [[12, 12], [20, 20], [28, 28]], 4: [[12, 12], [28, 12], [12, 28], [28, 28]], 5: [[12, 12], [28, 12], [20, 20], [12, 28], [28, 28]], 6: [[12, 11], [28, 11], [12, 20], [28, 20], [12, 29], [28, 29]]};
const die = (n, hot) => `<svg class="die${hot ? ' hot' : ''}" viewBox="0 0 40 40" aria-label="${n}"><rect x="2" y="2" width="36" height="36" rx="8"/>${PIPS[n].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.6"/>`).join('')}</svg>`;
/* ---------- game flow ---------- */
function newGame(names, ids = []) {
  S.game = {id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), rulesVersion: RULES, app: APP, mode: 'tabletop',
    startedAt: new Date().toISOString(), clockwise: names.slice(), players: names.slice(), round: 1, turnIdx: 0, turns: [], rolloffs: [], status: 'opening',
    opening: {rounds: [], live: names.map((_, i) => i), dice: 1, first: null}, endReason: null, winner: null, finishedAt: null};
  if (ids.some(Boolean)) S.game.ids = names.map((_, i) => ids[i] || null);
  S.hist = []; S.e = {}; save();
}
const snap = () => { S.hist.push(JSON.stringify(S.game)); if (S.hist.length > 60) S.hist.shift(); };
function record() {
  const g = S.game, e = S.e, r = entryScore(e); if (!r) return;
  snap();
  const phase = e.result === 'pentagon' || e.result === 'bushed' ? 'first' : e.result === 'fill' ? 'mid' : (e.phase || 'first');
  const rolls = Number.parseInt(e.rolls, 10);
  g.turns.push({round: g.round, p: g.turnIdx, result: e.result, phase, num: e.num ?? null, gamble: e.result === 'f93' && e.num >= 5 ? !!e.gamble : null,
    dice: e.dice && e.dice.length ? e.dice.slice() : null, rolls: phase === 'mid' && rolls >= 0 ? rolls : null, score: e.result === 'bushed' ? 0 : r.score, at: new Date().toISOString()});
  S.e = {};
  if (e.result === 'bushed') { g.status = 'over'; g.endReason = 'bushed'; g.winner = g.turnIdx; g.finishedAt = new Date().toISOString(); }
  else if (totals(g)[g.turnIdx] >= CAP) finish(g, 'cap');
  else {
    g.turnIdx++;
    const end = g.turnIdx >= g.players.length;
    if (zeroStreak(g) >= g.players.length) { g.status = 'rolloff'; g.pendingRoundEnd = end; } else if (end) nextRound(g);
  }
  save();
}
function rolloffWin(w) {
  const g = S.game; snap();
  const z = zeroed(g); let pick = null;
  g.turns.forEach((t, i) => { if (t.p === w && t.round < g.round && !z.has(i) && t.score > 0 && (pick === null || t.score > g.turns[pick].score)) pick = i; });
  g.rolloffs.push({round: g.round, winner: w, zeroedTurn: pick, removed: pick === null ? 0 : g.turns[pick].score});
  g.status = 'playing'; g.streakFrom = g.turns.length;
  const end = g.pendingRoundEnd === undefined ? true : g.pendingRoundEnd; g.pendingRoundEnd = false;
  if (end) nextRound(g); save();
}
function recordOpening() {
  const g = S.game, o = g.opening, k = o.dice, rolls = [];
  for (const p of o.live) {
    const el = document.getElementById('op-' + p), n = el ? Number.parseInt(el.value, 10) : NaN;
    if (!(n >= k && n <= 6 * k)) { S.openErr = `Enter a total from ${k} to ${6 * k} for ${g.clockwise[p]}.`; return render(); }
    rolls.push({p, name: g.clockwise[p], t: n});
  }
  snap(); S.openErr = '';
  o.rounds.push({dice: k, rolls});
  const m = Math.max(...rolls.map(r => r.t)), top = rolls.filter(r => r.t === m).map(r => r.p);
  if (top.length > 1) { o.live = top; o.dice = k + 1; return save(); }
  const w = top[0], cw = g.clockwise;
  g.players = cw.slice(w).concat(cw.slice(0, w)); o.first = cw[w]; o.live = []; g.status = 'playing'; g.round = 1; g.turnIdx = 0;
  save();
}
function tieWin(w) { const g = S.game; snap(); g.status = 'over'; g.winner = w; g.tiebreakRolloff = true; g.finishedAt = new Date().toISOString(); save(); }

/* ---------- saving ---------- */
// The copy on this phone. Whatever has not reached the database yet waits in here too.
const KEEP = `tendice-sk-${ENV}`;
function keep() { try { localStorage.setItem(KEEP, JSON.stringify({game: S.game, hist: S.hist, names: S.names, ids: S.ids, labels: S.labels, watch: S.watch, pending: store ? store.pending : saved.pending, base: store ? store.base : saved.base})); } catch (err) {} }
function queue(g) {
  const copy = {...JSON.parse(JSON.stringify(g)), updatedAt: new Date().toISOString()};
  noteGame(copy); store.save(copy);
}
function noteGame(g) {
  const i = logGames.findIndex(x => x.id === g.id);
  if (i < 0) logGames.unshift(g); else logGames[i] = g;
}
function save() { if (S.game) queue(S.game); else keep(); render(); }
// Show a newer copy of this game that came from another phone.
function adopt(g, note) {
  const before = S.game;
  S.game = JSON.parse(JSON.stringify(g)); S.hist = [];
  if (before.turns.length !== g.turns.length || before.status !== g.status || before.turnIdx !== g.turnIdx) S.e = {};
  S.note = note || '';
}
const typing = () => { const f = document.activeElement; return f && f.tagName === 'INPUT' && app.contains(f); };
const relabel = n => { for (const k in RES) if (typeof n[k] === 'string' && n[k]) OWN[k] = n[k].slice(0, 30); setNames(); };
const callbacks = {
  keep,
  names(n) { if (n) { S.labels = n; keep(); relabel(n); } refresh(); },
  games(list) {
    let changed = false;
    if (S.game && !store.pending[S.game.id]) {
      const r = list.find(x => x.id === S.game.id);
      if (r && r.v > (store.base[r.id] || 0)) { store.base[r.id] = r.v; adopt(r.game); changed = true; }
    }
    for (const x of list) store.seen[x.id] = x.v;
    const mine = Object.values(store.pending).map(p => p.game);
    logGames = mine.concat(list.map(x => x.game).filter(g => !mine.some(m => m.id === g.id))).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
    logLoaded = true; if (dbState === 'connecting') dbState = 'ready';
    if (!hadNames && !S.game && !typing()) { const last = logGames.find(g => Array.isArray(g.clockwise) && g.clockwise.length >= 3); if (last) { S.names = last.clockwise.slice(); S.ids = (last.ids || []).slice(); } hadNames = !!last; }
    if (changed) { keep(); render(); } else refresh();
    copyLinked();
  },
  state(s) { dbState = s; if (s === 'locked') render(); else renderMeta(); if (s === 'saved') copyLinked(); },
  online(on) { online = on; renderMeta(); },
  conflict(id, g) { noteGame(g); if (S.game && S.game.id === id) adopt(g, 'Another phone recorded this first, so this is now their version. Check the last turn.'); render(); }
};
// Don't redraw under someone's fingers while they type.
const refresh = () => typing() ? renderMeta() : render();

/* ---------- rendering ---------- */
function renderMeta() {
  const g = view(), waiting = store && Object.keys(store.pending).length;
  const msg = !key ? '' : dbState === 'locked' ? 'this link no longer works' : waiting ? (online ? 'saving…' : 'no signal, saved on this phone') : !online ? 'connecting…' : dbState === 'error' ? 'not saved yet, trying again' : S.game ? 'saved' : 'connected';
  meta.textContent = [g && g.status !== 'over' ? `Round ${g.round} of ${ROUNDS}` : '', `Rules ${RULES}`, msg].filter(Boolean).join(' · ');
}
const view = () => S.watch ? logGames.find(g => g.id === S.watch) || null : S.game;
function render() {
  document.body.classList.toggle('watching', !!S.watch); renderMeta();
  const html = !key ? linkView() : dbState === 'locked' ? linkView('That link or code isn’t one this Scorekeeper knows. Ask for a new one.') : (S.watch ? watchView() : S.game ? gameView(S.game, panelView()) : setupView()) + (S.watch ? '' : logView());
  // Leave the page alone when nothing changed, so a save arriving mid-tap can't swallow the tap.
  if (html === shown) return;
  const left = app.querySelector('.sheet .scroll')?.scrollLeft || 0;
  app.innerHTML = shown = html;
  // Redrawing resets sideways scrolling, so put it back and make sure the current player's column shows.
  const box = app.querySelector('.sheet .scroll'), now = box && box.querySelector('th.now');
  if (box) box.scrollLeft = left;
  if (now) { const b = box.getBoundingClientRect(), n = now.getBoundingClientRect(); if (n.right > b.right) box.scrollLeft += n.right - b.right; else if (n.left < b.left) box.scrollLeft -= b.left - n.left; }
}
const linkView = (err = S.linkErr) => `<section class="setup"><h2>Open your group’s score pad</h2><p class="sub">Paste the private link you were sent, or type the 6-letter code from a phone that’s already in.</p>
  <div class="step"><label for="join">Link or code</label><input id="join" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
  ${err ? `<p class="note bad">${esc(err)}</p>` : ''}<div class="step"><button class="primary" data-act="join">Open</button></div></section>`;

// Unfinished games from the last 24 hours, on any phone.
const resumable = () => logGames.filter(g => !['over', 'abandoned'].includes(g.status) && g.app === APP && Date.now() - new Date(g.startedAt) < 864e5).slice(0, 3);
function watchView() {
  const g = view(), bar = '<div class="tools slim"><button data-act="unwatch">Stop watching</button></div>';
  if (!g) return `<section class="setup"><p class="empty">${logLoaded ? 'That game isn’t in the log.' : 'Loading the game…'}</p>${bar}</section>`;
  const t = g.turns[g.turns.length - 1];
  const last = t ? `<p class="last">Last turn: ${esc(g.players[t.p])}, ${small(t.result)}${t.gamble ? ' and the gamble' : ''}, <b>${fmt(effScore(g, g.turns.length - 1))}</b></p>` : '';
  const head = {opening: ['Who goes first?', 'Rolling to see who starts'], rolloff: ['All-zero roll-off', 'Everyone rolls one die'], tiebreak: ['Tie for the win', 'The tied players roll one die each'], abandoned: ['Game ended early', 'Nobody wins. The turns still count in the stats.']}[g.status];
  const next = resumable().find(x => x.id !== g.id && x.startedAt > g.startedAt);
  const more = next && ['over', 'abandoned'].includes(g.status) ? `<div class="step"><button class="primary" data-act="watch" data-v="${esc(next.id)}">Watch the new game</button></div>` : '';
  return gameView(g, (g.status === 'over' ? overHead(g) : head ? `<h2>${head[0]}</h2><p class="sub">${head[1]}</p>` : `<h2>${esc(g.players[g.turnIdx])}’s turn</h2><p class="sub">Round ${g.round} of ${ROUNDS}</p>`) + last + more + bar);
}
function setupView() {
  const ok = S.names.filter(n => n.trim()).length >= 3;
  return `<section class="setup">${resumable().map(r => `<div class="panel" style="margin-bottom:20px"><h2>Game in progress</h2><p class="sub">Round ${r.round} · ${(r.players || []).map(esc).join(', ')}</p><div class="tools"><button class="primary" data-act="resume" data-v="${esc(r.id)}">Join and keep score</button><button data-act="watch" data-v="${esc(r.id)}">Just watch</button></div></div>`).join('')}<h2>Who's playing?</h2><p class="sub">3 or more players, listed clockwise around the table. You’ll roll for who goes first next.</p>
  ${S.names.map((n, i) => `<div class="seat"><i>${i + 1}</i><input id="seat-${i}" data-seat="${i}" value="${esc(n)}" maxlength="24" aria-label="Player ${i + 1} name"><span class="row" style="flex-wrap:nowrap;gap:4px"><button data-act="mv" data-v="${i}:-1" ${i ? '' : 'disabled'} aria-label="Move player ${i + 1} up">Up</button><button data-act="rm" data-v="${i}" ${S.names.length <= 3 ? 'disabled' : ''} aria-label="Remove player ${i + 1}">Remove</button></span>${seatLink(i)}</div>`).join('')}${roster && roster.length ? '<p class="note">Pick someone’s online player and this game counts in their stats in the online game too.</p>' : ''}
  <div class="tools"><button data-act="add">Add player</button></div>
  <div class="step"><button class="primary" data-act="start" ${ok ? '' : 'disabled'}>Start: roll for who goes first</button></div>
  ${ok ? '' : '<p class="note">Fill in at least 3 names.</p>'}</section>`;
}

function openingPanel(g) {
  const o = g.opening, k = o.dice, names = o.live.map(p => esc(g.clockwise[p]));
  let h = `<h2>Who goes first?</h2><p class="sub">${k === 1 ? 'Everyone rolls one die.' : `Tie! ${names.join(' and ')} roll ${k} dice each.`} Enter each ${k === 1 ? 'roll' : 'total'}. Highest goes first, then play goes clockwise: ${g.clockwise.map(esc).join(', ')}.</p>`;
  h += o.live.map(p => `<div class="op"><label for="op-${p}">${esc(g.clockwise[p])}</label><input id="op-${p}" inputmode="numeric" maxlength="2" placeholder="${k}–${6 * k}"></div>`).join('');
  if (S.openErr) h += `<p class="note" style="color:var(--pop)">${esc(S.openErr)}</p>`;
  h += `<div class="step"><button class="primary" data-act="openrec">Record ${k === 1 ? 'rolls' : 'tie-break'}</button></div>`;
  if (o.rounds.length) h += `<p class="note">${o.rounds.map(r => `${r.dice} ${r.dice === 1 ? 'die' : 'dice'}: ${r.rolls.map(x => `${esc(x.name)} ${x.t}`).join(', ')}`).join(' · ')}</p>`;
  return h + tools();
}
const overHead = g => {
  const st = standings(g), why = {bushed: `${esc(g.players[g.winner])} rolled ${esc(RES.bushed.name)}`, cap: 'A player reached 100 points', rounds: 'All 10 rounds played'}[g.endReason] || '';
  return `<h2>Game over</h2><p class="sub">${why}${g.tiebreakRolloff ? ' · tie settled by roll-off' : ''}</p><div class="winner">${esc(g.players[g.winner])} wins</div>
    <ol class="stand">${st.map((x, k) => `<li><span>${k + 1}. ${esc(x.name)}</span><span>${fmt(x.total)}${g.endReason === 'bushed' && x.i === g.winner ? ` · ${small('bushed')}` : ''}</span></li>`).join('')}</ol>`;
};
function panelView() {
  const note = S.note ? `<p class="note bad">${esc(S.note)}</p>` : '';
  return note + turnPanel();
}
// A newer game someone else has started, offered on the end screen.
const newer = g => { const n = resumable().find(x => x.id !== g.id && x.startedAt > g.startedAt); return n ? `<div class="step"><button class="primary" data-act="resume" data-v="${esc(n.id)}">Join the new game</button></div>` : ''; };
function turnPanel() {
  const g = S.game;
  if (g.status === 'abandoned') return `<h2>Game ended early</h2><p class="sub">Nobody wins this one. Its ${g.turns.length} turn${g.turns.length === 1 ? '' : 's'} still count in the stats.</p>${newer(g)}
    <div class="tools"><button data-act="reopen">Reopen this game</button><button data-act="new">Back to start</button></div>`;
  if (g.status === 'opening') return openingPanel(g);
  if (g.status === 'over') {
    return overHead(g) + newer(g) + `    <div class="tools"><button class="primary" data-act="again">Rematch, same players</button></div><p class="note">Same clockwise seating, new roll for who goes first.</p><div class="tools"><button data-act="new">New players</button>${S.hist.length ? '<button data-act="undo">Undo last entry</button>' : ''}</div>`;
  }
  if (g.status === 'rolloff') {
    return `<h2>All-zero roll-off</h2><p class="sub">Every player has scored exactly 0 in a row${g.pendingRoundEnd ? '' : ', across rounds'}. Each player rolls one die; re-roll ties. Who rolled highest?</p>
    <div class="results">${g.players.map((p, i) => `<button class="res" data-act="roll" data-v="${i}"><b>${esc(p)}</b><span>${g.round === 1 ? 'Round 1: bragging rights only' : 'Highest earlier score becomes 0'}</span></button>`).join('')}</div>${tools()}`;
  }
  if (g.status === 'tiebreak') {
    return `<h2>Tie for the win</h2><p class="sub">Same total and same best single turn. The tied players roll one die each; re-roll ties. Who rolled highest?</p>
    <div class="results">${g.tied.map(i => `<button class="res" data-act="tie" data-v="${i}"><b>${esc(g.players[i])}</b><span>Wins the game</span></button>`).join('')}</div>${tools()}`;
  }
  const e = S.e, r = entryScore(e);
  let h = `<h2>${esc(g.players[g.turnIdx])}'s turn</h2><p class="sub">Round ${g.round} of ${ROUNDS} · how did the turn end?</p><div class="results">`;
  h += ['pentagon', 'f93', 'twin', 'fill'].map(k => `<button class="res${e.result === k ? ' on' : ''}" data-act="res" data-v="${k}" aria-pressed="${e.result === k}"><b>${esc(RES[k].name)}</b><span>${RES[k].hint}</span></button>`).join('');
  h += `<button class="res wide${e.result === 'bushed' ? ' on' : ''}" data-act="res" data-v="bushed" aria-pressed="${e.result === 'bushed'}"><b>${esc(RES.bushed.name)}</b><span>Instant win, scores nothing · first roll only</span></button></div>`;
  if (e.result === 'f93' || e.result === 'twin') h += `<div class="step"><span class="lab">When did it happen?</span><div class="row seg"><button class="${e.phase !== 'mid' ? 'on' : ''}" data-act="phase" data-v="first">First roll</button><button class="${e.phase === 'mid' ? 'on' : ''}" data-act="phase" data-v="mid">Rolling phase</button></div></div>`;
  if (e.result === 'f93') {
    h += `<div class="step"><span class="lab">Five of which number?</span><div class="pad">${[1, 2, 3, 4, 5, 6].map(n => `<button data-act="num" data-v="${n}" aria-pressed="${e.num === n}" aria-label="${n}s">${die(n, e.num === n)}</button>`).join('')}</div></div>`;
    if (e.num >= 5) h += `<div class="step"><span class="lab">Take the gamble?</span><div class="row seg"><button class="${e.gamble === false ? 'on' : ''}" data-act="gam" data-v="0">Keep the 0</button><button class="${e.gamble === true ? 'on' : ''}" data-act="gam" data-v="1">Gamble the extras</button></div></div>`;
    if (e.num >= 5 && e.gamble) h += diceStep(`What did the extras roll? ${e.phase === 'mid' ? '4 dice' : '4 or more dice'}`);
  }
  if (e.result === 'fill') h += diceStep('What are your 4 extras?');
  if (e.result === 'fill' || ((e.result === 'f93' || e.result === 'twin') && e.phase === 'mid')) h += `<div class="step"><label for="rolls">Single-die rolls this turn <span class="sub">(optional, for the stats)</span></label><input id="rolls" data-rolls inputmode="numeric" value="${esc(e.rolls || '')}" placeholder="e.g. 5"></div>`;
  h += `<div class="preview"><span class="fig-num${r ? r.score > 0 ? ' against' : ' good' : ''}">${r ? fmt(r.score) : '–'}</span><span class="why">${r ? esc(r.why) : 'Pick how the turn ended'}</span></div>`;
  h += `<button class="primary" data-act="rec" ${r ? '' : 'disabled'}>Record ${esc(g.players[g.turnIdx])}'s turn</button>` + tools();
  return h;
}
const diceStep = label => `<div class="step"><span class="lab">${label}</span><div class="pad">${[1, 2, 3, 4, 5, 6].map(n => `<button data-act="d" data-v="${n}" aria-label="Add a ${n}">${die(n)}</button>`).join('')}</div>
  <div class="tray">${S.e.dice.map(n => die(n)).join('') || '<span class="note">Tap the dice above</span>'}${S.e.dice.length ? '<button data-act="dback">Remove last</button>' : ''}</div></div>`;
const tools = () => `<div class="tools">${S.hist.length ? '<button data-act="undo">Undo last entry</button>' : ''}<button data-act="quit">Leave game</button></div>`;

function sheetView(g) {
  const z = zeroed(g), t = totals(g), b = bests(g), live = g.status === 'playing';
  const cell = (p, r) => {
    const i = g.turns.findIndex(x => x.p === p && x.round === r);
    if (i < 0) return `<td class="${live && r === g.round && p === g.turnIdx ? 'cur' : ''}"></td>`;
    const tn = g.turns[i];
    return `<td>${z.has(i) ? `<s>${fmt(tn.score)}</s>` : ''}<span class="s">${fmt(effScore(g, i, z))}</span><small>${small(tn.result)}${tn.gamble ? ' · gamble' : ''}${z.has(i) ? ' · roll-off' : ''}</small></td>`;
  };
  return `<h2>Score sheet</h2><div class="scroll"><table><thead><tr><th>Round</th>${g.players.map((p, i) => `<th class="${live && i === g.turnIdx ? 'now' : ''}">${esc(p)}</th>`).join('')}</tr></thead>
  <tbody>${Array.from({length: ROUNDS}, (_, k) => `<tr><td>${k + 1}</td>${g.players.map((_, p) => cell(p, k + 1)).join('')}</tr>`).join('')}</tbody>
  <tfoot><tr><td>Total</td>${t.map(v => `<td><span class="s">${fmt(v)}</span></td>`).join('')}</tr><tr class="best"><td>Best turn</td>${b.map(v => `<td>${v === null ? '' : fmt(v)}</td>`).join('')}</tr></tfoot></table></div>
  <p class="note">${g.opening && g.opening.first ? `Opening roll: ${g.opening.rounds.map(r => r.rolls.map(x => `${esc(x.name)} ${x.t}`).join(', ')).join(' → tie → ')}. ${esc(g.opening.first)} went first. ` : ''}Ties go to the best single turn, then a one-die roll-off. The game ends early at ${CAP} points.</p>`;
}
const gameView = (g, panel) => `<div class="game"><section class="panel" aria-live="polite">${panel}</section><section class="sheet">${sheetView(g)}</section></div>`;

function logView() {
  let h = shareView() + '<section class="log"><h2>Game log</h2>';
  if (!logLoaded) return h + `<p class="empty">Loading logged games…</p></section>`;
  const turns = logGames.flatMap(g => Array.isArray(g.turns) ? g.turns : []);
  const files = !S.admin ? '' : `<h3 class="files">Admin</h3><div class="tools slim">${turns.length ? '<button data-act="csv">Download for a spreadsheet</button><button data-act="backup">Download a backup</button>' : ''}<button data-act="restore">Load games from a file</button>${roster && unlinked().length ? '<button data-act="linkpast">Link past games to online players</button>' : ''}</div>${S.fileMsg ? `<p class="note" role="status">${esc(S.fileMsg)}</p>` : ''}`;
  if (!turns.length) return h + '<p class="empty">No turns logged yet. Every turn you record is saved here with the rules version, so you can compare real odds against the simulation.</p>' + files + adminLink() + '</section>';
  const done = logGames.filter(g => g.status === 'over').length, n = turns.length;
  const cnt = k => turns.filter(t => t.result === k).length;
  const rows = ['pentagon', 'f93', 'twin', 'fill', 'bushed'].map(k => [esc(RES[k].name), cnt(k)]);
  const gam = turns.filter(t => t.gamble === true), avg = (sum(turns.map(t => Number(t.score) || 0)) / n).toFixed(1);
  h += `<p class="sub">${logGames.length} game${logGames.length === 1 ? '' : 's'} logged · ${done} finished · ${n} turns · average turn score ${avg}</p><div class="logs"><div><h3>How turns ended</h3><div style="margin-top:10px">`;
  h += rows.map(([l, c]) => `<div class="bar"><span>${l}</span><span class="t"><i style="width:${(100 * c / n).toFixed(1)}%"></i></span><span class="v">${(100 * c / n).toFixed(1)}%</span></div>`).join('');
  if (gam.length) h += `<p class="note">Gambles taken: ${gam.length}, paid off (negative) ${gam.filter(t => t.score < 0).length} times.</p>`;
  h += `</div></div>${playersView()}<div><h3>Recent games</h3><div class="scroll" style="margin-top:6px"><table><thead><tr><th>Started</th><th>Players</th><th>Winner</th><th>Ended by</th>${roster ? '<th>Online stats</th>' : ''}</tr></thead><tbody>`;
  h += logGames.slice(0, 8).map(g => { const pl = Array.isArray(g.players) ? g.players : []; const d = new Date(g.startedAt);
    return `<tr><td>${isNaN(d) ? '' : esc(d.toLocaleDateString(undefined, {month: 'short', day: 'numeric'}))}</td><td>${pl.length}</td><td>${g.winner != null && pl[g.winner] != null ? esc(pl[g.winner]) : '–'}</td><td>${esc({bushed: RES.bushed.name, cap: '100 cap', rounds: '10 rounds'}[g.endReason] || (g.status === 'abandoned' ? 'Ended early' : 'In progress'))}</td>${roster ? `<td>${linkCell(g)}</td>` : ''}</tr>`; }).join('');
  return h + '</tbody></table></div></div></div>' + files + adminLink() + '</section>';
}
// Every recorded turn counts, including turns from games that ended early. Names match whatever the capitals.
function playersView() {
  const by = new Map();
  for (const g of logGames) {
    const z = zeroed(g);
    g.players.forEach((name, p) => {
      const mine = g.turns.flatMap((t, i) => t.p === p ? [[t, effScore(g, i, z)]] : []); if (!mine.length) return;
      const k = name.trim().toLowerCase(), r = by.get(k) || {name: name.trim(), games: 0, wins: 0, turns: 0, total: 0, best: Infinity}; by.set(k, r);
      r.games++; r.turns += mine.length; r.total += sum(mine.map(m => m[1])); r.best = Math.min(r.best, ...mine.map(m => m[1]));
      if (g.status === 'over' && g.winner === p) r.wins++;
    });
  }
  const rows = [...by.values()].sort((a, b) => b.games - a.games || a.total / a.turns - b.total / b.turns);
  return `<div class="wide"><h3>By player</h3><div class="scroll" style="margin-top:6px"><table><thead><tr><th>Player</th><th>Games</th><th>Wins</th><th>Turns</th><th>Avg</th><th>Best</th></tr></thead><tbody>${rows.map(r =>
    `<tr><td>${esc(r.name)}</td><td>${r.games}</td><td>${r.wins}</td><td>${r.turns}</td><td>${fmt(+(r.total / r.turns).toFixed(1))}</td><td>${fmt(r.best)}</td></tr>`).join('')}</tbody></table></div><p class="note">Average and best turn scores, lower is better. Turns from games that ended early count too.</p></div>`;
}
const adminLink = () => `<p class="foot"><button class="quiet" data-act="${S.admin ? 'signout' : 'signin'}">${S.admin ? 'Sign out of admin' : 'Admin sign-in'}</button></p>`;
const shareView = () => `<section class="log"><h2>Friends and TV</h2><p class="sub">Anyone with the private link can see and add scores, so only send it to people you play with.</p>
  <div class="tools slim"><button data-act="share">Share the private link</button><button data-act="code">Get a code for the TV</button></div>
  ${S.code ? `<p class="code" role="status">${S.code}</p><p class="note">On the TV, open <b>${esc(location.host + location.pathname)}</b> and type this code within 10 minutes.</p>` : ''}${S.shareMsg ? `<p class="note" role="status">${esc(S.shareMsg)}</p>` : ''}</section>`;

/* ---------- online players ---------- */
// The online game's players, once they've loaded. null: not available, so nothing about linking shows.
let roster = null, moved = {}, askedPlayers = false, gameSide = null, copying = false, copyAgain = false;
async function loadPlayers() {
  if (askedPlayers || !key || dbState === 'locked') return; askedPlayers = true;
  try { gameSide ??= await store0.game(SIDE, key); const r = await gameSide.players(); if (r) { roster = r.list; moved = r.links; refresh(); copyLinked(); } } catch (err) { askedPlayers = false; }
}
// Linked games that are over also go to the online game, from whichever phone sees them first. This phone remembers what it
// sent. ids is there but empty when someone was unlinked, and that has to be passed on too.
const COPIED = `tendice-sk-copied-${SIDE}`;
const finished = g => ['over', 'abandoned'].includes(g.status) || Date.now() - new Date(g.updatedAt || g.startedAt) > 12 * 36e5;
async function copyLinked() {
  if (!roster) return; if (copying) { copyAgain = true; return; }
  let had = {}; try { had = JSON.parse(localStorage.getItem(COPIED) || '{}'); } catch (err) {}
  const due = logGames.filter(g => g.ids && g.turns.length && !store.pending[g.id] && store.seen[g.id] && had[g.id] !== store.seen[g.id] && (finished(g) || had[g.id])).map(g => g.id);
  if (!due.length) return; copying = true;
  try { for (const [id, v] of await gameSide.copy(due) || []) had[id] = v; localStorage.setItem(COPIED, JSON.stringify(had)); } catch (err) {}
  copying = false; if (copyAgain) { copyAgain = false; copyLinked(); }
}
// Someone linked under an old name who has since signed in with Google is the same person.
const nowId = id => id && moved[id] ? 'u-' + moved[id] : id || '';
const options = (id, taken = []) => `<option value="">Not linked</option>${roster.map(p => `<option value="${esc(p.id)}"${p.id === nowId(id) ? ' selected' : ''}${taken.includes(p.id) && p.id !== nowId(id) ? ' disabled' : ''}>${esc(p.name)}${p.kind === 'Google' ? '' : ` (${p.kind})`}</option>`).join('')}${id && !roster.some(p => p.id === nowId(id)) ? `<option value="${esc(id)}" selected>Linked</option>` : ''}`;
const seatLink = i => !roster || !roster.length ? '' : `<label class="link">Online player <select data-link="${i}" aria-label="Online player for seat ${i + 1}">${options(S.ids[i], S.ids.map(nowId))}</select></label>`;
// Without the admin sign-in, the database only takes changes to games from the last 3 days.
const canLink = g => S.admin || Date.now() - new Date(g.startedAt) < 71 * 36e5;
function linkCell(g) {
  const n = playerIds(g).filter(Boolean).length, t = n ? `${n} of ${g.players.length}` : 'None';
  return canLink(g) ? `<button class="quiet" data-act="linkgame" data-v="${esc(g.id)}" aria-label="Linked players: ${t}. Change">${t}</button>` : t;
}
// Names in the log with games that aren't linked to anyone yet, busiest first.
function unlinked() {
  const by = new Map();
  for (const g of logGames) if (g.turns.length) seatNames(g).forEach((n, i) => { if ((g.ids || [])[i]) return; const k = n.trim().toLowerCase(), r = by.get(k) || {k, name: n.trim(), games: 0}; r.games++; by.set(k, r); });
  return [...by.values()].sort((a, b) => b.games - a.games);
}
const linkBox = document.getElementById('link'); let linkFor = null;
function askLinks(title, text, rows, done) {
  linkFor = done;
  linkBox.querySelector('div').innerHTML = `<h2 id="link-title">${esc(title)}</h2><p class="note">${text}</p>${rows.map((r, i) => `<label class="link">${esc(r.name)}${r.what ? ` <span class="sub">${esc(r.what)}</span>` : ''}<select data-row="${i}">${options(r.id)}</select></label>`).join('')}`;
  linkBox.showModal();
}
linkBox.addEventListener('close', () => {
  const done = linkFor; linkFor = null;
  if (linkBox.returnValue === 'ok' && done) done([...linkBox.querySelectorAll('select')].map(s => s.value || null));
  linkBox.returnValue = '';
});
function setIds(g, ids) {
  ids = ids.map((id, i) => id && ids.findIndex(x => nowId(x) === nowId(id)) === i ? id : null); // nobody sits in two seats
  const old = seatNames(g).map((_, i) => (g.ids || [])[i] || null); if (JSON.stringify(old) === JSON.stringify(ids)) return;
  if (S.game && S.game.id === g.id) { S.game.ids = ids; S.hist = S.hist.map(h => JSON.stringify({...JSON.parse(h), ids})); return queue(S.game); }
  if (!store.pending[g.id]) store.base[g.id] = store.seen[g.id] || 0;
  queue({...JSON.parse(JSON.stringify(g)), ids});
}
function linkGame(id) {
  const g = logGames.find(x => x.id === id); if (!g || !roster) return;
  askLinks('Who played?', 'The game counts in the online stats of everyone you link here.', seatNames(g).map((name, i) => ({name, id: (g.ids || [])[i]})), ids => {
    const now = logGames.find(x => x.id === id) || g; setIds(now, ids); render(); });
}
function linkPast() {
  const rows = unlinked(); if (!rows.length || !roster) return;
  askLinks('Link past games', 'Each name you link counts for that player in all of the past games below. Games that are linked already stay as they are.', rows.map(r => ({name: r.name, what: `${r.games} game${r.games === 1 ? '' : 's'}`})), ids => {
    const to = new Map(rows.map((r, i) => [r.k, ids[i]])); let n = 0;
    for (const g of logGames.slice()) {
      if (!g.turns.length) continue;
      const old = seatNames(g).map((_, i) => (g.ids || [])[i] || null), next = seatNames(g).map((name, i) => old[i] || to.get(name.trim().toLowerCase()) || null);
      if (JSON.stringify(old) !== JSON.stringify(next)) { setIds(g, next); n++; }
    }
    S.fileMsg = n ? `${n} game${n === 1 ? '' : 's'} linked.` : ''; render(); });
}

/* ---------- theme ---------- */
function paintTheme() {
  const t = root.dataset.theme;
  document.querySelectorAll('#theme button').forEach(b => { const on = b.dataset.v === t; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  document.querySelector('meta[name=theme-color]').content = THEMES[t];
  setNames();
}
function setTheme(t) {
  if (!Object.hasOwn(THEMES, t)) return;
  root.dataset.theme = t; try { localStorage.setItem('tendice-sk-theme', t); } catch (err) {}
  paintTheme();
  // The names change, so the page is redrawn. Anything half typed goes back where it was.
  const typed = [...app.querySelectorAll('input[id]')].map(i => [i.id, i.value]);
  render();
  for (const [id, v] of typed) { const i = document.getElementById(id); if (i) i.value = v; }
}

/* ---------- events ---------- */
function act(a, v) {
  const e = S.e, g = S.game;
  if (a === 'theme') return setTheme(v);
  if (a === 'join') return join(document.getElementById('join').value);
  if (a === 'watch') { S.watch = v; keep(); render(); return scrollTo(0, 0); }
  if (a === 'unwatch') { S.watch = ''; keep(); return render(); }
  if (a === 'share') return share();
  if (a === 'code') return tvCode();
  if (a === 'linkgame') return linkGame(v);
  if (a === 'linkpast' && S.admin) return linkPast();
  if (a === 'signin') { adminBox.querySelector('form').reset(); adminErr.textContent = ''; return adminBox.showModal(); }
  if (a === 'signout') { store0.signOut().catch(() => {}); return setAdmin(false); }
  if (['csv', 'backup', 'restore'].includes(a) && !S.admin) return;
  if (a === 'csv') return download('10-dice-games.csv', 'text/csv', '\ufeff' + toCsv(logGames, Object.fromEntries(Object.keys(OWN).map(k => [k, {name: OWN[k]}]))));
  if (a === 'backup') return download('10-dice-backup.json', 'application/json', JSON.stringify({names: OWN, games: logGames}));
  if (a === 'restore') return document.getElementById('file').click();
  S.note = '';
  if (a === 'resume') { const r = logGames.find(x => x.id === v); if (r) { S.game = JSON.parse(JSON.stringify(r)); S.hist = []; S.e = {}; if (!store.pending[v]) store.base[v] = store.seen[v] || 0; } keep(); return render(); }
  if (a === 'add') { S.names.push(`Player ${S.names.length + 1}`); S.ids[S.names.length - 1] = null; return save(); }
  if (a === 'rm') { S.names.splice(+v, 1); S.ids.splice(+v, 1); return save(); }
  if (a === 'start') { const l = S.names.map((n, i) => [n.trim(), S.ids[i] || null]).filter(x => x[0]); S.names = l.map(x => x[0]); S.ids = l.map(x => x[1]); return newGame(S.names.slice(), S.ids); }
  if (a === 'again') return newGame(seatNames(g).slice(), g.ids);
  if (a === 'openrec') return recordOpening();
  if (a === 'mv') { const [i, d] = String(v).split(':').map(Number), j = i + d; if (j >= 0 && j < S.names.length) { [S.names[i], S.names[j]] = [S.names[j], S.names[i]]; [S.ids[i], S.ids[j]] = [S.ids[j] || null, S.ids[i] || null]; } return save(); }
  if (a === 'new') { S.game = null; S.hist = []; return save(); }
  if (a === 'quit') return askLeave();
  if (a === 'leave') { S.game = null; S.hist = []; S.e = {}; keep(); render(); return scrollTo(0, 0); }
  if (a === 'end') { g.endedFrom = g.status; g.status = 'abandoned'; S.e = {}; return save(); }
  if (a === 'reopen') { g.status = g.endedFrom || (g.opening && !g.opening.first ? 'opening' : 'playing'); delete g.endedFrom; return save(); }
  if (a === 'undo') { if (S.hist.length) { S.game = JSON.parse(S.hist.pop()); S.e = {}; } return save(); }
  if (a === 'res') { S.e = {result: v, phase: 'first', dice: []}; return render(); }
  if (a === 'phase') { e.phase = v; if (v === 'mid' && e.dice && e.dice.length > 4) e.dice.length = 4; return render(); }
  if (a === 'num') { e.num = +v; e.gamble = null; e.dice = []; return render(); }
  if (a === 'gam') { e.gamble = v === '1'; e.dice = []; return render(); }
  if (a === 'd') { const max = e.result === 'fill' || e.phase === 'mid' ? 4 : 9; if (e.dice.length < max) e.dice.push(+v); return render(); }
  if (a === 'dback') { e.dice.pop(); return render(); }
  if (a === 'rec') return record();
  if (a === 'roll') return rolloffWin(+v);
  if (a === 'tie') return tieWin(+v);
}
document.addEventListener('click', ev => { const b = ev.target.closest('[data-act]'); if (b && !b.disabled) act(b.dataset.act, b.dataset.v); });
document.addEventListener('input', ev => {
  const t = ev.target;
  if (t.dataset.seat != null) { S.names[+t.dataset.seat] = t.value; const btn = app.querySelector('[data-act="start"]'); if (btn) btn.disabled = S.names.filter(n => n.trim()).length < 3; }
  if (t.dataset.rolls != null) S.e.rolls = t.value.replace(/\D/g, '').slice(0, 3);
});
document.addEventListener('change', ev => {
  const d = ev.target.dataset; if (d.seat != null) keep();
  if (d.link == null) return;
  const p = roster.find(x => x.id === ev.target.value); S.ids[+d.link] = ev.target.value || null; if (p) S.names[+d.link] = p.name; save();
});

// Leaving is only about this phone. Ending is for everyone, so the pop-up says what each one does.
const leaveBox = document.getElementById('leave');
function askLeave() { leaveBox.dataset.game = S.game.id; leaveBox.returnValue = ''; leaveBox.showModal(); }
leaveBox.addEventListener('close', () => {
  const g = S.game, a = leaveBox.returnValue;
  // Someone else may have finished or ended the game while the pop-up was open.
  if (!g || g.id !== leaveBox.dataset.game || !['leave', 'end'].includes(a) || (a === 'end' && ['over', 'abandoned'].includes(g.status))) return;
  act(a);
});

// The password is checked by Firebase, and Firebase itself refuses loaded games from anyone else.
const adminBox = document.getElementById('admin'), adminErr = document.getElementById('admin-err'), ADMIN_FLAG = KEEP + '-admin';
function setAdmin(on) { S.admin = on; S.fileMsg = ''; try { on ? localStorage.setItem(ADMIN_FLAG, '1') : localStorage.removeItem(ADMIN_FLAG); } catch (err) {} render(); }
adminBox.addEventListener('submit', async ev => {
  if (ev.submitter?.value === 'cancel') return;
  ev.preventDefault();
  const go = adminBox.querySelector('.primary'), pass = document.getElementById('admin-pass');
  go.disabled = true; adminErr.textContent = 'Checking…';
  try { await store0.signIn(pass.value); pass.value = ''; adminBox.close(); setAdmin(true); } catch (err) { adminErr.textContent = err.message; pass.select(); }
  go.disabled = false;
});

/* ---------- links, codes and files ---------- */
const link = () => `${location.origin}${location.pathname}${location.search}#k=${key}`;
async function join(text) {
  text = text.trim(); const found = text.match(/k=([A-Za-z0-9]{20,40})/) || text.match(/^([A-Za-z0-9]{20,40})$/); let k = found && found[1];
  if (!k) {
    const code = text.toUpperCase().replace(/[^A-Z]/g, '');
    if (code.length !== 6) { S.linkErr = 'Paste the whole link, or type the 6 letters.'; return render(); }
    try { k = await Promise.race([store0.lookupCode(code), new Promise((_, no) => setTimeout(() => no(Error('slow')), 10000))]); } catch (err) { S.linkErr = 'No connection right now. Try again in a moment.'; return render(); }
    if (!k) { S.linkErr = 'That code doesn’t work. Codes last 10 minutes, so ask for a new one.'; return render(); }
  }
  try { localStorage.setItem(KEEP + '-key', k); } catch (err) {}
  history.replaceState(null, '', '#k=' + k); location.reload();
}
async function share() {
  try { if (navigator.share) await navigator.share({title: '10 Dice Scorekeeper', url: link()}); else { await navigator.clipboard.writeText(link()); S.shareMsg = 'Link copied. Paste it into a text to your friends.'; } }
  catch (err) { if (err.name !== 'AbortError') S.shareMsg = 'Couldn’t copy it. The link is in this page’s address bar.'; }
  render();
}
async function tvCode() {
  S.shareMsg = ''; S.code = '';
  try { S.code = await Promise.race([store0.makeCode(key), new Promise((_, no) => setTimeout(() => no(Error('slow')), 10000))]); } catch (err) { S.shareMsg = 'Couldn’t make a code. Check the connection and try again.'; }
  refresh();
}
function download(name, type, text) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
document.getElementById('file').addEventListener('change', async ev => {
  const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  S.fileMsg = 'Loading…'; render();
  try {
    const {games, names} = readFile(await f.text());
    const n = await store.restore(games, names);
    S.fileMsg = `${n} game${n === 1 ? '' : 's'} added${games.length > n ? `, ${games.length - n} already here` : ''}.`;
  } catch (err) { S.fileMsg = /permission.denied/i.test(err.code + err.message) ? 'Firebase refused it. Sign out of admin, sign in again and retry.' : `Nothing more was loaded: ${err.message}`; }
  render();
});

/* ---------- boot ---------- */
paintTheme();
let hadNames = false, saved = {};
try {
  saved = JSON.parse(localStorage.getItem(KEEP) || 'null') || {};
  S.game = saved.game || null; S.hist = saved.hist || []; S.watch = saved.watch || '';
  if (saved.labels) relabel(S.labels = saved.labels);
  if (Array.isArray(saved.names) && saved.names.length >= 3) { S.names = saved.names; S.ids = Array.isArray(saved.ids) ? saved.ids : []; hadNames = true; }
} catch (err) {}
let device = '';
try {
  device = localStorage.getItem('tendice-device') || Math.random().toString(36).slice(2, 14); localStorage.setItem('tendice-device', device);
  key = (location.hash.match(/^#k=([A-Za-z0-9]{20,40})$/) || [])[1] || localStorage.getItem(KEEP + '-key') || '';
  if (key) { localStorage.setItem(KEEP + '-key', key); history.replaceState(null, '', '#k=' + key); }
} catch (err) { key = (location.hash.match(/^#k=([A-Za-z0-9]{20,40})$/) || [])[1] || ''; device = device || Math.random().toString(36).slice(2, 14); }
Object.values(saved.pending || {}).forEach(p => noteGame(p.game)); if (S.game) noteGame(S.game);
const local = ['127.0.0.1', 'localhost'].includes(location.hostname);
const store0 = await openStore({env: ENV, emulator: local && new URLSearchParams(location.search).get('emu'), authEmulator: local && new URLSearchParams(location.search).get('auth')});
if (key) { store = store0.group(key, {device, saved, on: callbacks}); render(); store.start(); loadPlayers(); } else render();

// Still signed in from last time? Look again, in case the password was changed.
try { if (localStorage.getItem(ADMIN_FLAG)) store0.isAdmin().then(setAdmin, () => {}); } catch (err) {}

// A phone that was asleep can sit on a dead line, so call again on waking. Also look for a newer version of the app.
let away = 0;
document.addEventListener('visibilitychange', () => { if (document.hidden) away = Date.now(); else if (Date.now() - away > 5000) { store0.redial(); checkVersion(); } });
async function checkVersion() {
  try { const v = await (await fetch('version.json', {cache: 'no-store'})).json(); document.getElementById('update').hidden = v.version === VERSION; } catch (err) {}
}
document.getElementById('reload').addEventListener('click', async () => { try { await fetch(location.pathname, {cache: 'reload'}); } catch (err) {} location.reload(); });
checkVersion();
