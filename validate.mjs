// 校验 signals.json 的自洽性：评分公式、权重合计、关联对称、排序与字段完整。
// 用法：node validate.mjs
import { readFileSync, existsSync } from 'node:fs';

const data = JSON.parse(readFileSync(new URL('./signals.json', import.meta.url), 'utf8'));
const errors = [];
const fail = (msg) => errors.push(msg);
const dims = data?.meta?.scoring?.dimensions || [];
const dimByKey = Object.fromEntries(dims.map((d) => [d.key, d]));

function computeSourceScore(signal) {
  const dim = dimByKey.source;
  const ev = signal.source?.evidence;
  if (!dim || !ev) return null;
  const parts = [];
  for (const sub of dim.subitems || []) {
    const anchor = (sub.anchors || []).find((a) => a.key === ev[sub.key]);
    if (!anchor) return null;
    parts.push({ key: sub.key, anchorLabel: anchor.label, points: anchor.points, max: sub.max });
  }
  return { total: parts.reduce((n, p) => n + p.points, 0), parts };
}

function anchorRangeOk(dim, score) {
  // 政策影响 / 市场敏感度：得分须落在某个锚点区间内，且区间覆盖 0..max
  for (const a of dim.anchors || []) {
    const [lo, hi] = a.range.replace('–', '-').split('-').map(Number);
    if (score >= lo && score <= hi) return true;
  }
  return false;
}

const ids = data.signals.map((s) => s.id);
if (new Set(ids).size !== ids.length) fail('信号 id 存在重复');
const byId = new Map(data.signals.map((s) => [s.id, s]));

// 1) 维度满分 / 权重合计 / 锚点一致性
for (const dim of dims) {
  const parts = dim.subitems
    ? dim.subitems.map((x) => x.max)
    : (dim.anchors || []).map((a) => Number(String(a.range).split('–').pop()));
  const sum = parts.reduce((n, v) => n + (Number(v) || 0), 0);
  if (dim.subitems && sum !== dim.max) fail(`维度 ${dim.label} 子项满分之和 ${sum} ≠ ${dim.max}`);
  if (!dim.subitems && Math.max(...parts) !== dim.max) fail(`维度 ${dim.label} 锚点最高分 ${Math.max(...parts)} ≠ ${dim.max}`);
}
const weightMax = data.signals[0].weightBreakdown.reduce((n, f) => n + f.max, 0);
if (weightMax !== 100) fail(`权重满分合计 ${weightMax} ≠ 100`);

for (const s of data.signals) {
  const bd = s.weightBreakdown || [];
  if (bd.length !== dims.length) fail(`${s.id}: 权重构成项数 ${bd.length} ≠ 维度数 ${dims.length}`);
  for (const dim of dims) {
    const f = bd.find((x) => x.key === dim.key);
    if (!f) { fail(`${s.id}: 缺少维度 ${dim.label}`); continue; }
    if (f.label !== dim.label) fail(`${s.id}: 维度名 ${f.label} ≠ ${dim.label}`);
    if (f.max !== dim.max) fail(`${s.id}: ${f.label} 满分 ${f.max} ≠ ${dim.max}`);
    if (!(Number.isInteger(f.score) && f.score >= 0 && f.score <= f.max)) fail(`${s.id}: ${f.label} 得分 ${f.score} 越界`);
    const anchorScores = (dim.anchors || []).map((a) => Number(String(a.range).split('–').pop()));
    if (f.score > 0 && anchorScores.length && !anchorRangeOk(dim, f.score)) fail(`${s.id}: ${f.label} ${f.score} 不落在任何锚点区间`);
  }
  const sum = bd.reduce((n, f) => n + f.score, 0);
  if (sum !== s.weight) fail(`${s.id}: 构成之和 ${sum} ≠ weight ${s.weight}`);
  // 信源充分度必须由 evidence 算出并与数据一致
  const res = computeSourceScore(s);
  if (!res) fail(`${s.id}: source.evidence 缺失或不符合评分规则`);
  else {
    const f = bd.find((x) => x.key === 'source');
    if (res.total !== f.score) fail(`${s.id}: 按属性算出的信源充分度 ${res.total} ≠ 数据中的 ${f.score}`);
    if (res.total > (dimByKey.source?.max ?? 0)) fail(`${s.id}: 信源充分度超过满分`);
  }
  if (!s.source?.evidence?.basis) fail(`${s.id}: 缺少来源评估依据 basis`);
  if (s.source?.lang && !['zh', 'en'].includes(s.source.lang)) fail(`${s.id}: 来源语言 ${s.source.lang} 不在 zh/en 内`);
  if (!s.source?.region) fail(`${s.id}: 缺少来源地区 region`);
  if (s.source?.lang === 'en') {
    if (!s.source.articleTitle) fail(`${s.id}: 英文来源缺少原文标题`);
    if (s.source.translated && !/[\u4e00-\u9fff]/.test(s.title)) fail(`${s.id}: 标记为已翻译但标题不含中文`);
    if (s.source.translated && !s.source.originalSummary) fail(`${s.id}: 英文来源缺少原文摘要 originalSummary`);
  }
  if (String(s.shortTitle || '').length > 8) fail(`${s.id}: 短标题超过 8 字`);
  if (!s.source?.url?.startsWith('https://') || !s.source?.verified) fail(`${s.id}: 来源链接缺失或未核验`);
}

