import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import path from 'node:path';

const files = [
  ['/', 'index.html', 'text/html'],
  ['/style.css', 'style.css', 'text/css'],
  ['/app.js', 'app.js', 'text/javascript'],
  ['/model.js', 'model.js', 'text/javascript'],
  ['/storage.js', 'storage.js', 'text/javascript']
];

const assets = {};
for (const [url, file, type] of files) {
  assets[url] = [readFileSync('src/' + file, 'utf8'), type + '; charset=utf-8'];
}

// 1. Cloudflare Worker / Sites server bundle
mkdirSync('dist/server', { recursive: true });
writeFileSync(
  'dist/server/index.js',
  'const assets = ' + JSON.stringify(assets) + ';\n' + readFileSync('src/worker.js', 'utf8')
);

// 2. GitHub Pages static bundle in docs/
mkdirSync('docs', { recursive: true });
for (const [, file] of files) {
  cpSync('src/' + file, 'docs/' + file);
}
writeFileSync('docs/.nojekyll', '');

// 3. Standalone single-file HTML for local file:// & direct sharing
const stripModuleSyntax = src =>
  src
    .replace(/^import\s+[\s\S]*?from\s+['"]\.\/[^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '');

const html = readFileSync('src/index.html', 'utf8');
const css = readFileSync('src/style.css', 'utf8');
const modelJs = stripModuleSyntax(readFileSync('src/model.js', 'utf8'));
const storageJs = stripModuleSyntax(readFileSync('src/storage.js', 'utf8'));
const appJs = stripModuleSyntax(readFileSync('src/app.js', 'utf8'));

const bundledScript = `(() => {\n'use strict';\n${modelJs}\n\n${storageJs}\n\n${appJs}\n})();`
  .replace(/<\/script/gi, '<\\/script');

const standaloneHtml = html
  .replace('<link rel="stylesheet" href="./style.css">', `<style>\n${css}\n</style>`)
  .replace('<script type="module" src="./app.js"></script>\n', '')
  .replace('</body>', `<script>\n${bundledScript}\n</script>\n</body>`);

const standaloneTargets = [
  '/Users/mac2026/Desktop/大润发物流BD财务BP工作台.html',
  '/Users/mac2026/sites/rtmart-bd-delivery/大润发物流BD财务BP工作台.html'
];

for (const target of standaloneTargets) {
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, standaloneHtml, 'utf8');
}

console.log('Built dist/server/index.js, docs/ (GitHub Pages), and standalone HTML files.');
