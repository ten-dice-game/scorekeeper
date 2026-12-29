# 10 Dice Scorekeeper

- Live app: https://ten-dice-game.github.io/scorekeeper/
- Test version: https://ten-dice-game.github.io/scorekeeper/test/
- What's live and what's waiting: https://ten-dice-game.github.io/scorekeeper/updates/

## Making a change
1. Only edit files in `test/`. The files at the top level are the live app; never edit them by hand.
2. Raise `version` in `test/version.json` and add an entry at the top of `changes`, in plain words.
3. Run `node release.mjs stamp`, commit and push to `main`. The change is now on the test link only.
4. When the owner has tried it and says "publish", run `node release.mjs publish`, commit as "Publish Scorekeeper <version>" and push.

To go back, copy the top-level app files from the earlier "Publish Scorekeeper" commit and push.

## Files
- `app.js` screens, `scoring.js` rules, `store.js` saving and live updates, `files.js` spreadsheet and backup files.
- `vendor/firebase-13.5.1/` Firebase web SDK, shared by both versions. Add a new folder for a new release instead of replacing it.
- `database.rules.json` template for the Firebase rules. `LIVE_KEY` and `TEST_KEY` stand in for the private group keys.

Downloads, backups and loading games need the admin account (`ADMIN` in `test/config.js`). Its password lives only in Firebase. The rules refuse games started more than 3 days ago from anyone else.

This repository is public. Never commit group keys, private links, players' names or saved games.
The test version keeps its own separate games. Saved result codes (`pentagon`, `f93`, `twin`, `fill`, `bushed`) never change.

## Preview of new features
Branch `features` holds work that isn't in the test version yet. Its preview is `next/` on `main`: raise `preview.json`, then on that branch run `node preview.mjs <checkout of main>/next` and push only `next/`. It shares the test version's games. Never edit `next/` by hand, and don't merge `features` before the owner says so.
