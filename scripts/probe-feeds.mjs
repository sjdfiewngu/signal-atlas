// 临时探测：在 GitHub Actions 网络环境下测试各候选 RSS 源是否可达。
const FEEDS = {
  'BBC world': 'https://feeds.bbci.co.uk/news/world/rss.xml',
  'BBC business': 'https://feeds.bbci.co.uk/news/business/rss.xml',
  'BBC tech': 'https://feeds.bbci.co.uk/news/technology/rss.xml',
  'BBC culture': 'https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml',
  'Guardian world': 'https://www.theguardian.com/world/rss',
  'Guardian business': 'https://www.theguardian.com/business/rss',
  'Guardian tech': 'https://www.theguardian.com/technology/rss',
  'Guardian culture': 'https://www.theguardian.com/culture/rss',
  'AlJazeera': 'https://www.aljazeera.com/xml/rss/all.xml',
  'DW en world': 'https://rss.dw.com/rdf/rss-en-world',
  'DW en biz': 'https://rss.dw.com/rdf/rss-en-bus',
  'DW en sci': 'https://rss.dw.com/rdf/rss-en-sci',
  'DW en cul': 'https://rss.dw.com/rdf/rss-en-cul',
  'France24': 'https://www.france24.com/en/rss',
  'NPR world': 'https://feeds.npr.org/1004/rss.xml',
  'NPR biz': 'https://feeds.npr.org/1006/rss.xml',
  'NPR tech': 'https://feeds.npr.org/1019/rss.xml',
  'NPR arts': 'https://feeds.npr.org/1008/rss.xml',
  'CNBC world': 'https://www.cnbc.com/id/100727362/device/rss/rss.html',
  'CNBC tech': 'https://www.cnbc.com/id/19854910/device/rss/rss.html',
  'TechCrunch': 'https://techcrunch.com/feed/',
  'TheVerge': 'https://www.theverge.com/rss/index.xml',
  'Ars': 'https://feeds.arstechnica.com/arstechnica/index',
  'NikkeiAsia': 'https://asia.nikkei.com/rss/feed/nar',
  'SCMP china': 'https://www.scmp.com/rss/4/feed',
  'SCMP tech': 'https://www.scmp.com/rss/36/feed',
  'SCMP economy': 'https://www.scmp.com/rss/92/feed',
  'ST world': 'https://www.straitstimes.com/news/world/rss.xml',
  'ST biz': 'https://www.straitstimes.com/business/rss.xml',
  'ST life': 'https://www.straitstimes.com/life/rss.xml',
  'CNA': 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml',
  'JapanTimes': 'https://www.japantimes.co.jp/feed/',
  'ArabNews': 'https://www.arabnews.com/rss.xml',
  'UNNews': 'https://news.un.org/feed/subscribe/en/news/all/rss.xml',
  'PoliticoEU': 'https://www.politico.eu/feed/',
  'Euronews': 'https://www.euronews.com/rss?level=theme&name=news',
  'Variety': 'https://variety.com/feed/',
  'Nature': 'https://www.nature.com/nature.rss',
  'ScienceDaily': 'https://www.sciencedaily.com/rss/top/science.xml',
  'NYT cn': 'https://cn.nytimes.com/rss/',
  'DW cn': 'https://rss.dw.com/rdf/rss-chi-all',
  'BBC cn': 'https://feeds.bbci.co.uk/zhongwen/simp/rss.xml',
  'RFI cn': 'https://www.rfi.fr/cn/rss',
  'Zaobao': 'https://www.zaobao.com.sg/rss.xml',
  'FT home': 'https://www.ft.com/rss/home',
  'Economist biz': 'https://www.economist.com/business/rss.xml',
  'WSJ world': 'https://feeds.a.dj.com/rss/RSSWorldNews.xml',
  'RestOfWorld': 'https://restofworld.org/feed/latest/',
  'Time': 'https://time.com/feed/',
  'Nation Thailand': 'https://www.nationthailand.com/rss',
  'JakartaPost': 'https://www.thejakartapost.com/feed',
  'TheHindu intl': 'https://www.thehindu.com/news/international/feeder/default.rss',
  'Mint': 'https://www.livemint.com/rss/news',
  'GlobeMail': 'https://www.theglobeandmail.com/arc/outboundfeeds/rss/category/world/?outputType=xml',
  'CBC world': 'https://www.cbc.ca/webfeed/rss/rss-world',
  'ABC au': 'https://www.abc.net.au/news/feed/45924/rss.xml',
  'RNZ': 'https://www.rnz.co.nz/rss/world.xml',
  'Semafor': 'https://www.semafor.com/rss.xml',
  'Axios': 'https://api.axios.com/feed/',
  'TheInformation': 'https://www.theinformation.com/feed',
  'Bloomberg tech': 'https://feeds.bloomberg.com/technology/news.rss',
  'Bloomberg markets': 'https://feeds.bloomberg.com/markets/news.rss',
  'Bloomberg politics': 'https://feeds.bloomberg.com/politics/news.rss'
};

const results = await Promise.all(Object.entries(FEEDS).map(async ([k, u]) => {
  try {
    const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36' }, signal: AbortSignal.timeout(15000) });
    const t = await r.text();
    const n = (t.match(/<item[\s>]/gi) || []).length;
    const n2 = (t.match(/<entry[\s>]/gi) || []).length;
    const latest = (t.match(/<pubDate>([^<]+)<\/pubDate>/i) || t.match(/<published>([^<]+)<\/published>/i) || [])[1] || '';
    return `${r.ok ? 'OK ' : 'ERR'} ${r.status} items=${n} entries=${n2} len=${t.length} latest=${latest.slice(0, 25)} | ${k}`;
  } catch (e) { return `FAIL ${e.name} ${e.cause?.code || ''} | ${k}`; }
}));
console.log(results.join('\n'));
