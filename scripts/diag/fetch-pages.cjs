// 一時的な確認用: 公式ページを名乗り付きの普通のブラウザで取得して保存する（作業ブランチ専用・マージしない）
const fs = require('fs');
const path = require('path');
const { chromium } = require(path.join(process.cwd(), 'scraper/node_modules/playwright'));
const { createScraperContext, launchArgs } = require('../../scraper/lib/accessPolicy.js');
const urls = fs.readFileSync(process.argv[2], 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
(async () => {
  fs.mkdirSync('diag-out', { recursive: true });
  const browser = await chromium.launch({ args: launchArgs ? launchArgs() : [] });
  for (const [i, u] of urls.entries()) {
    const ctx = await createScraperContext(browser);
    const p = await ctx.newPage();
    try {
      const res = await p.goto(u, { waitUntil: 'networkidle', timeout: 60000 });
      await p.waitForTimeout(1500);
      const html = await p.content();
      const text = await p.evaluate(() => document.body ? document.body.innerText : '');
      const name = String(i).padStart(2, '0') + '_' + u.replace(/^https?:\/\//, '').replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 90);
      fs.writeFileSync(`diag-out/${name}.html`, html);
      fs.writeFileSync(`diag-out/${name}.txt`, text);
      console.log(res && res.status(), u, 'title=', await p.title(), 'textlen=', text.length);
    } catch (e) { console.log('ERR', u, e.message.split('\n')[0]); }
    await ctx.close();
    await new Promise(r => setTimeout(r, 2000));
  }
  await browser.close();
})();
