// 在網頁檔案的引用網址加上版本號（?v=xxxx），讓手機瀏覽器每次更新後一定抓到新檔案，
// 不會沿用快取裡的舊設定。內容沒變時版本號也不變，可以重複執行。
// 用法：npm run stamp（push 之前執行）
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const root = new URL('..', import.meta.url);
const jsDir = new URL('js/', root);
const jsFiles = readdirSync(jsDir).filter((f) => f.endsWith('.js')).sort();
const VERSIONED = /(\bfrom\s+'|\bimport\s+')(\.\/[\w-]+\.js)(?:\?v=\w+)?'/g;
const strip = (text) => text.replace(VERSIONED, "$1$2'");

const hash = createHash('sha256');
for (const f of jsFiles) hash.update(f).update(strip(readFileSync(new URL(f, jsDir), 'utf8')));
hash.update(readFileSync(new URL('css/style.css', root), 'utf8'));
const version = hash.digest('hex').slice(0, 10);

let changed = 0;
for (const f of jsFiles) {
  const url = new URL(f, jsDir);
  const before = readFileSync(url, 'utf8');
  const after = before.replace(VERSIONED, `$1$2?v=${version}'`);
  if (after !== before) {
    writeFileSync(url, after);
    changed++;
  }
}
const indexUrl = new URL('index.html', root);
const html = readFileSync(indexUrl, 'utf8');
const newHtml = html
  .replace(/href="css\/style\.css(?:\?v=\w+)?"/, `href="css/style.css?v=${version}"`)
  .replace(/src="js\/app\.js(?:\?v=\w+)?"/, `src="js/app.js?v=${version}"`);
if (newHtml !== html) {
  writeFileSync(indexUrl, newHtml);
  changed++;
}
console.log(`版本號 ${version}（更新了 ${changed} 個檔案）`);
