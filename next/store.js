// Everything that talks to Firebase: the game log, live updates, and short codes for a TV.
// Each game is one record holding its full state as text, plus a version number that goes up by one per save.
// The database only accepts the next number, so two phones can never silently overwrite each other.
import { firebaseConfig, ADMIN } from './config.js';

const FB = new URL(/\/(test|next)\/[^/]*$/.test(new URL(import.meta.url).pathname) ? '../vendor/firebase-13.5.1/' : './vendor/firebase-13.5.1/', import.meta.url).href;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const uniq = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
const denied = e => /permission.denied/i.test(`${e && e.code} ${e && e.message}`);

export async function openStore({ env, emulator, authEmulator }) {
  const { initializeApp } = await import(FB + 'firebase-app.js');
  const F = await import(FB + 'firebase-database.js');
  const app = initializeApp(emulator ? { ...firebaseConfig, databaseURL: `http://127.0.0.1:${emulator}?ns=demo-ten-dice-default-rtdb` } : firebaseConfig, 'scorekeeper'); // its own name, so signing in here doesn't touch the game's sign-in
  const db = F.getDatabase(app), at = p => F.ref(db, `sk/${env}/${p}`);
  // The sign-in code is only fetched on phones that use it.
  let auth;
  const loadAuth = () => auth ??= (async () => {
    const A = await import(FB + 'firebase-auth.js');
    const a = A.initializeAuth(app, { persistence: A.browserLocalPersistence });
    if (authEmulator) A.connectAuthEmulator(a, `http://127.0.0.1:${authEmulator}`, { disableWarnings: true });
    await a.authStateReady();
    return { A, a };
  })().catch(e => { auth = undefined; throw e; });
  return {
    // True if this phone is still signed in from last time.
    async isAdmin() { const { a } = await loadAuth(); return a.currentUser?.email === ADMIN; },
    async signIn(password) {
      const { A, a } = await loadAuth();
      try { await A.signInWithEmailAndPassword(a, ADMIN, password); }
      catch (e) {
        throw new Error(/invalid-credential|wrong-password|user-not-found|invalid-login/.test(e.code) ? 'That password isn’t right.' : /too-many/.test(e.code) ? 'Too many tries. Wait a few minutes, then try again.'
          : /network/.test(e.code) ? 'No connection right now. Try again in a moment.' : /operation-not-allowed/.test(e.code) ? 'Admin sign-in isn’t switched on in Firebase yet.' : 'Sign-in didn’t work. Try again in a moment.');
      }
    },
    async signOut() { const { A, a } = await loadAuth(); await A.signOut(a); },
    async lookupCode(code) { const s = await F.get(at(`codes/${code}`)).catch(e => { if (denied(e)) return null; throw e; }); return s && s.val() ? s.val().key : null; },
    async makeCode(key) {
      const code = Array.from(crypto.getRandomValues(new Uint32Array(6)), n => LETTERS[n % LETTERS.length]).join('');
      await F.set(at(`codes/${code}`), { key, at: F.serverTimestamp() });
      return code;
    },
    // The online game, seen from here: its players, so a seat can be linked to one, and a place to copy linked games to.
    // This phone shows the group key once. That lets it read the names, and copy games exactly as they are saved here.
    async game(side, key) {
      const own = initializeApp(app.options, 'scorekeeper-players'); // its own sign-in, apart from the admin's
      const A = await import(FB + 'firebase-auth.js'), a = A.initializeAuth(own, { persistence: A.browserLocalPersistence });
      if (authEmulator) A.connectAuthEmulator(a, `http://127.0.0.1:${authEmulator}`, { disableWarnings: true });
      await a.authStateReady(); if (!a.currentUser) await A.signInAnonymously(a);
      const d = F.getDatabase(own), ref = p => F.ref(d, `play/${side}/${p}`);
      // Only connected while it's doing something, so it doesn't take up a second connection.
      const briefly = async fn => { F.goOnline(d); try { return await fn(); } catch (e) { if (denied(e)) return null; throw e; } finally { F.goOffline(d); } };
      return {
        // null if the online game doesn't allow this (yet).
        players: () => briefly(async () => {
          await F.set(ref(`pad/${a.currentUser.uid}`), { key, at: F.serverTimestamp() });
          const [people, profiles, old, links] = await Promise.all(['people', 'profiles', 'old', 'links'].map(async p => (await F.get(ref(p))).val() || {})), list = [];
          for (const [u, p] of Object.entries(people)) list.push({ id: 'u-' + u, name: p.name, kind: 'Google' });
          // Someone who moved from an old or guest name to Google is listed once, as the Google player.
          for (const [id, p] of Object.entries(old)) if (!links[id]) list.push({ id, name: p.name, kind: 'old account' });
          for (const [pid, p] of Object.entries(profiles)) if (!links['p-' + pid]) list.push({ id: 'p-' + pid, name: p.name, kind: 'guest' });
          return { list: list.filter(p => p.name).sort((x, y) => x.name.localeCompare(y.name)), links };
        }),
        // Returns the ids that arrived. One that changed in the meantime is refused, and goes along next time.
        copy: ids => briefly(async () => {
          const ok = [];
          for (const id of ids) {
            const r = (await F.get(at(`groups/${key}/games/${id}`))).val(); if (!r) continue;
            try { await F.set(ref(`tabletop/${id}`), { v: r.v, data: r.data }); ok.push([id, r.v]); } catch (e) { if (!denied(e)) throw e; }
          }
          return ok;
        })
      };
    },
    redial() { F.goOffline(db); F.goOnline(db); },
    group: (key, opts) => new Group(F, db, p => at(`groups/${key}/${p}`), opts)
  };
}

