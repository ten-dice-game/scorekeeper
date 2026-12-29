// node preview.mjs <folder>    build the preview of new features from test/ into <folder>, normally next/ in a checkout of main
// Only used on the "features" branch. Raise the version in preview.json first, or phones keep the old files.
import fs from 'fs';
import path from 'path';
const out = process.argv[2]; if (!out || path.basename(out) !== 'next') throw new Error('Give a folder called next: the page picks its games by that name.');
const info = JSON.parse(fs.readFileSync('preview.json', 'utf8')); if (info.changes[0].version !== info.version) throw new Error('preview.json: the first entry in changes must match version');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync('test')) {
  if (f === 'version.json') continue;
  if (f !== 'index.html') { fs.copyFileSync(`test/${f}`, `${out}/${f}`); continue; }
  const s = fs.readFileSync('test/index.html', 'utf8').replace(/data-version="[\d.]+"/, `data-version="${info.version}"`).replace(/\?v=[\d.]+"/g, `?v=${info.version}"`)
    .replace('Test version. Games here', 'New features preview. Games here').replace('<title>10 Dice Scorekeeper</title>', '<title>10 Dice Scorekeeper Next</title>').replace('app-title" content="10 Dice"', 'app-title" content="Score Next"');
  fs.writeFileSync(`${out}/index.html`, s);
}
fs.writeFileSync(`${out}/version.json`, JSON.stringify(info, null, 2) + '\n');
console.log(`Preview ${info.version} is in ${out}`);
