/** Archives the built extension folders into release zips under dist/. */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const dist = join(root, 'dist');

async function collect(dir, prefix = '') {
  const entries = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) Object.assign(entries, await collect(join(dir, entry.name), `${prefix}${entry.name}/`));
    else entries[`${prefix}${entry.name}`] = new Uint8Array(await readFile(join(dir, entry.name)));
  }
  return entries;
}

async function pack(browser) {
  const source = join(dist, browser);
  const files = await collect(source);
  const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
  const archive = zipSync(files, { level: 9 });
  const outfile = join(dist, `totply-${browser}.zip`);
  await writeFile(outfile, archive);
  console.log(`${manifest.name} ${manifest.version} → dist/totply-${browser}.zip (${(archive.byteLength / 1024).toFixed(1)} KiB, ${Object.keys(files).length} files)`);
}

await mkdir(dist, { recursive: true });
await pack('chrome');
await pack('firefox');
