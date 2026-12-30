#!/usr/bin/env node
// SIGNAL ATLAS · 每日资讯抓取脚本
// 用法：
//   node scripts/crawl.mjs            # 抓取当天快照；若当天已有快照则跳过
//   node scripts/crawl.mjs --force    # 强制重新抓取当天快照
//   node scripts/crawl.mjs --dry-run  # 只打印候选与结果，不写文件
//
// 流程：
//   1. 拉取配置好的 RSS 源，保留近 30 小时内的条目
//   2. 过滤非战略类/敏感类条目，按关键词归类到 政治 / 经济 / 科技 / 文化
//   3. 每个领域选 4 条（共 16 条），按 meta.scoring 锚点计算权重
//   4. 按主题关键词自动生成双向关联边
//   5. 把上一份 signals.json 归档进 history.json，再写入新快照

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIGNALS_PATH = path.join(ROOT, 'signals.json');
const HISTORY_PATH = path.join(ROOT, 'history.json');

const FORCE = process.argv.includes('--force');
const DRY = process.argv.includes('--dry-run');
const VERBOSE = process.argv.includes('--verbose');

const TZ_MS = 8 * 3600 * 1000; // UTC+8
const WINDOW_HOURS = 30;
const PER_DOMAIN = 4;
const DOMAINS = ['politics', 'economy', 'tech', 'culture'];

const FEEDS = [
  { key: 'cn-china', label: '中国新闻网·时政', source: '中国新闻网', url: 'https://www.chinanews.com.cn/rss/china.xml', domain: 'politics', tier: 'wire' },
  { key: 'cn-world', label: '中国新闻网·国际', source: '中国新闻网', url: 'https://www.chinanews.com.cn/rss/world.xml', domain: 'politics', tier: 'wire' },
  { key: 'cn-finance', label: '中国新闻网·财经', source: '中国新闻网', url: 'https://www.chinanews.com.cn/rss/finance.xml', domain: 'economy', tier: 'wire' },
  { key: 'cn-culture', label: '中国新闻网·文化', source: '中国新闻网', url: 'https://www.chinanews.com.cn/rss/culture.xml', domain: 'culture', tier: 'wire' },
  { key: 'cn-edu', label: '中国新闻网·教育', source: '中国新闻网', url: 'https://www.chinanews.com.cn/rss/edu.xml', domain: 'culture', tier: 'wire' },
  { key: 'cn-health', label: '中国新闻网·健康', source: '中国新闻网', url: 'https://www.chinanews.com.cn/rss/health.xml', domain: 'culture', tier: 'wire' },
  { key: 'ithome', label: 'IT之家', source: 'IT之家', url: 'https://www.ithome.com/rss/', domain: 'tech', tier: 'original' },
  { key: 'huxiu', label: '虎嗅', source: '虎嗅', url: 'https://www.huxiu.com/rss/0.xml', domain: 'economy', tier: 'repost' }
];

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

/* ------------------------------------------------------------------ */
/* RSS 解析                                                            */
/* ------------------------------------------------------------------ */

function pickTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? m[1] : '';
}

