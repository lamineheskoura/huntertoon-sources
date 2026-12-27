// Offline self-check for the mangabz source (no network).
// Run: node tools/mangabz/mangabz_selfcheck.js
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const root = path.join(__dirname, "..", "..");
const sourcePath = path.join(root, "sources", "mangabz", "source.js");
const manifestPath = path.join(root, "config", "js_sources_config.json");
const sourceBytes = fs.readFileSync(sourcePath);
const sourceText = sourceBytes.toString("utf8");
const { createSource } = require(sourcePath);

const BASE = "https://mangabz.com";
let failures = 0;
function check(ok, label, extra) {
  if (ok) {
    console.log("ok  :", label);
  } else {
    failures++;
    console.error("FAIL:", label, extra === undefined ? "" : "-> " + extra);
  }
}
function eq(actual, expected, label) {
  check(actual === expected, label, "got " + JSON.stringify(actual) + ", want " + JSON.stringify(expected));
}
async function rejects(fn, pattern, label) {
  try {
    await fn();
    check(false, label, "did not reject");
  } catch (e) {
    const msg = String((e && e.message) || e);
    check(pattern.test(msg), label, msg);
  }
}

// ---------- fixtures ----------

// Trimmed real detail markup (鬼滅之刃, /73bz/).
const SAFE_DETAIL = `<!DOCTYPE html><html><head><title>鬼滅之刃漫畫_鬼滅之刃在線閱讀</title></head><body>
<img src="https://cover.mangabz.com/1/73/20191206092901_360x480_82.jpg" class="detail-info-cover">
<p class="detail-info-title">   鬼滅之刃</p>
<p class="detail-info-tip">
  <span>作者：<a href="/search?title=%e5%90%be%e5%b3%a0%e5%91%bc%e4%b8%96%e6%99%b4&f=2">吾峠呼世晴</a></span>
  <span>狀態：<span>已完結</span></span>
  <span>
    題材：<span class="item">熱血</span>
    <span class="item">冒險</span>
  </span>
</p>
<p class="detail-info-content">時值日本大正時期。
立志成為獵鬼人的炭治郎與變成鬼卻尚存理智的<a href="###;" class="fold_open">[+展開]</a><span style="display:none">的禰豆子二人踏上了旅程。少年與鬼的戰斗不曾停歇<a href="###;" class="fold_close">[-折疊]</a></span></p>
<div class="detail-list-form-con" id="chapterlistload">
  <a href="/m271588/" class="detail-list-form-item  " title="" target="_blank" >第2卷                     <span>（190P）</span>
  </a>
  <a href="/m271587/" class="detail-list-form-item  " title="" target="_blank" >第1卷                     <span>（190P）</span>
  </a>
  <a href="/m119988/" class="detail-list-form-item  hide" title="命如長河星辰" target="_blank" >第205話 命如長河星辰                    <span>（31P）</span>
  </a>
  <a href="/m119638/" class="detail-list-form-item  hide" title="" target="_blank" >20卷 附錄                     <span>（8P）</span>
  </a>
  <a href="/m119637/" class="detail-list-form-item  hide" title="" target="_blank" >第12.5話 特別篇                    <span>（16P）</span>
  </a>
  <a href="/m119636/" class="detail-list-form-item  hide" title="" target="_blank" >番外篇試看                     <span>（4P）</span>
  </a>
</div></body></html>`;

// Real detail fragment (adult, no genres, explicit title).
const ADULT_DETAIL_48527 = `<html><body>
<img src="https://cover.mangabz.com/49/48527/20260814145159_360x480_50.jpg" class="detail-info-cover">
<p class="detail-info-title">   淪陷於炮友無法自拔的百合瑟瑟短篇集</p>
<p class="detail-info-tip">
  <span>作者：<a href="/search?title=%e9%81%ae%e4%ba%8c%e6%97%a0%e4%ba%8c&f=2">遮二無二</a></span>
  <span>狀態：<span>連載中</span></span>
  <span>題材：</span>
</p>
<p class="detail-info-content">淪陷於炮友無法自拔的百合瑟瑟短篇集</p>
<div class="detail-list-form-con" id="chapterlistload">
  <a href="/m511314/" class="detail-list-form-item  " title="" target="_blank" >第1話 <span>（20P）</span></a>
</div></body></html>`;

// Real detail fragment (adult with an ordinary genre, keyword in title/desc).
const ADULT_DETAIL_47666 = `<html><body>
<img src="https://cover.mangabz.com/48/47666/20260617112627_360x480_77.jpg" class="detail-info-cover">
<p class="detail-info-title">   女性也需要成人娛樂</p>
<p class="detail-info-tip">
  <span>作者：<a href="/search?title=Yachinatsu&f=2">Yachinatsu（ヤチナツ）</a></span>
  <span>狀態：<span>已完結</span></span>
  <span>題材：<span class="item">戀愛</span></span>
</p>
<p class="detail-info-content">小苑在「甜蜜時光」擔任內勤的工作，經歷了一連串的大開眼界後，她對「女性向風俗店」這項服務有更進一步認識</p>
<div class="detail-list-form-con" id="chapterlistload">
  <a href="/m498864/" class="detail-list-form-item  " title="" target="_blank" >第1卷 <span>（30P）</span></a>
</div></body></html>`;

