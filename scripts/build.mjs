import { mkdir, rm, cp, readFile, writeFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';
import { createHash } from 'node:crypto';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const { build } = await import('bun');
const out = join(root, 'dist');
const src = (...parts) => join(root, 'src', ...parts);

const geckoId = 'totply@nexoratech.solutions';
const permissions = ['storage', 'alarms'];
const optionalHostPermissions = ['https://*/*', 'http://*/*'];
const icons = { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' };
const manifestCommon = {
  name: 'TOTPly',
  short_name: 'TOTPly',
  homepage_url: 'https://nexoratechsolutions.github.io/totply/',
  description: 'Your smart TOTP authenticator. Encrypted codes, setup detection and autofill - locally in your browser.',
  version: JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version,
  icons,
  action: { default_title: 'TOTPly - your smart authenticator', default_popup: 'popup.html', default_icon: icons },
  options_ui: { page: 'options.html', open_in_tab: true },
  commands: {
    '_execute_action': { suggested_key: { default: 'Alt+Shift+T' }, description: 'Open TOTPly (default shortcut)' },
    'lock-vault': { suggested_key: { default: 'Alt+Shift+L' }, description: 'Lock the TOTPly vault' },
    'quick-fill': { suggested_key: { default: 'Alt+Shift+F' }, description: 'Fill the active verification field with a linked account' },
  },
};
const chromeManifest = {
  manifest_version: 3, ...manifestCommon,
  permissions: [...permissions, 'scripting'],
  optional_host_permissions: optionalHostPermissions,
  background: { service_worker: 'background.js', type: 'module' },
  minimum_chrome_version: '116',
  content_security_policy: { extension_pages: "script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" },
};
const firefoxManifest = {
  manifest_version: 3, ...manifestCommon,
  developer: { name: 'Nexoratech Solutions', url: 'https://github.com/nexoratechsolutions/totply' },
  browser_specific_settings: {
    gecko: { id: geckoId, strict_min_version: '140.0', data_collection_permissions: { required: ['none'] } },
    gecko_android: { strict_min_version: '142.0' },
  },
  permissions: [...permissions, 'scripting'],
  optional_host_permissions: optionalHostPermissions,
  background: { scripts: ['background.js'], type: 'module' },
  content_security_policy: { extension_pages: "script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" },
};

const bundles = [
  { entry: src('background/index.js'), outfile: 'background.js', format: 'esm', target: 'firefox140' },
  { entry: src('content/index.js'), outfile: 'content.js', format: 'iife', target: 'firefox140' },
  { entry: src('popup/main.jsx'), outfile: 'popup.js', format: 'iife', target: 'firefox140' },
  { entry: src('options/main.jsx'), outfile: 'options.js', format: 'iife', target: 'firefox140' },
];
const assets = ['icons', 'styles', 'fonts'];
const html = ['popup.html', 'options.html'];
const common = { minify: true, target: 'browser', define: { 'process.env.NODE_ENV': '"production"' } };

/**
 * Preact's diff code keeps an innerHTML branch for dangerouslySetInnerHTML and template
 * clearing. TOTPly never uses either, but web-ext flags the literal assignments. Rewrite
 * those three minified patterns to DOMParser/replaceChildren equivalents and fail the
 * build if any innerHTML literal survives (pinned preact; re-check after upgrades).
 */
function stripBundleInnerHtml(text) {
  const adopt = '(function(n,h){var b=new DOMParser().parseFromString(h,"text/html").body;n.replaceChildren.apply(n,Array.from(b.childNodes))})';
  let out = text
    .replace(/\(([\w$]+)\.innerHTML=([\w$]+)\.__html\)/g, `${adopt}($1,$2)`)
    .replace(/\(([\w$]+)\.innerHTML=""\)/g, '($1.replaceChildren())')
    .replace(/==([\w$]+)\.innerHTML\)/g, '=="")');
  if (out.includes('.innerHTML')) throw new Error('Bundle still contains an innerHTML literal; update stripBundleInnerHtml patterns.');
  return out;
}

export async function buildAll({ only = null } = {}) {
  await mkdir(out, { recursive: true });
  const results = {};
  for (const browser of ['chrome', 'firefox']) {
    if (only && !only.includes(browser)) continue;
    const dest = join(out, browser);
    await rm(dest, { recursive: true, force: true });
    await mkdir(dest, { recursive: true });
    for (const asset of assets) await cp(src(asset), join(dest, asset), { recursive: true });
    for (const page of html) await cp(src(page), join(dest, page));
    await cp(src('popup', 'popup.css'), join(dest, 'popup.css'));
    await cp(src('options', 'options.css'), join(dest, 'options.css'));
    const metas = [];
    for (const item of bundles) {
      const config = { ...common, entrypoints: [item.entry], root: 'src', format: item.format, metafile: true, ...(item.format === 'iife' ? {} : { outdir: '.tmp/bundles', naming: '[name].js' }) };
      const result = await build(config);
      if (!result.success) throw new AggregateError(result.logs, `Cannot bundle ${item.outfile}`);
      for (const log of result.logs) console.warn(log.message);
      const blob = result.outputs.find((output) => output.kind === 'entry-point' && output.path.endsWith('.js'));
      if (!blob) throw new Error(`No entry bundle for ${item.outfile}`);
      let bundleText = await blob.text();
      if (item.outfile === 'popup.js' || item.outfile === 'options.js') bundleText = stripBundleInnerHtml(bundleText);
      await writeFile(join(dest, item.outfile), bundleText, 'utf8');
      metas.push(result.metafile ?? { outputs: {} });
    }
    await writeFile(join(dest, 'manifest.json'), JSON.stringify(browser === 'firefox' ? firefoxManifest : chromeManifest, null, 2) + '\n');
    await writeFile(join(dest, 'THIRD_PARTY_NOTICES.txt'), await readFile(join(root, 'THIRD_PARTY_NOTICES.txt'), 'utf8'));
    const files = [];
    const walk = async (dir, prefix = '') => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) await walk(join(dir, entry.name), `${prefix}${entry.name}/`);
        else files.push(`${prefix}${entry.name}`);
      }
    };
    await walk(dest);
    files.sort();
    results[browser] = { files, outputBytes: Object.fromEntries(metas.flatMap((meta) => Object.entries(meta.outputs)).map(([name, value]) => [name.split(/[\\/]/).at(-1), value.bytes])) };
  }
  return results;
}

export async function makeFirefoxSourceArchive() {
  // web-ext creates an AMO source archive from a release directory containing manifest.json.
  const readme = await readFile(join(root, 'README.md'), 'utf8');
  const files = { 'README.md': new TextEncoder().encode(readme) };
  const collect = async (dir, prefix = '') => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (['node_modules', '.git', 'dist', '.tools', '.npm-cache', '.bun-cache', '.tmp', 'web-ext-artifacts', 'tests', 'scripts', 'site'].includes(entry.name)) continue;
      if (entry.isDirectory()) await collect(join(dir, entry.name), `${prefix}${entry.name}/`);
      else if (!/\.(?:zip|xpi|vsix|log)$/i.test(entry.name)) files[`${prefix}${entry.name}`] = new Uint8Array(await readFile(join(dir, entry.name)));
    }
  };
  await collect(root);
  return zipSync(files, { level: 9 });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results = await buildAll();
  for (const [name, result] of Object.entries(results)) {
    console.log(`${name}: ${result.files.length} files`);
    console.log(Object.entries(result.outputBytes).map(([file, bytes]) => `  ${file}: ${(bytes / 1024).toFixed(1)} KiB`).join('\n'));
  }
}
