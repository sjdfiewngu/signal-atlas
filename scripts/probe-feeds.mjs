import { writeFileSync } from 'node:fs';
const FEEDS = {
  'sspai': 'https://sspai.com/feed',
  'gcores': 'https://www.gcores.com/rss',
  'thepaper-feedx': 'https://feedx.net/rss/thepaper.xml',
  'jiemian': 'https://www.jiemian.com/rss/',
  'yicai': 'https://www.yicai.com/rss/',
  'nbd': 'http://www.nbd.com.cn/rss/',
  'eeo': 'http://www.eeo.com.cn/rss/',
  '21jingji': 'https://www.21jingji.com/rss/',
  'gmw': 'https://www.gmw.cn/rss/gmw.xml',
  'people-culture': 'http://culture.people.com.cn/rss/culture.xml',
  'guancha': 'https://www.guancha.cn/rss/',
  'bjnews': 'https://www.bjnews.com.cn/rss/',
  'neweekly': 'https://www.neweekly.com.cn/rss/',
  'chinadaily-cn': 'https://cn.chinadaily.com.cn/rss/',
  'xinhua': 'http://www.xinhuanet.com/rss/',
  'nikkei-asia': 'https://asia.nikkei.com/rss/feed/nar',
  'nikkei-asia-2': 'https://asia.nikkei.com/rss/feed/nar'
};
const out = [];
for (const [k, u] of Object.entries(FEEDS)) {
  try {
    const headers = k.startsWith('nikkei') ? { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36', Accept: '*/*' } : { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36' };
    const r = await fetch(u, { headers, signal: AbortSignal.timeout(15000) });
    const t = await r.text();
    const n = (t.match(/<item(?:\s[^>]*)?>/gi) || []).length;
    const n2 = (t.match(/<entry(?:\s[^>]*)?>/gi) || []).length;
    let extra = '';
    if (k === 'nikkei-asia') {
      const b = [...t.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
      const first = b[0] || '';
      extra = ` blocks=${b.length} tags=${[...first.matchAll(/<([a-z:]+)[\s>]/gi)].map((m) => m[1]).join(',')}`;
    }
    out.push(`${r.ok ? 'OK ' : 'ERR'} ${r.status} items=${n} entries=${n2} len=${t.length}${extra} | ${k}`);
  } catch (e) { out.push(`FAIL ${e.name} ${e.cause?.code || ''} | ${k}`); }
}
writeFileSync('probe-result.txt', out.join('\n') + '\n');
