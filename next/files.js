// Reading and writing game files: a spreadsheet of every turn, a backup, and the old Google Sheet.
import { zeroed, effScore } from './scoring.js';

// One row per turn. Text starting with = + - @ gets a leading ' so a spreadsheet can't run it as a formula.
const cell = v => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function toCsv(games, RES) {
  const rows = [['Game', 'Started', 'Rules', 'Game status', 'Winner', 'Round', 'Player', 'Result', 'Number', 'Gamble', 'Dice', 'Rolls', 'Score']];
  for (const g of games) {
    const z = zeroed(g);
    g.turns.forEach((t, i) => rows.push([g.id, g.startedAt, g.rulesVersion, g.status, g.winner != null ? g.players[g.winner] : '', t.round, g.players[t.p],
      RES[t.result]?.name || t.result, t.num, t.gamble == null ? '' : t.gamble ? 'yes' : 'no', (t.dice || []).join(' '), t.rolls, effScore(g, i, z)]));
  }
  return rows.map(r => r.map(cell).join(',')).join('\r\n');
}

function parseCsv(text) {
  const rows = [[]]; let s = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c !== '"') s += c; else if (text[i + 1] === '"') { s += '"'; i++; } else q = false; }
    else if (c === '"') q = true;
    else if (c === ',') { rows.at(-1).push(s); s = ''; }
    else if (c === '\n') { rows.at(-1).push(s.replace(/\r$/, '')); s = ''; rows.push([]); }
    else s += c;
  }
  rows.at(-1).push(s);
  return rows;
}

// Accepts a backup from this app, or the old "10 Dice Game Log" Google Sheet saved as CSV.
export function readFile(text) {
  text = text.replace(/^\ufeff/, '');
  let games, names = null;
  if (/^\s*\{/.test(text)) ({ games, names = null } = JSON.parse(text));
  else {
    const rows = parseCsv(text), col = rows[0].indexOf('Game data');
    if (col < 0) throw new Error('that file isn’t a backup or the old game log.');
    games = rows.slice(1).filter(r => r[col]).map(r => JSON.parse(r[col]));
  }
  const ok = g => g && /^g[a-z0-9]{6,30}$/.test(g.id) && typeof g.startedAt === 'string' && Array.isArray(g.players) && Array.isArray(g.turns) && Array.isArray(g.rolloffs);
  if (!Array.isArray(games) || !games.every(ok)) throw new Error('some games in that file can’t be read.');
  return { games, names };
}