// Real bomb response for page 1 (chapter 271588), two images 1_9431 and 2_4352.
const IMG_PAGE1_PACKED = "eval(function(p,a,c,k,e,d){e=function(c){return(c<a?\"\":e(parseInt(c/a)))+((c=c%a)>35?String.fromCharCode(c+29):c.toString(36))};if(!''.replace(/^/,String)){while(c--)d[e(c)]=k[c]||e(c);k=[function(e){return d[e]}];e=function(){return'\\\\w+'};c=1;};while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+e(c)+'\\\\b','g'),k[c]);return p;}('e 9(){2 6=4;2 5=\\'a\\';2 7=\"g://j.h.f/1/b/4\";2 3=[\"/c.8\",\"/k.8\"];o(2 i=0;i<3.l;i++){3[i]=7+3[i]+\\'?6=4&5=a&m=\\'}n 3}2 d;d=9();',25,25,'||var|pvalue|271588|key|cid|pix|jpg|dm5imagefun|24f177715dc85ee66dc8ef3396d9054d|73|1_9431||function|com|https|mangabz||image|2_4352|length|uk|return|for'.split('|'),0,{}))";

function detailHtml(o) {
  const genres = (o.genres || []).map((g) => `<span class="item">${g}</span>`).join("\n");
  const chapters = (o.chapters || [{ href: "/m101/", text: "第1話 發端", p: 20 }]).map((c) =>
    `<a href="${c.href || "/m101/"}" class="detail-list-form-item  hide" title="" target="_blank" >` +
    `${c.text || "第1話"} <span>（${c.p || 20}P）</span></a>`).join("\n");
  return `<html><body>
<img src="${o.cover || "https://cover.mangabz.com/1/1/cover.jpg"}" class="detail-info-cover">
<p class="detail-info-title">   ${o.title}</p>
<p class="detail-info-tip">
  <span>作者：<a href="/search?title=x&f=2">${o.author || "作者甲"}</a></span>
  <span>狀態：<span>${o.status || "連載中"}</span></span>
  <span>題材：${genres}</span>
</p>
<p class="detail-info-content">${o.desc || "簡介"}<a href="###;" class="fold_open">[+展開]</a>` +
    `<span style="display:none">${o.descHidden || ""}<a href="###;" class="fold_close">[-折疊]</a></span></p>
<div class="detail-list-form-con" id="chapterlistload">${chapters}</div></body></html>`;
}

function listHtml(cards) {
  return `<ul class="mh-list">${cards.map((c) =>
    `<li><div class="mh-item">` +
    `<a href="/${c.id}bz/"><img class="mh-cover" src="https://cover.mangabz.com/1/${c.id}/cover.jpg"></a>` +
    `<div class="mh-item-detali"><h2 class="title"><a href="/${c.id}bz/" title="${c.title}">${c.title}</a></h2>` +
    `<p class="chapter"><span>${c.status || "最新"}</span><a href="/m1/">最新話</a></p></div>` +
    `</div></li>`).join("")}</ul>`;
}

function chapterHtml(o) {
  return `<html><head><script>
  var isVip = "False";var COMIC_MID = ${o.mid};var MANGABZ_CTITLE = "${o.title || "鬼滅之刃 第1話"}";
  var MANGABZ_MID=${o.mid};var MANGABZ_CID=${o.cid};var MANGABZ_IMAGE_COUNT=${o.count};
  var MANGABZ_VIEWSIGN="${o.sign || "sign123"}";var MANGABZ_VIEWSIGN_DT="${o.dt || "2026-12-27 08:00:00"}";
  </script></head><body></body></html>`;
}

function plainImagePage(cid, paths) {
  return `function dm5imagefun(){var cid=${cid};var key='k123';var pix="https://image.mangabz.com/1/73/${cid}";` +
    `var pvalue=[${paths.map((p) => `"${p}"`).join(",")}];` +
    `for(var i=0;i<pvalue.length;i++){pvalue[i]=pix+pvalue[i]+'?cid=${cid}&key=k123&uk='}return pvalue}`;
}

// ---------- mobile fixtures (same markup the site serves to mobile UAs) ----------

const MOBILE_SAFE_DETAIL = `<html><head><title>鬼滅之刃漫畫_鬼滅之刃在線閱讀</title></head><body>
<img src="https://cover.mangabz.com/1/73/20191206092901_180x240_25.jpg" class="detail-bar-img">
<div class="detail-main">
  <p class="detail-main-title"> 鬼滅之刃 </p>
  <p class="detail-main-subtitle">
    <span class="block">作者：<a href="/search?title=x&language=1&f=2"><span>吾峠呼世晴</span></a></span>
    <span class="block">題材：<span>熱血</span>
<span>冒險</span>
  </p>
  <p class="detail-main-content">時值日本大正時期。
立志成為獵鬼人的炭治郎踏上了旅程。</p>
</div>
<div class="detail-list-title"><span class="detail-list-left">連載中</span><a class="detail-list-right sort-2">倒序</a></div>
<div class="detail-list">
  <div class="detail-list-item" ><a href="/m271588/" >
    2                </a></div>
  <div class="detail-list-item" ><a href="/m119637/" >
    第12.5話 特別篇                </a></div>
  <div class="detail-list-item" ><a href="/m119636/" >
    番外篇試看                </a></div>
</div></body></html>`;

const MOBILE_NAMED_DETAIL = `<html><body>
<img src="https://cover.mangabz.com/1/279/20191218165531_180x240_24.jpg" class="detail-bar-img">
<p class="detail-main-title">租借女友</p>
<p class="detail-main-subtitle">
  <span class="block">作者：<a href="/search?title=x&language=1&f=2"><span>宮島禮吏</span></a></span>
  <span class="block">題材：<span>戀愛</span>
</p>
<p class="detail-main-content">女朋友、借我一下漫畫。</p>
<div class="detail-list">
  <div class="detail-list-item" ><a href="/m545481/" >452</a></div>
  <div class="detail-list-item" ><a href="/m514405/" >即使無法成為你的特別</a></div>
</div></body></html>`;

