import { writeFileSync } from 'node:fs';
const FEEDS = {
  '36kr': 'https://36kr.com/feed',
  'ifanr': 'https://www.ifanr.com/feed',
  'tmtpost': 'https://www.tmtpost.com/rss.xml',
  'leiphone': 'https://www.leiphone.com/feed',
  'qbitai': 'https://www.qbitai.com/feed',
  'jiqizhixin': 'https://www.jiqizhixin.com/rss',
  'thepaper-feedx': 'https://feedx.net/rss/thepaper.xml',
  'zaobao-china': 'https://www.zaobao.com.sg/rss/realtime/china',
  'zaobao-world': 'https://www.zaobao.com.sg/rss/realtime/world',
  'nikkei-cn': 'https://cn.nikkei.com/rss.html',
  'huxiu': 'https://www.huxiu.com/rss/0.xml',
  'nikkei-asia': 'https://asia.nikkei.com/rss/feed/nar'
};
const out = [];
for (const [k, u] of Object.entries(FEEDS)) {
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36' }, signal: AbortSignal.timeout(15000) });
    const t = await r.text();
    const n = (t.match(/<item[\s>]/gi) || []).length;
    const n2 = (t.match(/<entry[\s>]/gi) || []).length;
    out.push(`${r.ok ? 'OK ' : 'ERR'} ${r.status} items=${n} entries=${n2} len=${t.length} | ${k}`);
    if (k === 'nikkei-asia') writeFileSync('nikkei-head.txt', t.slice(0, 2600));
  } catch (e) { out.push(`FAIL ${e.name} | ${k}`); }
}
writeFileSync('probe-result.txt', out.join('\n') + '\n');
