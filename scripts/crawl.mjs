#!/usr/bin/env node
// SIGNAL ATLAS · 每日资讯抓取脚本
// 用法：
//   node scripts/crawl.mjs            # 抓取当天快照；若当天已有快照则跳过
//   node scripts/crawl.mjs --force    # 强制重新抓取当天快照
//   node scripts/crawl.mjs --dry-run  # 只打印候选与结果，不写文件
//
// 流程：
//   1. 拉取配置好的 RSS 源（中国大陆 + 国际中文 + 英文媒体），保留近 30 小时内的条目
//   2. 过滤非战略类/敏感类条目，按关键词归类到 政治 / 经济 / 科技 / 文化
//   3. 每个领域选 4 条（共 16 条）：同领域不重复同一 RSS 源、单一媒体全站最多 2 条、
//      每领域中国大陆来源最多 2 条，保证来源多样性
//   4. 英文条目把标题与摘要机器翻译为中文（保留英文原文标题与摘要）
//   5. 按 meta.scoring 锚点计算权重，按主题关键词自动生成双向关联边
//   6. 把上一份 signals.json 归档进 history.json，再写入新快照

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIGNALS_PATH = path.join(ROOT, 'signals.json');
const HISTORY_PATH = path.join(ROOT, 'history.json');
const THREADS_PATH = path.join(ROOT, 'threads.json');

const FORCE = process.argv.includes('--force');
const DRY = process.argv.includes('--dry-run');
const VERBOSE = process.argv.includes('--verbose');

const TZ_MS = 8 * 3600 * 1000; // UTC+8
const WINDOW_HOURS = 30;
const PER_DOMAIN = 4;
const DOMAINS = ['politics', 'economy', 'tech', 'culture'];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

