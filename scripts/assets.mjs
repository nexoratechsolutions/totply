import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(fileURLToPath(new URL('../src/icons', import.meta.url)));
await mkdir(dir, { recursive: true });
const mark = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#386d59"/><stop offset=".55" stop-color="#214f40"/><stop offset="1" stop-color="#11352b"/></linearGradient>
  <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#c9e4d1" stop-opacity=".68"/><stop offset=".6" stop-color="#a7d0b6" stop-opacity=".08"/></linearGradient>
  <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffe0a1"/><stop offset="1" stop-color="#dba166"/></linearGradient>
  <filter id="shadow" x="-.3" y="-.3" width="1.6" height="1.6"><feDropShadow dx="0" dy="13" stdDeviation="13" flood-color="#031c13" flood-opacity=".38"/></filter>
</defs>
<rect x="28" y="28" width="456" height="456" rx="118" fill="url(#bg)"/>
<rect x="29" y="29" width="454" height="454" rx="117" fill="none" stroke="url(#edge)" stroke-width="3"/>
<circle cx="256" cy="246" r="151" fill="none" stroke="#a6d3b8" stroke-opacity=".1" stroke-width="2"/>
<g filter="url(#shadow)">
<path d="M256 80 404 163v172L256 422 108 335V163L256 80Z" fill="#153c2f" stroke="#b9dec6" stroke-opacity=".77" stroke-width="10" stroke-linejoin="round"/>
<path d="M256 108 377 178v142L256 393 135 320V178L256 108Z" fill="none" stroke="#b9dec6" stroke-opacity=".13" stroke-width="4"/>
<path d="M256 159a72 72 0 1 1 0 144 72 72 0 0 1 0-144Z" fill="none" stroke="url(#gold)" stroke-width="23"/>
<path d="M256 175c34 0 63 20 73 51" fill="none" stroke="#fff0c9" stroke-opacity=".6" stroke-width="7" stroke-linecap="round"/>
<path d="M256 224v-61M256 311v55M182 247h65m57 0h94" fill="none" stroke="#cee7d0" stroke-width="17" stroke-linecap="round"/>
<path d="m355 245 27 27-1 71 13 1v-29l26-1v-27" fill="none" stroke="url(#gold)" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="418" cy="242" r="25" fill="#132e24"/>
<circle cx="418" cy="242" r="25" fill="none" stroke="url(#gold)" stroke-width="16"/>
</g>
<circle cx="145" cy="143" r="6" fill="#d1e8d2" opacity=".50"/><circle cx="173" cy="126" r="3" fill="#d1e8d2" opacity=".27"/>
</svg>`;
for (const size of [16, 32, 48, 128, 512]) {
  await sharp(Buffer.from(mark), { density: 288 }).resize(size, size).png({ compressionLevel: 9 }).toFile(join(dir, `${size}.png`));
}
await writeFile(join(dir, 'totply.svg'), mark);
console.log('TOTPly icons rendered locally.');