async function fetchFeed(feed) {
  const res = await fetch(feed.url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36',
      Accept: 'application/rss+xml, application/xml, text/xml, */*'
    },
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const blocks = [...xml.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  const items = [];
  for (const block of blocks) {
    const title = cleanText(pickTag(block, 'title'));
    let link = cleanText(pickTag(block, 'link'));
    if (link && !/^https?:\/\//i.test(link)) link = '';
    const rawDate = cleanText(pickTag(block, 'pubDate')) || cleanText(pickTag(block, 'published')) || cleanText(pickTag(block, 'updated'));
    const date = new Date(rawDate);
    if (!title || !link || Number.isNaN(date.getTime())) continue;
    const desc = cleanText(pickTag(block, 'description') || pickTag(block, 'summary'));
    items.push({ feed, title, link, date, desc });
  }
  return items;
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

const SOFT_WORDS = [
  '明星', '八卦', '恋情', '绯闻', '穿搭', '美妆', '星座', '段子', '搞笑', '萌宠', '网红', '探店', '食谱', '养生', '运势', '壁纸', '头像',
  '空调', '冰箱', '洗衣机', '电视', '机箱', '鼠标', '键盘', '耳机', '手表', '手环', '路由器', '新品', '开售', '预售', '首销', '众筹',
  '到手价', '元起', '售价', '优惠', '促销', '降价', '限时', '券后', '折合', '补贴后', '逼疯', '对轰', '吐槽', '离谱', '笑死', '绝了', '真香', '翻车'
];

const CULTURE_STRONG = ['博物馆', '文物', '考古', '非遗', '古琴', '电影院', '电影', '票房', '春晚', '分会场', '展览', '艺术', '音乐', '文学', '图书', '游戏', '动漫', '剧集', '演出', '文旅', '旅游', '遗产', '修复', '玉器', '书画', '戏曲', '民俗', '老字号'];

const STRATEGIC_WORDS = [
  '政策', '规划', '方案', '意见', '办法', '条例', '法案', '改革', '监管', '标准', '战略', '试点', '示范区',
  '发布', '启动', '实施', '落地', '签署', '合作', '协议', '峰会', '论坛', '会议', '报告', '数据', '预测',
  '突破', '首次', '首个', '研发', '量产', '投产', '开工', '建设', '投资', '融资', '出口', '进口', '关税',
  '央行', '利率', '降息', '加息', '通胀', '汇率', 'GDP', '财政', '消费', '以旧换新', '设备更新',
  '人工智能', 'AI', '大模型', '芯片', '半导体', '算力', '机器人', '具身', '卫星', '航天', '量子', '6G',
  '能源', '石油', '电力', '光伏', '风电', '储能', '抽水蓄能', '绿色', '碳', '气候', '变暖',
  '文化', '电影', '票房', '演出', '展览', '博物馆', '文物', '考古', '非遗', '文旅', '游戏', '动漫', '春晚', '教育', '高校', '科研'
];

const DOMAIN_KEYWORDS = {
  tech: ['人工智能', 'AI', '大模型', '模型', '芯片', '半导体', '算力', '机器人', '具身', '卫星', '航天', 'SpaceX', '火箭', '量子', '6G', '5G', '手机', '操作系统', '自动驾驶', '数据中心', '算法', '光刻', 'GPU', '科技', '研发', '专利', '试验'],
  economy: ['央行', '利率', '降息', '加息', '通胀', '汇率', 'GDP', '关税', '贸易', '出口', '进口', '消费', '投资', '融资', '财政', '税收', '营收', '利润', '股价', '市值', '楼市', '房地产', '制造业', '工业', '能源', '石油', '油价', '黄金', '价格', '涨价', '物流', '港口', '电商', '平台经济', '设备更新', '以旧换新', '信贷', '贷款'],
  culture: ['文化', '电影', '票房', '音乐', '演出', '展览', '博物馆', '文物', '考古', '非遗', '图书', '文学', '游戏', '动漫', '剧集', '综艺', '春晚', '旅游', '文旅', '遗产', '艺术', '教育', '高校', '大学', '学生', '健康', '医学', '疾病', '医院', '医生', '研究'],
  politics: ['政策', '规划', '法案', '条例', '意见', '办法', '通知', '改革', '监管', '标准', '方案', '战略', '国务院', '外交部', '商务部', '发改委', '财政部', '工信部', '教育部', '国家', '欧盟', '议会', '白宫', '政府', '部长', '主席', '总理', '联合国', '峰会', '会谈', '协议', '合作', '签署', '选举', '发布会']
};

function isBlocked(text) {
  return BLOCK_WORDS.some((w) => text.includes(w));
}

function classify(item) {
  const text = `${item.title} ${item.desc}`;
  const hits = {};
  for (const key of Object.keys(DOMAIN_KEYWORDS)) {
    hits[key] = DOMAIN_KEYWORDS[key].filter((w) => text.includes(w)).length;
  }
  const feedDomain = item.feed.domain;
  if (feedDomain === 'tech' || feedDomain === 'culture') return feedDomain;
  if (feedDomain === 'economy') {
    return hits.tech >= 2 && hits.tech > hits.economy ? 'tech' : 'economy';
  }
  // 时政/国际源：遇到明确的科技或财经议题时改归到对应领域
  if (hits.politics === 0) {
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

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
}

function candidateScore(c, now) {
  const ageH = Math.max(0, (now - c.date) / 3600000);
  let score = ageH <= 6 ? 10 : ageH <= 12 ? 7 : ageH <= 24 ? 4 : 1;
  const len = c.desc.length;
  score += len >= 90 ? 8 : len >= 60 ? 6 : len >= 40 ? 4 : len >= 28 ? 2 : 0;
  const titleHits = STRATEGIC_WORDS.filter((w) => c.title.includes(w)).length;
  const bodyHits = STRATEGIC_WORDS.filter((w) => c.desc.includes(w)).length;
  score += Math.min(12, titleHits * 3) + Math.min(4, bodyHits);
  if (c.domain === 'culture') {
    const cultureHits = CULTURE_STRONG.filter((w) => c.title.includes(w)).length;
    score += Math.min(10, cultureHits * 3);
  }
  score += { wire: 4, original: 3, repost: 2 }[c.feed.tier] || 0;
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
  '港口', '物流', '电商', '楼市', '股市', '黄金', '油价', '粮食', '农业', '医药', '医院', '健康', '科研', '科技新闻', '英伟达', 'Anthropic'
];
const SHORT_SECONDARY = [
  '发布', '启动', '落地', '突破', '研发', '量产', '报告', '数据', '预测', '项目', '清单', '资金', '规模', '装机', '订单', '增速', '增长', '降速',
  '价格', '成本', '营收', '利润', '技术', '系统', '平台', '模型', '产业', '企业', '市场', '全球', '国际', '合作', '协议', '修复', '重建', '挑战', '霸主'
];

function makeShortTitle(title) {
  const cleaned = title
    .replace(/^[（(【\[][^）)】\]]{1,12}[）)】\]]\s*/, '')
    .replace(/^(视频|直播|图解|海报|组图|快讯|独家)[丨|｜:：]\s*/, '');
  const collect = (terms) => {
    const hits = [];
    for (const term of terms) {
      const idx = cleaned.indexOf(term);
      if (idx >= 0) hits.push({ term, idx });
    }
    return hits;
  };
  const primary = collect(SHORT_PRIMARY).sort((a, b) => b.term.length - a.term.length || a.idx - b.idx);
  const picked = [];
  let len = 0;
  for (const m of primary) {
    if (picked.some((u) => u.term.includes(m.term) || m.term.includes(u.term))) continue;
    if (len + m.term.length > 8) continue;
    picked.push(m); len += m.term.length;
    if (len >= 4) break;
  }
  if (len < 4) {
    const secondary = collect(SHORT_SECONDARY).sort((a, b) => b.term.length - a.term.length || a.idx - b.idx);
    for (const m of secondary) {
      if (len + m.term.length > 8) continue;
      if (picked.some((u) => u.term.includes(m.term) || m.term.includes(u.term))) continue;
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

/* ------------------------------------------------------------------ */
/* 地点识别                                                            */
/* ------------------------------------------------------------------ */

const PLACES = [
  { keys: ['北京'], name: '北京', region: '东亚', lat: 39.9042, lon: 116.4074, labelSide: 'left' },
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
  { keys: ['香港'], name: '香港', region: '东亚', lat: 22.3193, lon: 114.1694, labelSide: 'bottom' },
  { keys: ['澳门'], name: '澳门', region: '东亚', lat: 22.1987, lon: 113.5439, labelSide: 'bottom' },
  { keys: ['华盛顿', '美国', '白宫', '美联储'], name: '华盛顿', region: '北美', lat: 38.9072, lon: -77.0369, labelSide: 'left' },
  { keys: ['纽约', '华尔街'], name: '纽约', region: '北美', lat: 40.7128, lon: -74.006, labelSide: 'right' },
  { keys: ['洛杉矶', '好莱坞'], name: '洛杉矶', region: '北美', lat: 34.0522, lon: -118.2437, labelSide: 'bottom' },
  { keys: ['旧金山', '硅谷', '英伟达', '谷歌', 'Meta', 'OpenAI', '甲骨文', '博通', '苹果'], name: '旧金山', region: '北美', lat: 37.7749, lon: -122.4194, labelSide: 'left' },
  { keys: ['西雅图', '微软', '亚马逊'], name: '西雅图', region: '北美', lat: 47.6062, lon: -122.3321, labelSide: 'left' },
  { keys: ['伦敦', '英国'], name: '伦敦', region: '欧洲', lat: 51.5074, lon: -0.1278, labelSide: 'left' },
  { keys: ['布鲁塞尔', '欧盟', '欧洲议会'], name: '布鲁塞尔', region: '欧洲', lat: 50.8503, lon: 4.3517, labelSide: 'top' },
  { keys: ['巴黎', '法国'], name: '巴黎', region: '欧洲', lat: 48.8566, lon: 2.3522, labelSide: 'left' },
  { keys: ['柏林', '德国'], name: '柏林', region: '欧洲', lat: 52.52, lon: 13.405, labelSide: 'right' },
  { keys: ['东京', '日本'], name: '东京', region: '东亚', lat: 35.6762, lon: 139.6503, labelSide: 'right' },
  { keys: ['首尔', '韩国'], name: '首尔', region: '东亚', lat: 37.5665, lon: 126.978, labelSide: 'bottom' },
  { keys: ['新加坡'], name: '新加坡', region: '东南亚', lat: 1.3521, lon: 103.8198, labelSide: 'right' },
  { keys: ['曼谷', '泰国'], name: '曼谷', region: '东南亚', lat: 13.7563, lon: 100.5018, labelSide: 'bottom' },
  { keys: ['雅加达', '印尼', '印度尼西亚'], name: '雅加达', region: '东南亚', lat: -6.2088, lon: 106.8456, labelSide: 'bottom' },
  { keys: ['吉隆坡', '马来西亚'], name: '吉隆坡', region: '东南亚', lat: 3.139, lon: 101.6869, labelSide: 'bottom' },
  { keys: ['新德里', '印度'], name: '新德里', region: '南亚', lat: 28.6139, lon: 77.209, labelSide: 'right' },
  { keys: ['莫斯科', '俄罗斯'], name: '莫斯科', region: '欧洲', lat: 55.7558, lon: 37.6173, labelSide: 'right' },
  { keys: ['开罗', '埃及'], name: '开罗', region: '中东', lat: 30.0444, lon: 31.2357, labelSide: 'right' },
  { keys: ['阿布扎比', '阿联酋'], name: '阿布扎比', region: '中东', lat: 24.4539, lon: 54.3773, labelSide: 'right' },
  { keys: ['利雅得', '沙特'], name: '利雅得', region: '中东', lat: 24.7136, lon: 46.6753, labelSide: 'right' },
  { keys: ['内罗毕', '肯尼亚'], name: '内罗毕', region: '东非', lat: -1.2921, lon: 36.8219, labelSide: 'bottom' },
  { keys: ['约翰内斯堡', '南非'], name: '约翰内斯堡', region: '南非', lat: -26.2041, lon: 28.0473, labelSide: 'bottom' },
  { keys: ['巴西利亚', '巴西'], name: '巴西利亚', region: '南美', lat: -15.7939, lon: -47.8828, labelSide: 'top' },
  { keys: ['圣保罗'], name: '圣保罗', region: '南美', lat: -23.5505, lon: -46.6333, labelSide: 'bottom' },
  { keys: ['墨西哥城', '墨西哥'], name: '墨西哥城', region: '北美', lat: 19.4326, lon: -99.1332, labelSide: 'left' },
  { keys: ['悉尼', '澳大利亚'], name: '悉尼', region: '大洋洲', lat: -33.8688, lon: 151.2093, labelSide: 'right' }
];

function detectLocation(title, summary) {
  // 标题里的地点优先于摘要；同一层级按出现位置、再按关键词长度取更具体的一个。
  const scan = (text) => {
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
  };
  const hit = scan(title) || scan(summary) || PLACES[0];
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

function scorePolicy(text, domain) {
  const base = { politics: 21, economy: 21, tech: 20, culture: 14 }[domain] ?? 18;
  let hits = 0;
  for (const w of POLICY_STRONG) if (text.includes(w)) hits += 1;
  for (const w of POLICY_ORG) if (text.includes(w)) hits += 0.6;
  return Math.max(8, Math.min(34, Math.round(base + Math.min(11, hits * 1.7))));
}

function scoreMarket(text, domain) {
  const base = { politics: 11, economy: 15, tech: 14, culture: 8 }[domain] ?? 10;
  let hits = 0;
  for (const w of MARKET_WORDS) if (text.includes(w)) hits += 1;
  return Math.max(6, Math.min(24, Math.round(base + Math.min(10, hits * 1.5))));
}

/* ------------------------------------------------------------------ */
/* 关联生成                                                            */
/* ------------------------------------------------------------------ */

const TOPICS = [
  { key: 'ai', label: '智能算力', words: ['人工智能', 'AI', '大模型', '模型', '算力', '芯片', '半导体', 'GPU', '机器人', '具身', '算法', '数据中心', '量子'] },
  { key: 'trade', label: '贸易往来', words: ['关税', '贸易', '出口', '进口', '跨境', '供应链', '物流', '港口', '自贸', '通关', '反倾销'] },
  { key: 'macro', label: '宏观政策', words: ['央行', '利率', '降息', '加息', '通胀', '汇率', 'GDP', '财政', '税收', '消费', '投资', '融资', '信贷', '贷款', '货币'] },
  { key: 'energy', label: '能源转型', words: ['能源', '石油', '油价', '天然气', '电力', '光伏', '风电', '储能', '抽水蓄能', '绿色', '碳', '气候', '变暖'] },
  { key: 'policy', label: '政策协同', words: ['政策', '规划', '法案', '条例', '意见', '办法', '监管', '标准', '改革', '战略', '方案', '国务院', '发改委', '商务部'] },
  { key: 'culture', label: '文化消费', words: ['文化', '电影', '票房', '音乐', '演出', '展览', '博物馆', '文物', '考古', '非遗', '旅游', '文旅', '游戏', '动漫', '剧集', '春晚', '艺术', '文学'] },
  { key: 'apply', label: '技术落地', words: ['发布', '首发', '量产', '上市', '落地', '应用', '突破', '研发', '专利', '试验', '示范'] },
  { key: 'intl', label: '国际联动', words: ['美国', '欧盟', '日本', '韩国', '欧洲', '东南亚', '非洲', '拉美', '中东', '全球', '海外', '国际', '联合国', '峰会', '合作', '协议'] }
];

const DOMAIN_FALLBACK_LABEL = { politics: '政策关联', economy: '市场联动', tech: '技术演进', culture: '内容生态' };

function buildRelations(signals) {
  const topics = signals.map((s) => {
    const text = `${s.title} ${s.summary}`;
    const set = new Set();
    for (const topic of TOPICS) if (topic.words.some((w) => text.includes(w))) set.add(topic.key);
    return set;
  });
  const pairInfo = (i, j) => {
    const shared = [...topics[i]].filter((k) => topics[j].has(k));
    let score = shared.length * 2 + (signals[i].domain === signals[j].domain ? 1 : 0);
    let label = null;
    let strength = 1;
    if (shared.length) {
      label = (TOPICS.find((t) => t.key === shared[0]) || {}).label || '议题关联';
      strength = shared.length >= 2 ? 3 : 2;
    } else if (signals[i].domain === signals[j].domain) {
      label = DOMAIN_FALLBACK_LABEL[signals[i].domain] || '议题关联';
    }
    return { shared, score, label, strength };
  };
  const degree = new Array(signals.length).fill(0);
  const edges = [];
  const has = (i, j) => edges.some((e) => (e.i === i && e.j === j) || (e.i === j && e.j === i));
  const add = (i, j, info) => {
    edges.push({ i, j, label: info.label, strength: info.strength });
    degree[i] += 1; degree[j] += 1;
  };
  const pairs = [];
  for (let i = 0; i < signals.length; i += 1) {
    for (let j = i + 1; j < signals.length; j += 1) pairs.push({ i, j, info: pairInfo(i, j) });
  }
  pairs.sort((a, b) => b.info.score - a.info.score || a.i - b.i || a.j - b.j);
  // 第一轮：优先连接有共同议题的节点，单节点度数不超过 4
  for (const p of pairs) {
    if (!p.info.shared.length) continue;
    if (degree[p.i] >= 4 || degree[p.j] >= 4) continue;
    if (has(p.i, p.j)) continue;
    add(p.i, p.j, p.info);
  }
  // 第二轮：让度数不足 2 的节点至少连上同领域或最相近的节点
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < signals.length; i += 1) {
      if (degree[i] >= 2) continue;
      const candidates = signals
        .map((_, j) => ({ j, info: j === i ? null : pairInfo(i, j) }))
        .filter((x) => x.j !== i && !has(i, x.j) && degree[x.j] < 5)
        .sort((a, b) => b.info.score - a.info.score || a.j - b.j);
      if (!candidates.length) continue;
      add(i, candidates[0].j, candidates[0].info);
    }
  }
  // 转成双向 related 列表
  const related = signals.map(() => []);
  edges.forEach((e) => {
    related[e.i].push({ id: signals[e.j].id, strength: e.strength, label: e.label });
    related[e.j].push({ id: signals[e.i].id, strength: e.strength, label: e.label });
  });
  return related;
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

  console.log(`开始抓取 · ${isoUTC8(now)}`);
  const results = await Promise.allSettled(FEEDS.map((feed) => fetchFeed(feed)));
  const failedFeeds = [];
  const raw = [];
  results.forEach((r, idx) => {
    if (r.status === 'fulfilled') {
      console.log(`  ${FEEDS[idx].label}: ${r.value.length} 条`);
      raw.push(...r.value);
    } else {
      failedFeeds.push(FEEDS[idx].label);
      console.warn(`  ${FEEDS[idx].label}: 抓取失败（${r.reason?.message || r.reason}）`);
    }
  });

  // 时间窗口 + 内容过滤
  const windowMs = WINDOW_HOURS * 3600000;
  const filtered = raw.filter((it) => {
    const age = now - it.date;
    if (age > windowMs || age < -10 * 60000) return false;
    const text = `${it.title} ${it.desc}`;
    if (isBlocked(text)) return false;
    if (it.desc.length < 24) return false;
    return true;
  });

  // 历史/当前已出现过的标题，避免重复收录
  const knownTitles = [];
  const addKnown = (list) => (list || []).forEach((s) => { if (s?.title) knownTitles.push(normalizeTitle(s.title)); });
  // 同一天强制重抓时不排除当天旧稿，只排除更早的历史快照，保证 --force 结果可复现
  if (!currentIsToday) addKnown(current.signals);
  history.days.forEach((d) => { if (d.date !== today.dateKey) addKnown(d.signals); });
  const knownBigrams = knownTitles.map(bigrams);

  // 去重 + 分类 + 打分
  const candidates = [];
  const seenLinks = new Set();
  for (const it of filtered) {
    const linkKey = it.link.replace(/\?.*$/, '');
    if (seenLinks.has(linkKey)) continue;
    const norm = normalizeTitle(it.title);
    if (norm.length < 6) continue;
    const bg = bigrams(norm);
    if (knownBigrams.some((k) => jaccard(k, bg) >= 0.58)) continue;
    if (candidates.some((c) => jaccard(c.bigrams, bg) >= 0.58)) continue;
    seenLinks.add(linkKey);
    const domain = classify(it);
    const item = {
      ...it,
      link: it.link.replace(/[?&]f=rss$/i, ''),
      domain,
      desc: cleanText(it.desc),
      bigrams: bg
    };
    item.score = candidateScore(item, now);
    candidates.push(item);
  }

  // 每个领域按分数挑选，先限制单一来源最多 3 条，再用无上限补齐
  const pickedByDomain = {};
  if (VERBOSE) {
    for (const domain of DOMAINS) {
      console.log(`\n[${domain}] 候选前 10：`);
      candidates.filter((c) => c.domain === domain).sort((a, b) => b.score - a.score).slice(0, 10)
        .forEach((c) => console.log(`  ${String(c.score).padStart(3)} | ${c.feed.label} | ${c.title.slice(0, 40)} | desc ${c.desc.length}`));
    }
  }
  for (const domain of DOMAINS) {
    const pool = candidates.filter((c) => c.domain === domain).sort((a, b) => b.score - a.score || a.date - b.date);
    const chosen = [];
    const perFeed = new Map();
    for (const c of pool) {
      if (chosen.length >= PER_DOMAIN) break;
      const n = perFeed.get(c.feed.key) || 0;
      if (n >= 3) continue;
      chosen.push(c);
      perFeed.set(c.feed.key, n + 1);
    }
    if (chosen.length < PER_DOMAIN) {
      for (const c of pool) {
        if (chosen.length >= PER_DOMAIN) break;
        if (!chosen.includes(c)) chosen.push(c);
      }
    }
    if (chosen.length < PER_DOMAIN) {
      throw new Error(`领域 ${domain} 仅找到 ${chosen.length} 条可用资讯（需要 ${PER_DOMAIN} 条），中止写入`);
    }
    pickedByDomain[domain] = chosen;
  }

  // 组装 16 条信号
  const compactDate = today.dateKey.replace(/-/g, '');
  const signals = [];
  for (const domain of DOMAINS) {
    pickedByDomain[domain].forEach((c, idx) => {
      const p = tzParts(c.date);
      const granularity = c.desc.length >= 55 ? 'detailed' : 'partial';
      const evidence = { tier: c.feed.tier, material: c.feed.tier === 'wire' ? 'primary' : 'secondary', granularity };
      const sourceScore = sourceScoreFromEvidence(evidence, scoring);
      if (sourceScore === null) throw new Error(`无法按 evidence 计算信源充分度：${c.title}`);
      const text = `${c.title} ${c.desc}`;
      const policy = scorePolicy(text, domain);
      const market = scoreMarket(text, domain);
      const weight = sourceScore + policy + market;
      const id = `${compactDate}-${domain}-${idx + 1}`;
      const summary = cleanSummary(c.desc, c.title);
      signals.push({
        id,
        domain,
        title: c.title,
        shortTitle: makeShortTitle(c.title),
        summary,
        weight,
        previousWeight: weight,
        time: p.time,
        publishedAt: isoUTC8(c.date),
        location: detectLocation(c.title, summary),
        source: {
          name: c.feed.source,
          url: c.link,
          verified: true,
          articleTitle: c.title,
          evidence: {
            tier: evidence.tier,
            material: evidence.material,
            granularity: evidence.granularity,
            basis: `${c.feed.label} RSS 自动抓取（${p.dateKey} ${p.time} 发布），摘要取自 RSS 描述。`
          }
        },
        weightBreakdown: [
          { key: 'source', label: '信源充分度', score: sourceScore, max: 40 },
          { key: 'policy', label: '政策影响', score: policy, max: 35 },
          { key: 'market', label: '市场敏感度', score: market, max: 25 }
        ],
        related: []
      });
    });
  }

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
    const list = signals.filter((s) => s.domain === domain);
    const prevTotal = prevSignals.filter((s) => s.domain === domain).reduce((n, s) => n + (Number(s.weight) || 0), 0);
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

  // 下一次 08:00（UTC+8）= 当天 00:00 UTC
  const next = new Date(Date.UTC(today.y, today.m - 1, today.d, 0, 0, 0));
  const nextRun = next.getTime() <= now.getTime() ? new Date(next.getTime() + 24 * 3600000) : next;

  const prevMeta = current.meta || {};
  const meta = {
    brand: 'SIGNAL ATLAS',
    title: '全球战略资讯地图',
    snapshot: isoUTC8(now),
    snapshotLabel: `快照 ${today.time} (UTC+8)`,
    nextUpdate: isoUTC8(nextRun),
    cadenceHours: 24,
    updateWindowLabel: '每日 08:00 (UTC+8)',
    scheduleNote: `每日 08:00 (UTC+8) 自动抓取 · 最近运行 ${today.dateKey} ${today.time}`,
    previousSnapshotLabel: (archivedDay || history.days[0]) ? `上一快照 ${(archivedDay || history.days[0]).date} ${tzParts(new Date((archivedDay || history.days[0]).snapshot)).time} (UTC+8)` : '上一快照',
    isSampleData: false,
    verified: true,
    verifiedAt: isoUTC8(now),
    autoCollected: true,
    collectionMode: 'rss',
    sourceFeeds: [...new Set(signals.map((s) => s.source.name))],
    failedFeeds,
    dataNote: `本轮 ${signals.length} 条由 GitHub Actions 每日 08:00 (UTC+8) 从 ${[...new Set(signals.map((s) => s.source.name))].join('、')} 的 RSS 自动抓取，摘要与标题取自来源报道；权重、关联与领域热度按既定锚点与规则自动估算，未逐条人工复核，不构成投资建议。`,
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
    console.log(`  [${s.domain.padEnd(8)}] ${String(s.weight).padStart(2)} | ${s.shortTitle} | ${s.title.slice(0, 34)} | ${s.source.name} ${s.time}`);
    if (VERBOSE) console.log(`      summary: ${s.summary}`);
  }
  console.log(`\n关联边：${signals.reduce((n, s) => n + s.related.length, 0) / 2} 条；历史归档天数：${history.days.length}`);

  if (DRY) {
    console.log('\n--dry-run：未写入文件');
    return;
  }
  writeFileSync(SIGNALS_PATH, JSON.stringify(nextData, null, 2) + '\n', 'utf8');
  writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2) + '\n', 'utf8');
  console.log(`\n已写入 signals.json（${today.dateKey}）与 history.json（归档 ${history.days.length} 天）`);
}

main().catch((err) => {
  console.error('\n抓取失败：' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
