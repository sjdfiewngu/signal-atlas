// 关系引擎 v2 + 产业知识层（chains / companies / policy-targets）自测。
// 用法：node scripts/relations/test.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildRelations, buildThreads, pickFollowUps, extractPolicyAnchors, extractPolicyNames } from '../crawl.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const load = (f) => JSON.parse(readFileSync(path.join(DIR, f), 'utf8'));
const chains = load('chains.json');
const companies = load('companies.json');
const policies = load('policy-targets.json');
const policyNames = load('policies.json');

let total = 0;
let failed = 0;
const ok = (name, cond, detail = '') => {
  total += 1;
  if (!cond) failed += 1;
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}`);
};

/* ---------- 词典完整性 ---------- */
const nodeIds = new Set(chains.nodes.map((n) => n.id));
const chainNames = [...new Set(chains.nodes.map((n) => n.chain))];
ok('chains: 8 条产业链 / 49 节点 / 48 边', chainNames.length === 8 && chains.nodes.length === 49 && chains.edges.length === 48, `${chainNames.length} 链 ${chains.nodes.length} 节点 ${chains.edges.length} 边`);
ok('chains: 覆盖 半导体/AI算力/新能源车/医药医疗/消费电子/传媒内容/光伏储能/航运大宗', ['半导体', 'AI算力', '新能源车', '医药医疗', '消费电子', '传媒内容', '光伏储能', '航运大宗'].every((c) => chainNames.includes(c)), chainNames.join('/'));
ok('chains: edges 引用存在的节点', chains.edges.every((e) => nodeIds.has(e.from) && nodeIds.has(e.to)));
ok('chains: 节点 id 不重复', nodeIds.size === chains.nodes.length);
const companyIds = new Set(companies.companies.map((c) => c.id));
ok('companies: 133 家', companies.companies.length === 133, String(companies.companies.length));
ok('companies: 公司 id 不重复', companyIds.size === companies.companies.length);
ok('companies: node / suppliers / customers / competitors 引用有效', companies.companies.every((c) => (!c.node || nodeIds.has(c.node))
  && [...(c.suppliers || []), ...(c.customers || []), ...(c.competitors || [])].every((x) => companyIds.has(x))));
ok('policy-targets: 21 条规则', policies.rules.length === 21, String(policies.rules.length));
const actions = new Set(['hike', 'cut', 'fiscal_expand', 'fiscal_tighten', 'invest', 'regulate', 'restrict', 'support', 'cyber_defend', 'cyber_threat', 'settle', 'localize', 'tariff', 'procurement', 'reimbursement', 'license', 'supply_cut', 'launch', 'grow', 'decline', 'year_review']);
ok('policy-targets: 动作 / 节点引用有效', policies.rules.every((r) => (r.actions || []).every((a) => actions.has(a))
  && [...(r.objectNodes || []), ...(r.targetNodes || [])].every((n) => nodeIds.has(n))));
const policyIds = policyNames.policies.map((x) => x.id);
ok('policies: 22 条政策名，id 唯一且别名为非空字符串', policyIds.length === 22 && new Set(policyIds).size === policyIds.length && policyNames.policies.every((x) => x.label && Array.isArray(x.aliases) && x.aliases.length && x.aliases.every((a) => typeof a === 'string' && a.length >= 2)), String(policyIds.length));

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
  // 第一批：半导体 / AI 算力 / 新能源车 / 原有政策规则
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
  ['同一主体：英伟达', sig('英伟达财报超预期', '数据中心业务收入创纪录。', 'economy'), sig('英伟达发布新一代AI芯片', '新芯片明年量产。'), '同一主体·英伟达', 2],
  // 第二批：医药医疗
  ['医药 1 跳：原料药 → 制剂', sig('原料药价格持续上行', '特色原料药供给偏紧。'), sig('制剂企业成本上升', '仿制药厂商毛利承压。'), '上游·原料药→制剂', 2],
  ['供货：药明康德 → 恒瑞医药', sig('药明康德获大额订单', '研发外包订单排期饱满。'), sig('恒瑞医药创新药进展', '恒瑞医药公布新药临床数据。'), '供货·药明康德→恒瑞医药', 2],
  ['竞争：辉瑞 ↔ 礼来', sig('辉瑞新药获批上市', '辉瑞公布新药三期数据。'), sig('礼来减肥药数据亮眼', '礼来上调新药销售预期。'), '竞争·辉瑞↔礼来', 2],
  ['政策：药品集采 ↔ 仿制药', sig('第十批国家药品集采结果公布', '带量采购中选价格下降。', 'politics'), sig('仿制药企业利润承压', '制剂厂商以价换量。'), '集采→仿制药/耗材', 2],
  ['政策：医保谈判 ↔ 创新药', sig('医保谈判结果公布', '多款新药纳入医保目录。', 'politics'), sig('恒瑞医药创新药放量', '创新药入院进程加快。'), '医保谈判→创新药放量', 1],
  // 第二批：消费电子
  ['消费电子 1 跳：元器件 → 组装', sig('面板价格续涨', '显示面板报价上调。'), sig('消费电子代工毛利承压', '整机组装厂成本上行。'), '上游·元器件→组装', 2],
  ['供货：立讯精密 → 苹果', sig('立讯精密拿下新品订单', '消费电子代工份额提升。'), sig('苹果发布新机', '苹果召开新品发布会。'), '供货·立讯精密→苹果', 2],
  ['政策：消费补贴 ↔ 组装', sig('手机以旧换新补贴加码', '消费电子补贴范围扩大。', 'politics'), sig('立讯精密订单大增', '消费电子代工排产上调。'), '消费补贴→换机链', 2],
  // 第二批：传媒内容
  ['传媒 1 跳：内容制作 → 发行平台', sig('影视制作公司开机新剧', '多家影视制作公司公布片单。'), sig('流媒体平台抢购剧集', '长视频平台加大内容投入。'), '上游·内容制作→发行平台', 2],
  ['游戏 1 跳：游戏研发 → 游戏发行', sig('游戏研发商新作上线', '多家游戏研发公司公布新游。'), sig('游戏发行商拿下代理权', '游戏发行渠道加大买量。'), '上游·游戏研发→游戏发行', 2],
  ['政策：游戏版号 ↔ 游戏研发', sig('12月国产游戏版号发放', '游戏审批数量创年内新高。', 'politics'), sig('网易加大游戏研发投入', '网易扩充游戏开发团队。'), '版号发放→游戏研发/发行', 2],
  // 第二批：光伏储能
  ['光伏 2 跳：硅料 → 组件', sig('多晶硅价格反弹', '硅料库存下降。'), sig('光伏组件涨价', '组件出货价格上调。'), '链条·硅料→组件', 1],
  ['政策：光伏关税 ↔ 组件', sig('美国对华光伏组件加征关税', '新关税税率落地。', 'politics'), sig('组件出口承压', '光伏组件海外订单放缓。'), '光伏关税→组件/电池片', 2],
  ['政策：储能支持 ↔ 电池', sig('新型储能支持政策出台', '储能装机目标上调。', 'politics'), sig('宁德时代储能系统订单大增', '储能项目招标放量。'), '储能支持→电池/逆变器', 2],
  // 第二批：航运大宗
  ['航运 1 跳：集运 → 港口', sig('马士基上调运价', '集运运价指数走高。'), sig('上港集团吞吐量增长', '港口集装箱吞吐量创新高。'), '上游·集运→港口', 2],
  ['政策：原油减产 ↔ 油运', sig('欧佩克+宣布减产', '原油减产协议延长。', 'politics'), sig('油运运价上涨', '油轮运价指数走高。'), '原油减产→炼化/油运', 2]
];

for (const [name, a, b, expectLabel, expectStrength] of cases) {
  const rel = edgeOf(a, b);
  ok(`fixture ${name}`, !!rel && rel.label === expectLabel && rel.strength === expectStrength, rel ? `${rel.label} / s${rel.strength}` : 'no edge');
}
// 无机制不连边
const none = edgeOf(sig('城市咖啡节周末开幕', '市民在江边品尝手冲咖啡。', 'culture'), sig('量子计算机实现新突破', '科研团队发布新论文。'));
ok('fixture 无机制不连边（咖啡节 ↔ 量子计算）', none === null, none ? `${none.label}` : 'no edge');

/* ---------- 事件线（跨日同一事件追踪）fixtures ---------- */
const day = (date, list) => ({ date, signals: list });
const T1 = sig('华为公布人工智能芯片进展', '华为发布新一代AI芯片与昇腾方案。', 'tech');
const T2 = sig('华为人工智能芯片需求大增', '华为公布销售记录与AI芯片需求。', 'tech');
let ths = buildThreads([day('2026-12-29', [T1]), day('2026-12-30', [T2])]);
ok('threads: 同主体 + 同具体议题跨日归并', ths.length === 1 && ths[0].evidenceCount === 2 && ths[0].coverageDays === 2 && ths[0].firstSeen === '2026-12-29' && ths[0].lastSeen === '2026-12-30', JSON.stringify(ths.map((t) => [t.title, t.evidenceCount])));
ok('threads: 事件线条目按日期升序', ths[0].items[0].date === '2026-12-29' && ths[0].items[1].date === '2026-12-30');

const C1 = sig('特朗普签署汽车关税法案', '对进口汽车加征关税。', 'politics');
const C2 = sig('特朗普签署人工智能芯片法案', '限制AI芯片出口。', 'politics');
ths = buildThreads([day('2026-12-30', [C1]), day('2026-12-31', [C2])]);
ok('threads: 只共享泛议题（贸易）不合并', ths.length === 2 && ths.every((t) => t.evidenceCount === 1), ths.map((t) => t.title + ':' + t.themes.join(',')).join(' | '));

const W1 = sig('华为公布人工智能芯片进展', '华为发布新一代AI芯片与昇腾方案。', 'tech');
const W2 = sig('华为人工智能芯片需求大增', '华为公布销售记录与AI芯片需求。', 'tech');
ths = buildThreads([day('2026-11-20', [W1]), day('2026-12-31', [W2])]);
ok('threads: 超过 30 天窗口不合并', ths.length === 2, String(ths.length));

ths = buildThreads([day('2026-12-31', [sig('城市咖啡节周末开幕', '市民在江边品尝手冲咖啡。', 'culture')])]);
ok('threads: 无机构/公司主体不建线', ths.length === 0, String(ths.length));

const E1 = sig('英伟达芯片出口管制法案公布', '新法案公布，将限制先进芯片出口。', 'politics');
const E2 = sig('英伟达芯片出口管制法案正式生效', '出口管制新规正式生效。', 'politics');
ths = buildThreads([day('2026-12-29', [E1]), day('2026-12-30', [E2])]);
const stageOk = ths.length === 1 && ths[0].items[0].stage === 'adopted' && ths[0].items[1].stage === 'effective' && ths[0].stage === 'effective';
ok('threads: 阶段按标题明确字眼推进（公布→生效）', stageOk, ths.map((t) => `${t.stage}:${t.items.map((i) => i.stage).join(',')}`).join(' | '));

const L1 = sig('台积电发布2纳米芯片工艺', '台积电推出新一代芯片制造工艺。', 'tech');
const L2 = sig('台积电芯片代工订单增长', '台积电晶圆代工产能满载。', 'tech');
ths = buildThreads([day('2026-12-29', [L1]), day('2026-12-30', [L2])]);
ok('threads: 产品发布不套用政策阶段', ths.length === 1 && ths[0].stage === 'ongoing' && ths[0].items.every((i) => i.stage === 'ongoing' || i.stage === 'followup'), ths.map((t) => t.stage + ':' + t.items.map((i) => i.stage).join(',')).join(' | '));

/* ---------- 事件线后续进展名额（不占 16 条主名额） ---------- */
const prior = [day('2026-12-29', [T1])];
const cand = (title, desc, link, score, lang = 'zh') => ({ title, desc, link, score, lang });
const pool = [
  cand('华为AI芯片出货大增', '华为公布AI芯片出货与昇腾进展。', 'https://x/1', 80),
  cand('城市咖啡节周末开幕', '市民品尝手冲咖啡。', 'https://x/2', 99),
  cand('华为AI芯片新品发布', '华为发布新一代AI芯片。', 'https://x/3', 70)
];
let fu = pickFollowUps(pool, [pool[2]], prior, '2026-12-30');
ok('followUp: 只挑能挂到历史事件线的候选', fu.length === 1 && fu[0].link === 'https://x/1' && fu[0].followUp === true, fu.map((c) => c.link).join(','));
ok('followUp: 已进主名额的不重复追加', !fu.some((c) => c.link === 'https://x/3'));
fu = pickFollowUps(pool, [], prior, '2026-12-30');
ok('followUp: 同一条线同一天最多 1 条', fu.length === 1, String(fu.length));
fu = pickFollowUps(pool, [], [], '2026-12-30');
ok('followUp: 没有历史事件线时不追加', fu.length === 0);
fu = pickFollowUps(pool, [], prior, '2027-03-01');
ok('followUp: 超过 30 天窗口不追加', fu.length === 0, String(fu.length));

/* ---------- 政策名锚点（第 3 项：纯政策名建线） ---------- */
ok('policy: 词典命中（出口管制现代化法案）', [...extractPolicyAnchors('美《2026年出口管制现代化法案》将不经签署自动生效', '')].join(',') === 'pol:export-control-modernization');
ok('policy: 书名号通用抽取', extractPolicyNames('《数据出境安全评估办法》发布').has('数据出境安全评估办法'));
ok('policy: 引号+政策名抽取', extractPolicyNames('2027年“两新”政策发布').has('两新政策'));
ok('policy: 非政策书名号不误抽', extractPolicyNames('《复仇者联盟5》蝉联北美周末票房').size === 0 && extractPolicyNames('《零境·入侵》已获游戏版号').size === 0);
ok('policy: 词典优先，不重复抽通用名', [...extractPolicyAnchors('《反间谍法实施条例》公布', '')].join(',') === 'pol:counter-espionage');

const P1 = sig('《反间谍法实施条例》公布', '条例将人工智能与无人机纳入监管。', 'politics');
const P2 = sig('反间谍法实施条例正式实施', '新规开始实施。', 'politics');
ths = buildThreads([day('2026-12-29', [P1]), day('2026-12-30', [P2])]);
ok('policy: 具名政策跨日建线并用政策名命名', ths.length === 1 && ths[0].title === '反间谍法实施条例' && ths[0].evidenceCount === 2 && ths[0].stage === 'effective', ths.map((t) => `${t.title}:${t.evidenceCount}:${t.stage}`).join(' | '));

const Q1 = sig('特朗普签署中国汽车禁令法案', '对进口中国汽车设限。', 'politics');
const Q2 = sig('中国汽车禁令法案遭车企反对', '多家车企游说反对该法案。', 'politics');
ths = buildThreads([day('2026-12-30', [Q1]), day('2026-12-31', [Q2])]);
ok('policy: 只共享具名政策（无共同具体议题）也能挂线', ths.length === 1 && ths[0].title === '中国汽车禁令法案' && ths[0].evidenceCount === 2, ths.map((t) => `${t.title}:${t.evidenceCount}`).join(' | '));

const G1 = sig('《生成式人工智能服务管理办法》发布', '管理办法明确生成式AI服务要求。', 'politics');
const G2 = sig('《生成式人工智能服务管理办法》正式施行', '办法即日起施行。', 'politics');
ths = buildThreads([day('2026-12-29', [G1]), day('2026-12-30', [G2])]);
ok('policy: 未收录词典的政策名也能建线（书名号通用抽取）', ths.length === 1 && ths[0].title === '生成式人工智能服务管理办法' && ths[0].evidenceCount === 2, ths.map((t) => `${t.title}:${t.evidenceCount}`).join(' | '));

const R1 = sig('《关于进一步推动抽水蓄能高质量发展的指导意见》印发', '指导意见提出抽水蓄能装机目标。', 'politics');
ths = buildThreads([day('2026-12-30', [R1])]);
ok('policy: 公文全名展示时取「关于…的」中间段', ths.length === 1 && ths[0].title === '进一步推动抽水蓄能高质量发展', ths.map((t) => t.title).join(' | '));

console.log(`\n${total - failed}/${total} passed`);
if (failed) process.exit(1);
