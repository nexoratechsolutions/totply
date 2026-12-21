import sharp from 'sharp';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const master = join(root, 'assets', 'branding', 'icon.svg');
const dir = join(root, 'src', 'icons');
await mkdir(dir, { recursive: true });
const svg = await readFile(master);
for (const size of [16, 32, 48, 128, 512]) {
  await sharp(svg, { density: 288 }).resize(size, size).png({ compressionLevel: 9 }).toFile(join(dir, `${size}.png`));
}
console.log('TOTPly icons rendered locally.');
