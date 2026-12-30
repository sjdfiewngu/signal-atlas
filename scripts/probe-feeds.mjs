import { writeFileSync } from 'node:fs';
const out = [];
const r = await fetch('https://asia.nikkei.com/rss/feed/nar', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36' }, signal: AbortSignal.timeout(15000) });
const t = await r.text();
const blocks = [...t.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
out.push(`nikkei status=${r.status} blocks=${blocks.length}`);
if (blocks[0]) out.push('FIRST ITEM:/n' + blocks[0].slice(0, 1200));
for (const [k, u] of Object.entries({ ifanr: 'https://www.ifanr.com/feed', tmtpost: 'https://www.tmtpost.com/rss.xml', qbitai: 'https://www.qbitai.com/feed' })) {
  try {
    const res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36' }, signal: AbortSignal.timeout(15000) });
    const x = await res.text();
    const b = [...x.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
    const pick = (blk, tag) => { const m = blk.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')); return m ? m[1].slice(0, 80) : ''; };
    out.push(`${k}: blocks=${b.length} title=${pick(b[0] || '', 'title')} date=${pick(b[0] || '', 'pubDate') || pick(b[0] || '', 'dc:date')} link=${pick(b[0] || '', 'link')}`);
  } catch (e) { out.push(`${k}: FAIL ${e.name}`); }
}
writeFileSync('probe-result.txt', out.join('\n') + '\n');