const MOBILE_ADULT_DETAIL = `<html><body>
<img src="https://cover.mangabz.com/49/48527/20260814145159_180x240_15.jpg" class="detail-bar-img">
<p class="detail-main-title">淪陷於炮友無法自拔的百合瑟瑟短篇集</p>
<p class="detail-main-subtitle">
  <span class="block">作者：<a href="/search?title=x&language=1&f=2"><span>遮二無二</span></a></span>
  <span class="block">題材：\t\t</p>
<p class="detail-main-content">淪陷於炮友無法自拔的百合瑟瑟短篇集</p>
<div class="detail-list-title"><span class="detail-list-left">連載中</span></div>
<div class="detail-list"><div class="detail-list-item"><a href="/m511314/">you</a></div></div>
</body></html>`;

function mobileListHtml(cards) {
  return `<div class="manga-i-list">${cards.map((c) =>
    `<div class="manga-i-list-item" mid="${c.id}">` +
    `<a href="/${c.id}bz/"><img src="https://cover.mangabz.com/1/${c.id}/cover.jpg" class="manga-i-cover"></a>` +
    `<p class="manga-i-list-title">${c.title}</p>` +
    `<p class="manga-i-list-subtitle">簡介</p></div>`).join("")}</div>`;
}

function mobileSearchHtml(cards) {
  return `<div class="manga-list">${cards.map((c) =>
    `<a href="/${c.id}bz/" class="manga-item">` +
    `<img src="https://cover.mangabz.com/1/${c.id}/cover.jpg" class="manga-item-cover">` +
    `<p class="manga-item-title">${c.title}</p>` +
    `<p class="manga-item-subtitle">作者：作者甲</p>` +
    `<p class="manga-item-subtitle">題材：<span>熱血</span></p></a>`).join("")}</div>`;
}

const MOBILE_EMPTY_SEARCH = `<html><body>
<div class="search-bar"><form><input type="search" id="txtKeywords" value="none"></form></div>
<script>$('.manga-i-list-item img').css('height', 1);</script></body></html>`;

// Real PACKER layout, with words at base62 indexes 36..40 ("A".."E") so
// digits and lowercase letters inside URLs are never mistaken for tokens.
const MOBILE_PACKED_WORDS = new Array(41).fill("");
MOBILE_PACKED_WORDS[36] = "var";
MOBILE_PACKED_WORDS[37] = "newImgs";
MOBILE_PACKED_WORDS[38] = "https://image.mangabz.com/1/73/10344/1_a.jpg?cid=10344&key=k1&type=1";
MOBILE_PACKED_WORDS[39] = "https://image.mangabz.com/1/73/10344/2_b.jpg?cid=10344&key=k1&type=1";
MOBILE_PACKED_WORDS[40] = "https://image.mangabz.com/1/73/10344/3_c.jpg?cid=10344&key=k1&type=1";
const MOBILE_CHAPTER_PACKED = "eval(function(p,a,c,k,e,d){e=function(c){return(c<a?\"\":e(parseInt(c/a)))+((c=c%a)>35?String.fromCharCode(c+29):c.toString(36))};if(!''.replace(/^/,String)){while(c--)d[e(c)]=k[c]||e(c);k=[function(e){return d[e]}];e=function(){return'\\\\w+'};c=1;};while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+e(c)+'\\\\b','g'),k[c]);return p;}('A B=[\\'C\\',\\'D\\',\\'E\\'];',62,41,'" + MOBILE_PACKED_WORDS.join("|") + "'.split('|'),0,{}))";

function mobileChapterHtml(o) {
  const title = o.title || "第1話";
  return `<html><head><title>鬼滅之刃漫畫_${title}_鬼滅之刃漫畫在線閱讀</title><script>
  var mid = "${o.mid}"; var cid = "${o.cid}"; var MANGABZ_MID=${o.mid}; var MANGABZ_CID=${o.cid};
  </script></head><body>${o.body === undefined ? MOBILE_CHAPTER_PACKED : o.body}</body></html>`;
}

function response(status, body, headers) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: headers || {},
    body: body || "",
  };
}

