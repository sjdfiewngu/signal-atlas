// 仅重建 threads.json（事件线），不抓取。
// 用法：node scripts/rebuild-threads.mjs
// 适用场景：改了事件线规则、或想从现有 signals.json + history.json 重新归并时。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildThreads, THREAD_WINDOW_DAYS } from './crawl.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f, fallback) => {
  const p = path.join(ROOT, f);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback;
};
const current = read('signals.json', null);
if (!current) throw new Error('缺少 signals.json');
const history = read('history.json', { days: [] });
const today = current.meta?.snapshot ? current.meta.snapshot.slice(0, 10) : null;

const days = [
  ...(history.days || []).map((d) => ({ date: d.date, signals: d.signals || [] })).filter((d) => d.date !== today),
  ...(today ? [{ date: today, signals: current.signals || [] }] : [])
];
const threads = buildThreads(days);
const multi = threads.filter((t) => t.evidenceCount > 1);
const doc = {
  meta: {
    updatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    windowDays: THREAD_WINDOW_DAYS,
    note: '事件线由 scripts/crawl.mjs 依据「同一主体（机构/公司）+ 同一具体议题」在 30 天内自动归并；只记录首次/最近出现、覆盖天数、证据条数与阶段标签（仅原文出现明确字眼时标注），不做因果推断，也不代表已证实的影响。',
    threads: threads.length,
    multiItemThreads: multi.length,
    items: threads.reduce((n, t) => n + t.evidenceCount, 0)
  },
  threads
};
writeFileSync(path.join(ROOT, 'threads.json'), JSON.stringify(doc, null, 2) + '\n', 'utf8');
console.log(`已重建 threads.json：${threads.length} 条事件线（其中 ${multi.length} 条跨日），覆盖 ${doc.meta.items} 条资讯`);
for (const t of threads.filter((x) => x.evidenceCount > 1)) {
  console.log(`  [${t.evidenceCount}] ${t.title} · ${t.stageLabel} · ${t.firstSeen} → ${t.lastSeen}（覆盖 ${t.coverageDays} 天）`);
  t.items.forEach((i) => console.log(`        ${i.date} ${i.stageLabel.padEnd(6)} ${i.shortTitle} | ${i.title.slice(0, 34)}`));
}