// 2) 关联对称性 + 路径数
const seen = new Set();
for (const s of data.signals) {
  for (const r of s.related || []) {
    const other = byId.get(r.id);
    if (!other) { fail(`${s.id}: 关联指向不存在的 ${r.id}`); continue; }
    const back = (other.related || []).find((x) => x.id === s.id);
    if (!back) fail(`${s.id} ↔ ${r.id}: 关联不对称`);
    else if (back.strength !== r.strength || back.label !== r.label) fail(`${s.id} ↔ ${r.id}: 强度或标签不一致`);
    if (![1, 2, 3].includes(r.strength)) fail(`${s.id} → ${r.id}: 强度 ${r.strength} 不在 1–3`);
    if (!r.label) fail(`${s.id} → ${r.id}: 缺少关系标签`);
    seen.add([s.id, r.id].sort().join('|'));
  }
}
const degree = Object.fromEntries(data.signals.map((s) => [s.id, (s.related || []).length]));

// 3) 排序（权重降序 + 同分按政策影响→信源充分度→市场敏感度）
const sorted = [...data.signals].sort((a, b) => b.weight - a.weight
  || bdScore(b, 'policy') - bdScore(a, 'policy')
  || bdScore(b, 'source') - bdScore(a, 'source')
  || bdScore(b, 'market') - bdScore(a, 'market'));
function bdScore(s, k) { return (s.weightBreakdown || []).find((f) => f.key === k)?.score ?? 0; }

// 4) history.json 归档结构（存在时校验）
const historyPath = new URL('./history.json', import.meta.url);
let historyDays = 0;
if (existsSync(historyPath)) {
  const history = JSON.parse(readFileSync(historyPath, 'utf8'));
  const days = Array.isArray(history.days) ? history.days : [];
  historyDays = days.length;
  const seenDates = new Set();
  const currentDate = data.meta?.snapshot ? new Date(data.meta.snapshot).getTime() + 8 * 3600000 : null;
  const currentKey = currentDate ? new Date(currentDate).toISOString().slice(0, 10) : null;
  for (const day of days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date || '')) fail(`history: 日期格式不正确 ${day.date}`);
    if (seenDates.has(day.date)) fail(`history: 日期重复 ${day.date}`);
    seenDates.add(day.date);
    if (day.date === currentKey) fail(`history: 不应包含与当前快照同日的归档 ${day.date}`);
    if (!Array.isArray(day.signals) || !day.signals.length) fail(`history: ${day.date} 缺少信号列表`);
    for (const s of day.signals || []) {
      if (!s.id || !s.domain || !s.title || !s.source?.url?.startsWith('https://')) fail(`history: ${day.date} 存在字段不完整的信号 ${s.id || s.title}`);
    }
  }
  const sorted = [...days].sort((a, b) => b.date.localeCompare(a.date));
  if (days.some((d, i) => d.date !== sorted[i].date)) fail('history: days 未按日期倒序');
  if (history.meta && history.meta.days !== undefined && history.meta.days !== days.length) fail('history: meta.days 与 days 数量不一致');
}

