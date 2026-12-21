import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const master = join(root, 'assets', 'branding', 'icon-512.png');
const dir = join(root, 'src', 'icons');
await mkdir(dir, { recursive: true });
for (const size of [16, 32, 48, 128, 512]) {
  await sharp(master).resize(size, size).png({ compressionLevel: 9 }).toFile(join(dir, `${size}.png`));
}
console.log('TOTPly icons rendered locally.');