function makeApi(handler) {
  const calls = [];
  const api = {
    now: () => 1700000000000,
    http: async (url, opts) => {
      const call = { url, headers: (opts && opts.headers) || {}, method: (opts && opts.method) || "GET" };
      calls.push(call);
      const r = await handler(url, call);
      if (r instanceof Error) throw r;
      return r;
    },
  };
  return { api, calls };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- manifest / encoding checks ----------
{
  check(!(sourceBytes[0] === 0xef && sourceBytes[1] === 0xbb && sourceBytes[2] === 0xbf), "source.js has no BOM");
  check(sourceBytes.indexOf(0x0d) === -1, "source.js is LF-only");
  check(!/Mozilla\/5\.0/.test(sourceText), "no hardcoded browser User-Agent in source.js");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const m = manifest.sources.mangabz;
  check(!!m, "manifest has sources.mangabz");
  if (m) {
    eq(m.version, "1.0.1", "manifest mangabz version");
    eq(m.sid, 168, "manifest mangabz sid");
    eq(m.script.url, "sources/mangabz/source.js", "manifest script url");
    eq(m.script.entry, "createSource", "manifest script entry");
    check(!m.headers["User-Agent"] && !m.headers["user-agent"], "manifest headers carry no User-Agent");
    check(m.capabilities.supports_lazy_chapters === false, "manifest lazy chapters off");
    const sha = crypto.createHash("sha256").update(sourceBytes).digest("hex").toUpperCase();
    eq(m.script.sha256, sha, "manifest sha256 matches LF bytes");
  }
}

// ---------- taxonomy & filter mapping ----------
(async () => {
  let lastListUrl = "";
  const { api, calls } = makeApi((url) => {
    if (/manga-list|search\?title/.test(url)) lastListUrl = url;
    if (/manga-list/.test(url)) {
      return response(200, listHtml([{ id: 73, title: "鬼滅之刃" }]));
    }
    if (url === BASE + "/73bz/") return response(200, SAFE_DETAIL);
    return response(404, "not found");
  });
  const src = createSource(api, { base_url: BASE });
  check(src.requiresCloudflare === false, "requiresCloudflare is false");

  const tax = await src.getGenresAndTypes();
  eq(tax.genres.length, 9, "nine genres offered");
  eq(tax.genres.join(","), "熱血,戀愛,校園,冒險,科幻,生活,懸疑,魔法,運動", "genre labels");
  eq(tax.types.join(","), "مستمر,مكتمل", "type labels");

  const home = await src.getHomepageManga({ page: 1 });
  eq(lastListUrl, BASE + "/manga-list-0-0-2/", "homepage page 1 = update-sorted catalogue");
  eq(home.length, 1, "homepage keeps the safe card");
  eq(home[0].title, "鬼滅之刃", "homepage card title");
  eq(home[0].detailUrl, BASE + "/73bz/", "homepage card detailUrl");
  eq(home[0].coverUrl, "https://cover.mangabz.com/1/73/cover.jpg", "homepage card coverUrl");
  eq(home[0].contentType, "manga", "homepage card contentType");

  await src.getHomepageManga({ page: 2 });
  eq(lastListUrl, BASE + "/manga-list-0-0-2-p2/", "homepage page 2");

  await src.search({ query: "鬼滅之刃", page: 1 });
  eq(lastListUrl, BASE + "/search?title=" + encodeURIComponent("鬼滅之刃") + "&page=1", "search URL");

  const before = calls.length;
  eq((await src.search({ query: "  " })).length, 0, "empty search returns []");
  eq(calls.length, before, "empty search makes no request");

  await src.getFilteredManga({ genre: "熱血", page: 1 });
  eq(lastListUrl, BASE + "/manga-list-31-0-10/", "genre filter URL");
  await src.getFilteredManga({ type: "مستمر", page: 2 });
  eq(lastListUrl, BASE + "/manga-list-0-1-10-p2/", "type filter URL with page");
  await src.getFilteredManga({ genre: "مكتمل", page: 1 });
  eq(lastListUrl, BASE + "/manga-list-0-2-10/", "category chip type routed from genre");
  await src.getFilteredManga({ page: 1 });
  eq(lastListUrl, BASE + "/manga-list/", "no filter uses /manga-list/");
  eq((await src.getFilteredManga({ genre: "後宮" })).length, 0, "unknown genre returns []");

  // ---------- detail parsing ----------
  const safe = await src.getMangaDetails({ url: BASE + "/73bz/" });
  eq(safe.title, "鬼滅之刃", "detail title");
  eq(safe.coverUrl, "https://cover.mangabz.com/1/73/20191206092901_360x480_82.jpg", "detail cover");
  eq(safe.genres.join(","), "熱血,冒險", "detail raw genres");
  eq(safe.status, "Completed", "detail status mapped");
  check(safe.description.indexOf("[+展開]") === -1 && safe.description.indexOf("[-折疊]") === -1, "fold markers stripped");
  check(safe.description.indexOf("的禰豆子二人踏上了旅程") !== -1, "hidden description continuation kept");
  eq(safe.chapters.length, 6, "all hidden + visible chapters parsed");
  eq(safe.chapters[0].title, "第2卷", "first chapter title keeps order");
  eq(safe.chapters[0].number, "2", "chapter volume number");
  eq(safe.chapters[0].url, BASE + "/m271588/", "chapter absolute url");
  eq(safe.chapters[2].number, "205", "chapter number");
  eq(safe.chapters[2].title, "第205話 命如長河星辰", "chapter title text");
  eq(safe.chapters[3].number, "20", "appendix volume number");
  eq(safe.chapters[4].number, "12.5", "decimal chapter number");
  eq(safe.chapters[5].number, "0", "non-numeric extra falls back to 0");
  check(safe.chapters.every((c) => c.views === 0 && c.isLocked === false && c.date === ""), "chapter defaults");
  eq(safe.originalUrl, BASE + "/73bz/", "detail originalUrl");
  eq(safe.hasMoreChapters, false, "detail no more chapters");
  eq(safe.lastFetchedPage, 1, "detail lastFetchedPage");
  eq(safe.contentType, "manga", "detail contentType");
  check(!("contentRating" in safe), "site has no rating, contentRating omitted");
  const more = await src.fetchMoreChapters({ url: BASE + "/73bz/", nextPage: 2 });
  eq(more, null, "fetchMoreChapters returns null");

  // ---------- safety refusals on details ----------
  const routes = {
    [BASE + "/73bz/"]: response(200, SAFE_DETAIL),
    [BASE + "/48527bz/"]: response(200, ADULT_DETAIL_48527),
    [BASE + "/47666bz/"]: response(200, ADULT_DETAIL_47666),
    [BASE + "/50607bz/"]: response(200, detailHtml({
      title: "超輝夜飯", genres: [], desc: "美食日常",
    })),
    [BASE + "/1001bz/"]: response(200, detailHtml({
      title: "轉生成人狼、魔王的副官",
      genres: ["戀愛", "冒險"],
      desc: "紳士同盟、非凡紳士聯盟、白金紳士俱樂部。Hollow Knight同人合集。introduce black grape.",
      chapters: [{ href: "/m1001/", text: "第1話 開始", p: 20 }],
    })),
    [BASE + "/1002bz/"]: response(200, detailHtml({
      title: "蘿↑莉控的日常", genres: ["戀愛"], desc: "普通簡介",
    })),
    [BASE + "/1003bz/"]: response(200, detailHtml({
      title: "普通的作品", genres: ["校園"], desc: "普通簡介",
      chapters: [{ href: "/m1003/", text: "第7話 成人·課程", p: 20 }],
    })),
    [BASE + "/1004bz/"]: response(200, detailHtml({
      title: "普通的作品", genres: ["冒險"], desc: "普通簡介", author: "變態紳士",
    })),
    [BASE + "/1005bz/"]: response(200, detailHtml({
      title: "普通的作品", genres: ["戀愛", "後宮"], desc: "普通簡介",
    })),
    [BASE + "/1006bz/"]: response(200, detailHtml({
      title: "普通的作品", genres: ["戀愛"], desc: "this is porn",
    })),
    [BASE + "/1007bz/"]: response(200, detailHtml({
      title: "普通的作品", genres: ["生活"], desc: "yellow 18+ only",
    })),
  };
  const api2 = {
    now: () => 1700000000000,
    http: async (url) => routes[url] || response(404, "missing"),
  };
  const src2 = createSource(api2, { base_url: BASE });

  await rejects(() => src2.getMangaDetails({ url: BASE + "/48527bz/" }), /^blocked_content: https:\/\/mangabz\.com\/48527bz\/$/, "adult genreless title refused");
  await rejects(() => src2.getMangaDetails({ url: BASE + "/47666bz/" }), /^blocked_content: /, "adult genred title refused");
  await rejects(() => src2.getMangaDetails({ url: BASE + "/50607bz/" }), /^blocked_content: /, "genreless title refused fail-closed");
  const safeEdge = await src2.getMangaDetails({ url: BASE + "/1001bz/" });
  eq(safeEdge.title, "轉生成人狼、魔王的副官", "no false positive on 成人 / 紳士 / 同人合集 / black grape");
  await rejects(() => src2.getMangaDetails({ url: BASE + "/1002bz/" }), /^blocked_content: /, "obfuscated keyword squeezed and refused");
  await rejects(() => src2.getMangaDetails({ url: BASE + "/1003bz/" }), /^blocked_content: /, "obfuscated chapter title refused");
  await rejects(() => src2.getMangaDetails({ url: BASE + "/1004bz/" }), /^blocked_content: /, "author keyword refused");
  await rejects(() => src2.getMangaDetails({ url: BASE + "/1005bz/" }), /^blocked_content: /, "unknown genre refused");
  await rejects(() => src2.getMangaDetails({ url: BASE + "/1006bz/" }), /^blocked_content: /, "English word keyword refused");
  await rejects(() => src2.getMangaDetails({ url: BASE + "/1007bz/" }), /^blocked_content: /, "18+ marker refused");
  await rejects(() => src2.getMangaDetails({ url: "https://example.com/nope" }), /bad manga url/, "bad detail url");

  // ---------- list screening ----------
  {
    const detailsSeen = [];
    const api3 = {
      now: () => 1700000000000,
      http: async (url) => {
        if (url === BASE + "/manga-list-0-0-2/") {
          return response(200, listHtml([
            { id: 73, title: "鬼滅之刃" },
            { id: 48527, title: "淪陷於炮友無法自拔的百合瑟瑟短篇集" },
            { id: 47666, title: "女性也需要成人娛樂" },
            { id: 50607, title: "超輝夜飯" },
            { id: 777, title: "查不到的作品" },
            { id: 888, title: "本子合集" },
          ]));
        }
        detailsSeen.push(url);
        return routes[url] || response(404, "missing");
      },
    };
    const src3 = createSource(api3, { base_url: BASE });
    const items = await src3.getHomepageManga({ page: 1 });
    eq(items.length, 1, "list screening keeps only the safe title");
    eq(items[0].detailUrl, BASE + "/73bz/", "kept card is 鬼滅之刃");
    check(detailsSeen.indexOf(BASE + "/73bz/") !== -1, "safe card detail fetched");
    check(detailsSeen.indexOf(BASE + "/888bz/") === -1, "blocked card title pre-screened without detail fetch");
    const count1 = detailsSeen.length;
    const callsBefore = detailsSeen.slice();
    await src3.getHomepageManga({ page: 1 });
    check(detailsSeen.length === count1 + 1 && detailsSeen.lastIndexOf(BASE + "/777bz/") === detailsSeen.length - 1,
      "safety cache reused; failed detail (777) re-tried");
    check(callsBefore.length === count1, "cache baseline");
  }

  // ---------- chapter reader ----------
  {
    const reqs = [];
    const api4 = {
      now: () => 1700000000000,
      http: async (url, opts) => {
        reqs.push({ url, headers: opts.headers });
        if (url === BASE + "/73bz/") return response(200, SAFE_DETAIL);
        if (url === BASE + "/m10344/") return response(200, chapterHtml({ mid: 73, cid: 10344, count: 5 }));
        if (url.indexOf("/chapterimage.ashx") !== -1) {
          const page = /[?&]page=(\d+)/.exec(url)[1];
          if (page === "1") {
            if (!/_sign=sign123/.test(url) || !/_dt=2026-12-27%2008%3A00%3A00/.test(url) || !/_mid=73/.test(url) || !/_cid=10344/.test(url)) {
              return response(400, "bad query");
            }
            return response(200, IMG_PAGE1_PACKED);
          }
          if (page === "3") return response(200, plainImagePage(10344, ["/3_3333.jpg", "/4_4444.jpg"]));
          if (page === "5") return response(200, plainImagePage(10344, ["/5_5555.jpg"]));
          return response(500, "unexpected page " + page);
        }
        return response(404, "missing");
      },
    };
    const src4 = createSource(api4, { base_url: BASE });
    const content = await src4.getChapterContent({ url: BASE + "/m10344/" });
    eq(content.kind, "image", "chapter kind image");
    eq(content.chapterTitle, "鬼滅之刃 第1話", "chapter title");
    eq(content.imageUrls.length, 5, "five pages from odd 1/3/5 pages");
    check(/\/1_9431\.jpg\?cid=271588&key=24f177715dc85ee66dc8ef3396d9054d&uk=$/.test(content.imageUrls[0]),
      "packed page 1 unpacked and qs suffix applied", content.imageUrls[0]);
    check(/\/2_4352\.jpg\?/.test(content.imageUrls[1]), "page 2 from packed pair");
    check(/\/3_3333\.jpg\?cid=10344&key=k123&uk=$/.test(content.imageUrls[2]), "page 3 order");
    check(/\/4_4444\.jpg\?/.test(content.imageUrls[3]), "page 4 order");
    check(/\/5_5555\.jpg\?/.test(content.imageUrls[4]), "page 5 single tail image");
    const imgCalls = reqs.filter((r) => r.url.indexOf("chapterimage.ashx") !== -1);
    eq(imgCalls.length, 3, "only odd pages requested (1,3,5)");
    check(imgCalls.every((r) => r.headers["Referer"] === BASE + "/m10344/" &&
      r.headers["X-Requested-With"] === "XMLHttpRequest" && r.headers["Accept"] === "*/*"),
      "image API references chapter and sends XHR header");
    check(!("User-Agent" in imgCalls[0].headers), "no User-Agent header when config.user_agent is empty");
    const ih = src4.getImageHeaders({ url: content.imageUrls[0] });
    eq(ih.Referer, BASE + "/m10344/", "image headers referer = chapter URL");
    check(/^image\//.test(ih.Accept), "image headers accept images");
    check(!("User-Agent" in ih), "image headers omit empty UA");

    const pages = await src4.getChapterPages({ url: BASE + "/m10344/" });
    eq(pages.length, 5, "getChapterPages returns same pages");

    // UA flows only when provided.
    const reqs2 = [];
    const apiUa = {
      now: () => 1700000000000,
      http: async (url, opts) => {
        reqs2.push({ url, headers: opts.headers });
        if (url === BASE + "/73bz/") return response(200, SAFE_DETAIL);
        if (url === BASE + "/m10344/") return response(200, chapterHtml({ mid: 73, cid: 10344, count: 1 }));
        if (url.indexOf("chapterimage.ashx") !== -1) return response(200, plainImagePage(10344, ["/1_1111.jpg"]));
        return response(404, "missing");
      },
    };
    const srcUa = createSource(apiUa, { base_url: BASE, user_agent: "HunterToonTest/1.0" });
    const one = await srcUa.getChapterContent({ url: BASE + "/m10344/" });
    eq(one.imageUrls.length, 1, "single-page chapter ok");
    check(reqs2.every((r) => r.headers["User-Agent"] === "HunterToonTest/1.0"), "config.user_agent sent on every request");
    eq(srcUa.getImageHeaders({}).Referer, BASE + "/m10344/", "referer persisted after read");

    // Blocked chapter: unsafe mid discovered from detail page.
    const api5 = {
      now: () => 1700000000000,
      http: async (url) => {
        if (url === BASE + "/m999999/") {
          return response(200, chapterHtml({ mid: 77777, cid: 999999, count: 2, title: "普通" }));
        }
        if (url === BASE + "/77777bz/") return response(200, ADULT_DETAIL_47666);
        return response(404, "missing");
      },
    };
    const src5 = createSource(api5, { base_url: BASE });
    await rejects(() => src5.getChapterContent({ url: BASE + "/m999999/" }),
      /^blocked_content: https:\/\/mangabz\.com\/m999999\/$/, "unsafe chapter refused via detail screening");
    await rejects(() => src5.getChapterPages({ url: "https://mangabz.com/nope" }), /bad chapter url/, "bad chapter url");

    // Explicit chapter title refused even on a safe work.
    const api6 = {
      now: () => 1700000000000,
      http: async (url) => {
        if (url === BASE + "/73bz/") return response(200, SAFE_DETAIL);
        if (url === BASE + "/m10345/") return response(200, chapterHtml({ mid: 73, cid: 10345, count: 2, title: "成人·課程" }));
        return response(404, "missing");
      },
    };
    const src6 = createSource(api6, { base_url: BASE });
    await rejects(() => src6.getChapterContent({ url: BASE + "/m10345/" }), /^blocked_content: /, "explicit chapter title refused");
  }

  // ---------- mobile layout: list, search, detail, reader ----------
  {
    const mobileRoutes = {
      [BASE + "/manga-list-0-0-2/"]: response(200, mobileListHtml([
        { id: 73, title: "鬼滅之刃" },
        { id: 48527, title: "淪陷於炮友無法自拔的百合瑟瑟短篇集" },
      ])),
      [BASE + "/manga-list-31-0-10/"]: response(200, mobileListHtml([{ id: 73, title: "鬼滅之刃" }])),
      [BASE + "/search?title=" + encodeURIComponent("鬼滅") + "&page=1"]: response(200, mobileSearchHtml([
        { id: 73, title: "鬼滅之刃" },
        { id: 888, title: "本子合集" },
      ])),
      [BASE + "/search?title=" + encodeURIComponent("none") + "&page=1"]: response(200, MOBILE_EMPTY_SEARCH),
      [BASE + "/73bz/"]: response(200, MOBILE_SAFE_DETAIL),
      [BASE + "/279bz/"]: response(200, MOBILE_NAMED_DETAIL),
      [BASE + "/48527bz/"]: response(200, MOBILE_ADULT_DETAIL),
    };
    const mobileCalls = [];
    const mobileApi = {
      now: () => 1700000000000,
      http: async (url) => {
        mobileCalls.push(url);
        return mobileRoutes[url] || response(404, "missing");
      },
    };
    const msrc = createSource(mobileApi, { base_url: BASE });

    const mhome = await msrc.getHomepageManga({ page: 1 });
    eq(mhome.length, 1, "mobile homepage keeps only safe card");
    eq(mhome[0].title, "鬼滅之刃", "mobile homepage card title");
    eq(mhome[0].coverUrl, "https://cover.mangabz.com/1/73/cover.jpg", "mobile homepage cover");
    eq(mhome[0].detailUrl, BASE + "/73bz/", "mobile homepage detailUrl");
    check(mobileCalls.indexOf(BASE + "/48527bz/") === -1, "mobile list pre-screens blocked title");

    const mfiltered = await msrc.getFilteredManga({ genre: "熱血", page: 1 });
    eq(mfiltered.length, 1, "mobile filtered list parses");
    eq(mfiltered[0].title, "鬼滅之刃", "mobile filtered title");

    const msearch = await msrc.search({ query: "鬼滅", page: 1 });
    eq(msearch.length, 1, "mobile search parses cards and filters blocked title");
    eq(msearch[0].title, "鬼滅之刃", "mobile search title");
    eq(msearch[0].coverUrl, "https://cover.mangabz.com/1/73/cover.jpg", "mobile search cover");
    eq((await msrc.search({ query: "none", page: 1 })).length, 0, "recognized empty mobile search returns []");

    const msafe = await msrc.getMangaDetails({ url: BASE + "/73bz/" });
    eq(msafe.title, "鬼滅之刃", "mobile detail title");
    eq(msafe.coverUrl, "https://cover.mangabz.com/1/73/20191206092901_180x240_25.jpg", "mobile detail cover");
    eq(msafe.genres.join(","), "熱血,冒險", "mobile detail genres");
    eq(msafe.status, "Ongoing", "mobile detail status mapped");
    check(msafe.description.indexOf("立志成為獵鬼人") !== -1, "mobile detail description");
    eq(msafe.chapters.length, 3, "mobile detail chapters parsed");
    eq(msafe.chapters[0].title, "2", "mobile bare numeric chapter title");
    eq(msafe.chapters[0].number, "2", "mobile bare numeric chapter number");
    eq(msafe.chapters[0].url, BASE + "/m271588/", "mobile chapter url");
    eq(msafe.chapters[1].number, "12.5", "mobile decimal chapter number");
    eq(msafe.chapters[2].number, "0", "mobile named extra chapter number");
    check(!("contentRating" in msafe), "mobile detail omits contentRating");

    const mnamed = await msrc.getMangaDetails({ url: BASE + "/279bz/" });
    eq(mnamed.chapters[0].number, "452", "mobile numeric chapter number");
    eq(mnamed.chapters[1].title, "即使無法成為你的特別", "mobile named chapter title");
    eq(mnamed.chapters[1].number, "0", "mobile named chapter number falls back to 0");
    await rejects(() => msrc.getMangaDetails({ url: BASE + "/48527bz/" }),
      /^blocked_content: https:\/\/mangabz\.com\/48527bz\/$/, "mobile unsafe empty-genre work refused");

    const mobileAuthorBad = createSource({
      now: () => 1700000000000,
      http: async () => response(200, MOBILE_SAFE_DETAIL.replace("吾峠呼世晴", "變態紳士")),
    }, { base_url: BASE });
    await rejects(() => mobileAuthorBad.getMangaDetails({ url: BASE + "/73bz/" }), /^blocked_content: /,
      "mobile author keyword parsed and refused");

    // Unrecognized markup must surface a parse error, never a silent [].
    const badApi = {
      now: () => 1700000000000,
      http: async () => response(200, "<html><body>maintenance</body></html>"),
    };
    const badSrc = createSource(badApi, { base_url: BASE });
    await rejects(() => badSrc.getHomepageManga({ page: 1 }), /^parse_error: /,
      "unrecognized list markup propagates parse_error");
    await rejects(() => badSrc.search({ query: "鬼滅", page: 1 }), /^parse_error: /,
      "unrecognized search markup propagates parse_error");
  }

  // ---------- mobile chapter reader ----------
  {
    const reqs = [];
    const api = {
      now: () => 1700000000000,
      http: async (url, opts) => {
        reqs.push({ url, headers: opts.headers });
        if (url === BASE + "/73bz/") return response(200, MOBILE_SAFE_DETAIL);
        if (url === BASE + "/m10344/") return response(200, mobileChapterHtml({ mid: 73, cid: 10344 }));
        if (url === BASE + "/m10345/") return response(200, mobileChapterHtml({ mid: 73, cid: 10345, title: "成人·課程" }));
        if (url === BASE + "/m10346/") return response(200, mobileChapterHtml({ mid: 73, cid: 10346, body: "" }));
        return response(404, "missing");
      },
    };
    const src = createSource(api, { base_url: BASE });
    const content = await src.getChapterContent({ url: BASE + "/m10344/" });
    eq(content.kind, "image", "mobile chapter kind image");
    eq(content.chapterTitle, "第1話", "mobile chapter title from page title");
    eq(content.imageUrls.length, 3, "mobile inline images parsed");
    eq(content.imageUrls[0], "https://image.mangabz.com/1/73/10344/1_a.jpg?cid=10344&key=k1&type=1",
      "mobile image 1 from packed newImgs");
    eq(content.imageUrls[1], "https://image.mangabz.com/1/73/10344/2_b.jpg?cid=10344&key=k1&type=1",
      "mobile image 2 order");
    eq(content.imageUrls[2], "https://image.mangabz.com/1/73/10344/3_c.jpg?cid=10344&key=k1&type=1",
      "mobile image 3 order");
    check(reqs.every((r) => r.url.indexOf("chapterimage.ashx") === -1),
      "mobile reader never calls chapterimage.ashx");
    const chapterCall = reqs.find((r) => r.url === BASE + "/m10344/");
    check(chapterCall && chapterCall.headers["Referer"] === BASE + "/", "mobile chapter request has site referer");
    check(chapterCall && !("User-Agent" in chapterCall.headers), "mobile chapter request omits empty UA");
    const ih = src.getImageHeaders({ url: content.imageUrls[0] });
    eq(ih.Referer, BASE + "/m10344/", "mobile image referer = chapter URL");
    check(!("User-Agent" in ih), "mobile image headers omit empty UA");
    eq((await src.getChapterPages({ url: BASE + "/m10344/" })).length, 3, "mobile getChapterPages returns inline pages");

    await rejects(() => src.getChapterContent({ url: BASE + "/m10345/" }), /^blocked_content: /,
      "mobile explicit chapter title refused");
    await rejects(() => src.getChapterContent({ url: BASE + "/m10346/" }),
      /missing view signature or inline images/, "missing mobile inline images is explicit");

    const reqsUa = [];
    const uaApi = {
      now: () => 1700000000000,
      http: async (url, opts) => {
        reqsUa.push({ url, headers: opts.headers });
        if (url === BASE + "/73bz/") return response(200, MOBILE_SAFE_DETAIL);
        if (url === BASE + "/m10344/") return response(200, mobileChapterHtml({ mid: 73, cid: 10344 }));
        return response(404, "missing");
      },
    };
    const uaSrc = createSource(uaApi, { base_url: BASE, user_agent: "MobileTestUA/1.0" });
    await uaSrc.getChapterContent({ url: BASE + "/m10344/" });
    check(reqsUa.every((r) => r.headers["User-Agent"] === "MobileTestUA/1.0"),
      "mobile config.user_agent sent on every request");
    eq(uaSrc.getImageHeaders({})["User-Agent"], "MobileTestUA/1.0", "mobile config.user_agent returned for images");
  }

  // ---------- browse error propagation ----------
  {
    async function browseWith(handler) {
      const { api } = makeApi(handler);
      return createSource(api, { base_url: BASE });
    }
    let s = await browseWith(() => response(429, "slow", { "Retry-After": "30" }));
    await rejects(() => s.getHomepageManga({ page: 1 }),
      /^rate_limited: https:\/\/mangabz\.com\/manga-list-0-0-2\/ \(HTTP 429, 30s\)$/, "429 propagates with wait");

    s = await browseWith(() => response(200, "<html><title>Just a moment...</title>cf-chl</html>"));
    await rejects(() => s.getHomepageManga({ page: 1 }),
      /^cloudflare_blocked: https:\/\/mangabz\.com\/manga-list-0-0-2\/$/, "challenge page propagates");

    s = await browseWith(() => response(403, "<html>Attention Required! cf-chl</html>"));
    await rejects(() => s.search({ query: "鬼滅" }), /^cloudflare_blocked: /, "403 challenge on search propagates");

    s = await browseWith(() => response(403, "forbidden"));
    await rejects(() => s.getHomepageManga({ page: 1 }), /^waf_block: /, "plain 403 propagates as waf_block");

    s = await browseWith(() => response(500, "oops"));
    eq((await s.getHomepageManga({ page: 1 })).length, 0, "500 degrades to empty list on browse");

    // A rate-limited detail during list screening propagates instead of silently emptying.
    s = await browseWith((url) => {
      if (url.indexOf("manga-list") !== -1) return response(200, listHtml([{ id: 73, title: "鬼滅之刃" }]));
      if (url === BASE + "/73bz/") return response(429, "slow", { "Retry-After": "12" });
      return response(404, "");
    });
    await rejects(() => s.getHomepageManga({ page: 1 }), /^rate_limited: https:\/\/mangabz\.com\/73bz\/ \(HTTP 429, 12s\)$/,
      "screening rate limit propagates");

    // API-level errors on details propagate as-is.
    s = await browseWith(() => response(503, "down"));
    await rejects(() => s.getMangaDetails({ url: BASE + "/73bz/" }), /^HTTP 503 for /, "detail HTTP error propagates");
  }

  // ---------- sync helpers ----------
  {
    const { api } = makeApi(() => response(404, ""));
    const s = createSource(api, { base_url: BASE });
    eq(s.sanitizeCoverUrl({ url: "//cover.mangabz.com/a.jpg" }), "https://cover.mangabz.com/a.jpg", "cover protocol-relative");
    eq(s.sanitizeCoverUrl({ url: "/1/73/a.jpg" }), BASE + "/1/73/a.jpg", "cover root-relative");
    eq(s.sanitizeCoverUrl({ url: "data:image/png;base64,xx" }), "", "cover data URI dropped");
    eq(s.getImageHeaders({}).Referer, BASE + "/", "initial image referer is site root");
  }

  await sleep(10);
  console.log(failures ? `\nRESULT: FAIL (${failures})` : "\nRESULT: PASS");
  process.exitCode = failures ? 1 : 0;
})().catch((e) => {
  console.error("CRASH:", e);
  process.exitCode = 1;
});