// 5) threads.json 事件线（存在时校验；由 scripts/crawl.mjs 生成）
const STAGE_LABELS = { proposed: '提出/酝酿', adopted: '通过/签署', effective: '生效/实施', ended: '中止/废止', followup: '后续进展', ongoing: '持续跟踪' };
let threadCount = 0;
let multiThreadCount = 0;
let threadList = [];
const threadsPath = new URL('./threads.json', import.meta.url);
if (!existsSync(threadsPath)) {
  fail('缺少 threads.json（事件线），请运行 node scripts/rebuild-threads.mjs');
} else {
  const doc = JSON.parse(readFileSync(threadsPath, 'utf8'));
  const list = Array.isArray(doc.threads) ? doc.threads : [];
  threadList = list;
  const allSignals = new Map();
  for (const s of data.signals) allSignals.set(s.id, { ...s, day: data.meta?.snapshot ? new Date(new Date(data.meta.snapshot).getTime() + 8 * 3600000).toISOString().slice(0, 10) : null });
  if (existsSync(historyPath)) {
    const history = JSON.parse(readFileSync(historyPath, 'utf8'));
    for (const day of history.days || []) for (const s of day.signals || []) allSignals.set(s.id, { ...s, day: day.date });
  }
  const seenThreadIds = new Set();
  let itemsTotal = 0;
  for (const th of list) {
    if (!th.id || seenThreadIds.has(th.id)) fail(`threads: id 缺失或重复 ${th.id}`);
    seenThreadIds.add(th.id);
    if (!th.title) fail(`threads: ${th.id} 缺少标题`);
    if (String(th.title).length > 24) fail(`threads: ${th.id} 标题过长（${th.title}）`);
    if (!Array.isArray(th.anchors) || !th.anchors.length) fail(`threads: ${th.id} 缺少主体 / 政策锚点`);
    if (!Array.isArray(th.themes)) fail(`threads: ${th.id} 缺少 themes`);
    if (!STAGE_LABELS[th.stage]) fail(`threads: ${th.id} 阶段 ${th.stage} 不合法`);
    if (STAGE_LABELS[th.stage] !== th.stageLabel) fail(`threads: ${th.id} 阶段标签 ${th.stageLabel} 与 ${th.stage} 不一致`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(th.firstSeen || '') || !/^\d{4}-\d{2}-\d{2}$/.test(th.lastSeen || '')) fail(`threads: ${th.id} 日期格式不正确`);
    if (th.firstSeen > th.lastSeen) fail(`threads: ${th.id} firstSeen 晚于 lastSeen`);
    const items = Array.isArray(th.items) ? th.items : [];
    if (!items.length) fail(`threads: ${th.id} 没有证据条目`);
    if (th.evidenceCount !== items.length) fail(`threads: ${th.id} evidenceCount ${th.evidenceCount} ≠ 条目数 ${items.length}`);
    if (th.coverageDays !== new Set(items.map((i) => i.date)).size) fail(`threads: ${th.id} coverageDays 与日期去重数不一致`);
    let prevDate = '';
    for (const it of items) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(it.date || '')) fail(`threads: ${th.id} 条目日期格式不正确 ${it.date}`);
      if (it.date < prevDate) fail(`threads: ${th.id} 条目未按日期升序`);
      if (it.date < th.firstSeen || it.date > th.lastSeen) fail(`threads: ${th.id} 条目日期 ${it.date} 超出线的时间范围`);
      prevDate = it.date;
      if (!STAGE_LABELS[it.stage]) fail(`threads: ${th.id} 条目阶段 ${it.stage} 不合法`);
      if (STAGE_LABELS[it.stage] !== it.stageLabel) fail(`threads: ${th.id} 条目阶段标签不一致`);
      const src = allSignals.get(it.signalId);
      if (!src) { fail(`threads: ${th.id} 引用了不存在的信号 ${it.signalId}`); continue; }
      if (src.day !== it.date) fail(`threads: ${th.id} 条目 ${it.signalId} 日期 ${it.date} 与信号所属 ${src.day} 不一致`);
      if (src.shortTitle !== it.shortTitle || src.domain !== it.domain || src.weight !== it.weight) fail(`threads: ${th.id} 条目 ${it.signalId} 的短标题/领域/权重与信号不一致`);
      itemsTotal += 1;
    }
  }
  const sortedThreads = [...list].sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)) || b.evidenceCount - a.evidenceCount);
  if (list.some((t, i) => t.id !== sortedThreads[i].id)) fail('threads: 未按最近更新倒序');
  if (doc.meta) {
    if (doc.meta.threads !== list.length) fail('threads: meta.threads 与数量不一致');
    if (doc.meta.multiItemThreads !== list.filter((t) => t.evidenceCount > 1).length) fail('threads: meta.multiItemThreads 与数量不一致');
    if (doc.meta.items !== itemsTotal) fail('threads: meta.items 与条目总数不一致');
  }
  threadCount = list.length;
  multiThreadCount = list.filter((t) => t.evidenceCount > 1).length;
}

