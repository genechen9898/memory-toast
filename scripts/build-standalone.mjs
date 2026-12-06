// 產生可直接用瀏覽器開啟（file://）的離線預覽版 standalone.html
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = new URL('..', import.meta.url);
const result = await build({
  entryPoints: [new URL('js/standalone-entry.js', root).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
  bundle: true,
  format: 'iife',
  target: ['es2020'],
  write: false,
  minify: false,
  legalComments: 'none',
  logLevel: 'error',
  // 網頁版的 import 帶有 ?v= 版本號（防快取），打包時去掉
  plugins: [
    {
      name: 'strip-version',
      setup(b) {
        b.onResolve({ filter: /\?v=\w+$/ }, (args) => ({ path: path.resolve(args.resolveDir, args.path.replace(/\?v=\w+$/, '')) }));
      },
    },
  ],
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\/script');
// 字型直接內嵌（離線版不能連任何網址）
const css = readFileSync(new URL('css/style.css', root), 'utf8').replace(/url\("\.\.\/fonts\/([\w.-]+\.woff2)"\)/g, (_, f) => `url("data:font/woff2;base64,${readFileSync(new URL(`fonts/${f}`, root)).toString('base64')}")`);
let html = readFileSync(new URL('index.html', root), 'utf8');
// 離線版：禁止任何網路連線
html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'">`);
html = html.replace('<title>記憶烤吐司</title>', '<title>記憶烤吐司（離線預覽版）</title>');
html = html.replace(/<link rel="stylesheet" href="css\/style\.css(?:\?v=\w+)?">/, () => `<style>\n${css}\n</style>`);
html = html.replace(/<script type="module" src="js\/app\.js(?:\?v=\w+)?"><\/script>/, () => `<script>\n${js}\n</script>`);
html = html.replace('<html lang="zh-Hant-TW">', '<html lang="zh-Hant-TW">\n<!-- 自動產生：npm run build:standalone。請勿直接修改。 -->');
writeFileSync(new URL('standalone.html', root), html);
console.log(`已產生 standalone.html（${(html.length / 1024).toFixed(0)} KB）`);
