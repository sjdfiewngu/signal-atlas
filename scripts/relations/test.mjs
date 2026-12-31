// 关系引擎 v2 + 产业知识层（chains / companies / policy-targets）自测。
// 用法：node scripts/relations/test.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildRelations } from '../crawl.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => JSON.parse(readFileSync(path.join(DIR, f), 'utf8'));
const chains = load('chains.json');
const companies = load('companies.json');
const policies = load('policy-targets.json');

let total = 0;
let failed = 0;
const ok = (name, cond, detail = '') => {
  total += 1;
  if (!cond) failed += 1;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`);
};

/* ---------- 词典完整性 ---------- */
const nodeIds = new Set(chains.nodes.map((n) => n.id));
ok('chains: 18 nodes / 17 edges', chains.nodes.length === 18 && chains.edges.length === 17, `${chains.nodes.length}/${chains.edges.length}`);
ok('chains: edges 引用存在的节点', chains.edges.every((e) => nodeIds.has(e.from) && nodeIds.has(e.to)));
ok('chains: 节点 id 不重复', nodeIds.size === chains.nodes.length);
const companyIds = new Set(companies.companies.map((c) => c.id));
ok('companies: 29 家', companies.companies.length === 29, String(companies.companies.length));
ok('companies: 公司 id 不重复', companyIds.size === companies.companies.length);
ok('companies: node / suppliers / customers / competitors 引用有效', companies.companies.every((c) => (!c.node || nodeIds.has(c.node))
  && [...(c.suppliers || []), ...(c.customers || []), ...(c.competitors || [])].every((x) => companyIds.has(x))));
ok('policy-targets: 10 条规则，actions 在动作表内', policies.rules.length === 10);
const actions = new Set(['hike', 'cut', 'fiscal_expand', 'fiscal_tighten', 'invest', 'regulate', 'restrict', 'support', 'cyber_defend', 'cyber_threat', 'settle', 'localize', 'tariff', 'launch', 'grow', 'decline', 'year_review']);
ok('policy-targets: 动作 / 节点引用有效', policies.rules.every((r) => (r.actions || []).every((a) => actions.has(a))
  && [...(r.objectNodes || []), ...(r.targetNodes || [])].every((n) => nodeIds.has(n))));

/* ---------- 关系判定 fixtures ---------- */
let seq = 0;
function sig(title, summary, domain = 'tech') {
  seq += 1;
  return {
    id: `t-${seq}`, domain, title, shortTitle: title.slice(0, 8), summary, weight: 60, previousWeight: 60,
    time: '10:00', publishedAt: '2026-12-31T10:00:00+08:00',
    location: { name: '北京', region: '东亚', lat: 39.9, lon: 116.4, labelSide: 'left' },
    source: { name: 'test', region: '中国大陆', lang: 'zh', url: 'https://example.com', verified: true, articleTitle: title },
    related: []
  };
}
function edgeOf(a, b) {
  const related = buildRelations([a, b]);
  return related[0][0] || null;
}

const cases = [
  ['供货：台积电 ↔ 英伟达', sig('台积电3纳米产能满载', '晶圆代工龙头台积电产能被AI客户预订一空。'), sig('英伟达新一代GPU开始交付', '英伟达宣布新一代GPU批量出货。'), '供货·台积电→英伟达', 2],
  ['政策：光刻机出口管制 ↔ 晶圆代工', sig('阿斯麦光刻机出口管制升级', '新规限制先进光刻机对华出口。', 'politics'), sig('中芯国际晶圆代工扩产', '晶圆厂新增产能爬坡。'), '设备材料管制→制造', 2],
  ['政策：石墨出口管制 ↔ 动力电池', sig('石墨出口管制落地', '关键锂电材料纳入出口许可管理。', 'politics'), sig('动力电池成本面临上行压力', '电芯厂开始与车企重谈价格。'), '锂电材料管制→电池', 2],
  ['政策：稀土管制 ↔ 电驱电机', sig('稀土出口管制加码', '永磁材料相关物项受限。', 'politics'), sig('人形机器人电机需求爆发', '机器人关节电机订单大增。'), '稀土管制→材料/电驱', 2],
  ['供货：微软 ↔ 英伟达', sig('微软Azure扩建数据中心', '微软宣布扩容智算中心。'), sig('英伟达斩获大额GPU订单', '英伟达GPU供不应求。'), '供货·英伟达→微软', 2],
  ['产业链 2 跳：AI芯片 ↔ 数据中心', sig('数据中心电力需求激增', '算力中心用电量持续攀升。'), sig('AI芯片需求爆发', '加速卡订单排到明年。'), '链条·AI芯片→数据中心', 1],
  ['产业链 1 跳：服务器 ↔ 数据中心', sig('服务器出货量创新高', 'AI服务器出货同比翻倍。'), sig('数据中心资本开支上调', '多家云厂商上调算力中心预算。'), '上游·服务器→数据中心', 2],
  ['竞争：英伟达 ↔ AMD', sig('英伟达发布新一代GPU', '英伟达推出新架构加速卡。'), sig('AMD推出MI系列新芯片', 'AMD发布新一代AI芯片对标。'), '竞争·英伟达↔AMD', 2],
  ['产业链 1 跳：数据中心 ↔ 大模型（微软节点）', sig('谷歌发布Gemini新模型', '谷歌推出新一代大语言模型。'), sig('微软推出自研大模型', '微软发布自研基础模型。'), '上游·数据中心→大模型', 2],
  ['政策：电动车关税 ↔ 比亚迪', sig('欧盟对华电动车加征关税', '新关税税率落地。', 'politics'), sig('比亚迪欧洲销量创新高', '整车出口保持增长。'), '关税→整车/电池成本', 2],
  ['政策：加息 ↔ 加密资产', sig('美联储会议纪要指向继续加息', '官员预计进一步收紧货币政策。', 'politics'), sig('比特币单日大跌', '加密资产纷纷回调。'), '加息→风险资产估值', 2],
  ['同一主体：英伟达', sig('英伟达财报超预期', '数据中心业务收入创纪录。', 'economy'), sig('英伟达发布新一代AI芯片', '新芯片明年量产。'), '同一主体·英伟达', 2]
];

for (const [name, a, b, expectLabel, expectStrength] of cases) {
  const rel = edgeOf(a, b);
  ok(`fixture ${name}`, !!rel && rel.label === expectLabel && rel.strength === expectStrength, rel ? `${rel.label} / s${rel.strength}` : 'no edge');
}
// 无机制不连边
const none = edgeOf(sig('城市咖啡节周末开幕', '市民在江边品尝手冲咖啡。', 'culture'), sig('量子计算机实现新突破', '科研团队发布新论文。'));
ok('fixture 无机制不连边（咖啡节 ↔ 量子计算）', none === null, none ? `${none.label}` : 'no edge');

console.log(`\n${total - failed}/${total} passed`);
if (failed) process.exit(1);