// 6) 事件线后续进展名额：16 条主名额（4 领域 × 4）+ 最多 4 条 followUp，且 followUp 必须挂在跨日事件线上
{
  const FOLLOWUP_MAX = 4;
  const followUps = data.signals.filter((s) => s.followUp);
  if (followUps.length > FOLLOWUP_MAX) fail(`followUp: 后续进展 ${followUps.length} 条超过上限 ${FOLLOWUP_MAX}`);
  if (data.meta?.followUpCount !== undefined && data.meta.followUpCount !== followUps.length) fail(`followUp: meta.followUpCount ${data.meta.followUpCount} ≠ ${followUps.length}`);
  for (const d of ['politics', 'economy', 'tech', 'culture']) {
    const main = data.signals.filter((s) => s.domain === d && !s.followUp);
    if (main.length !== 4) fail(`followUp: 领域 ${d} 主名额 ${main.length} 条（应为 4 条）`);
  }
  const mainTotal = data.signals.filter((s) => !s.followUp).length;
  if (mainTotal !== 16) fail(`followUp: 主名额合计 ${mainTotal} 条（应为 16 条）`);
  const inMultiThread = new Set();
  for (const th of threadList) if ((th.evidenceCount || 0) > 1) th.items.forEach((it) => inMultiThread.add(it.signalId));
  for (const s of followUps) {
    if (!inMultiThread.has(s.id)) fail(`followUp: ${s.id} 标记为后续进展但不在任何跨日事件线里`);
    if (!s.source?.evidence?.basis?.includes('后续进展')) fail(`followUp: ${s.id} 的 evidence.basis 缺少后续进展说明`);
  }
}

// 输出摘要
const sourceNames = [...new Set(data.signals.map((s) => s.source?.name).filter(Boolean))];
const regions = [...new Set(data.signals.map((s) => s.source?.region).filter(Boolean))];
const translated = data.signals.filter((s) => s.source?.lang === 'en' && s.source.translated).length;
const enCount = data.signals.filter((s) => s.source?.lang === 'en').length;
console.log(`信号 ${data.signals.length} 条 · 来源 ${sourceNames.length} 家 / ${regions.length} 个地区（英文 ${enCount} 条，已译 ${translated} 条） · 关联 ${seen.size} 条 · 维度 ${dims.length} 个 · 历史归档 ${historyDays} 天 · 事件线 ${threadCount} 条（跨日 ${multiThreadCount} 条）`);
console.log('维度占比:', dims.map((d) => `${d.label} ${d.max}`).join(' / '), '=', weightMax);
console.table(sorted.map((s, i) => ({
  '#': i + 1,
  id: s.id,
  权重: s.weight,
  信源充分度: `${bdScore(s, 'source')}/40`,
  政策影响: `${bdScore(s, 'policy')}/35`,
  市场敏感度: `${bdScore(s, 'market')}/25`,
  升降: s.weight - s.previousWeight,
  路径: degree[s.id]
})));

if (errors.length) {
  console.error(`\n校验失败 ${errors.length} 项:`);
  errors.forEach((e) => console.error(' - ' + e));
  process.exit(1);
}
console.log('\n校验通过：评分公式、权重合计、信源属性算分、锚点区间、关联对称性、历史归档与事件线均一致。');