// tier 取值对应 meta.scoring 的来源层级锚点：first-hand / wire / original / repost / secondhand
const FEEDS = [
  /* ---------------- 中国大陆 ---------------- */
  { key: 'cn-china', label: '中国新闻网·时政', source: '中国新闻网', region: '中国大陆', lang: 'zh', url: 'https://www.chinanews.com.cn/rss/china.xml', domain: 'politics', tier: 'wire' },
  { key: 'cn-world', label: '中国新闻网·国际', source: '中国新闻网', region: '中国大陆', lang: 'zh', url: 'https://www.chinanews.com.cn/rss/world.xml', domain: 'politics', tier: 'wire' },
  { key: 'cn-finance', label: '中国新闻网·财经', source: '中国新闻网', region: '中国大陆', lang: 'zh', url: 'https://www.chinanews.com.cn/rss/finance.xml', domain: 'economy', tier: 'wire' },
  { key: 'cn-culture', label: '中国新闻网·文化', source: '中国新闻网', region: '中国大陆', lang: 'zh', url: 'https://www.chinanews.com.cn/rss/culture.xml', domain: 'culture', tier: 'wire' },
  { key: 'cn-edu', label: '中国新闻网·教育', source: '中国新闻网', region: '中国大陆', lang: 'zh', url: 'https://www.chinanews.com.cn/rss/edu.xml', domain: 'culture', tier: 'wire' },
  { key: 'cn-health', label: '中国新闻网·健康', source: '中国新闻网', region: '中国大陆', lang: 'zh', url: 'https://www.chinanews.com.cn/rss/health.xml', domain: 'culture', tier: 'wire' },
  { key: 'ithome', label: 'IT之家', source: 'IT之家', region: '中国大陆', lang: 'zh', url: 'https://www.ithome.com/rss/', domain: 'tech', tier: 'original' },
  { key: 'ifanr', label: '爱范儿', source: '爱范儿', region: '中国大陆', lang: 'zh', url: 'https://www.ifanr.com/feed', domain: 'tech', tier: 'original' },
  { key: 'tmtpost', label: '钛媒体', source: '钛媒体', region: '中国大陆', lang: 'zh', url: 'https://www.tmtpost.com/rss.xml', domain: 'tech', tier: 'original' },
  { key: 'qbitai', label: '量子位', source: '量子位', region: '中国大陆', lang: 'zh', url: 'https://www.qbitai.com/feed', domain: 'tech', tier: 'original' },
  { key: 'sspai', label: '少数派', source: '少数派', region: '中国大陆', lang: 'zh', url: 'https://sspai.com/feed', domain: 'culture', tier: 'original' },
  { key: 'gcores', label: '机核', source: '机核', region: '中国大陆', lang: 'zh', url: 'https://www.gcores.com/rss', domain: 'culture', tier: 'original' },
  { key: 'huxiu', label: '虎嗅', source: '虎嗅', region: '中国大陆', lang: 'zh', url: 'https://www.huxiu.com/rss/0.xml', domain: 'economy', tier: 'repost' },

  /* ---------------- 国际中文媒体 ---------------- */
  { key: 'nytcn', label: '纽约时报中文网', source: '纽约时报中文网', region: '美国', lang: 'zh', url: 'https://cn.nytimes.com/rss/', domain: 'politics', tier: 'original' },
  { key: 'bbccn', label: 'BBC 中文', source: 'BBC 中文', region: '英国', lang: 'zh', url: 'https://feeds.bbci.co.uk/zhongwen/simp/rss.xml', domain: 'politics', tier: 'original' },
  { key: 'dwcn', label: '德国之声·中文', source: '德国之声', region: '德国', lang: 'zh', url: 'https://rss.dw.com/rdf/rss-chi-all', domain: 'politics', tier: 'original' },
  { key: 'rficn', label: '法国国际广播电台·中文', source: '法国国际广播电台', region: '法国', lang: 'zh', url: 'https://www.rfi.fr/cn/rss', domain: 'politics', tier: 'original' },

  /* ---------------- 英国 ---------------- */
  { key: 'bbc-world', label: 'BBC News·World', source: 'BBC News', region: '英国', lang: 'en', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', domain: 'politics', tier: 'original' },
  { key: 'bbc-business', label: 'BBC News·Business', source: 'BBC News', region: '英国', lang: 'en', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', domain: 'economy', tier: 'original' },
  { key: 'bbc-tech', label: 'BBC News·Technology', source: 'BBC News', region: '英国', lang: 'en', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', domain: 'tech', tier: 'original' },
  { key: 'bbc-culture', label: 'BBC News·Culture', source: 'BBC News', region: '英国', lang: 'en', url: 'https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml', domain: 'culture', tier: 'original' },
  { key: 'ft', label: 'Financial Times', source: 'Financial Times', region: '英国', lang: 'en', url: 'https://www.ft.com/rss/home', domain: 'economy', tier: 'original' },
  { key: 'economist', label: 'The Economist·Business', source: 'The Economist', region: '英国', lang: 'en', url: 'https://www.economist.com/business/rss.xml', domain: 'economy', tier: 'original' },
  { key: 'nature', label: 'Nature', source: 'Nature', region: '英国', lang: 'en', url: 'https://www.nature.com/nature.rss', domain: 'tech', tier: 'original' },

  /* ---------------- 美国 ---------------- */
  { key: 'npr-world', label: 'NPR·World', source: 'NPR', region: '美国', lang: 'en', url: 'https://feeds.npr.org/1004/rss.xml', domain: 'politics', tier: 'original' },
  { key: 'npr-business', label: 'NPR·Business', source: 'NPR', region: '美国', lang: 'en', url: 'https://feeds.npr.org/1006/rss.xml', domain: 'economy', tier: 'original' },
  { key: 'npr-tech', label: 'NPR·Technology', source: 'NPR', region: '美国', lang: 'en', url: 'https://feeds.npr.org/1019/rss.xml', domain: 'tech', tier: 'original' },
  { key: 'npr-arts', label: 'NPR·Arts', source: 'NPR', region: '美国', lang: 'en', url: 'https://feeds.npr.org/1008/rss.xml', domain: 'culture', tier: 'original' },
  { key: 'cnbc-world', label: 'CNBC·World', source: 'CNBC', region: '美国', lang: 'en', url: 'https://www.cnbc.com/id/100727362/device/rss/rss.html', domain: 'economy', tier: 'original' },
  { key: 'cnbc-tech', label: 'CNBC·Tech', source: 'CNBC', region: '美国', lang: 'en', url: 'https://www.cnbc.com/id/19854910/device/rss/rss.html', domain: 'tech', tier: 'original' },
  { key: 'bloomberg-markets', label: 'Bloomberg·Markets', source: 'Bloomberg', region: '美国', lang: 'en', url: 'https://feeds.bloomberg.com/markets/news.rss', domain: 'economy', tier: 'original' },
  { key: 'bloomberg-tech', label: 'Bloomberg·Technology', source: 'Bloomberg', region: '美国', lang: 'en', url: 'https://feeds.bloomberg.com/technology/news.rss', domain: 'tech', tier: 'original' },
  { key: 'bloomberg-politics', label: 'Bloomberg·Politics', source: 'Bloomberg', region: '美国', lang: 'en', url: 'https://feeds.bloomberg.com/politics/news.rss', domain: 'politics', tier: 'original' },
  { key: 'techcrunch', label: 'TechCrunch', source: 'TechCrunch', region: '美国', lang: 'en', url: 'https://techcrunch.com/feed/', domain: 'tech', tier: 'original' },
  { key: 'theverge', label: 'The Verge', source: 'The Verge', region: '美国', lang: 'en', url: 'https://www.theverge.com/rss/index.xml', domain: 'tech', tier: 'original' },
  { key: 'ars', label: 'Ars Technica', source: 'Ars Technica', region: '美国', lang: 'en', url: 'https://feeds.arstechnica.com/arstechnica/index', domain: 'tech', tier: 'original' },
  { key: 'theinformation', label: 'The Information', source: 'The Information', region: '美国', lang: 'en', url: 'https://www.theinformation.com/feed', domain: 'tech', tier: 'original' },
  { key: 'restofworld', label: 'Rest of World', source: 'Rest of World', region: '美国', lang: 'en', url: 'https://restofworld.org/feed/latest/', domain: 'tech', tier: 'original' },
  { key: 'time', label: 'TIME', source: 'TIME', region: '美国', lang: 'en', url: 'https://time.com/feed/', domain: 'culture', tier: 'original' },
  { key: 'variety', label: 'Variety', source: 'Variety', region: '美国', lang: 'en', url: 'https://variety.com/feed/', domain: 'culture', tier: 'original' },
  { key: 'unnews', label: 'UN News', source: '联合国新闻', region: '美国', lang: 'en', url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml', domain: 'politics', tier: 'first-hand' },
  { key: 'sciencedaily', label: 'ScienceDaily', source: 'ScienceDaily', region: '美国', lang: 'en', url: 'https://www.sciencedaily.com/rss/top/science.xml', domain: 'tech', tier: 'repost' },
  { key: 'semafor', label: 'Semafor', source: 'Semafor', region: '美国', lang: 'en', url: 'https://www.semafor.com/rss.xml', domain: 'politics', tier: 'original' },
  { key: 'axios', label: 'Axios', source: 'Axios', region: '美国', lang: 'en', url: 'https://api.axios.com/feed/', domain: 'politics', tier: 'original' },

  /* ---------------- 欧洲 / 中东 / 亚太 / 其他 ---------------- */
  { key: 'aljazeera', label: 'Al Jazeera', source: '半岛电视台', region: '卡塔尔', lang: 'en', url: 'https://www.aljazeera.com/xml/rss/all.xml', domain: 'politics', tier: 'original' },
  { key: 'france24', label: 'France 24', source: 'France 24', region: '法国', lang: 'en', url: 'https://www.france24.com/en/rss', domain: 'politics', tier: 'original' },
  { key: 'dw-world', label: 'DW·World', source: '德国之声', region: '德国', lang: 'en', url: 'https://rss.dw.com/rdf/rss-en-world', domain: 'politics', tier: 'original' },
  { key: 'dw-business', label: 'DW·Business', source: '德国之声', region: '德国', lang: 'en', url: 'https://rss.dw.com/rdf/rss-en-bus', domain: 'economy', tier: 'original' },
  { key: 'dw-culture', label: 'DW·Culture', source: '德国之声', region: '德国', lang: 'en', url: 'https://rss.dw.com/rdf/rss-en-cul', domain: 'culture', tier: 'original' },
  { key: 'euronews', label: 'Euronews', source: 'Euronews', region: '法国', lang: 'en', url: 'https://www.euronews.com/rss?level=theme&name=news', domain: 'politics', tier: 'original' },
  { key: 'japantimes', label: 'The Japan Times', source: 'The Japan Times', region: '日本', lang: 'en', url: 'https://www.japantimes.co.jp/feed/', domain: 'politics', tier: 'original' },
  { key: 'scmp-china', label: 'SCMP·China', source: 'South China Morning Post', region: '中国香港', lang: 'en', url: 'https://www.scmp.com/rss/4/feed', domain: 'politics', tier: 'original' },
  { key: 'scmp-economy', label: 'SCMP·Economy', source: 'South China Morning Post', region: '中国香港', lang: 'en', url: 'https://www.scmp.com/rss/92/feed', domain: 'economy', tier: 'original' },
  { key: 'scmp-tech', label: 'SCMP·Tech', source: 'South China Morning Post', region: '中国香港', lang: 'en', url: 'https://www.scmp.com/rss/36/feed', domain: 'tech', tier: 'original' },
  { key: 'straitstimes', label: 'The Straits Times·World', source: 'The Straits Times', region: '新加坡', lang: 'en', url: 'https://www.straitstimes.com/news/world/rss.xml', domain: 'politics', tier: 'original' },
  { key: 'cna', label: 'CNA', source: 'CNA', region: '新加坡', lang: 'en', url: 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml', domain: 'politics', tier: 'original' },
  { key: 'thehindu', label: 'The Hindu·International', source: 'The Hindu', region: '印度', lang: 'en', url: 'https://www.thehindu.com/news/international/feeder/default.rss', domain: 'politics', tier: 'original' },
  { key: 'mint', label: 'Mint', source: 'Mint', region: '印度', lang: 'en', url: 'https://www.livemint.com/rss/news', domain: 'economy', tier: 'original' },
  { key: 'globemail', label: 'The Globe and Mail·World', source: 'The Globe and Mail', region: '加拿大', lang: 'en', url: 'https://www.theglobeandmail.com/arc/outboundfeeds/rss/category/world/?outputType=xml', domain: 'politics', tier: 'original' },
  { key: 'cbcworld', label: 'CBC News·World', source: 'CBC News', region: '加拿大', lang: 'en', url: 'https://www.cbc.ca/webfeed/rss/rss-world', domain: 'politics', tier: 'original' },
  { key: 'abcau', label: 'ABC News·Australia', source: 'ABC News (Australia)', region: '澳大利亚', lang: 'en', url: 'https://www.abc.net.au/news/feed/45924/rss.xml', domain: 'politics', tier: 'original' },
  { key: 'rnz', label: 'RNZ·World', source: 'RNZ', region: '新西兰', lang: 'en', url: 'https://www.rnz.co.nz/rss/world.xml', domain: 'politics', tier: 'original' }
];

// 未识别到具体地点时的兜底城市（按媒体总部所在地）
const HOME_BY_SOURCE = {
  '中国新闻网': '北京', 'IT之家': '北京', '虎嗅': '北京', '爱范儿': '广州', '钛媒体': '北京', '量子位': '北京', '少数派': '深圳', '机核': '北京',
  '纽约时报中文网': '纽约', 'BBC 中文': '伦敦', '德国之声': '柏林', '法国国际广播电台': '巴黎',
  'BBC News': '伦敦', 'Financial Times': '伦敦', 'The Economist': '伦敦', 'Nature': '伦敦',
  'NPR': '华盛顿', 'CNBC': '纽约', 'Bloomberg': '纽约', 'TechCrunch': '旧金山', 'The Verge': '纽约', 'Ars Technica': '旧金山',
  'The Information': '旧金山', 'Rest of World': '纽约', 'TIME': '纽约', 'Variety': '洛杉矶', '联合国新闻': '纽约',
  'ScienceDaily': '纽约', 'Semafor': '纽约', 'Axios': '华盛顿',
  '半岛电视台': '多哈', 'France 24': '巴黎', 'Euronews': '巴黎',
  'Nikkei Asia': '东京', 'The Japan Times': '东京', 'South China Morning Post': '香港', 'The Straits Times': '新加坡', 'CNA': '新加坡',
  'The Hindu': '新德里', 'Mint': '新德里', 'The Globe and Mail': '多伦多', 'CBC News': '多伦多', 'ABC News (Australia)': '悉尼', 'RNZ': '惠灵顿'
};
FEEDS.forEach((f) => { f.home = HOME_BY_SOURCE[f.source] || '北京'; });

/* ------------------------------------------------------------------ */
/* 文本工具                                                            */
/* ------------------------------------------------------------------ */

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', mdash: '—', ndash: '–', hellip: '…', middot: '·'
};

function decodeEntities(input) {
  return String(input || '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    const hit = NAMED_ENTITIES[code.toLowerCase()];
    return hit === undefined ? m : hit;
  });
}

function cleanText(input) {
  let s = String(input || '');
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function pad2(n) { return String(n).padStart(2, '0'); }

function tzParts(date) {
  const t = new Date(date.getTime() + TZ_MS);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth() + 1;
  const d = t.getUTCDate();
  return {
    y, m, d,
    hh: t.getUTCHours(),
    mm: t.getUTCMinutes(),
    dateKey: `${y}-${pad2(m)}-${pad2(d)}`,
    time: `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}`
  };
}

function isoUTC8(date) {
  const p = tzParts(date);
  return `${p.dateKey}T${p.time}:${pad2(new Date(date.getTime() + TZ_MS).getUTCSeconds())}+08:00`;
}

function truncateAtSentence(text, max) {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  const cut = Math.max(slice.lastIndexOf('。'), slice.lastIndexOf('！'), slice.lastIndexOf('？'), slice.lastIndexOf('；'));
  if (cut >= max * 0.45) return slice.slice(0, cut + 1);
  return slice.slice(0, max - 1).replace(/[，,、；;：:\s]+$/, '') + '…';
}

function truncateAtSentenceEn(text, max) {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  const cut = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (cut >= max * 0.5) return slice.slice(0, cut + 1).trim();
  const sp = slice.lastIndexOf(' ');
  return (sp > max * 0.6 ? slice.slice(0, sp) : slice).replace(/[,;:\s]+$/, '') + '…';
}

/* ------------------------------------------------------------------ */
/* 英文关键词匹配                                                      */
/* ------------------------------------------------------------------ */

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function isAcronym(w) { return w.length <= 5 && w === w.toUpperCase() && /[A-Z]/.test(w); }
function wordRe(w) { return new RegExp(`\\b${escapeRe(w)}\\b`, isAcronym(w) ? '' : 'i'); }
const RE_CACHE = new Map();
function reFor(w) {
  if (!RE_CACHE.has(w)) RE_CACHE.set(w, wordRe(w));
  return RE_CACHE.get(w);
}
function enHits(text, words) { return words.filter((w) => reFor(w).test(text)); }
function enCount(text, words) { return enHits(text, words).length; }

/* ------------------------------------------------------------------ */
/* RSS / Atom 解析                                                     */
/* ------------------------------------------------------------------ */

function pickTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? m[1] : '';
}

function pickLink(block) {
  let link = cleanText(pickTag(block, 'link'));
  if (link && /^https?:\/\//i.test(link)) return link;
  const hrefs = [...block.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]);
  const alt = hrefs.find((tag) => /rel=["']alternate["']/i.test(tag) && /href=/i.test(tag))
    || hrefs.find((tag) => /href=/i.test(tag) && !/rel=["'](self|enclosure|replies)["']/i.test(tag));
  if (!alt) return '';
  const href = alt.match(/href=["']([^"']+)["']/i);
  return href ? decodeEntities(href[1]).trim() : '';
}

function parseFeed(xml, feed) {
  const blocks = [
    ...[...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((m) => m[1]),
    ...[...xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)].map((m) => m[1])
  ];
  const items = [];
  for (const block of blocks) {
    const title = cleanText(pickTag(block, 'title'));
    const link = pickLink(block);
    const rawDate = cleanText(pickTag(block, 'pubDate')) || cleanText(pickTag(block, 'published'))
      || cleanText(pickTag(block, 'updated')) || cleanText(pickTag(block, 'dc:date'))
      || cleanText(pickTag(block, 'date')) || cleanText(pickTag(block, 'issued'));
    const anyDate = rawDate ? null : block.match(/<[a-z0-9:]*date[a-z0-9:]*[^>]*>([^<]{6,60})<\/[a-z0-9:]*date>/i);
    const date = new Date(rawDate || (anyDate ? cleanText(anyDate[1]) : ''));
    if (!title || !link || Number.isNaN(date.getTime())) continue;
    const desc = cleanText(pickTag(block, 'description') || pickTag(block, 'summary') || pickTag(block, 'content') || pickTag(block, 'content:encoded'));
    items.push({ feed, title, link, date, desc });
  }
  return items;
}

async function fetchFeedOnce(feed) {
  const res = await fetch(feed.url, {
    headers: { 'User-Agent': UA, Accept: '*/*' },
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const items = parseFeed(await res.text(), feed);
  if (!items.length) throw new Error('未解析到条目');
  return items;
}

async function fetchFeed(feed) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await fetchFeedOnce(feed);
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 1200));
    }
  }
  throw lastErr;
}

/* ------------------------------------------------------------------ */
/* 过滤与分类                                                          */
/* ------------------------------------------------------------------ */

// 只保留「战略信号」类资讯：避开刑事案件、暴力冲突、灾难伤亡、娱乐八卦与标题党健康贴。
const BLOCK_WORDS = [
  '死亡', '遇难', '身亡', '遗体', '强奸', '猥亵', '卖惨', '自杀', '枪击', '爆炸', '袭击', '被捕', '逮捕',
  '判刑', '获刑', '双开', '落马', '坠亡', '火灾', '车祸', '凶案', '尸体', '毒品', '赌博', '嫖', '虐',
  '受伤', '伤亡', '遇害', '失联', '失踪', '拐卖', '诈骗', '盗窃', '抢劫', '斗殴', '冲突',
  '空难', '坠机', '坍塌', '事故', '健康防护提示', '防护提示', '假期健康',
  '台海', '台湾', '国台办', '台当局', '台官员', '金门', '黄岩岛', '海警', '南海', '主权', '领土',
  '朝鲜', '金正恩', '胡塞', '也门', '导弹', '军事', '战争', '俄乌', '加沙', '以色列', '伊朗', '古巴',
  '抗议', '示威', '骚乱', '政变', '恐怖', '难民', '制裁', '使馆',
  '警惕', '千万别', '误区', '越睡越累', '血管堵不堵', '黄金睡眠', '这三个特征', '这6个', '这3个'
];

const BLOCK_WORDS_EN = [
  'killed', 'killing', 'kills', 'kill', 'dead', 'death', 'deaths', 'dies', 'died', 'murder', 'shooting', 'shooter',
  'stabbing', 'attack', 'attacked', 'attacks', 'war', 'wars', 'missile', 'missiles', 'airstrike', 'airstrikes', 'invasion',
  'protest', 'protests', 'protesters', 'riot', 'riots', 'unrest', 'coup', 'terror', 'terrorist', 'terrorism', 'hostage', 'hostages',
  'crash', 'crashes', 'accident', 'earthquake', 'flood', 'floods', 'wildfire', 'wildfires', 'hurricane', 'typhoon',
  'crime', 'criminal', 'arrested', 'arrest', 'jailed', 'jail', 'sentenced', 'prison', 'drug', 'drugs', 'trafficking',
  'abuse', 'rape', 'suicide', 'missing', 'wounded', 'injured', 'casualties', 'victims', 'funeral', 'obituary',
  'bomb', 'bombing', 'explosion', 'explosions', 'massacre', 'genocide',
  'taiwan', 'south china sea', 'ukraine', 'ukrainian', 'russia', 'russian', 'gaza', 'israel', 'israeli', 'iran', 'iranian',
  'north korea', 'pyongyang', 'hamas', 'hezbollah', 'houthi', 'houthis', 'sanctions', 'sanction', 'embassy',
  'military', 'troops', 'weapons', 'weapon', 'refugee', 'refugees', 'asylum'
];

const SOFT_WORDS = [
  '明星', '八卦', '恋情', '绯闻', '穿搭', '美妆', '星座', '段子', '搞笑', '萌宠', '网红', '探店', '食谱', '养生', '运势', '壁纸', '头像',
  '空调', '冰箱', '洗衣机', '电视', '机箱', '鼠标', '键盘', '耳机', '手表', '手环', '路由器', '新品', '开售', '预售', '首销', '众筹',
  '到手价', '元起', '售价', '优惠', '促销', '降价', '限时', '券后', '折合', '补贴后', '逼疯', '对轰', '吐槽', '离谱', '笑死', '绝了', '真香', '翻车',
  '社区速递', '派友', '开箱', '上手', '图赏', '真机', '渲染图', '徕卡', '周报', '周刊', '播客', '欢迎订阅', '特辑', '订阅', 'App+1', '派早报', '早报', '晚报', '午报', '公开道歉', '咖啡', '婚外情', '诀窍', '王道', '奢侈品', '开云', '古驰', '爱马仕', 'LVMH'
];

const SOFT_WORDS_EN = [
  'celebrity', 'celebrities', 'gossip', 'dating', 'romance', 'fashion', 'beauty', 'makeup', 'horoscope', 'recipe', 'recipes',
  'wellness', 'weight loss', 'best deals', 'deal of the day', 'discount', 'discounts', 'unboxing', 'hands-on', 'review', 'reviews',
  'gift guide', 'black friday', 'cyber monday', 'how to', 'tips', 'in pictures', 'photos', 'quiz', 'crossword', 'puzzle',
  'podcast', 'newsletter', 'live updates', 'live blog', 'watch', 'trailer', 'teaser', 'red carpet', 'kardashian', 'royal family',
  'meghan', 'star wars', 'marvel', 'spoiler', 'recap', 'stream it or skip it',
  'ratings', 'finale', 'episode', 'episodes', 'apologizes', 'apologises', 'apology', 'feud', 'wedding', 'engaged', 'pregnant',
  'avengers', 'actor', 'actress', 'fans', 'petition', 'sequel', 'prequel', 'premiere', 'remake', 'reboot', 'cameo', 'sitcom', 'soap opera', 'influencer',
  'slams', 'blasts', 'mom', 'mother', 'wife', 'husband', 'girlfriend', 'boyfriend', 'divorce', 'check out', 'masterpiece', 'masterpieces', 'reality star',
  'dancers', 'costumes', 'parade', 'carnival', 'hundreds', 'crowds', 'folk festival', 'bearskin', 'festivalgoers',
  'playlist', 'fitness', 'workout', 'viewership'
];

const CULTURE_STRONG = ['博物馆', '文物', '考古', '非遗', '古琴', '电影院', '电影', '票房', '春晚', '分会场', '展览', '艺术', '音乐', '文学', '图书', '游戏', '动漫', '剧集', '演出', '文旅', '旅游', '遗产', '修复', '玉器', '书画', '戏曲', '民俗', '老字号'];

const CULTURE_STRONG_EN = [
  'museum', 'museums', 'heritage', 'archaeology', 'archaeologists', 'excavation', 'art', 'arts', 'artist', 'artists',
  'exhibition', 'exhibitions', 'gallery', 'film', 'films', 'cinema', 'box office', 'movie', 'movies', 'festival', 'festivals',
  'music', 'album', 'albums', 'concert', 'concerts', 'theatre', 'theater', 'literature', 'book', 'books', 'novel', 'novels',
  'author', 'poetry', 'dance', 'opera', 'gaming', 'video game', 'video games', 'anime', 'manga', 'streaming', 'netflix',
  'series', 'television', 'culture', 'cultural', 'unesco', 'relic', 'relics', 'dynasty', 'ancient'
];

const STRATEGIC_WORDS = [
  '政策', '规划', '方案', '意见', '办法', '条例', '法案', '改革', '监管', '标准', '战略', '试点', '示范区',
  '发布', '启动', '实施', '落地', '签署', '合作', '协议', '峰会', '论坛', '会议', '报告', '数据', '预测',
  '突破', '首次', '首个', '研发', '量产', '投产', '开工', '建设', '投资', '融资', '出口', '进口', '关税',
  '央行', '利率', '降息', '加息', '通胀', '汇率', 'GDP', '财政', '消费', '以旧换新', '设备更新',
  '人工智能', 'AI', '大模型', '芯片', '半导体', '算力', '机器人', '具身', '卫星', '航天', '量子', '6G',
  '能源', '石油', '电力', '光伏', '风电', '储能', '抽水蓄能', '绿色', '碳', '气候', '变暖',
  '文化', '电影', '票房', '演出', '展览', '博物馆', '文物', '考古', '非遗', '文旅', '游戏', '动漫', '春晚', '教育', '高校', '科研'
];

const STRATEGIC_WORDS_EN = [
  'policy', 'policies', 'regulation', 'regulations', 'regulator', 'regulators', 'rule', 'rules', 'law', 'laws', 'bill', 'legislation',
  'reform', 'reforms', 'strategy', 'strategic', 'plan', 'plans', 'agreement', 'agreements', 'deal', 'deals', 'treaty', 'summit',
  'framework', 'standard', 'standards', 'launch', 'launches', 'launched', 'unveils', 'unveiled', 'announces', 'announced',
  'report', 'reports', 'data', 'forecast', 'forecasts', 'investment', 'investments', 'funding', 'raises', 'raised', 'acquisition',
  'merger', 'ipo', 'earnings', 'revenue', 'profit', 'profits', 'tariff', 'tariffs', 'export', 'exports', 'import', 'imports',
  'trade', 'central bank', 'interest rate', 'interest rates', 'rate cut', 'rate hike', 'inflation', 'gdp', 'economy', 'economic',
  'budget', 'tax', 'taxes', 'spending', 'AI', 'artificial intelligence', 'chip', 'chips', 'semiconductor', 'semiconductors',
  'model', 'models', 'robot', 'robots', 'robotics', 'satellite', 'satellites', 'space', 'rocket', 'rockets', 'quantum', '6G', '5G',
  'energy', 'oil', 'crude', 'gas', 'power', 'solar', 'wind', 'battery', 'batteries', 'storage', 'renewable', 'renewables', 'green',
  'carbon', 'climate', 'warming', 'emissions', 'museum', 'museums', 'film', 'films', 'box office', 'streaming', 'gaming', 'festival',
  'exhibition', 'heritage', 'archaeology', 'archaeologists', 'university', 'universities', 'research', 'study', 'scientists',
  'discovery', 'breakthrough', 'largest', 'record', 'growth', 'slowdown', 'cuts', 'hike', 'approves', 'approved', 'approval',
  'bans', 'ban', 'probe', 'investigation', 'fine', 'fines', 'lawsuit'
];

const DOMAIN_KEYWORDS = {
  tech: ['人工智能', 'AI', '大模型', '模型', '芯片', '半导体', '算力', '机器人', '具身', '卫星', '航天', 'SpaceX', '火箭', '量子', '6G', '5G', '手机', '操作系统', '自动驾驶', '数据中心', '算法', '光刻', 'GPU', '科技', '研发', '专利', '试验'],
  economy: ['央行', '利率', '降息', '加息', '通胀', '汇率', 'GDP', '关税', '贸易', '出口', '进口', '消费', '投资', '融资', '财政', '税收', '营收', '利润', '股价', '市值', '楼市', '房地产', '制造业', '工业', '能源', '石油', '油价', '黄金', '价格', '涨价', '物流', '港口', '电商', '平台经济', '设备更新', '以旧换新', '信贷', '贷款'],
  culture: ['文化', '电影', '票房', '音乐', '演出', '展览', '博物馆', '文物', '考古', '非遗', '图书', '文学', '游戏', '动漫', '剧集', '综艺', '春晚', '旅游', '文旅', '遗产', '艺术', '教育', '高校', '大学', '学生', '健康', '医学', '疾病', '医院', '医生', '研究'],
  politics: ['政策', '规划', '法案', '条例', '意见', '办法', '通知', '改革', '监管', '标准', '方案', '战略', '国务院', '外交部', '商务部', '发改委', '财政部', '工信部', '教育部', '国家', '欧盟', '议会', '白宫', '政府', '部长', '主席', '总理', '联合国', '峰会', '会谈', '协议', '合作', '签署', '选举', '发布会']
};

const DOMAIN_KEYWORDS_EN = {
  tech: ['AI', 'artificial intelligence', 'chip', 'chips', 'semiconductor', 'semiconductors', 'nvidia', 'openai', 'anthropic', 'google', 'alphabet', 'microsoft', 'apple', 'meta', 'tesla', 'robot', 'robots', 'robotics', 'satellite', 'satellites', 'spacex', 'rocket', 'rockets', 'quantum', '6G', '5G', 'cloud', 'data center', 'data centers', 'data centre', 'data centres', 'algorithm', 'algorithms', 'model', 'models', 'startup', 'startups', 'software', 'hardware', 'cyber', 'technology', 'tech', 'lunar', 'moon', 'mars', 'nasa', 'battery', 'batteries', 'autonomous', 'self-driving', 'GPU', 'computing', 'internet', 'app', 'apps', 'smartphone'],
  economy: ['central bank', 'federal reserve', 'the fed', 'fed', 'ecb', 'bank of japan', 'bank of england', 'interest rate', 'interest rates', 'rate cut', 'rate hike', 'inflation', 'gdp', 'tariff', 'tariffs', 'trade', 'exports', 'imports', 'export', 'import', 'economy', 'economic', 'budget', 'tax', 'taxes', 'fiscal', 'monetary', 'stocks', 'shares', 'markets', 'market', 'earnings', 'revenue', 'profit', 'profits', 'ipo', 'merger', 'acquisition', 'investment', 'investments', 'investors', 'funding', 'oil', 'crude', 'gold', 'prices', 'price', 'manufacturing', 'retail', 'sales', 'consumer', 'consumers', 'bank', 'banks', 'bond', 'bonds', 'yield', 'yields', 'currency', 'yuan', 'dollar', 'euro', 'yen', 'growth', 'slowdown', 'recession'],
  culture: ['film', 'films', 'movie', 'movies', 'box office', 'cinema', 'museum', 'museums', 'art', 'arts', 'artist', 'artists', 'exhibition', 'exhibitions', 'music', 'album', 'concert', 'festival', 'festivals', 'book', 'books', 'literature', 'author', 'novel', 'theatre', 'theater', 'gaming', 'game', 'games', 'streaming', 'netflix', 'series', 'tv', 'television', 'heritage', 'archaeology', 'archaeologists', 'ancient', 'culture', 'cultural', 'university', 'universities', 'education', 'students', 'school', 'schools', 'research', 'scientists', 'study', 'science', 'health', 'medicine', 'disease', 'hospital', 'doctors', 'nobel'],
  politics: ['policy', 'policies', 'government', 'governments', 'minister', 'ministers', 'president', 'prime minister', 'parliament', 'congress', 'senate', 'election', 'elections', 'vote', 'votes', 'law', 'laws', 'bill', 'legislation', 'regulation', 'regulations', 'regulator', 'reform', 'reforms', 'summit', 'agreement', 'agreements', 'deal', 'deals', 'treaty', 'talks', 'meeting', 'white house', 'eu', 'european union', 'commission', 'council', 'court', 'supreme court', 'ruling', 'party', 'coalition', 'cabinet', 'diplomat', 'diplomats', 'diplomacy', 'foreign ministry', 'spokesperson', 'united nations', 'imf', 'world bank', 'oecd', 'cop', 'climate summit', 'lawmakers', 'lawmaker', 'administration', 'capitol', 'kremlin', 'governor']
};

function isBlocked(text, lang) {
  if (lang === 'en') return enHits(text, BLOCK_WORDS_EN).length > 0;
  return BLOCK_WORDS.some((w) => text.includes(w));
}

function classify(item) {
  const text = `${item.title} ${item.desc}`;
  const feedDomain = item.feed.domain;
  const hits = {};
  for (const key of Object.keys(DOMAIN_KEYWORDS)) {
    hits[key] = item.feed.lang === 'en'
      ? enCount(text, DOMAIN_KEYWORDS_EN[key])
      : DOMAIN_KEYWORDS[key].filter((w) => text.includes(w)).length;
  }
  if (feedDomain === 'tech' || feedDomain === 'culture') return feedDomain;
  if (feedDomain === 'economy') {
    return hits.tech >= 2 && hits.tech > hits.economy ? 'tech' : 'economy';
  }
  // 时政/国际源：遇到明确的文化、科技或财经议题时改归到对应领域
  if (hits.politics === 0) {
    if (hits.culture >= 2 && hits.culture >= hits.tech && hits.culture >= hits.economy) return 'culture';
    if (hits.tech >= 1 && hits.tech >= hits.economy) return 'tech';
    if (hits.economy >= 2) return 'economy';
  }
  if (hits.economy >= 3 && hits.politics <= 1) return 'economy';
  if (hits.tech >= 3 && hits.politics === 0) return 'tech';
  return 'politics';
}

function normalizeTitle(title) {
  return title.replace(/^(视频|直播|图解|海报|组图|快讯|独家)[丨|｜:：]\s*/, '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
}

function bigrams(s) {
  const set = new Set();
  for (let i = 0; i < s.length - 1; i += 1) set.add(s.slice(i, i + 2));
  return set;
}

const STOP_EN = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'at', 'by', 'with', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'its', 'it', 'this', 'that', 'after', 'over', 'into', 'amid', 'says', 'say', 'said', 'new', 'will', 'has', 'have', 'had', 'not', 'but', 'than', 'then', 'up', 'down', 'out', 'off', 'about', 'more', 'most', 'can', 'could', 'would', 'should', 'may', 'might', 'their', 'his', 'her', 'they', 'we', 'you', 'he', 'she', 'our', 'your', 'who', 'what', 'when', 'where', 'why', 'how', 'all', 'any', 'some', 'no', 'so', 'if', 'us', 'now', 'first', 'one', 'two', 'three']);

function fingerprint(title, lang) {
  if (lang === 'en') {
    const words = title.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP_EN.has(w));
    return new Set(words);
  }
  return bigrams(normalizeTitle(title));
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
}

// 同一事件常被多家媒体（含中英文）同时报道：用「实体 + 议题」双语概念做跨源去重，
// 两个候选共享 ≥2 个概念且其中至少一个是实体时，只保留分数更高的一条。
const CONCEPTS = [
  { key: 'fed', entity: true, words: ['美联储', 'Fed'] },
  { key: 'ecb', entity: true, words: ['欧洲央行', 'ECB'] },
  { key: 'boj', entity: true, words: ['日本央行', 'BOJ'] },
  { key: 'boe', entity: true, words: ['英国央行', 'BOE'] },
  { key: 'nvidia', entity: true, words: ['英伟达', 'Nvidia'] },
  { key: 'openai', entity: true, words: ['OpenAI'] },
  { key: 'anthropic', entity: true, words: ['Anthropic', 'Claude'] },
  { key: 'spacex', entity: true, words: ['SpaceX'] },
  { key: 'tesla', entity: true, words: ['特斯拉', 'Tesla'] },
  { key: 'apple', entity: true, words: ['苹果', 'Apple'] },
  { key: 'google', entity: true, words: ['谷歌', 'Google', 'Alphabet'] },
  { key: 'microsoft', entity: true, words: ['微软', 'Microsoft'] },
  { key: 'amazon', entity: true, words: ['亚马逊', 'Amazon'] },
  { key: 'huawei', entity: true, words: ['华为', 'Huawei'] },
  { key: 'tsmc', entity: true, words: ['台积电', 'TSMC'] },
  { key: 'samsung', entity: true, words: ['三星', 'Samsung'] },
  { key: 'byd', entity: true, words: ['比亚迪', 'BYD'] },
  { key: 'trump', entity: true, words: ['特朗普', 'Trump'] },
  { key: 'biden', entity: true, words: ['拜登', 'Biden'] },
  { key: 'musk', entity: true, words: ['马斯克', 'Musk'] },
  { key: 'eu', entity: true, words: ['欧盟', 'EU', 'European Union'] },
  { key: 'nato', entity: true, words: ['北约', 'NATO'] },
  { key: 'imf', entity: true, words: ['IMF', '国际货币基金组织'] },
  { key: 'nsa', entity: true, words: ['NSA', '美国国家安全局', '国家安全局'] },
  { key: 'encryption', words: ['加密', 'encryption', 'encrypted', 'cryptography'] },
  { key: 'rate-hike', words: ['加息', 'rate hike', 'hike rates', 'raise rates'] },
  { key: 'rate-cut', words: ['降息', 'rate cut', 'cut rates', 'lower rates'] },
  { key: 'inflation', words: ['通胀', 'inflation'] },
  { key: 'tariff', words: ['关税', 'tariff'] },
  { key: 'ai', words: ['人工智能', 'AI', 'artificial intelligence'] },
  { key: 'chip', words: ['芯片', '半导体', 'chip', 'semiconductor'] },
  { key: 'oil', words: ['原油', '石油', '油价', 'oil', 'crude'] },
  { key: 'gold', words: ['黄金', 'gold'] },
  { key: 'crypto', words: ['比特币', '加密货币', '稳定币', 'bitcoin', 'crypto', 'stablecoin'] },
  { key: 'ev', words: ['电动车', '新能源车', 'electric vehicle', 'EV'] },
  { key: 'satellite', words: ['卫星', 'satellite'] },
  { key: 'robot', words: ['机器人', 'robot', 'robotics'] },
  { key: 'climate', words: ['气候', 'climate'] },
  { key: 'museum', words: ['博物馆', '文物', 'museum', 'heritage'] },
  { key: 'film', words: ['电影', '票房', 'film', 'box office', 'movie'] },
  { key: 'game', words: ['游戏', 'gaming', 'video game'] },
  { key: 'education', words: ['教育', '大学', '高校', 'university', 'education'] }
];

function conceptSet(text) {
  const set = new Set();
  if (!text) return set;
  for (const c of CONCEPTS) {
    if (c.words.some((w) => (isAcronym(w) ? wordRe(w).test(text) : (text.includes(w) || wordRe(w).test(text))))) set.add(c.key);
  }
  return set;
}

const ENTITY_CONCEPTS = new Set(CONCEPTS.filter((c) => c.entity).map((c) => c.key));

function isSameEvent(a, b) {
  if (!a.concepts.size || !b.concepts.size) return false;
  const shared = [...a.concepts].filter((k) => b.concepts.has(k));
  return shared.length >= 2 && shared.some((k) => ENTITY_CONCEPTS.has(k));
}

function candidateScore(c, now) {
  const ageH = Math.max(0, (now - c.date) / 3600000);
  let score = ageH <= 6 ? 10 : ageH <= 12 ? 7 : ageH <= 24 ? 4 : 1;
  const tierBonus = { wire: 4, 'first-hand': 4, original: 3, repost: 2 }[c.feed.tier] || 0;
  if (c.lang === 'en') {
    const len = c.desc.length;
    score += len >= 160 ? 8 : len >= 110 ? 6 : len >= 70 ? 4 : len >= 40 ? 2 : 0;
    const titleHits = enHits(c.title, STRATEGIC_WORDS_EN).length;
    const bodyHits = enHits(c.desc, STRATEGIC_WORDS_EN).length;
    score += Math.min(12, titleHits * 3) + Math.min(4, bodyHits);
    if (c.domain === 'culture') score += Math.min(10, enHits(c.title, CULTURE_STRONG_EN).length * 3);
    score += tierBonus;
    score -= enHits(c.title, SOFT_WORDS_EN).length * 6;
    if (/\?$/.test(c.title) || /\b(live|in pictures|photos|quiz|podcast|newsletter|what we know|how to|explained|review|best of)\b/i.test(c.title)) score -= 5;
    if (c.title.length < 22) score -= 6;
    if (c.title.length > 110) score -= 3;
    return score;
  }
  const len = c.desc.length;
  score += len >= 90 ? 8 : len >= 60 ? 6 : len >= 40 ? 4 : len >= 28 ? 2 : 0;
  const titleHits = STRATEGIC_WORDS.filter((w) => c.title.includes(w)).length;
  const bodyHits = STRATEGIC_WORDS.filter((w) => c.desc.includes(w)).length;
  score += Math.min(12, titleHits * 3) + Math.min(4, bodyHits);
  if (c.domain === 'culture') {
    const cultureHits = CULTURE_STRONG.filter((w) => c.title.includes(w)).length;
    score += Math.min(10, cultureHits * 3);
  }
  score += tierBonus;
  score -= SOFT_WORDS.filter((w) => c.title.includes(w)).length * 6;
  if (/[？?]$/.test(c.title) || /盘点|一览|速览|组图|图集|视频丨|直播|十大/.test(c.title)) score -= 5;
  if (c.title.length < 8) score -= 6;
  if (c.title.length > 55) score -= 3;
  return score;
}

const SHORT_PRIMARY = [
  '设备更新', '以旧换新', '消费贷', '财政贴息', '平台经济', '强制性国家标准', '国家标准', '万国数据', '数据中心', '算力',
  '抽水蓄能', '卫生健康', '自主软件', '国际标准', '厄尔尼诺', '气候风险', '具身模型', '机器人', '大模型', '开源模型',
  '定制芯片', '半导体', 'AI芯片', '芯片', '甲骨文', '博通', '月之暗面', 'Kimi', '小米', '阿里', 'Qwen', '智慧教育', '教育平台',
  '博物馆', '音乐文物', '古琴', '老电影院', '电影院', '春晚', '分会场', '文物', '非遗', '文旅', '票房', '电影', '演出', '展览', '考古',
  '高校', '教育', '央行', '利率', '降息', '加息', '通胀', '汇率', '关税', '贸易', '出口', '进口', '财政', '消费', '投资', '融资',
  '能源', '石油', '光伏', '风电', '储能', '电力', '欧盟', '美国', '日本', '韩国', '东南亚', '中东', '非洲', '印度', '巴西', '英国', '德国', '法国',
  '峰会', '法案', '政策', '规划', '监管', '标准', '改革', '试点', '卫星', '航天', '火箭', '可回收火箭', '量子', '自动驾驶', '新能源', '汽车', '国补',
  '港口', '物流', '电商', '楼市', '股市', '黄金', '油价', '粮食', '农业', '医药', '医院', '健康', '科研', '科技新闻', '英伟达', 'Anthropic',
  /* 国际报道常用词 */
  '美联储', '欧洲央行', '日本央行', '英国央行', '特朗普', '白宫', '国会', '参议院', '众议院', '最高法院', '北约', '联合国',
  '世界银行', '国际货币基金组织', '世贸组织', '欧佩克', '七国集团', '二十国集团', '金砖', '上合', '出口管制', '实体清单',
  '反垄断', '补贴', '预算', '减税', '大选', '选举', '议会', '外交', '国防', '媒体',
  '加拿大', '澳大利亚', '新西兰', '新加坡', '印尼', '越南', '泰国', '马来西亚', '菲律宾', '沙特', '阿联酋', '卡塔尔',
  '土耳其', '埃及', '南非', '阿根廷', '墨西哥', '意大利', '西班牙', '荷兰', '瑞士', '瑞典', '挪威', '波兰', '比利时', '欧洲', '拉美', '全球', '国际',
  '苹果', '谷歌', '微软', '亚马逊', '特斯拉', 'Meta', 'OpenAI', '台积电', '三星', '索尼', '任天堂', '英特尔', 'AMD', '高通', '马斯克', '星链', '软银',
  '腾讯', '华为', '比亚迪', 'DeepSeek', '芯片法案', '人工智能', '比特币', '加密货币', '稳定币', '数字欧元', '天然气', '原油', '电动车', '电池', '核电',
  '氢能', '碳排', '气候大会', '奥运会', '世界杯', '电影节', '流媒体', '游戏', '动漫', '图书', '文学', '大学', '学生', '论文', '医学', '疾病',
  '拍卖', '艺术', '音乐', '剧集', '综艺', '遗产', '文旅', '航空', '航运', '港口', '关税战', '贸易协议', '非农', '就业', '薪资', '财报', '营收', '利润',
  '股价', '市值', '上市', '并购', '重组', '裁员', '招聘', '制造业', '工业', '零售', '消费', '信贷', '贷款', '债券', '收益率', '汇率', '美元', '欧元', '日元', '人民币',
  '黄金', '铜价', '粮价', '房价', '销量', '订单', '产能', '产量', '装机', '发电', '电网', '储能', '氢能', '核聚变', '探月', '登月', '火星', '空间站', '商业航天',
  /* 英文报道机翻后常见主体 */
  'SpaceX', 'OpenAI芯片', 'OpenAI', 'ChatGPT', 'Claude', 'Gemini', 'Grok', 'Netflix', '迪士尼', 'TikTok', 'YouTube', 'Instagram', 'Facebook', 'WhatsApp',
  '华尔街', '奢侈品', '图书馆', '基金会', '收视率', '流媒体', '尼日利亚', '哈瓦那', '肯尼亚', '埃塞俄比亚', '津巴布韦', '委内瑞拉', '哥伦比亚', '秘鲁', '智利',
  '多伦多', '温哥华', '蒙特利尔', '芝加哥', '休斯敦', '波士顿', '迈阿密', '亚特兰大', '达拉斯', '西雅图', '旧金山', '洛杉矶', '纽约', '华盛顿',
  '慕尼黑', '法兰克福', '汉堡', '米兰', '巴塞罗那', '马赛', '里昂', '曼彻斯特', '爱丁堡', '都柏林', '里斯本', '雅典', '布拉格', '布达佩斯', '苏黎世', '鹿特丹', '海牙',
  '大阪', '京都', '名古屋', '横滨', '釜山', '孟买', '班加罗尔', '海得拉巴', '卡拉奇', '达卡', '迪拜', '阿布扎比', '利雅得', '多哈', '德黑兰', '伊斯坦布尔', '开罗', '拉各斯', '内罗毕', '约翰内斯堡',
  '悉尼', '墨尔本', '堪培拉', '惠灵顿', '雅加达', '马尼拉', '河内', '曼谷', '吉隆坡', '金边', '仰光', '科伦坡', '伊斯兰堡',
  '马斯克', '鲍威尔', '拉加德', '库克', '扎克伯格', '黄仁勋', '奥特曼', '莫迪', '马克龙', '拜登', '哈里斯', '石破茂', '斯塔默', '朔尔茨', '梅洛尼',
  '丰田', '本田', '大众', '宝马', '奔驰', '西门子', '空客', '波音', '阿斯麦', 'ASML', '汇丰', '瑞银', '雀巢', '壳牌', '沙特阿美', '摩根大通', '高盛', '贝莱德', '巴菲特',
  '英伟达', '台积电', '特斯拉', '苹果', '谷歌', '微软', '亚马逊', '三星', '索尼', '任天堂', '英特尔', '高通', '博通', '软银', '甲骨文', '星链',
  'CPI', 'PCE', 'PMI', 'GDP', 'IPO', 'AI芯片', '人形机器人', '具身智能', '大模型', '智能体', 'Robotaxi', '自动驾驶', '新能源车', '电动车', '光伏', '储能', '核电', '稀土', '芯片',
  '电费', '燃气费', '水费', '电价', '气价', '油费', '大豆', '农产品', '威尔士', '语言', 'BBC', 'Nvidia', '网络防御', '网络安全', '数据中心', '云计算', '人工智能',
  '气候议程', '气候大会', '气候目标', '气候承诺', '减排目标', '碳排放', '碳关税', '绿色转型', '能源转型', '数字税', '科技巨头', '反垄断', '数据安全',
  'Steam', '反森林砍伐', '森林砍伐', '毁林', '欧盟法案', 'AI法案', '数字市场法', '数字服务法', '芯片法案', '通胀削减法案',
  'Snap', '哈萨克斯坦', '财政规则', '高考', '人民币', '跨境支付', '广西', '敲钟', '开云', '古驰', '太空', '加密标准', '新药研发', '创新药', '新药', '辞职'
];
const SHORT_SECONDARY = [
  '发布', '启动', '落地', '突破', '研发', '量产', '报告', '数据', '预测', '项目', '清单', '资金', '规模', '装机', '订单', '增速', '增长', '降速',
  '价格', '成本', '营收', '利润', '技术', '系统', '平台', '模型', '产业', '企业', '市场', '全球', '国际', '合作', '协议', '修复', '重建', '挑战', '霸主',
  '宣布', '拟', '计划', '考虑', '批准', '通过', '推出', '警告', '呼吁', '要求', '限制', '禁止', '调查', '处罚', '起诉', '裁决', '新规', '新法',
  '草案', '目标', '上调', '下调', '维持', '扩大', '削减', '提高', '降低', '签署', '谈判', '会谈', '加征', '豁免', '延长', '暂停', '重启', '加速'
];

function makeShortTitle(title) {
  const cleaned = title
    .replace(/^[（(【\[][^）)】\]]{1,12}[）)】\]]\s*/, '')
    .replace(/^(视频|直播|图解|海报|组图|快讯|独家)[丨|｜:：]\s*/, '')
    .replace(/^App\+\d+\s*[|｜]\s*/i, '')
    .replace(/^[“"『「][^”"』」]{2,24}[”"』」][，,：:\s]*/, '');
  const collect = (terms) => {
    const hits = [];
    for (const term of terms) {
      const idx = cleaned.indexOf(term);
      if (idx >= 0) hits.push({ term, idx });
    }
    return hits;
  };
  const dedupe = (hits) => {
    const out = [];
    for (const h of hits.sort((a, b) => a.idx - b.idx || b.term.length - a.term.length)) {
      if (out.some((u) => u.term.includes(h.term) || h.term.includes(u.term) || (h.idx < u.idx + u.term.length && u.idx < h.idx + h.term.length))) continue;
      out.push(h);
    }
    return out;
  };
  const primary = dedupe(collect(SHORT_PRIMARY));
  const longest = [...primary].filter((m) => m.term.length <= 8).sort((a, b) => b.term.length - a.term.length || a.idx - b.idx)[0];
  if (longest && longest.term.length >= 6) return longest.term;
  if (primary.length && primary[0].term.length >= 4) return primary[0].term.slice(0, 8);
  const picked = [];
  let len = 0;
  for (const m of primary) {
    if (len + m.term.length > 8) continue;
    picked.push(m); len += m.term.length;
    if (len >= 5) break;
  }
  if (len < 4) {
    const secondary = dedupe(collect(SHORT_SECONDARY));
    for (const m of secondary) {
      if (len + m.term.length > 8) continue;
      if (picked.some((u) => u.term.includes(m.term) || m.term.includes(u.term) || (m.idx < u.idx + u.term.length && u.idx < m.idx + m.term.length))) continue;
      picked.push(m); len += m.term.length;
      if (len >= 4) break;
    }
  }
  if (len >= 3) {
    return picked.sort((a, b) => a.idx - b.idx).map((m) => m.term).join('').slice(0, 8);
  }
  let fallback = cleaned.replace(/[“”"'《》【】（）()：:，,。.！!？?、；;·\s]/g, '');
  fallback = fallback.replace(/^20\d\d年?/, '').replace(/^\d+年/, '');
  return fallback.slice(0, 8) || title.slice(0, 8);
}

// 英文条目在翻译失败时的短标题兜底（中文关键词映射）
const SHORT_EN_MAP = [
  [/\b(fed|federal reserve|powell)\b/i, '美联储'], [/\b(ecb|european central bank)\b/i, '欧洲央行'], [/\b(bank of japan|boj)\b/i, '日本央行'],
  [/\b(bank of england|boe)\b/i, '英国央行'], [/\b(rate cut|cuts? rates|rate cuts|lower rates)\b/i, '降息'], [/\b(rate hike|hikes? rates|raise rates)\b/i, '加息'],
  [/\b(inflation)\b/i, '通胀'], [/\b(tariffs?|trade war)\b/i, '关税'], [/\b(nvidia)\b/i, '英伟达'], [/\b(openai)\b/i, 'OpenAI'],
  [/\b(anthropic)\b/i, 'Anthropic'], [/\b(apple)\b/i, '苹果'], [/\b(google|alphabet)\b/i, '谷歌'], [/\b(microsoft)\b/i, '微软'],
  [/\b(tesla)\b/i, '特斯拉'], [/\b(amazon)\b/i, '亚马逊'], [/\b(meta)\b/i, 'Meta'], [/\b(tsmc)\b/i, '台积电'], [/\b(samsung)\b/i, '三星'],
  [/\b(softbank)\b/i, '软银'], [/\b(trump)\b/i, '特朗普'], [/\b(eu|european union)\b/i, '欧盟'], [/\b(nato)\b/i, '北约'],
  [/\b(united nations|un)\b/i, '联合国'], [/\b(china|chinese|beijing)\b/i, '中国'], [/\b(japan|japanese|tokyo)\b/i, '日本'],
  [/\b(india|indian)\b/i, '印度'], [/\b(south korea|korea|seoul)\b/i, '韩国'], [/\b(uk|britain|british|london)\b/i, '英国'],
  [/\b(germany|german|berlin)\b/i, '德国'], [/\b(france|french|paris)\b/i, '法国'], [/\b(canada|canadian)\b/i, '加拿大'],
  [/\b(australia|australian)\b/i, '澳大利亚'], [/\b(saudi|riyadh)\b/i, '沙特'], [/\b(uae|dubai|abu dhabi)\b/i, '阿联酋'],
  [/\b(qatar|doha)\b/i, '卡塔尔'], [/\b(ai|artificial intelligence)\b/, '人工智能'], [/\b(chips?|semiconductors?)\b/i, '芯片'],
  [/\b(data cent(er|re)s?|cloud)\b/i, '数据中心'], [/\b(robots?|robotics)\b/i, '机器人'], [/\b(satellites?|rockets?|spacex|nasa|moon|mars|lunar)\b/i, '航天'],
  [/\b(quantum)\b/i, '量子'], [/\b(oil|crude|opec)\b/i, '原油'], [/\b(gold)\b/i, '黄金'], [/\b(bitcoin|crypto|stablecoins?)\b/i, '加密'],
  [/\b(batter(?:y|ies)|evs?|electric vehicles?)\b/i, '电池'], [/\b(solar|wind power|renewables?)\b/i, '新能源'], [/\b(climate|cop\d*|emissions)\b/i, '气候'],
  [/\b(museums?|heritage|archaeolog\w*)\b/i, '博物馆'], [/\b(box office|films?|movies?|cinema|hollywood)\b/i, '电影'],
  [/\b(streaming|netflix|disney)\b/i, '流媒体'], [/\b(music|albums?|concerts?|festivals?)\b/i, '音乐'], [/\b(gaming|video games?|esports)\b/i, '游戏'],
  [/\b(universit\w*|education|students?|schools?)\b/i, '教育'], [/\b(research|stud(y|ies)|scientists?|science)\b/i, '科研'],
  [/\b(health|medicine|disease|hospitals?)\b/i, '健康'], [/\b(elections?|votes?|polls?)\b/i, '选举'], [/\b(parliament|congress|senate)\b/i, '议会'],
  [/\b(regulation|regulators?|rules?)\b/i, '监管'], [/\b(laws?|bills?|legislation)\b/i, '法案'], [/\b(earnings|revenue|profits?)\b/i, '财报'],
  [/\b(ipo|listing)\b/i, '上市'], [/\b(merger|acquisition|takeover)\b/i, '并购'], [/\b(energy|power|electricity)\b/i, '能源'],
  [/\b(space|asteroid|orbit)\b/i, '太空'], [/\b(economy|economic|gdp)\b/i, '经济'], [/\b(trade|exports?|imports?)\b/i, '贸易'], [/\b(policy|policies)\b/i, '政策']
];

function makeShortTitleEn(title) {
  const hits = [];
  for (const [re, term] of SHORT_EN_MAP) {
    if (term.length > 8) continue;
    const m = re.exec(title);
    if (m) hits.push({ term, idx: m.index, len: m[0].length });
  }
  hits.sort((a, b) => a.idx - b.idx || b.len - a.len);
  const picked = [];
  let len = 0;
  for (const h of hits) {
    if (len + h.term.length > 8) continue;
    picked.push(h.term); len += h.term.length;
    if (len >= 5) break;
  }
  if (len >= 3) return picked.join('').slice(0, 8);
  const words = title.replace(/[^A-Za-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP_EN.has(w.toLowerCase()));
  return (words.slice(0, 2).join(' ') || title).slice(0, 8);
}

function cleanSummary(desc, title) {
  let t = cleanText(desc);
  if (!t) return title;
  t = t.replace(/^IT之家\s*\d+\s*月\s*\d+\s*日消息[，,]\s*/, '');
  // 虎嗅等公众号转载稿：去掉来源、作者、原标题等头部信息
  t = t.replace(/^本文来自微信公众号[：:]\s*[^，,。]{1,40}[，,]\s*/, '');
  t = t.replace(/^(作者|编辑|出品|监制|主编|记者|实习生|撰文|口述)[：:]\s*[^，,。\s]{1,24}[，,\s]*/g, '');
  t = t.replace(/^(原文)?标题[：:]\s*《[^》]{1,90}》\s*/g, '');
  t = t.replace(/^(原文)?标题[：:]\s*[^。\s]{1,60}\s+/g, '');
  const stripped = t.replace(/^中新(?:网|社)[^。]{0,40}?电\s*(?:（[^）]*）|\([^)]*\))?\s*/, '');
  if (stripped.length >= 24) t = stripped;
  t = t.replace(/^[（(][^）)]{0,30}记者[^）)]*[）)]\s*/, '');
  t = t.replace(/\s+([，。；：、！？）》】])/g, '$1').replace(/([（《【])\s+/g, '$1');
  return truncateAtSentence(t, 150);
}

function cleanSummaryEn(desc) {
  let t = cleanText(desc);
  if (!t) return '';
  t = t.replace(/^(The post|This article|This story)[^.]{0,140}\.(?:\s|$)/i, '');
  t = t.replace(/^\s*(By|Written by|Reporting by|Edited by)\s+[^.|]{2,70}[.|]\s*/i, '');
  t = t.replace(/^\s*(Updated|Published|Posted)\b[^.]{0,50}\.\s*/i, '');
  t = t.replace(/\s*(Continue reading|Read more|Read the full story|Read more at|The post .* appeared first on .*)$/i, '');
  t = t.replace(/\s*\[…\]\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return truncateAtSentenceEn(t, 420);
}

/* ------------------------------------------------------------------ */
/* 机器翻译（英文 → 中文）                                             */
/* ------------------------------------------------------------------ */

async function translateGoogle(text) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error('返回格式异常');
  return data[0].map((seg) => (Array.isArray(seg) ? seg[0] : '')).join('');
}

async function translateMyMemory(text) {
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 480))}&langpair=en|zh-CN`;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const out = data?.responseData?.translatedText;
  if (!out || /MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID/i.test(out)) throw new Error('返回格式异常');
  return out;
}

function looksTranslated(src, out) {
  if (!out) return false;
  const cjk = (out.match(/[\u4e00-\u9fff]/g) || []).length;
  if (cjk < Math.min(4, Math.max(2, Math.round(src.length * 0.04)))) return false;
  if (out.trim().toLowerCase() === src.trim().toLowerCase()) return false;
  return true;
}

async function translateToZh(text) {
  if (!text) return null;
  for (const fn of [translateGoogle, translateMyMemory]) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const out = cleanText(await fn(text));
        if (looksTranslated(text, out)) return out;
      } catch (err) { /* 换下一个通道重试 */ }
    }
  }
  return null;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx;
      idx += 1;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/* ------------------------------------------------------------------ */
/* 地点识别                                                            */
/* ------------------------------------------------------------------ */

const PLACES = [
  { keys: ['北京', '中国', '全国', '我国', '中方', '字节跳动'], name: '北京', region: '东亚', lat: 39.9042, lon: 116.4074, labelSide: 'left' },
  { keys: ['上海', '万国数据'], name: '上海', region: '东亚', lat: 31.2304, lon: 121.4737, labelSide: 'right' },
  { keys: ['广州', '广东'], name: '广州', region: '华南', lat: 23.1291, lon: 113.2644, labelSide: 'bottom' },
  { keys: ['深圳', '华为', '腾讯', '比亚迪'], name: '深圳', region: '华南', lat: 22.5431, lon: 114.0579, labelSide: 'bottom' },
  { keys: ['天津'], name: '天津', region: '华北', lat: 39.3434, lon: 117.3616, labelSide: 'right' },
  { keys: ['杭州', '浙江', '阿里巴巴', '阿里', 'Qwen', 'DeepSeek'], name: '杭州', region: '华东', lat: 30.2741, lon: 120.1551, labelSide: 'right' },
  { keys: ['南京', '江苏'], name: '南京', region: '华东', lat: 32.0603, lon: 118.7969, labelSide: 'left' },
  { keys: ['武汉', '湖北'], name: '武汉', region: '华中', lat: 30.5928, lon: 114.3055, labelSide: 'bottom' },
  { keys: ['成都', '四川'], name: '成都', region: '西南', lat: 30.5728, lon: 104.0668, labelSide: 'left' },
  { keys: ['重庆'], name: '重庆', region: '西南', lat: 29.563, lon: 106.5516, labelSide: 'bottom' },
  { keys: ['西安', '陕西'], name: '西安', region: '西北', lat: 34.3416, lon: 108.9398, labelSide: 'left' },
  { keys: ['哈尔滨', '黑龙江', '东北林业大学'], name: '哈尔滨', region: '东北', lat: 45.8038, lon: 126.535, labelSide: 'right' },
  { keys: ['济南', '山东'], name: '济南', region: '华东', lat: 36.6512, lon: 117.1201, labelSide: 'right' },
  { keys: ['郑州', '河南'], name: '郑州', region: '华中', lat: 34.7466, lon: 113.6254, labelSide: 'left' },
  { keys: ['长沙', '湖南'], name: '长沙', region: '华中', lat: 28.2282, lon: 112.9388, labelSide: 'left' },
  { keys: ['福州', '福建', '厦门'], name: '福州', region: '华东', lat: 26.0745, lon: 119.2965, labelSide: 'right' },
  { keys: ['合肥', '安徽'], name: '合肥', region: '华东', lat: 31.8206, lon: 117.2272, labelSide: 'left' },
  { keys: ['沈阳', '辽宁'], name: '沈阳', region: '东北', lat: 41.8057, lon: 123.4315, labelSide: 'right' },
  { keys: ['长春', '吉林'], name: '长春', region: '东北', lat: 43.8171, lon: 125.3235, labelSide: 'right' },
  { keys: ['昆明', '云南'], name: '昆明', region: '西南', lat: 25.0389, lon: 102.7183, labelSide: 'left' },
  { keys: ['贵阳', '贵州'], name: '贵阳', region: '西南', lat: 26.647, lon: 106.6302, labelSide: 'left' },
  { keys: ['南宁', '广西'], name: '南宁', region: '华南', lat: 22.817, lon: 108.3665, labelSide: 'bottom' },
  { keys: ['兰州', '甘肃'], name: '兰州', region: '西北', lat: 36.0611, lon: 103.8343, labelSide: 'left' },
  { keys: ['乌鲁木齐', '新疆'], name: '乌鲁木齐', region: '西北', lat: 43.8256, lon: 87.6168, labelSide: 'left' },
  { keys: ['呼和浩特', '内蒙古'], name: '呼和浩特', region: '华北', lat: 40.8426, lon: 111.7492, labelSide: 'left' },
  { keys: ['太原', '山西'], name: '太原', region: '华北', lat: 37.8706, lon: 112.5489, labelSide: 'left' },
  { keys: ['石家庄', '河北'], name: '石家庄', region: '华北', lat: 38.0428, lon: 114.5149, labelSide: 'left' },
  { keys: ['南昌', '江西'], name: '南昌', region: '华东', lat: 28.682, lon: 115.8579, labelSide: 'left' },
  { keys: ['海南', '海口'], name: '海口', region: '华南', lat: 20.044, lon: 110.1999, labelSide: 'bottom' },
  { keys: ['中国香港', '香港', '港交所'], name: '香港', region: '东亚', lat: 22.3193, lon: 114.1694, labelSide: 'bottom' },
  { keys: ['澳门'], name: '澳门', region: '东亚', lat: 22.1987, lon: 113.5439, labelSide: 'bottom' },
  { keys: ['新竹', '台积电'], name: '新竹', region: '中国台湾', lat: 24.8138, lon: 120.9675, labelSide: 'bottom' },
  { keys: ['华盛顿', '美国', '白宫', '美联储', '国会山', '美国国会', '国际货币基金组织', 'IMF', '世界银行', '美股'], name: '华盛顿', region: '北美', lat: 38.9072, lon: -77.0369, labelSide: 'left' },
  { keys: ['纽约', '华尔街', '联合国'], name: '纽约', region: '北美', lat: 40.7128, lon: -74.006, labelSide: 'right' },
  { keys: ['洛杉矶', '好莱坞'], name: '洛杉矶', region: '北美', lat: 34.0522, lon: -118.2437, labelSide: 'bottom' },
  { keys: ['旧金山', '硅谷', '英伟达', '谷歌', 'Meta', 'OpenAI', '甲骨文', '博通', '苹果', '特斯拉', '马斯克', 'SpaceX', '星链', 'Anthropic', '英特尔', 'AMD', '高通'], name: '旧金山', region: '北美', lat: 37.7749, lon: -122.4194, labelSide: 'left' },
  { keys: ['西雅图', '微软', '亚马逊'], name: '西雅图', region: '北美', lat: 47.6062, lon: -122.3321, labelSide: 'left' },
  { keys: ['渥太华', '加拿大', '多伦多'], name: '渥太华', region: '北美', lat: 45.4215, lon: -75.6972, labelSide: 'left' },
  { keys: ['墨西哥城', '墨西哥'], name: '墨西哥城', region: '北美', lat: 19.4326, lon: -99.1332, labelSide: 'left' },
  { keys: ['伦敦', '英国', '汇丰', 'Arm', 'ARM'], name: '伦敦', region: '欧洲', lat: 51.5074, lon: -0.1278, labelSide: 'left' },
  { keys: ['布鲁塞尔', '欧盟', '欧洲议会', '欧洲委员会', '北约'], name: '布鲁塞尔', region: '欧洲', lat: 50.8503, lon: 4.3517, labelSide: 'top' },
  { keys: ['巴黎', '法国', '空客', '空中客车'], name: '巴黎', region: '欧洲', lat: 48.8566, lon: 2.3522, labelSide: 'left' },
  { keys: ['柏林', '德国', '大众', '宝马', '奔驰', '西门子'], name: '柏林', region: '欧洲', lat: 52.52, lon: 13.405, labelSide: 'right' },
  { keys: ['罗马', '意大利'], name: '罗马', region: '欧洲', lat: 41.9028, lon: 12.4964, labelSide: 'bottom' },
  { keys: ['马德里', '西班牙'], name: '马德里', region: '欧洲', lat: 40.4168, lon: -3.7038, labelSide: 'left' },
  { keys: ['阿姆斯特丹', '荷兰', '阿斯麦', 'ASML'], name: '阿姆斯特丹', region: '欧洲', lat: 52.3676, lon: 4.9041, labelSide: 'top' },
  { keys: ['日内瓦', '瑞士', '世贸组织', 'WTO', '瑞银', '雀巢'], name: '日内瓦', region: '欧洲', lat: 46.2044, lon: 6.1432, labelSide: 'left' },
  { keys: ['维也纳', '奥地利', '欧佩克', 'OPEC'], name: '维也纳', region: '欧洲', lat: 48.2082, lon: 16.3738, labelSide: 'right' },
  { keys: ['斯德哥尔摩', '瑞典'], name: '斯德哥尔摩', region: '欧洲', lat: 59.3293, lon: 18.0686, labelSide: 'right' },
  { keys: ['奥斯陆', '挪威'], name: '奥斯陆', region: '欧洲', lat: 59.9139, lon: 10.7522, labelSide: 'left' },
  { keys: ['哥本哈根', '丹麦'], name: '哥本哈根', region: '欧洲', lat: 55.6761, lon: 12.5683, labelSide: 'top' },
  { keys: ['赫尔辛基', '芬兰'], name: '赫尔辛基', region: '欧洲', lat: 60.1699, lon: 24.9384, labelSide: 'right' },
  { keys: ['华沙', '波兰'], name: '华沙', region: '欧洲', lat: 52.2297, lon: 21.0122, labelSide: 'right' },
  { keys: ['莫斯科', '俄罗斯'], name: '莫斯科', region: '欧洲', lat: 55.7558, lon: 37.6173, labelSide: 'right' },
  { keys: ['阿斯塔纳', '哈萨克斯坦'], name: '阿斯塔纳', region: '中亚', lat: 51.1694, lon: 71.4491, labelSide: 'right' },
  { keys: ['伊斯坦布尔', '土耳其', '安卡拉'], name: '伊斯坦布尔', region: '中东', lat: 41.0082, lon: 28.9784, labelSide: 'top' },
  { keys: ['东京', '日本', '索尼', '任天堂', '丰田', '软银'], name: '东京', region: '东亚', lat: 35.6762, lon: 139.6503, labelSide: 'right' },
  { keys: ['首尔', '韩国', '三星', '现代'], name: '首尔', region: '东亚', lat: 37.5665, lon: 126.978, labelSide: 'bottom' },
  { keys: ['新加坡'], name: '新加坡', region: '东南亚', lat: 1.3521, lon: 103.8198, labelSide: 'right' },
  { keys: ['曼谷', '泰国'], name: '曼谷', region: '东南亚', lat: 13.7563, lon: 100.5018, labelSide: 'bottom' },
  { keys: ['雅加达', '印尼', '印度尼西亚'], name: '雅加达', region: '东南亚', lat: -6.2088, lon: 106.8456, labelSide: 'bottom' },
  { keys: ['吉隆坡', '马来西亚'], name: '吉隆坡', region: '东南亚', lat: 3.139, lon: 101.6869, labelSide: 'bottom' },
  { keys: ['马尼拉', '菲律宾'], name: '马尼拉', region: '东南亚', lat: 14.5995, lon: 120.9842, labelSide: 'right' },
  { keys: ['河内', '越南'], name: '河内', region: '东南亚', lat: 21.0278, lon: 105.8342, labelSide: 'left' },
  { keys: ['新德里', '印度', '孟买', '班加罗尔'], name: '新德里', region: '南亚', lat: 28.6139, lon: 77.209, labelSide: 'right' },
  { keys: ['卡拉奇', '巴基斯坦'], name: '卡拉奇', region: '南亚', lat: 24.8607, lon: 67.0011, labelSide: 'left' },
  { keys: ['达卡', '孟加拉国'], name: '达卡', region: '南亚', lat: 23.8103, lon: 90.4125, labelSide: 'right' },
  { keys: ['开罗', '埃及'], name: '开罗', region: '中东', lat: 30.0444, lon: 31.2357, labelSide: 'right' },
  { keys: ['阿布扎比', '阿联酋'], name: '阿布扎比', region: '中东', lat: 24.4539, lon: 54.3773, labelSide: 'right' },
  { keys: ['迪拜'], name: '迪拜', region: '中东', lat: 25.2048, lon: 55.2708, labelSide: 'right' },
  { keys: ['利雅得', '沙特'], name: '利雅得', region: '中东', lat: 24.7136, lon: 46.6753, labelSide: 'right' },
  { keys: ['多哈', '卡塔尔'], name: '多哈', region: '中东', lat: 25.2854, lon: 51.531, labelSide: 'right' },
  { keys: ['德黑兰', '伊朗'], name: '德黑兰', region: '中东', lat: 35.6892, lon: 51.389, labelSide: 'right' },
  { keys: ['内罗毕', '肯尼亚'], name: '内罗毕', region: '东非', lat: -1.2921, lon: 36.8219, labelSide: 'bottom' },
  { keys: ['拉各斯', '尼日利亚'], name: '拉各斯', region: '西非', lat: 6.5244, lon: 3.3792, labelSide: 'bottom' },
  { keys: ['亚的斯亚贝巴', '埃塞俄比亚'], name: '亚的斯亚贝巴', region: '东非', lat: 9.03, lon: 38.74, labelSide: 'right' },
  { keys: ['约翰内斯堡', '南非'], name: '约翰内斯堡', region: '南非', lat: -26.2041, lon: 28.0473, labelSide: 'bottom' },
  { keys: ['巴西利亚', '巴西'], name: '巴西利亚', region: '南美', lat: -15.7939, lon: -47.8828, labelSide: 'top' },
  { keys: ['圣保罗'], name: '圣保罗', region: '南美', lat: -23.5505, lon: -46.6333, labelSide: 'bottom' },
  { keys: ['布宜诺斯艾利斯', '阿根廷'], name: '布宜诺斯艾利斯', region: '南美', lat: -34.6037, lon: -58.3816, labelSide: 'bottom' },
  { keys: ['圣地亚哥', '智利'], name: '圣地亚哥', region: '南美', lat: -33.4489, lon: -70.6693, labelSide: 'left' },
  { keys: ['利马', '秘鲁'], name: '利马', region: '南美', lat: -12.0464, lon: -77.0428, labelSide: 'left' },
  { keys: ['悉尼', '澳大利亚'], name: '悉尼', region: '大洋洲', lat: -33.8688, lon: 151.2093, labelSide: 'right' },
  { keys: ['墨尔本'], name: '墨尔本', region: '大洋洲', lat: -37.8136, lon: 144.9631, labelSide: 'bottom' },
  { keys: ['堪培拉'], name: '堪培拉', region: '大洋洲', lat: -35.2809, lon: 149.13, labelSide: 'right' },
  { keys: ['惠灵顿', '新西兰'], name: '惠灵顿', region: '大洋洲', lat: -41.2866, lon: 174.7756, labelSide: 'right' }
];

const EN_PLACES = [
  { name: '北京', keys: ['beijing', 'china', 'chinese'] },
  { name: '上海', keys: ['shanghai'] },
  { name: '深圳', keys: ['shenzhen', 'huawei', 'tencent', 'byd'] },
  { name: '杭州', keys: ['hangzhou', 'alibaba', 'deepseek'] },
  { name: '香港', keys: ['hong kong', 'hkex'] },
  { name: '新竹', keys: ['taipei', 'tsmc', 'hsinchu'] },
  { name: '东京', keys: ['tokyo', 'japan', 'japanese', 'sony', 'nintendo', 'toyota', 'softbank', 'nikkei'] },
  { name: '首尔', keys: ['seoul', 'south korea', 'korean', 'samsung', 'hyundai'] },
  { name: '新加坡', keys: ['singapore'] },
  { name: '曼谷', keys: ['bangkok', 'thailand', 'thai'] },
  { name: '雅加达', keys: ['jakarta', 'indonesia', 'indonesian'] },
  { name: '吉隆坡', keys: ['kuala lumpur', 'malaysia'] },
  { name: '马尼拉', keys: ['manila', 'philippines'] },
  { name: '河内', keys: ['hanoi', 'vietnam', 'vietnamese'] },
  { name: '新德里', keys: ['new delhi', 'india', 'indian', 'mumbai', 'bengaluru'] },
  { name: '莫斯科', keys: ['moscow', 'russia', 'russian'] },
  { name: '阿斯塔纳', keys: ['astana', 'kazakhstan'] },
  { name: '伊斯坦布尔', keys: ['istanbul', 'turkey', 'turkish', 'ankara'] },
  { name: '德黑兰', keys: ['tehran', 'iran', 'iranian'] },
  { name: '利雅得', keys: ['riyadh', 'saudi'] },
  { name: '多哈', keys: ['doha', 'qatar'] },
  { name: '迪拜', keys: ['dubai', 'abu dhabi', 'uae', 'emirates'] },
  { name: '开罗', keys: ['cairo', 'egypt'] },
  { name: '内罗毕', keys: ['nairobi', 'kenya'] },
  { name: '拉各斯', keys: ['lagos', 'nigeria'] },
  { name: '约翰内斯堡', keys: ['johannesburg', 'south africa'] },
  { name: '伦敦', keys: ['london', 'britain', 'british', 'uk', 'england', 'bank of england', 'ftse'] },
  { name: '布鲁塞尔', keys: ['brussels', 'eu', 'european union', 'european commission', 'nato'] },
  { name: '巴黎', keys: ['paris', 'france', 'french', 'france 24'] },
  { name: '柏林', keys: ['berlin', 'germany', 'german', 'frankfurt'] },
  { name: '罗马', keys: ['rome', 'italy', 'italian'] },
  { name: '马德里', keys: ['madrid', 'spain', 'spanish'] },
  { name: '阿姆斯特丹', keys: ['amsterdam', 'netherlands', 'dutch', 'asml'] },
  { name: '日内瓦', keys: ['geneva', 'switzerland', 'swiss', 'wto', 'wef'] },
  { name: '维也纳', keys: ['vienna', 'austria', 'opec'] },
  { name: '斯德哥尔摩', keys: ['stockholm', 'sweden', 'swedish'] },
  { name: '华沙', keys: ['warsaw', 'poland', 'polish'] },
  { name: '渥太华', keys: ['ottawa', 'canada', 'canadian', 'toronto'] },
  { name: '华盛顿', keys: ['washington', 'white house', 'united states', 'u.s', 'US', 'america', 'american', 'federal reserve', 'fed', 'imf', 'world bank', 'congress', 'senate'] },
  { name: '纽约', keys: ['new york', 'wall street', 'united nations', 'nasdaq', 'nyse'] },
  { name: '旧金山', keys: ['san francisco', 'silicon valley', 'nvidia', 'openai', 'anthropic', 'google', 'alphabet', 'apple', 'meta', 'tesla', 'elon musk', 'spacex', 'intel', 'amd', 'qualcomm', 'broadcom', 'oracle'] },
  { name: '洛杉矶', keys: ['los angeles', 'hollywood'] },
  { name: '西雅图', keys: ['seattle', 'microsoft', 'amazon'] },
  { name: '墨西哥城', keys: ['mexico city', 'mexico', 'mexican'] },
  { name: '巴西利亚', keys: ['brasilia', 'brazil', 'brazilian'] },
  { name: '圣保罗', keys: ['sao paulo', 'são paulo'] },
  { name: '布宜诺斯艾利斯', keys: ['buenos aires', 'argentina'] },
  { name: '悉尼', keys: ['sydney', 'australia', 'australian', 'canberra'] },
  { name: '墨尔本', keys: ['melbourne'] },
  { name: '惠灵顿', keys: ['wellington', 'new zealand'] }
];

function scanZh(text) {
  let best = null;
  let bestIdx = Infinity;
  let bestLen = 0;
  if (!text) return null;
  for (const place of PLACES) {
    for (const key of place.keys) {
      const idx = text.indexOf(key);
      if (idx < 0) continue;
      if (idx < bestIdx || (idx === bestIdx && key.length > bestLen)) {
        best = place; bestIdx = idx; bestLen = key.length;
      }
    }
  }
  return best;
}

function scanEn(text) {
  if (!text) return null;
  const lower = text.toLowerCase();
  let bestName = null;
  let bestIdx = Infinity;
  let bestLen = 0;
  for (const entry of EN_PLACES) {
    for (const key of entry.keys) {
      const re = new RegExp(`\\b${escapeRe(key.toLowerCase())}\\b`, 'i');
      const m = re.exec(lower);
      if (!m) continue;
      if (m.index < bestIdx || (m.index === bestIdx && key.length > bestLen)) {
        bestName = entry.name; bestIdx = m.index; bestLen = key.length;
      }
    }
  }
  return bestName ? PLACES.find((p) => p.name === bestName) || null : null;
}

function detectLocation(title, summary, enText, home) {
  // 中文标题里的地点优先于中文摘要，再退到英文原文（未翻译或翻译丢失地名时兜底），最后回落到媒体总部所在城市
  const hit = scanZh(title) || scanZh(summary) || scanEn(enText) || PLACES.find((p) => p.name === home) || PLACES[0];
  return { name: hit.name, region: hit.region, lat: hit.lat, lon: hit.lon, labelSide: hit.labelSide };
}

/* ------------------------------------------------------------------ */
/* 评分（沿用 signals.json 的锚点）                                     */
/* ------------------------------------------------------------------ */

function sourceScoreFromEvidence(evidence, scoring) {
  const dim = (scoring?.dimensions || []).find((d) => d.key === 'source');
  if (!dim) return null;
  let total = 0;
  for (const sub of dim.subitems || []) {
    const anchor = (sub.anchors || []).find((a) => a.key === evidence[sub.key]);
    if (!anchor) return null;
    total += anchor.points;
  }
  return total;
}

const POLICY_STRONG = ['政策', '规划', '法案', '条例', '意见', '办法', '通知', '改革', '监管', '标准', '战略', '方案', '试点', '目标', '清单', '资金', '下达', '实施', '落地', '签署', '协议'];
const POLICY_ORG = ['国务院', '发改委', '财政部', '商务部', '工信部', '教育部', '国家', '央行', '欧盟', '议会', '白宫', '政府', '部长', '联合国', '峰会'];
const MARKET_WORDS = ['央行', '利率', '降息', '加息', '通胀', '汇率', '关税', '出口', '进口', '消费', '投资', '融资', '财政', '营收', '利润', '股价', '市值', '楼市', '价格', '涨价', '油价', '黄金', '订单', '销量', '产能', '产值', '贷款', '信贷', '贴息', '资金', '项目', '设备更新', '以旧换新'];

const POLICY_STRONG_EN = ['policy', 'policies', 'regulation', 'regulations', 'regulator', 'rule', 'rules', 'law', 'laws', 'bill', 'legislation', 'reform', 'reforms', 'strategy', 'strategic', 'plan', 'plans', 'agreement', 'agreements', 'deal', 'deals', 'treaty', 'summit', 'framework', 'standard', 'standards', 'budget', 'tax', 'taxes', 'tariff', 'tariffs', 'ban', 'bans', 'approves', 'approved', 'approval', 'executive order', 'mandate'];
const POLICY_ORG_EN = ['white house', 'congress', 'senate', 'parliament', 'european commission', 'european union', 'EU', 'federal reserve', 'fed', 'ecb', 'bank of japan', 'bank of england', 'united nations', 'imf', 'world bank', 'oecd', 'government', 'ministry', 'minister', 'commission', 'council', 'supreme court', 'regulator'];
const MARKET_WORDS_EN = ['central bank', 'federal reserve', 'fed', 'ecb', 'interest rate', 'interest rates', 'rate cut', 'rate hike', 'inflation', 'tariff', 'tariffs', 'exports', 'imports', 'export', 'import', 'consumer', 'consumption', 'investment', 'investments', 'fiscal', 'revenue', 'profit', 'profits', 'earnings', 'stocks', 'shares', 'market', 'markets', 'prices', 'price', 'oil', 'crude', 'gold', 'orders', 'sales', 'output', 'loans', 'credit', 'budget', 'spending', 'yuan', 'dollar', 'euro', 'yen', 'yields', 'bonds'];

function scorePolicy(text, domain, lang) {
  const base = { politics: 21, economy: 21, tech: 20, culture: 14 }[domain] ?? 18;
  let hits = 0;
  if (lang === 'en') {
    hits += enCount(text, POLICY_STRONG_EN);
    hits += enCount(text, POLICY_ORG_EN) * 0.6;
  } else {
    for (const w of POLICY_STRONG) if (text.includes(w)) hits += 1;
    for (const w of POLICY_ORG) if (text.includes(w)) hits += 0.6;
  }
  return Math.max(8, Math.min(34, Math.round(base + Math.min(11, hits * 1.7))));
}

function scoreMarket(text, domain, lang) {
  const base = { politics: 11, economy: 15, tech: 14, culture: 8 }[domain] ?? 10;
  let hits = 0;
  if (lang === 'en') {
    hits = enCount(text, MARKET_WORDS_EN);
  } else {
    for (const w of MARKET_WORDS) if (text.includes(w)) hits += 1;
  }
  return Math.max(6, Math.min(24, Math.round(base + Math.min(10, hits * 1.5))));
}

/* ------------------------------------------------------------------ */
/* 关联生成 · 关系引擎 v2                                              */
/* ------------------------------------------------------------------ */
// 不再用「命中同一个宽泛关键词就算关联」的做法。先从每条资讯里抽取
// 主体（entity）/ 动作（action）/ 议题对象（theme），再按可解释的机制判断两条资讯的关系：
//   · 政策传导：加息→股市估值、财政支持↔AI投资、AI投资→芯片需求、美元紧缩↔本币结算
//   · 攻防对应：AI网络威胁↔防御投入
//   · 取向对照：紧缩货币↔扩张财政
//   · 安全/合规传导：安全监管→技术自主、网络监管↔安全防御、平台合规↔安全监管
//   · 产业关联：AI产业链↔芯片
//   · 同一主体 / 同一事件
//   · 同题延伸（仅在同一个具体议题上重合、且没有更强关系时才用，强度 1）
// 找不到可说明的机制就不连边——宁可少一条边，也不拿「同领域 / 宏观政策」这类属性凑数。

const REL_THEMES = [
  { key: 'ai', label: 'AI产业', zh: ['人工智能', '大模型', '智能体', '具身智能', 'AI'], en: ['artificial intelligence', 'AI', 'LLM', 'large language model', 'AI models'] },
  { key: 'chip', label: '芯片', zh: ['芯片', '半导体', '晶圆', '光刻', '国产芯片'], en: ['chip', 'chips', 'semiconductor', 'semiconductors', 'wafer', 'lithography'] },
  { key: 'compute', label: '算力', zh: ['算力', '数据中心', '云计算', '超算'], en: ['computing power', 'data center', 'data centers', 'data centre', 'cloud computing'] },
  { key: 'cyber', label: '网络安全', zh: ['网络防御', '网络安全', '网络攻击', '网络威胁', '黑客', '攻防', '网络数据', '网络安全事件', '网络攻防'], en: ['cyber', 'cyberattack', 'cyberattacks', 'cybersecurity', 'hacker', 'hackers', 'online threat', 'network security', 'cyber threat'] },
  { key: 'grid', label: '电网', zh: ['电网', '输电网', '电力系统', '供电', '变电站'], en: ['power grid', 'grid', 'electricity transmission', 'power supply'] },
  { key: 'rates', label: '利率', zh: ['加息', '降息', '利率', '货币政策', '联邦基金利率', '国债收益率'], en: ['interest rate', 'interest rates', 'rate hike', 'rate cut', 'federal funds', 'monetary policy', 'yields'] },
  { key: 'fiscal', label: '财政', zh: ['财政规则', '财政', '预算', '赤字', '借款空间', '公共支出', '国债'], en: ['fiscal', 'budget', 'deficit', 'borrowing', 'public spending', 'austerity'] },
  { key: 'market', label: '股市', zh: ['股市', '股价', '市值', 'A股', '港股', '美股', '股票', '资本市场', '估值'], en: ['stock market', 'stocks', 'shares', 'equities', 'valuation', 'equity market'] },
  { key: 'currency', label: '货币结算', zh: ['人民币', '跨境支付', '跨境结算', '结算', '汇率', '去美元化', '本币'], en: ['yuan', 'renminbi', 'RMB', 'cross-border payment', 'cross-border settlement', 'settlement', 'currency', 'de-dollarization'] },
  { key: 'crypto', label: '加密资产', zh: ['比特币', '加密货币', '稳定币', '数字资产'], en: ['bitcoin', 'crypto', 'cryptocurrency', 'stablecoin'] },
  { key: 'vc', label: '风险投资', zh: ['风险投资', '风投', '创业', '初创', '独角兽', '融资'], en: ['venture capital', 'venture', 'startup', 'startups', 'funding round'] },
  { key: 'trade', label: '贸易', zh: ['关税', '出口', '进口', '贸易', '供应链', '反倾销'], en: ['tariff', 'tariffs', 'trade', 'exports', 'imports', 'supply chain'] },
  { key: 'ev', label: '电动车', zh: ['电动车', '新能源车', '电池', '充电桩'], en: ['electric vehicle', 'EV', 'EVs', 'battery', 'batteries'] },
  { key: 'satellite', label: '航天', zh: ['卫星', '火箭', '航天', '星链'], en: ['satellite', 'satellites', 'rocket', 'spacex', 'starlink'] },
  { key: 'robot', label: '机器人', zh: ['机器人', '人形机器人'], en: ['robot', 'robots', 'robotics', 'humanoid'] },
  { key: 'energy', label: '能源', zh: ['石油', '原油', '油价', '天然气', '能源'], en: ['oil', 'crude', 'natural gas', 'energy'] },
  { key: 'climate', label: '气候', zh: ['气候', '碳排', '碳中和', '变暖'], en: ['climate', 'emissions', 'carbon', 'warming'] },
  { key: 'film', label: '电影', zh: ['电影', '影片', '票房', '院线'], en: ['film', 'films', 'movie', 'movies', 'box office', 'cinema'] },
  { key: 'streaming', label: '流媒体', zh: ['流媒体', 'Netflix', '剧集'], en: ['streaming', 'Netflix', 'streaming platform'] },
  { key: 'sports', label: '赛事转播', zh: ['NFL', '比赛', '球队', '联赛', '赛事', '收视'], en: ['NFL', 'league', 'match', 'viewers', 'viewership', 'audience'] },
  { key: 'gaming', label: '游戏', zh: ['游戏', 'Steam', '主机'], en: ['video game', 'video games', 'gaming', 'gamer', 'Steam'] },
  { key: 'awards', label: '年度盘点', zh: ['年度最佳', '颁个奖', '年度盘点', '年度榜单', '颁奖'], en: ['best of', 'awards', 'year-end list'] },
  { key: 'social', label: '社交平台', zh: ['社交媒体', '社交平台', '青少年', '上瘾', 'Snapchat'], en: ['social media', 'social platform', 'teens', 'teenagers', 'Snapchat'] },
  { key: 'security', label: '国家安全', zh: ['反间谍', '国家安全', '间谍', '安全审查', '国家秘密'], en: ['national security', 'counter-espionage', 'espionage', 'security review'] },
  { key: 'education', label: '教育', zh: ['教育', '高校', '大学', '学生'], en: ['education', 'university', 'universities', 'students', 'school'] },
  { key: 'health', label: '医疗健康', zh: ['医疗', '健康', '疾病', '医药', '医院'], en: ['health', 'healthcare', 'medicine', 'disease', 'hospital'] },
  { key: 'museum', label: '文博', zh: ['博物馆', '文物', '考古', '非遗', '遗产'], en: ['museum', 'museums', 'heritage', 'archaeology', 'relics'] }
];
const THEME_LABEL = Object.fromEntries(REL_THEMES.map((t) => [t.key, t.label]));

const REL_ACTIONS = [
  { key: 'hike', zh: ['加息', '上调利率', '提高利率', '收紧货币', '鹰派'], en: ['rate hike', 'raise rates', 'raising rates', 'higher rates', 'hike rates', 'hawkish', 'rate tightening'] },
  { key: 'cut', zh: ['降息', '下调利率', '降低利率', '宽松货币', '鸽派'], en: ['rate cut', 'cut rates', 'lower rates', 'dovish', 'rate easing'] },
  { key: 'fiscal_expand', zh: ['放松财政', '扩张财政', '扩大支出', '增加借款', '增加支出', '财政刺激', '扩大财政'], en: ['loosen fiscal', 'fiscal loosening', 'loosen its fiscal', 'boost spending', 'increase spending', 'expansionary'] },
  { key: 'fiscal_tighten', zh: ['财政紧缩', '削减支出', '紧缩财政'], en: ['austerity', 'spending cuts', 'fiscal tightening'] },
  { key: 'invest', zh: ['投资', '资金支持', '拨款', '资本开支', '建设资金', '资金', '融资', '注资'], en: ['invest', 'investment', 'investments', 'funding', 'capital spending', 'capex', 'financing'] },
  { key: 'regulate', zh: ['监管', '条例', '法规', '立法', '法案', '新规', '规定', '审查', '合规', '实施办法'], en: ['regulation', 'regulations', 'regulatory', 'regulator', 'legislation', 'oversight', 'compliance', 'mandate'] },
  { key: 'restrict', zh: ['限制', '禁令', '出口管制', '禁止', '管制', '封锁'], en: ['restrict', 'restrictions', 'ban', 'bans', 'export control', 'curb', 'curbs', 'blacklist'] },
  { key: 'support', zh: ['补贴', '扶持', '优惠政策', '政策支持', '支持政策', '资金支持'], en: ['subsidy', 'subsidies', 'incentive', 'incentives'] },
  { key: 'cyber_defend', zh: ['网络防御', '攻防演练', '防御能力', '防护', '安全防御', '网络攻防'], en: ['cyber defense', 'cyber defence', 'defend', 'defense', 'protection'] },
  { key: 'cyber_threat', zh: ['网络威胁', '网络攻击', '威胁', '黑客攻击', '攻击'], en: ['threat', 'threats', 'cyberattack', 'cyberattacks', 'attack', 'attacks', 'hackers'] },
  { key: 'settle', zh: ['和解', '赔偿', '罚款', '处罚', '达成和解'], en: ['settle', 'settlement', 'fine', 'penalty', 'lawsuit'] },
  { key: 'localize', zh: ['国产替代', '国产适配', '适配', '自主可控', '国产化', '国产芯片'], en: ['localization', 'self-reliance', 'domestic chips', 'domestic chip', 'substitute'] },
  { key: 'tariff', zh: ['关税', '加征', '反倾销税', '贸易壁垒'], en: ['tariff', 'tariffs', 'duties', 'trade barrier'] },
  { key: 'procurement', zh: ['集采', '带量采购', '集中采购', '国家集采', '医用耗材集采'], en: ['centralized procurement', 'volume-based procurement', 'central procurement'] },
  { key: 'reimbursement', zh: ['医保谈判', '医保目录', '医保支付', '医保准入'], en: ['drug price negotiation', 'national reimbursement', 'reimbursement list'] },
  { key: 'license', zh: ['版号', '游戏审批', '进口版号', '版号发放'], en: ['game approval', 'game licence', 'game license', 'publication number'] },
  { key: 'supply_cut', zh: ['减产', '限产', '削减产量', '原油减产'], en: ['output cut', 'production cut', 'cuts output', 'curb output'] },
  { key: 'launch', zh: ['发布', '推出', '启动', '上线', '首发'], en: ['launch', 'unveils', 'unveiled', 'rolls out', 'release'] },
  { key: 'grow', zh: ['增长', '上涨', '上升', '创下', '创新高', '突破', '销量超'], en: ['growth', 'rise', 'rose', 'surge', 'record', 'expand'] },
  { key: 'decline', zh: ['下滑', '下降', '收缩', '低迷', '消退', '承压', '艰难'], en: ['slump', 'decline', 'slowdown', 'fall', 'fell', 'pressure', 'struggles'] },
  { key: 'year_review', zh: ['年度最佳', '年度盘点', '年度榜单', '颁个奖', '盘点', '收官'], en: ['best of', 'of the year', 'year-end', 'annual'] }
];

const REL_ENTITIES = [
  { key: 'fed', label: '美联储', zh: ['美联储', '联邦储备委员会'], en: ['Fed', 'Federal Reserve'] },
  { key: 'ecb', label: '欧洲央行', zh: ['欧洲央行'], en: ['ECB', 'European Central Bank'] },
  { key: 'boj', label: '日本央行', zh: ['日本央行'], en: ['BOJ', 'Bank of Japan'] },
  { key: 'boe', label: '英国央行', zh: ['英国央行'], en: ['BOE', 'Bank of England'] },
  { key: 'hkma', label: '香港金管局', zh: ['香港金管局', '金管局'], en: ['HKMA'] },
  { key: 'cips', label: '人民币跨境支付系统', zh: ['人民币跨境支付系统', 'CIPS'], en: ['CIPS'] },
  { key: 'snap', label: 'Snap', zh: ['Snap', 'Snapchat'], en: ['Snap', 'Snapchat'] },
  { key: 'netflix', label: 'Netflix', zh: ['Netflix'], en: ['Netflix'] },
  { key: 'nvidia', label: '英伟达', zh: ['英伟达'], en: ['Nvidia'] },
  { key: 'openai', label: 'OpenAI', zh: ['OpenAI'], en: ['OpenAI'] },
  { key: 'anthropic', label: 'Anthropic', zh: ['Anthropic'], en: ['Anthropic'] },
  { key: 'spacex', label: 'SpaceX', zh: ['SpaceX'], en: ['SpaceX'] },
  { key: 'tesla', label: '特斯拉', zh: ['特斯拉'], en: ['Tesla'] },
  { key: 'apple', label: '苹果', zh: ['苹果公司'], en: ['Apple'] },
  { key: 'google', label: '谷歌', zh: ['谷歌'], en: ['Google', 'Alphabet'] },
  { key: 'microsoft', label: '微软', zh: ['微软'], en: ['Microsoft'] },
  { key: 'amazon', label: '亚马逊', zh: ['亚马逊'], en: ['Amazon'] },
  { key: 'huawei', label: '华为', zh: ['华为'], en: ['Huawei'] },
  { key: 'tsmc', label: '台积电', zh: ['台积电'], en: ['TSMC'] },
  { key: 'byd', label: '比亚迪', zh: ['比亚迪'], en: ['BYD'] },
  { key: 'zhipu', label: '智谱', zh: ['智谱'], en: ['Zhipu'] },
  { key: 'trump', label: '特朗普', zh: ['特朗普'], en: ['Trump'] },
  { key: 'musk', label: '马斯克', zh: ['马斯克'], en: ['Musk'] },
  { key: 'imf', label: 'IMF', zh: ['国际货币基金组织'], en: ['IMF'] }
];
const ENTITY_LABEL = Object.fromEntries(REL_ENTITIES.map((e) => [e.key, e.label]));

/* ---- 产业知识层（scripts/relations/*.json）：产业链 / 公司供应链 / 政策作用对象 ---- */
const REL_DIR = path.join(ROOT, 'scripts', 'relations');
function loadRelationData(file, fallback) {
  try {
    return JSON.parse(readFileSync(path.join(REL_DIR, file), 'utf8'));
  } catch (err) {
    console.warn(`  [relations] 读取 ${file} 失败（${err.message}），产业词典规则将跳过`);
    return fallback;
  }
}
const CHAIN_DATA = loadRelationData('chains.json', { nodes: [], edges: [] });
const COMPANY_DATA = loadRelationData('companies.json', { companies: [] });
const POLICY_DATA = loadRelationData('policy-targets.json', { rules: [] });
const POLICY_NAME_DATA = loadRelationData('policies.json', { policies: [] });
const POLICY_NAMES = (POLICY_NAME_DATA.policies || []).filter((x) => x && x.id && x.label && Array.isArray(x.aliases));
const POLICY_NAME_BY_ID = Object.fromEntries(POLICY_NAMES.map((x) => [x.id, x]));
const CHAIN_NODES = CHAIN_DATA.nodes || [];
const CHAIN_NODE_BY_ID = Object.fromEntries(CHAIN_NODES.map((n) => [n.id, n]));
const CHAIN_UP = new Map();
for (const e of CHAIN_DATA.edges || []) {
  if (!CHAIN_UP.has(e.from)) CHAIN_UP.set(e.from, new Set());
  CHAIN_UP.get(e.from).add(e.to);
}
const COMPANIES = COMPANY_DATA.companies || [];
const COMPANY_BY_ID = Object.fromEntries(COMPANIES.map((c) => [c.id, c]));
const SUPPLY_PAIRS = new Set(); // "supplier>customer"
for (const c of COMPANIES) {
  for (const sup of c.suppliers || []) SUPPLY_PAIRS.add(`${sup}>${c.id}`);
  for (const cus of c.customers || []) SUPPLY_PAIRS.add(`${c.id}>${cus}`);
}
const COMPETITOR_PAIRS = new Set();
for (const c of COMPANIES) for (const k of c.competitors || []) COMPETITOR_PAIRS.add([c.id, k].sort().join('|'));

// 中英文混合别名匹配：中文别名在中文文本里直接包含；英文别名按整词匹配中文译文或英文原文
function aliasListHit(textZh, textEn, list) {
  for (const a of list || []) {
    if (/^[\x00-\x7F]+$/.test(a)) {
      if (wordRe(a).test(textZh) || (textEn && wordRe(a).test(textEn))) return true;
    } else if (textZh.includes(a)) {
      return true;
    }
  }
  return false;
}

function aliasHit(textZh, textEn, def) {
  if (def.zh.some((w) => textZh.includes(w))) return true;
  if (textEn && def.en.some((w) => (isAcronym(w) ? wordRe(w).test(textEn) : wordRe(w).test(textEn)))) return true;
  return false;
}

/* ---- 政策名锚点：给没有机构/公司主体、只有政策名称的资讯一条事件线 ---- */
// 未收录词典的政策名用两个高置信模式抽取：《…法/条例/办法/方案…》与「…」政策/方案/计划
const POLICY_SUFFIX = '(?:法|法案|条例|规定|办法|规则|细则|方案|计划|纲要|意见|通知|决定|政策|措施|标准|指导意见|实施意见|行动方案)';
const POLICY_BOOK_RE = /《([^》]{2,30})》/g;
const POLICY_QUOTE_RE = new RegExp(`[“"「]([^”"」]{2,12})[”"」]\\s*(${POLICY_SUFFIX})`, 'g');
const POLICY_SUFFIX_RE = new RegExp(`${POLICY_SUFFIX}$`);

function extractPolicyNames(textZh) {
  const names = new Set();
  if (!textZh) return names;
  for (const m of textZh.matchAll(POLICY_BOOK_RE)) {
    const name = m[1].trim();
    if (POLICY_SUFFIX_RE.test(name)) names.add(name);
  }
  for (const m of textZh.matchAll(POLICY_QUOTE_RE)) names.add(`${m[1]}${m[2]}`);
  return names;
}

function extractPolicyAnchors(textZh, textEn) {
  const out = new Set();
  for (const p of POLICY_NAMES) {
    if (aliasListHit(textZh, textEn, p.aliases)) out.add(`pol:${p.id}`);
  }
  // 同一篇同时命中词典与模式时只取词典，避免「《2026年出口管制现代化法案》」既挂词典又挂通用名
  if (!out.size) for (const name of extractPolicyNames(textZh)) out.add(`pol:${name}`);
  return out;
}

function extractSignature(s) {
  const textZh = `${s.title || ''} ${s.summary || ''}`;
  const textEn = s.source?.lang === 'en' ? `${s.source.articleTitle || ''} ${s.source.originalSummary || ''}` : '';
  const sig = { themes: new Set(), actions: new Set(), entities: new Set() };
  for (const t of REL_THEMES) if (aliasHit(textZh, textEn, t)) sig.themes.add(t.key);
  for (const a of REL_ACTIONS) if (aliasHit(textZh, textEn, a)) sig.actions.add(a.key);
  for (const e of REL_ENTITIES) if (aliasHit(textZh, textEn, e)) sig.entities.add(e.key);
  // 政策名锚点（pol:<id> 或 pol:<名称>）：纯政策类资讯也能建事件线
  sig.policies = extractPolicyAnchors(textZh, textEn);
  // AI 与资金动作是否在同一小句内相邻出现（避免「投资协议……人工智能」这类隔了半句的误判）
  const aiNearFund = /(人工智能|大模型|AI)(?:[^，。；,.;]{0,8})(投资|资金|拨款|融资|资本开支|建设资金|补贴|注资)|(投资|资金|拨款|融资|资本开支|建设资金|补贴|注资)(?:[^，。；,.;]{0,8})(人工智能|大模型|AI)/;
  const aiNearFundEn = /\b(AI|artificial intelligence)\b[^.;]{0,40}\b(invest|invests|invested|investing|investment|investments|funding|capital spending|capex|financing|subsidy|subsidies)\b|\b(invest|invests|invested|investing|investment|investments|funding|capital spending|capex|financing|subsidy|subsidies)\b[^.;]{0,40}\b(AI|artificial intelligence)\b/i;
  sig.aiFund = aiNearFund.test(textZh) || (!!textEn && aiNearFundEn.test(textEn));
  // 产业词典匹配：产业链环节节点 + 公司（公司同时贡献其所在环节）
  sig.nodes = new Set();
  sig.companies = new Set();
  for (const n of CHAIN_NODES) if (aliasListHit(textZh, textEn, n.aliases)) sig.nodes.add(n.id);
  for (const c of COMPANIES) {
    if (aliasListHit(textZh, textEn, c.aliases)) {
      sig.companies.add(c.id);
      if (c.node) sig.nodes.add(c.node);
    }
  }
  return sig;
}

// 判断两条资讯之间最强的可解释机制；返回 null 表示没有可说明的关联，不连边。
function relate(a, b) {
  const A = a.sig, B = b.sig;
  const has = (S, k, v) => S[k].has(v);
  const either = (k, v) => has(A, k, v) || has(B, k, v);
  const both = (k, v) => has(A, k, v) && has(B, k, v);
  const shared = (k) => [...A[k]].filter((x) => B[k].has(x));
  const sharedEntities = shared('entities');
  const sharedThemes = shared('themes');
  const sharedActions = shared('actions');
  // AI 资金投入：AI 与投资/资金/拨款在同一小句相邻出现
  const fundingAI = (S) => S.aiFund;
  // 「AI 产业侧」：既谈 AI，又涉及 AI 投资/市场/芯片/算力/创投/落地，用来把纯监管、纯安全类 AI 新闻排除在产业传导之外
  const aiEconomy = (S) => has(S, 'themes', 'ai') && (S.aiFund || has(S, 'actions', 'localize') || has(S, 'actions', 'launch') || has(S, 'themes', 'market') || has(S, 'themes', 'chip') || has(S, 'themes', 'compute') || has(S, 'themes', 'vc'));
  const aiRegulateSecurity = (S) => has(S, 'actions', 'regulate') && has(S, 'themes', 'security');
  const localizeSide = (S) => has(S, 'actions', 'localize') || has(S, 'themes', 'chip');

  // 2) 攻防对应：一方的网络威胁 ↔ 另一方的防御投入
  if ((has(A, 'actions', 'cyber_defend') && has(B, 'actions', 'cyber_threat')) || (has(B, 'actions', 'cyber_defend') && has(A, 'actions', 'cyber_threat'))) {
    return { label: 'AI威胁↔防御投入', strength: 3 };
  }
  // 3) 政策取向对照：货币紧缩 ↔ 财政扩张（一个收紧利率、一个扩大借款，共同影响融资成本与财政空间）
  if ((has(A, 'actions', 'hike') && has(B, 'actions', 'fiscal_expand')) || (has(B, 'actions', 'hike') && has(A, 'actions', 'fiscal_expand'))) {
    return { label: '紧缩货币↔扩张财政', strength: 2 };
  }
  // 4) 利率 → 股市估值
  if ((has(A, 'actions', 'hike') && has(B, 'themes', 'market')) || (has(B, 'actions', 'hike') && has(A, 'themes', 'market'))) {
    return { label: '利率↑→股市估值', strength: 3 };
  }
  if ((has(A, 'actions', 'cut') && has(B, 'themes', 'market')) || (has(B, 'actions', 'cut') && has(A, 'themes', 'market'))) {
    return { label: '利率↓→股市估值', strength: 3 };
  }
  if ((has(A, 'themes', 'rates') && has(B, 'themes', 'market')) || (has(B, 'themes', 'rates') && has(A, 'themes', 'market'))) {
    return { label: '利率→股市估值', strength: 2 };
  }
  // 5) 美元紧缩 ↔ 本币跨境结算（利率高企下的货币多元化/去美元化潜在关联，弱）
  if ((has(A, 'actions', 'hike') && has(B, 'themes', 'currency')) || (has(B, 'actions', 'hike') && has(A, 'themes', 'currency'))) {
    return { label: '美元紧缩↔本币结算', strength: 1 };
  }
  // 6) AI 资金投入 → 芯片 / 算力 / 股市 / AI 产业
  if ((fundingAI(A) && has(B, 'themes', 'chip')) || (fundingAI(B) && has(A, 'themes', 'chip'))) {
    return { label: 'AI投资→芯片需求', strength: 3 };
  }
  if ((fundingAI(A) && has(B, 'themes', 'compute')) || (fundingAI(B) && has(A, 'themes', 'compute'))) {
    return { label: 'AI投资→算力需求', strength: 3 };
  }
  if ((has(A, 'actions', 'fiscal_expand') && has(A, 'themes', 'ai') && aiEconomy(B)) || (has(B, 'actions', 'fiscal_expand') && has(B, 'themes', 'ai') && aiEconomy(A))) {
    return { label: '财政支持↔AI投资', strength: 3 };
  }
  if ((fundingAI(A) && has(B, 'themes', 'market')) || (fundingAI(B) && has(A, 'themes', 'market'))) {
    return { label: 'AI资本开支↔市场预期', strength: 2 };
  }
  if (fundingAI(A) && fundingAI(B)) {
    return { label: 'AI投资共振', strength: 1 };
  }
  // 9b) 公司关系：同一公司 → 同一主体；供货 → 供货·供应商→客户；竞争 → 竞争·A↔B
  const sharedCompanies = [...A.companies].filter((c) => B.companies.has(c));
  if (sharedCompanies.length) {
    return { label: `同一主体·${COMPANY_BY_ID[sharedCompanies[0]].label}`, strength: 2 };
  }
  for (const ca of A.companies) {
    for (const cb of B.companies) {
      if (ca === cb) continue;
      if (SUPPLY_PAIRS.has(`${ca}>${cb}`)) return { label: `供货·${COMPANY_BY_ID[ca].label}→${COMPANY_BY_ID[cb].label}`, strength: 2 };
      if (SUPPLY_PAIRS.has(`${cb}>${ca}`)) return { label: `供货·${COMPANY_BY_ID[cb].label}→${COMPANY_BY_ID[ca].label}`, strength: 2 };
      if (COMPETITOR_PAIRS.has([ca, cb].sort().join('|'))) return { label: `竞争·${COMPANY_BY_ID[ca].label}↔${COMPANY_BY_ID[cb].label}`, strength: 2 };
    }
  }
  // 9c) 政策—作用对象：政策动作 + 具体对象 → 受影响环节/议题
  for (const rule of POLICY_DATA.rules || []) {
    const acts = rule.actions || [];
    const objNodes = rule.objectNodes || [];
    const tgtNodes = rule.targetNodes || [];
    const tgtThemes = rule.targetThemes || [];
    const hit = (S, other) => {
      if (!acts.some((a) => has(S, 'actions', a))) return false;
      if (objNodes.length && !objNodes.some((n) => has(S, 'nodes', n))) return false;
      const n = tgtNodes.some((x) => has(other, 'nodes', x));
      const t = tgtThemes.some((x) => has(other, 'themes', x));
      return n || t;
    };
    if (hit(A, B) || hit(B, A)) return { label: rule.label, strength: rule.strength || 2 };
  }
  // 8) 技术管制 → 国产替代
  if ((has(A, 'actions', 'restrict') && localizeSide(B)) || (has(B, 'actions', 'restrict') && localizeSide(A))) {
    return { label: '技术管制→国产替代', strength: 3 };
  }
  // 9) 国家安全监管 → 技术自主
  if ((aiRegulateSecurity(A) && localizeSide(B)) || (aiRegulateSecurity(B) && localizeSide(A))) {
    return { label: '安全监管→技术自主', strength: 2 };
  }
  // 9d) 产业链上下游：相邻 1 跳 → 上游·X→Y（强度 2）
  const nodePairs = [];
  for (const x of A.nodes) for (const y of B.nodes) if (x !== y) nodePairs.push([x, y]);
  for (const [x, y] of nodePairs) {
    if (CHAIN_UP.get(x)?.has(y)) return { label: `上游·${CHAIN_NODE_BY_ID[x].label}→${CHAIN_NODE_BY_ID[y].label}`, strength: 2 };
    if (CHAIN_UP.get(y)?.has(x)) return { label: `上游·${CHAIN_NODE_BY_ID[y].label}→${CHAIN_NODE_BY_ID[x].label}`, strength: 2 };
  }
  // 9e) 产业链 2 跳 → 链条·X→Y（强度 1）
  for (const [x, y] of nodePairs) {
    for (const mid of CHAIN_UP.get(x) || []) {
      if (CHAIN_UP.get(mid)?.has(y)) return { label: `链条·${CHAIN_NODE_BY_ID[x].label}→${CHAIN_NODE_BY_ID[y].label}`, strength: 1 };
    }
    for (const mid of CHAIN_UP.get(y) || []) {
      if (CHAIN_UP.get(mid)?.has(x)) return { label: `链条·${CHAIN_NODE_BY_ID[y].label}→${CHAIN_NODE_BY_ID[x].label}`, strength: 1 };
    }
  }
  // 7) 产业链：AI 产业侧 ↔ 芯片
  if ((aiEconomy(A) && has(B, 'themes', 'chip')) || (aiEconomy(B) && has(A, 'themes', 'chip'))) {
    return { label: 'AI产业链↔芯片', strength: 2 };
  }
  // 10) 网络/数据监管 ↔ 安全防御
  if ((has(A, 'actions', 'regulate') && has(A, 'themes', 'cyber') && has(B, 'themes', 'cyber') && has(B, 'actions', 'cyber_defend'))
    || (has(B, 'actions', 'regulate') && has(B, 'themes', 'cyber') && has(A, 'themes', 'cyber') && has(A, 'actions', 'cyber_defend'))) {
    return { label: '网络监管↔安全防御', strength: 2 };
  }
  // 11) 平台合规 ↔ 数据/安全监管
  if ((has(A, 'actions', 'settle') && has(A, 'themes', 'social') && has(B, 'actions', 'regulate') && (has(B, 'themes', 'security') || has(B, 'themes', 'cyber')))
    || (has(B, 'actions', 'settle') && has(B, 'themes', 'social') && has(A, 'actions', 'regulate') && (has(A, 'themes', 'security') || has(A, 'themes', 'cyber')))) {
    return { label: '平台合规↔安全监管', strength: 1 };
  }
  // 12) 同题·网络安全（都涉及网络威胁/防御，但不成攻防对应）
  if (both('themes', 'cyber')) {
    return { label: '同题·网络安全', strength: 1 };
  }
  // 12b) 同题·AI安全（都谈 AI 与国家安全/加密被 AI 攻击等）
  if (both('themes', 'security') && both('themes', 'ai')) {
    return { label: '同题·AI安全', strength: 1 };
  }
  // 13) 同一主体（同一家央行/公司/机构）
  if (sharedEntities.length) {
    return { label: `同一主体·${ENTITY_LABEL[sharedEntities[0]] || ''}`, strength: 2 };
  }
  // 14) 同题·风险投资
  if (both('themes', 'vc')) {
    return { label: '同题·风险投资', strength: 1 };
  }
  // 15) 年度盘点 ↔ 具体内容品类
  if ((has(A, 'themes', 'awards') && (has(B, 'themes', 'film') || has(B, 'themes', 'gaming') || has(B, 'themes', 'streaming')))
    || (has(B, 'themes', 'awards') && (has(A, 'themes', 'film') || has(A, 'themes', 'gaming') || has(A, 'themes', 'streaming')))) {
    return { label: '同题·年度作品', strength: 1 };
  }
  // 16) 财政与利率
  if ((has(A, 'themes', 'fiscal') && has(B, 'themes', 'rates')) || (has(B, 'themes', 'fiscal') && has(A, 'themes', 'rates'))) {
    return { label: '财政↔利率', strength: 2 };
  }
  // 17) 同一条产业链环节（同一节点）→ 同题·{环节}（强度 1）
  const sharedNodes = [...A.nodes].filter((n) => B.nodes.has(n));
  if (sharedNodes.length) {
    const n = CHAIN_NODE_BY_ID[sharedNodes[0]];
    return { label: `同题·${n.label}`, strength: 1 };
  }
  return null;
}

function buildRelations(signals) {
  const nodes = signals.map((s) => ({ sig: extractSignature(s) }));
  const MAX_DEG = 5;
  const degree = new Array(nodes.length).fill(0);
  const edges = [];
  const pairs = [];
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const rel = relate(nodes[i], nodes[j]);
      if (!rel) continue;
      const sharedThemes = [...nodes[i].sig.themes].filter((t) => nodes[j].sig.themes.has(t)).length;
      const score = rel.strength * 10000 + sharedThemes * 100 + (signals[i].weight + signals[j].weight);
      pairs.push({ i, j, label: rel.label, strength: rel.strength, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score || a.i - b.i || a.j - b.j);
  for (const p of pairs) {
    if (degree[p.i] >= MAX_DEG || degree[p.j] >= MAX_DEG) continue;
    edges.push(p);
    degree[p.i] += 1;
    degree[p.j] += 1;
  }
  // 没有连上任何边的节点：只在少数「内聚型」具体议题上补一条弱连接（强度 1）；
  // 贸易、市场、财政这类泛议题不用于兜底，找不到就保持孤立，不硬凑
  const FILLER_THEMES = new Set(['ai', 'chip', 'cyber', 'health', 'education', 'film', 'gaming', 'streaming', 'climate', 'energy', 'museum', 'robot', 'satellite', 'crypto', 'ev']);
  for (let i = 0; i < nodes.length; i += 1) {
    if (degree[i] > 0) continue;
    let best = null;
    for (let j = 0; j < nodes.length; j += 1) {
      if (j === i || degree[j] >= MAX_DEG) continue;
      const shared = [...nodes[i].sig.themes].filter((t) => FILLER_THEMES.has(t) && nodes[j].sig.themes.has(t));
      if (!shared.length) continue;
      const sc = shared.length * 1000 + (signals[i].weight + signals[j].weight);
      if (!best || sc > best.sc) best = { j, sc, theme: shared[0] };
    }
    if (!best) continue;
    edges.push({ i, j: best.j, label: `同题·${THEME_LABEL[best.theme]}`, strength: 1 });
    degree[i] += 1;
    degree[best.j] += 1;
  }
  const related = signals.map(() => []);
  edges.forEach((e) => {
    related[e.i].push({ id: signals[e.j].id, strength: e.strength, label: e.label });
    related[e.j].push({ id: signals[e.i].id, strength: e.strength, label: e.label });
  });
  return related;
}

/* ------------------------------------------------------------------ */
/* 事件线（threads）· 最小版 A                                           */
/* ------------------------------------------------------------------ */
// 只做「同一事件的跨日追踪」：把同一主体（机构 / 公司）在同一个具体议题上的多天报道归到一条线。
// 不做跨日因果推断（那是 B），也不给「影响力」打分（那是 C）；线上只记录可核实的事实：
// 首次出现、最近更新、覆盖天数、证据条数、当前阶段（仅当原文出现明确字眼时才标）。
const THREAD_WINDOW_DAYS = 30;
// 泛议题不参与「同一事件」判定：只共享「贸易 / 股市 / 财政 / 利率 / 货币结算」不算同一件事
const THREAD_BROAD_THEMES = new Set(['market', 'trade', 'fiscal', 'rates', 'currency']);
const THREAD_STAGES = [
  { key: 'ended', zh: ['废止', '暂停', '取消', '撤回', '终止', '解除', '撤销'], en: ['repeal', 'suspended', 'scrapped', 'withdrawn', 'terminated', 'lifted', 'cancelled'] },
  { key: 'effective', zh: ['生效', '落地', '正式施行', '正式实施', '起实施', '起施行', '开征', '正式执行'], en: ['takes effect', 'take effect', 'took effect', 'comes into force', 'came into force', 'enforced', 'in force'] },
  { key: 'adopted', zh: ['通过', '签署', '批准', '表决', '公布', '发布', '出台', '审议通过'], en: ['passed', 'signed', 'approved', 'enacted', 'cleared', 'voted'] },
  { key: 'proposed', zh: ['提出', '提案', '草案', '酝酿', '计划', '研究制定', '征求意见', '建议'], en: ['propose', 'proposed', 'proposal', 'draft', 'plans', 'weighs', 'mulls'] }
];
const STAGE_LABEL = {
  proposed: '提出/酝酿', adopted: '通过/签署', effective: '生效/实施', ended: '中止/废止',
  followup: '后续进展', ongoing: '持续跟踪'
};

// 只有带政策动作的资讯才判断阶段（产品发布、财报这类不用「提出/通过/生效」去套）
const THREAD_POLICY_ACTIONS = new Set(['regulate', 'restrict', 'support', 'tariff', 'fiscal_expand', 'fiscal_tighten', 'procurement', 'reimbursement', 'license', 'supply_cut', 'hike', 'cut', 'settle']);

function detectStage(textZh, textEn) {
  for (const st of THREAD_STAGES) {
    if (st.zh.some((w) => textZh.includes(w))) return st.key;
    if (textEn && st.en.some((w) => wordRe(w).test(textEn))) return st.key;
  }
  return null;
}

// 判断某条资讯的阶段：先看标题（最精确），标题没有明确字眼就返回 null，不拿摘要里的泛词去猜
function stageOfSignal(s, sig) {
  if (![...sig.actions].some((a) => THREAD_POLICY_ACTIONS.has(a))) return null;
  const textEn = s.source?.lang === 'en' ? `${s.source.articleTitle || ''}` : '';
  return detectStage(s.title || '', textEn);
}

// 主体是否出现在标题里（用于给事件线取更贴切的名字）
function anchorInText(anchor, text) {
  if (anchor.startsWith('pol:')) {
    const id = anchor.slice(4);
    const def = POLICY_NAME_BY_ID[id];
    const aliases = def ? def.aliases : [id];
    return aliases.some((a) => (/^[\x00-\x7F]+$/.test(a) ? wordRe(a).test(text) : text.includes(a)));
  }
  const ent = REL_ENTITIES.find((e) => e.key === anchor);
  if (ent) {
    if (ent.zh.some((w) => text.includes(w))) return true;
    if (ent.en.some((w) => wordRe(w).test(text))) return true;
    return false;
  }
  const co = COMPANY_BY_ID[anchor];
  if (co) return (co.aliases || []).some((a) => (/^[\x00-\x7F]+$/.test(a) ? wordRe(a).test(text) : text.includes(a)));
  return false;
}

// 通用模式抽到的公文全名太长（如「关于进一步推动抽水蓄能高质量发展的指导意见」），展示时取「关于…的」中间那段
function shortPolicyLabel(name) {
  const m = /^关于(.{2,30}?)的(?:指导|实施|行动)?(?:意见|通知|决定|方案|办法|规定|细则|规划|纲要)$/.exec(name || '');
  return m ? m[1] : (name || '');
}

function anchorLabelOf(anchor) {
  if (anchor.startsWith('pol:')) {
    const id = anchor.slice(4);
    return POLICY_NAME_BY_ID[id]?.label || shortPolicyLabel(id);
  }
  return ENTITY_LABEL[anchor] || COMPANY_BY_ID[anchor]?.label || CHAIN_NODE_BY_ID[anchor]?.label || anchor;
}

// 一条资讯的主体 / 议题画像：主体优先取标题里出现的，标题没提就退回全部主体
function threadProfile(sig, title) {
  const allAnchors = [...sig.entities, ...sig.companies, ...(sig.policies || [])];
  const titleAnchors = allAnchors.filter((a) => anchorInText(a, title || ''));
  return {
    anchors: titleAnchors.length ? titleAnchors : allAnchors,
    titleAnchors,
    themes: [...sig.themes].filter((t) => !THREAD_BROAD_THEMES.has(t))
  };
}

// 判断一条资讯能否挂到已有事件线：同主体 + 至少一个相同具体议题 + 在 30 天窗口内
function matchThread(sig, title, thread, dateKey) {
  const p = threadProfile(sig, title);
  if (!p.anchors.length) return null;
  const gap = (Date.parse(dateKey) - Date.parse(thread.lastSeen)) / 86400000;
  if (!(gap <= THREAD_WINDOW_DAYS)) return null;
  const sharedAnchors = p.anchors.filter((a) => thread.anchors.includes(a));
  if (!sharedAnchors.length) return null;
  const sharedThemes = p.themes.filter((t) => thread.themes.includes(t));
  const sharedPolicies = sharedAnchors.filter((a) => a.startsWith('pol:'));
  // 同一个具名政策本身就是强关联：即使没有共同的具体议题（如「中国汽车禁令法案」只有贸易议题）也能挂线
  if (!sharedThemes.length && !sharedPolicies.length) return null;
  return { score: sharedAnchors.length * 2 + sharedThemes.length + (sharedPolicies.length ? 1 : 0), ...p };
}

// 事件线后续进展名额：不占每日 16 条（4 领域 × 4）主名额，单独最多追加 4 条，
// 且只收录「能挂到历史事件线上」的候选（同主体 + 同具体议题），同一条线同一天最多 1 条。
const FOLLOWUP_MAX = 4;
const FOLLOWUP_PER_THREAD = 1;
// 至少「同主体 + 两个相同具体议题」（2 + 2 = 4），或「两个主体 + 一个议题」；
// 只是提到同一家公司顺带聊到一个话题的稿子（score 3）不算后续进展
const FOLLOWUP_MIN_SCORE = 4;

function pickFollowUps(candidates, picked, priorDays, dateKey, limit = FOLLOWUP_MAX) {
  const threads = buildThreads(priorDays);
  if (!threads.length) return [];
  const pickedLinks = new Set(picked.map((c) => c.link));
  const usedPerThread = new Map();
  const out = [];
  const pool = candidates.filter((c) => !pickedLinks.has(c.link)).sort((a, b) => (b.score || 0) - (a.score || 0));
  for (const c of pool) {
    if (out.length >= limit) break;
    // 用与正式入榜时一致的文本（清洗 + 截断后的摘要）来判定，避免原始 RSS 描述里的长尾内容造成误配
    const summary = c.lang === 'en'
      ? (c.rawSummary || cleanSummaryEn(c.desc) || c.title)
      : cleanSummary(c.desc, c.title);
    const sig = extractSignature({
      title: c.title,
      summary,
      source: { lang: c.lang, articleTitle: c.title, originalSummary: c.lang === 'en' ? summary : c.desc }
    });
    let best = null;
    for (const th of threads) {
      const hit = matchThread(sig, c.title, th, dateKey);
      if (!hit || hit.score < FOLLOWUP_MIN_SCORE) continue;
      if (!best || hit.score > best.score || (hit.score === best.score && th.lastSeen > best.thread.lastSeen)) best = { thread: th, score: hit.score };
    }
    if (!best) continue;
    if ((usedPerThread.get(best.thread.id) || 0) >= FOLLOWUP_PER_THREAD) continue;
    usedPerThread.set(best.thread.id, (usedPerThread.get(best.thread.id) || 0) + 1);
    c.followUp = true;
    out.push(c);
  }
  return out;
}

// days: [{ date: 'YYYY-MM-DD', signals: [...] }]，按日期升序处理；返回事件线数组（按最近更新倒序）。
function buildThreads(days) {
  const ordered = [...(days || [])].filter((d) => d && d.date && Array.isArray(d.signals))
    .sort((a, b) => a.date.localeCompare(b.date));
  const threads = [];
  for (const day of ordered) {
    const list = [...day.signals].sort((a, b) => (b.weight || 0) - (a.weight || 0) || String(a.id).localeCompare(String(b.id)));
    for (const s of list) {
      const sig = extractSignature(s);
      const { anchors, titleAnchors, themes } = threadProfile(sig, s.title);
      if (!anchors.length) continue; // 没有机构 / 公司主体就不建线，避免用泛议题凑出「伪事件线」
      const explicit = stageOfSignal(s, sig);
      // 只和「线创建时冻结的画像」比对：同一主体 + 至少一个相同具体议题，30 天内
      let best = null;
      let bestScore = 0;
      for (const th of threads) {
        const hit = matchThread(sig, s.title, th, day.date);
        if (!hit) continue;
        if (hit.score > bestScore) { best = th; bestScore = hit.score; }
      }
      const stage = explicit || (best ? 'followup' : 'ongoing');
      const item = { date: day.date, signalId: s.id, shortTitle: s.shortTitle, title: s.title, domain: s.domain, weight: s.weight, stage };
      if (best) {
        best.items.push(item);
        best.lastSeen = day.date;
      } else {
        const anchor = anchors[0];
        const theme = themes[0] || null;
        const policyAnchors = anchors.filter((a) => a.startsWith('pol:'));
        // 命名优先级：具名政策直接用政策名；否则「主体 · 议题」（主体不在标题里且没有具体议题时，用短标题更贴切）
        const title = policyAnchors.length
          ? anchorLabelOf(policyAnchors[0])
          : (titleAnchors.length || theme
            ? `${anchorLabelOf(anchor)}${theme ? ` · ${THEME_LABEL[theme] || theme}` : ''}`
            : (s.shortTitle || anchorLabelOf(anchor)));
        threads.push({
          id: `th-${s.id}`,
          title,
          anchors: [...new Set(anchors)],
          themes: [...new Set(themes)],
          firstSeen: day.date,
          lastSeen: day.date,
          items: [item]
        });
      }
    }
  }
  return threads.map((th) => {
    const explicitStages = th.items.map((x) => x.stage).filter((x) => x !== 'followup' && x !== 'ongoing');
    const stage = explicitStages.length ? explicitStages[explicitStages.length - 1] : 'ongoing';
    return {
      id: th.id,
      title: th.title,
      anchors: th.anchors,
      themes: th.themes,
      stage,
      stageLabel: STAGE_LABEL[stage],
      firstSeen: th.firstSeen,
      lastSeen: th.lastSeen,
      coverageDays: new Set(th.items.map((x) => x.date)).size,
      evidenceCount: th.items.length,
      items: th.items.map((x) => ({ ...x, stageLabel: STAGE_LABEL[x.stage] }))
    };
  }).sort((a, b) => b.lastSeen.localeCompare(a.lastSeen) || b.evidenceCount - a.evidenceCount || (b.items[0]?.weight || 0) - (a.items[0]?.weight || 0));
}

/* ------------------------------------------------------------------ */
/* 多样性选稿                                                          */
/* ------------------------------------------------------------------ */

function pickByDomain(candidates) {
  const pickedByDomain = {};
  const sourceCount = new Map(); // 单一媒体全站已入选条数
  const passes = [
    { maxFeed: 1, maxMainland: 2, maxSource: 2 },
    { maxFeed: 2, maxMainland: 3, maxSource: 3 },
    { maxFeed: 99, maxMainland: 99, maxSource: 99 }
  ];
  for (const domain of DOMAINS) {
    const pool = candidates.filter((c) => c.domain === domain).sort((a, b) => b.score - a.score || b.date - a.date);
    const chosen = [];
    const feedCount = new Map();
    const mainlandCount = () => chosen.filter((c) => c.feed.region === '中国大陆').length;
    const canTake = (c, pass) => !chosen.includes(c)
      && (feedCount.get(c.feed.key) || 0) < pass.maxFeed
      && !(c.feed.region === '中国大陆' && mainlandCount() >= pass.maxMainland)
      && (sourceCount.get(c.feed.source) || 0) < pass.maxSource;
    const take = (c) => {
      chosen.push(c);
      feedCount.set(c.feed.key, (feedCount.get(c.feed.key) || 0) + 1);
    };
    // 先保底 2 条中文来源（含国际中文媒体），避免整轮都是机翻稿
    for (const c of pool) {
      if (chosen.filter((x) => x.lang === 'zh').length >= 2) break;
      if (c.lang !== 'zh' || !canTake(c, passes[0])) continue;
      take(c);
    }
    for (const pass of passes) {
      for (const c of pool) {
        if (chosen.length >= PER_DOMAIN) break;
        if (!canTake(c, pass)) continue;
        take(c);
      }
      if (chosen.length >= PER_DOMAIN) break;
    }
    if (chosen.length < PER_DOMAIN) {
      throw new Error(`领域 ${domain} 仅找到 ${chosen.length} 条可用资讯（需要 ${PER_DOMAIN} 条），中止写入`);
    }
    chosen.forEach((c) => sourceCount.set(c.feed.source, (sourceCount.get(c.feed.source) || 0) + 1));
    pickedByDomain[domain] = chosen;
  }
  return pickedByDomain;
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

async function main() {
  const now = new Date();
  const today = tzParts(now);
  const current = JSON.parse(readFileSync(SIGNALS_PATH, 'utf8'));
  const history = existsSync(HISTORY_PATH)
    ? JSON.parse(readFileSync(HISTORY_PATH, 'utf8'))
    : { meta: {}, days: [] };
  history.days = Array.isArray(history.days) ? history.days : [];

  const currentDate = current.meta?.snapshot ? tzParts(new Date(current.meta.snapshot)) : null;
  const currentIsToday = !!(currentDate && currentDate.dateKey === today.dateKey);
  if (!FORCE && currentIsToday) {
    console.log(`今日（${today.dateKey}）快照已存在：${current.meta.snapshotLabel}，跳过抓取。使用 --force 可强制重抓。`);
    return;
  }

  const scoring = current.meta?.scoring;
  if (!scoring) throw new Error('signals.json 缺少 meta.scoring，无法计算权重');

  console.log(`开始抓取 · ${isoUTC8(now)} · ${FEEDS.length} 个 RSS 源`);
  const results = await Promise.allSettled(FEEDS.map((feed) => fetchFeed(feed)));
  const failedFeeds = [];
  const raw = [];
  results.forEach((r, idx) => {
    if (r.status === 'fulfilled') {
      if (VERBOSE) console.log(`  ${FEEDS[idx].label}: ${r.value.length} 条`);
      raw.push(...r.value);
    } else {
      failedFeeds.push(FEEDS[idx].label);
      console.warn(`  ${FEEDS[idx].label}: 抓取失败（${r.reason?.message || r.reason}）`);
    }
  });
  console.log(`抓取完成：${FEEDS.length - failedFeeds.length}/${FEEDS.length} 个源可用，共 ${raw.length} 条原始条目`);

  // 时间窗口 + 内容过滤
  const windowMs = WINDOW_HOURS * 3600000;
  const filtered = raw.filter((it) => {
    const age = now - it.date;
    if (age > windowMs || age < -10 * 60000) return false;
    const text = `${it.title} ${it.desc}`;
    if (isBlocked(text, it.feed.lang)) return false;
    if (it.desc.length < (it.feed.lang === 'en' ? 40 : 24)) return false;
    return true;
  });

  // 历史/当前已出现过的标题，避免重复收录（中英文分别按字二元组 / 词集合比对）
  const knownFps = [];
  const addKnown = (list) => (list || []).forEach((s) => {
    if (s?.title) knownFps.push({ lang: s.source?.lang || 'zh', fp: fingerprint(s.title, s.source?.lang || 'zh') });
  });
  // 同一天强制重抓时不排除当天旧稿，只排除更早的历史快照，保证 --force 结果可复现
  if (!currentIsToday) addKnown(current.signals);
  history.days.forEach((d) => { if (d.date !== today.dateKey) addKnown(d.signals); });

  // 去重 + 分类 + 打分
  const candidates = [];
  const seenLinks = new Set();
  for (const it of filtered) {
    const lang = it.feed.lang;
    const linkKey = it.link.replace(/\?.*$/, '');
    if (seenLinks.has(linkKey)) continue;
    const norm = lang === 'zh' ? normalizeTitle(it.title) : it.title.trim().toLowerCase();
    if (lang === 'zh' && norm.length < 6) continue;
    if (lang === 'en' && norm.length < 16) continue;
    const fp = fingerprint(it.title, lang);
    const limit = lang === 'en' ? 0.6 : 0.58;
    if (knownFps.some((k) => k.lang === lang && jaccard(k.fp, fp) >= limit)) continue;
    if (candidates.some((c) => c.lang === lang && jaccard(c.fp, fp) >= limit)) continue;
    seenLinks.add(linkKey);
    const domain = classify(it);
    const item = {
      ...it,
      lang,
      link: it.link.replace(/[?&]f=rss$/i, ''),
      domain,
      desc: cleanText(it.desc),
      fp
    };
    item.score = candidateScore(item, now);
    item.concepts = conceptSet(`${item.title} ${item.desc}`);
    const dupIdx = candidates.findIndex((c) => isSameEvent(c, item));
    if (dupIdx >= 0) {
      // 同一事件只保留分数更高的一条（另一家/另一语言的报道不再重复入选）
      if (item.score > candidates[dupIdx].score) candidates[dupIdx] = item;
      continue;
    }
    candidates.push(item);
  }
  console.log(`去重与过滤后候选：${candidates.length} 条`);

  if (VERBOSE) {
    for (const domain of DOMAINS) {
      console.log(`\n[${domain}] 候选前 12：`);
      candidates.filter((c) => c.domain === domain).sort((a, b) => b.score - a.score).slice(0, 12)
        .forEach((c) => console.log(`  ${String(c.score).padStart(3)} | ${c.lang} | ${c.feed.label} | ${c.title.slice(0, 48)} | desc ${c.desc.length}`));
    }
  }

  // 每个领域选 4 条：至少 2 条中文来源；同领域不重复同一 RSS 源、单一媒体全站最多 2 条、中国大陆来源每领域最多 2 条
  const pickedByDomain = pickByDomain(candidates);

  const pickedAll = DOMAINS.flatMap((d) => pickedByDomain[d]);

  // 事件线后续进展：从剩余候选里挑能挂到历史事件线上的，最多 4 条，不占 16 条主名额
  const priorDays = history.days
    .filter((d) => d && d.date && d.date !== today.dateKey)
    .map((d) => ({ date: d.date, signals: d.signals || [] }));
  const followUps = pickFollowUps(candidates, pickedAll, priorDays, today.dateKey);
  if (followUps.length) {
    console.log(`\n事件线后续进展 ${followUps.length} 条（不占 16 条主名额）：`);
    followUps.forEach((c) => console.log(`  [${c.domain.padEnd(8)}] ${c.score} | ${c.feed.label} | ${c.title.slice(0, 44)}`));
  }

  // 英文条目：标题与摘要机器翻译为中文（保留英文原文）
  const enItems = [...pickedAll, ...followUps].filter((c) => c.lang === 'en');
  console.log(`\n英文条目 ${enItems.length} 条，开始机器翻译…`);
  await mapLimit(enItems, 4, async (c) => {
    c.rawSummary = cleanSummaryEn(c.desc);
    const [tTitle, tSummary] = await Promise.all([translateToZh(c.title), translateToZh(c.rawSummary || c.title)]);
    c.zhTitle = tTitle;
    c.zhSummary = tSummary;
    if (VERBOSE) console.log(`  ${tTitle ? '译' : '未译'} | ${c.feed.label} | ${(tTitle || c.title).slice(0, 36)}`);
  });
  const translatedCount = enItems.filter((c) => c.zhTitle).length;
  console.log(`翻译完成：${translatedCount}/${enItems.length} 条英文标题译为中文`);

  // 组装信号：16 条主名额 + 最多 4 条事件线后续进展
  const compactDate = today.dateKey.replace(/-/g, '');
  const makeSignal = (c, domain, id, followUp) => {
    const p = tzParts(c.date);
    const lang = c.lang;
    let title = c.title;
    let summary;
    let translated = false;
    let enSummary = '';
    if (lang === 'en') {
      enSummary = c.rawSummary || cleanSummaryEn(c.desc);
      translated = !!c.zhTitle;
      title = c.zhTitle || c.title;
      summary = c.zhSummary ? truncateAtSentence(c.zhSummary, 150) : truncateAtSentenceEn(enSummary || c.title, 220);
    } else {
      summary = cleanSummary(c.desc, c.title);
    }
    const granularity = lang === 'en'
      ? (c.zhSummary
        ? (c.zhSummary.length >= 55 ? 'detailed' : c.zhSummary.length >= 30 ? 'partial' : 'qualitative')
        : (enSummary.length >= 160 ? 'detailed' : enSummary.length >= 70 ? 'partial' : 'qualitative'))
      : (c.desc.length >= 55 ? 'detailed' : 'partial');
    const tier = c.feed.tier;
    const evidence = { tier, material: (tier === 'wire' || tier === 'first-hand') ? 'primary' : 'secondary', granularity };
    const sourceScore = sourceScoreFromEvidence(evidence, scoring);
    if (sourceScore === null) throw new Error(`无法按 evidence 计算信源充分度：${c.title}`);
    const textZh = `${title} ${summary}`;
    const textEn = lang === 'en' ? `${c.title} ${c.desc}` : '';
    const policy = scorePolicy(textEn || textZh, domain, lang);
    const market = scoreMarket(textEn || textZh, domain, lang);
    const weight = sourceScore + policy + market;
    let shortTitle = lang === 'en' ? (c.zhTitle ? makeShortTitle(c.zhTitle) : makeShortTitleEn(c.title)) : makeShortTitle(c.title);
    if (shortTitle.length > 8) shortTitle = shortTitle.slice(0, 8);
    const enText = lang === 'en' ? `${c.title} ${c.desc}` : '';
    return {
      id,
      domain,
      title,
      shortTitle,
      summary,
      weight,
      previousWeight: weight,
      time: p.time,
      publishedAt: isoUTC8(c.date),
      location: detectLocation(title, summary, enText, c.feed.home),
      ...(followUp ? { followUp: true } : {}),
      source: {
        name: c.feed.source,
        region: c.feed.region,
        lang,
        url: c.link,
        verified: true,
        articleTitle: c.title,
        ...(lang === 'en' ? { originalSummary: enSummary || truncateAtSentenceEn(c.desc, 220), translated } : {}),
        evidence: {
          tier: evidence.tier,
          material: evidence.material,
          granularity: evidence.granularity,
          basis: `${c.feed.label} RSS 自动抓取（${p.dateKey} ${p.time} 发布），摘要取自 RSS 描述${lang === 'en' ? (translated ? '；英文标题与摘要经机器翻译为中文，原文见原文标题与原文摘要' : '；未取得机器翻译，保留英文原文') : ''}${followUp ? '；作为事件线后续进展额外收录（不占每日 16 条主名额）' : ''}。`
        }
      },
      weightBreakdown: [
        { key: 'source', label: '信源充分度', score: sourceScore, max: 40 },
        { key: 'policy', label: '政策影响', score: policy, max: 35 },
        { key: 'market', label: '市场敏感度', score: market, max: 25 }
      ],
      related: []
    };
  };
  let signals = [];
  for (const domain of DOMAINS) {
    pickedByDomain[domain].forEach((c, idx) => signals.push(makeSignal(c, domain, `${compactDate}-${domain}-${idx + 1}`, false)));
  }
  followUps.forEach((c, k) => signals.push(makeSignal(c, c.domain, `${compactDate}-${c.domain}-x${k + 1}`, true)));

  // 归档上一份快照（同一天强制重抓时只覆盖当天快照，不把当天写进历史）
  history.days = history.days.filter((d) => d.date !== today.dateKey);
  const archivedDay = currentDate && !currentIsToday ? {
    date: currentDate.dateKey,
    snapshot: current.meta.snapshot,
    snapshotLabel: current.meta.snapshotLabel,
    archivedAt: isoUTC8(now),
    signals: current.signals
  } : null;
  if (archivedDay && current.signals?.length) {
    const idx = history.days.findIndex((d) => d.date === archivedDay.date);
    if (idx >= 0) history.days[idx] = archivedDay;
    else history.days.push(archivedDay);
  }
  history.days.sort((a, b) => b.date.localeCompare(a.date));

  // 领域热度较上一快照：把领域总分差按权重分摊到 4 条信号上
  const prevSignals = archivedDay?.signals || history.days.find((d) => d.date !== today.dateKey)?.signals || [];
  for (const domain of DOMAINS) {
    // 领域热度只按 16 条主名额对比，后续进展不参与（否则会凭空抬高领域总分）
    const list = signals.filter((s) => s.domain === domain && !s.followUp);
    const prevTotal = prevSignals.filter((s) => s.domain === domain && !s.followUp).reduce((n, s) => n + (Number(s.weight) || 0), 0);
    const newTotal = list.reduce((n, s) => n + s.weight, 0);
    const delta = prevTotal ? newTotal - prevTotal : 0;
    const base = Math.trunc(delta / list.length);
    let rem = delta - base * list.length;
    const order = list.map((_, i) => i).sort((a, b) => list[b].weight - list[a].weight);
    const shares = list.map(() => base);
    for (let k = 0; k < Math.abs(rem); k += 1) shares[order[k % list.length]] += Math.sign(rem);
    list.forEach((s, i) => { s.previousWeight = s.weight - shares[i]; });
  }

  // 关联
  const related = buildRelations(signals);
  signals.forEach((s, i) => { s.related = related[i]; });

  // 按既有同分规则排序
  const bd = (s, key) => (s.weightBreakdown.find((f) => f.key === key) || {}).score || 0;
  signals.sort((a, b) => b.weight - a.weight
    || bd(b, 'policy') - bd(a, 'policy')
    || bd(b, 'source') - bd(a, 'source')
    || bd(b, 'market') - bd(a, 'market'));

  // 事件线（跨日同一事件追踪）：用全部归档 + 今日快照重建，结果确定、可自愈
  const buildThreadDays = () => [
    ...history.days.map((d) => ({ date: d.date, signals: d.signals || [] })).filter((d) => d.date !== today.dateKey),
    { date: today.dateKey, signals }
  ];
  let threads = buildThreads(buildThreadDays());

  // 兜底：后续进展必须真的挂到跨日事件线上（翻译后文本变化、标题里主体变化等都可能让匹配落空），
  // 没挂上的直接剔除并重算关联，宁可少一条后续，也不让「标记为后续进展却不属于任何事件线」的数据进库
  const attachedFollowUps = new Set(threads.filter((t) => t.evidenceCount > 1).flatMap((t) => t.items.map((it) => it.signalId)));
  const droppedFollowUps = signals.filter((s) => s.followUp && !attachedFollowUps.has(s.id));
  if (droppedFollowUps.length) {
    console.log(`\n后续进展复核：剔除 ${droppedFollowUps.length} 条未挂上跨日事件线的条目（${droppedFollowUps.map((s) => s.id).join('、')}）`);
    signals = signals.filter((s) => !droppedFollowUps.includes(s));
    const relatedAfter = buildRelations(signals);
    signals.forEach((s, i) => { s.related = relatedAfter[i]; });
    threads = buildThreads(buildThreadDays());
  }
  const multiThreads = threads.filter((t) => t.evidenceCount > 1);
  const threadsDoc = {
    meta: {
      updatedAt: isoUTC8(now),
      windowDays: THREAD_WINDOW_DAYS,
      note: '事件线由 scripts/crawl.mjs 依据「同一主体（机构/公司）+ 同一具体议题」在 30 天内自动归并；只记录首次/最近出现、覆盖天数、证据条数与阶段标签（仅原文出现明确字眼时标注），不做因果推断，也不代表已证实的影响。',
      threads: threads.length,
      multiItemThreads: multiThreads.length,
      items: threads.reduce((n, t) => n + t.evidenceCount, 0)
    },
    threads
  };

  // 下一次 08:17（UTC+8）= 次日 00:17 UTC（与工作流首个 cron 对齐）
  const next = new Date(Date.UTC(today.y, today.m - 1, today.d, 0, 17, 0));
  const nextRun = next.getTime() <= now.getTime() ? new Date(next.getTime() + 24 * 3600000) : next;

  const sourceNames = [...new Set(signals.map((s) => s.source.name))];
  const sourceRegions = [...new Set(signals.map((s) => s.source.region))];
  const translatedTotal = signals.filter((s) => s.source.translated).length;
  const regionText = sourceRegions.length > 5 ? `${sourceRegions.slice(0, 5).join('、')}等 ${sourceRegions.length} 个地区` : sourceRegions.join('、');
  const currentMeta = current.meta || {};
  const meta = {
    brand: 'SIGNAL ATLAS',
    title: '全球战略资讯地图',
    snapshot: isoUTC8(now),
    snapshotLabel: `快照 ${today.time} (UTC+8)`,
    nextUpdate: isoUTC8(nextRun),
    cadenceHours: 24,
    updateWindowLabel: '每日 08:17 (UTC+8)',
    scheduleNote: `每日 08:17 (UTC+8) 自动抓取，此后约每 2 小时兜底补跑（当天已有快照则自动跳过）· 最近运行 ${today.dateKey} ${today.time}`,
    previousSnapshotLabel: (archivedDay || history.days[0]) ? `上一快照 ${(archivedDay || history.days[0]).date} ${tzParts(new Date((archivedDay || history.days[0]).snapshot)).time} (UTC+8)` : '上一快照',
    isSampleData: false,
    verified: true,
    verifiedAt: isoUTC8(now),
    autoCollected: true,
    collectionMode: 'rss',
    sourceFeeds: sourceNames,
    sourceCount: sourceNames.length,
    sourceRegions,
    translatedCount: translatedTotal,
    followUpCount: signals.filter((s) => s.followUp).length,
    failedFeeds,
    dataNote: `本轮 ${signals.length} 条（${signals.filter((s) => !s.followUp).length} 条主名额 + ${signals.filter((s) => s.followUp).length} 条事件线后续进展）由 GitHub Actions 每日 08:17 (UTC+8) 起从 ${sourceNames.length} 家媒体（${regionText}）的 RSS 自动抓取；${translatedTotal ? `其中 ${translatedTotal} 条英文来源的标题与摘要是机器翻译，原文标题、原文摘要与链接可在详情中核对；` : ''}后续进展只收录能挂到近 30 天事件线上的报道，不占每日 16 条主名额；权重、关联与领域热度按既定锚点与规则自动估算，未逐条人工复核，不构成投资建议。`,
    scoring: {
      ...scoring,
      note: '信源充分度由 source.evidence 按规则算出；政策影响与市场敏感度由抓取脚本按关键词规则自动估算（锚点不变），均为编辑部口径下的自动判断，不是来源网站的事实。'
    }
  };

  const nextData = { meta, domains: current.domains, signals };
  history.meta = {
    updatedAt: isoUTC8(now),
    note: '每日归档快照，由 scripts/crawl.mjs 自动维护；days 按日期倒序。',
    days: history.days.length,
    signals: history.days.reduce((n, d) => n + (d.signals?.length || 0), 0)
  };

  console.log('\n本轮入选：');
  for (const s of signals) {
    console.log(`  [${s.domain.padEnd(8)}] ${String(s.weight).padStart(2)} | ${s.shortTitle} | ${s.source.name}（${s.source.region}${s.source.lang === 'en' ? (s.source.translated ? '·译' : '·未译') : ''}） | ${s.title.slice(0, 34)} | ${s.location.name} ${s.time}`);
    if (VERBOSE) console.log(`      summary: ${s.summary}`);
  }
  console.log(`\n来源：${sourceNames.length} 家 / ${sourceRegions.length} 个地区；信号 ${signals.length} 条（后续进展 ${signals.filter((s) => s.followUp).length} 条）；关联边：${signals.reduce((n, s) => n + s.related.length, 0) / 2} 条；历史归档天数：${history.days.length}`);
  if (failedFeeds.length) console.log(`失败源（${failedFeeds.length}）：${failedFeeds.join('、')}`);

  if (DRY) {
    console.log('\n--dry-run：未写入文件');
    return;
  }
  writeFileSync(SIGNALS_PATH, JSON.stringify(nextData, null, 2) + '\n', 'utf8');
  writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2) + '\n', 'utf8');
  writeFileSync(THREADS_PATH, JSON.stringify(threadsDoc, null, 2) + '\n', 'utf8');
  console.log(`\n已写入 signals.json（${today.dateKey}）、history.json（归档 ${history.days.length} 天）与 threads.json（${threads.length} 条事件线，其中 ${multiThreads.length} 条跨日）`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('\n抓取失败：' + (err && err.stack ? err.stack : err));
    process.exit(1);
  });
}

export { buildRelations, extractSignature, buildThreads, detectStage, STAGE_LABEL, THREAD_BROAD_THEMES, THREAD_WINDOW_DAYS, pickFollowUps, matchThread, FOLLOWUP_MAX, extractPolicyAnchors, extractPolicyNames };