class Group {
  // device: this phone's id. saved: what was waiting to be sent last time. on: callbacks.
  constructor(F, db, at, { device, saved, on }) {
    Object.assign(this, { F, db, at, device, on });
    this.pending = saved.pending || {}; // game id -> {game, base, tag, sent}
    this.base = saved.base || {};       // game id -> the saved version this phone's copy is built on
    this.seen = {};                     // game id -> newest version in the database
    this.cache = new Map();
  }
  start() {
    const { F } = this;
    F.onValue(this.at('names'), s => { try { this.on.names(JSON.parse(s.val() || 'null')); } catch {} }, () => {});
    F.onValue(F.query(this.at('games'), F.orderByChild('started'), F.limitToLast(300)), s => {
      const list = [];
      s.forEach(c => { const r = c.val(), g = this.read(c.key, r); if (g) list.push({ id: c.key, v: r.v, by: r.by, game: g }); });
      this.on.games(list.reverse());
    }, e => this.on.state(denied(e) ? 'locked' : 'error'));
    F.onValue(F.ref(this.db, '.info/connected'), s => { this.on.online(s.val() === true); if (s.val()) this.flush(); });
    this.flush();
  }
  read(id, r) {
    const k = r.v + r.tag, c = this.cache.get(id);
    if (c && c.k === k) return c.g;
    try { const g = JSON.parse(r.data); if (g.id !== id || !Array.isArray(g.players) || !Array.isArray(g.turns)) return null; this.cache.set(id, { k, g }); return g; } catch { return null; }
  }
  // The save waits here until the database confirms it, even if the phone is closed or offline.
  save(game) {
    const old = this.pending[game.id];
    this.pending[game.id] = { game, tag: uniq(), base: old ? old.base : this.base[game.id] || 0, sent: old ? old.sent : [] };
    this.on.keep(); this.flush();
  }
  record(p) { return { v: p.base + 1, t: new Date(p.game.startedAt).getTime() || 0, by: this.device, tag: p.tag, started: String(p.game.startedAt), at: this.F.serverTimestamp(), data: JSON.stringify(p.game) }; }
  async flush() {
    if (this.writing) return;
    const id = Object.keys(this.pending)[0];
    if (!id) return;
    this.writing = true; clearTimeout(this.timer);
    const p = this.pending[id];
    if (!p.sent.includes(p.tag)) { p.sent.push(p.tag); p.sent = p.sent.slice(-80); this.on.keep(); }
    let state = 'saved';
    try { await this.F.set(this.at(`games/${id}`), this.record(p)); this.confirmed(id, p.tag, p.base + 1); }
    catch (e) {
      try {
        if (!denied(e)) throw e;
        const r = (await this.F.get(this.at(`games/${id}`))).val();
        // Refused because an earlier copy from this phone did arrive: carry on from that one.
        if (r && r.by === this.device && p.sent.includes(r.tag)) this.confirmed(id, r.tag, r.v);
        // Refused because another phone moved the game on first: theirs stands.
        else if (r) { const g = this.read(id, r); delete this.pending[id]; this.base[id] = r.v; if (g) this.on.conflict(id, g); }
        else state = 'error';
      } catch (e2) { state = denied(e2) ? 'locked' : 'error'; }
    }
    this.writing = false; this.on.keep();
    this.on.state(state);
    if (state === 'saved') this.flush(); else this.timer = setTimeout(() => this.flush(), 8000);
  }
  confirmed(id, tag, v) {
    this.base[id] = v;
    const now = this.pending[id];
    if (!now) return;
    if (now.tag === tag) delete this.pending[id]; else now.base = v;
  }
  async restore(games, names) {
    if (names) await this.F.set(this.at('names'), JSON.stringify(names));
    let added = 0;
    for (const g of games) {
      if ((await this.F.get(this.at(`games/${g.id}`))).exists()) continue;
      await this.F.set(this.at(`games/${g.id}`), this.record({ game: g, base: 0, tag: uniq() }));
      added++;
    }
    return added;
  }
}
