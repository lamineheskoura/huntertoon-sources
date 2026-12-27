// MangaBZ (mangabz.com) - Chinese manga / manhua source.
//
// Plain server-rendered HTML: catalogue /manga-list-<genre>-<status>-<sort>/,
// search /search?title=..., detail /<id>bz/ and chapter reader /m<cid>/.
// The site serves different markup to desktop and mobile User-Agents, so
// list, search, detail and chapter parsers accept both layouts. Desktop
// readers fetch chapterimage.ashx (PACKER-packed JS listing two image URLs
// per odd page, authorised by the chapter page's view signature); mobile
// readers carry the full signed image list inline in packed newImgs. The
// images on image.mangabz.com require the chapter page as Referer.
//
// Safe-only source, fail closed. The site has no content rating and no adult
// genre: adult works either carry no genres or ordinary genre labels. So a
// work is accepted only when it carries a non-empty genre list made solely of
// the site's nine ordinary genres AND its title, description, authors and
// every chapter title avoid the adult/deviant keyword blocklist (raw and
// punctuation-squeezed copies). Lists screen every card by fetching its
// detail page (cached, concurrent 6); details, chapters and reader refuse an
// unsafe work or chapter with Error("blocked_content: <url>"). Genreless
// legit works are refused too - that is the price of failing closed on a site
// that labels adult works with empty genres.
//
// No User-Agent, key, cookie or signature is hardcoded: config.user_agent is
// sent only when the app provides one, and the view signature is read from
// each chapter page at request time.
function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://mangabz.com").replace(/\/+$/, "");
  var userAgent = (config && config.user_agent) || "";

  // The site's whole genre vocabulary (9 labels; there is no adult genre).
  var GENRES = [
    { id: "31", name: "熱血" },
    { id: "26", name: "戀愛" },
    { id: "1", name: "校園" },
    { id: "2", name: "冒險" },
    { id: "25", name: "科幻" },
    { id: "11", name: "生活" },
    { id: "17", name: "懸疑" },
    { id: "15", name: "魔法" },
    { id: "34", name: "運動" }
  ];
  var GENRE_IDS = {};
  var GENRE_ALLOWED = {};
  for (var gi = 0; gi < GENRES.length; gi++) {
    GENRE_IDS[GENRES[gi].name] = GENRES[gi].id;
    GENRE_ALLOWED[GENRES[gi].name] = true;
  }
  var GENRE_NAMES = GENRES.map(function (g) { return g.name; });

  // Status labels shown as the source's "types"; the app's category chips
  // merge them into genres and send them back through getFilteredManga.
  var TYPES = ["مستمر", "مكتمل"];
  var STATUS_TO_ID = {
    "مستمر": "1",
    "مكتمل": "2",
    "ongoing": "1",
    "completed": "2",
    "連載中": "1",
    "连载中": "1",
    "已完結": "2",
    "已完结": "2"
  };
  var SITE_STATUS = {
    "連載中": "Ongoing",
    "连载中": "Ongoing",
    "已完結": "Completed",
    "已完结": "Completed"
  };
  var ALL_VALUES = { "": true, "all": true, "الكل": true, "كل": true, "全部": true };

  var SAFETY_TTL = 1800000;
  var MAX_SAFETY_ENTRIES = 400;
  var safetyCache = {};
  var lastChapterUrl = "";

  var defaultHeaders = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    "Referer": baseUrl + "/"
  };
  if (userAgent) defaultHeaders["User-Agent"] = userAgent;

  function now() {
    return typeof api.now === "function" ? Number(api.now()) : Date.now();
  }

  function mergeHeaders(extra) {
    var out = {};
    var k;
    for (k in defaultHeaders) out[k] = defaultHeaders[k];
    if (extra) for (k in extra) out[k] = extra[k];
    return out;
  }

  function header(res, name) {
    var headers = (res && res.headers) || {};
    var direct = headers[name];
    if (direct != null && direct !== "") return String(direct);
    for (var key in headers) {
      if (key.toLowerCase() === name.toLowerCase()) return String(headers[key]);
    }
    return "";
  }

  function retryAfterSeconds(res) {
    var value = header(res, "retry-after");
    if (value) {
      var secs = Number(value);
      if (isFinite(secs) && secs > 0) return Math.ceil(secs);
      var when = Date.parse(value);
      if (isFinite(when)) {
        var wait = Math.ceil((when - now()) / 1000);
        if (wait > 0) return wait;
      }
    }
    var reset = header(res, "x-ratelimit-retry-after");
    if (reset) {
      var epoch = Number(reset);
      if (isFinite(epoch) && epoch > 0) {
        if (epoch > 1e12) epoch = epoch / 1000;
        var wait2 = Math.ceil(epoch - now() / 1000);
        if (wait2 > 0) return wait2;
      }
    }
    return 0;
  }

  function responseError(res, url) {
    var status = (res && res.status) || 0;
    if (status === 429) {
      var wait = retryAfterSeconds(res);
      throw new Error("rate_limited: " + url + " (HTTP 429" + (wait > 0 ? ", " + wait + "s" : "") + ")");
    }
    var body = String((res && res.body) || "");
    if (status === 403) {
      if (/just a moment|attention required|cf-chl|turnstile|cf-challenge/i.test(body)) {
        throw new Error("cloudflare_blocked: " + url);
      }
      throw new Error("waf_block: " + url);
    }
    throw new Error("HTTP " + status + " for " + url);
  }

  function shouldPropagate(e) {
    var message = String((e && e.message) || e || "");
    return /^(rate_limited:|HTTP 403|waf_block|cloudflare_blocked|parse_error:)/.test(message);
  }

  async function request(url, opts) {
    opts = opts || {};
    var headers = mergeHeaders(opts.headers);
    var method = opts.method || "GET";
    if (api.http) {
      var res = await api.http(url, { method: method, headers: headers });
      if (!res || res.status === 0) throw new Error("network error for " + url);
      if (!res.ok) responseError(res, url);
      return res;
    }
    var body = await api.fetchText(url, headers);
    return { ok: true, status: 200, statusText: "", url: url, headers: {}, body: body };
  }

  // ---- text helpers ------------------------------------------------------

  var NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

  function codePointText(cp) {
    if (!isFinite(cp) || cp <= 0 || cp > 0x10ffff) return "";
    if (cp > 0xffff) {
      var v = cp - 0x10000;
      return String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
    }
    return String.fromCharCode(cp);
  }

  function decodeEntities(value) {
    return String(value == null ? "" : value)
      .replace(/&#x([0-9a-fA-F]+);/g, function (m, hex) { return codePointText(parseInt(hex, 16)); })
      .replace(/&#(\d+);/g, function (m, dec) { return codePointText(parseInt(dec, 10)); })
      .replace(/&([a-zA-Z]+);/g, function (m, name) {
        var lower = name.toLowerCase();
        return NAMED_ENTITIES[lower] === undefined ? m : NAMED_ENTITIES[lower];
      });
  }

  function stripHtml(value) {
    return decodeEntities(
      String(value == null ? "" : value)
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<\/(?:p|div|li)>/gi, " ")
        .replace(/<[^>]*>/g, " ")
    ).replace(/\s+/g, " ").trim();
  }

  function makeAbsolute(url) {
    var value = String(url == null ? "" : url).trim();
    if (!value) return "";
    if (/^https?:\/\//i.test(value)) return value.replace(/^http:\/\//i, "https://");
    if (value.indexOf("//") === 0) return "https:" + value;
    if (value.indexOf("/") === 0) return baseUrl + value;
    return baseUrl + "/" + value;
  }

  // ---- safety blocklist --------------------------------------------------

  // Adult / sexual / deviant markers in Chinese (traditional + simplified),
  // Japanese and English. Deliberately avoids bare substrings that hit
  // ordinary works (成人 in 變成人類, 紳士 in 紳士同盟, 同人 in safe fan comics).
  // shortcut: keyword screening is a second line behind genre allowlisting,
  // upgrade if the site ever publishes a real content rating or adult genre.
  var BLOCK_TOKENS = [
    "成人向", "成人漫", "成人動漫", "成人動畫", "成人动画", "成人游戏", "成人遊戲",
    "成人玩具", "成人娛樂", "成人娱乐", "成人內容", "成人内容", "成人課程", "成人课程",
    "成人雜誌", "成人杂志", "成人小說", "成人小说", "成人視訊", "成人视频",
    "成人網站", "成人网站", "成人用品", "成人服務", "成人服务", "成人雜貨", "成人杂志",
    "18禁", "18+", "r18", "r-18", "無修正", "无修正", "無碼", "无码", "有碼", "有码",
    "本子", "同人本", "同人誌", "同人志", "禁漫", "里番", "裏番", "h漫", "h動畫", "h动画",
    "h遊戲", "h游戏", "h同人", "工口", "エロ", "エッチ", "エロ本", "色情", "情色",
    "瑟瑟", "色色", "澀澀", "涩涩", "色氣", "色气", "瑟情", "不h", "h杯", "超h", "很h", "好h",
    "炮友", "砲友", "約砲", "约炮", "約炮", "约砲", "p友", "做愛", "做爱", "性愛", "性爱",
    "性交", "性行為", "性行为", "性關係", "性关系", "性奴", "性癖", "性欲", "性慾",
    "自慰", "手淫", "高潮", "顏射", "颜射", "口交", "乳交", "肛交", "肉便", "中出",
    "凌辱", "調教", "调教", "輪姦", "轮奸", "強姦", "强奸", "強暴", "强暴", "迷姦", "迷奸",
    "誘姦", "诱奸", "猥褻", "猥亵", "肉棒", "肉穴", "嫩穴", "小穴", "蜜穴", "陰莖", "阴茎",
    "陰道", "阴道", "乳頭", "乳头", "巨乳", "爆乳", "貧乳", "贫乳", "巨根", "扶他", "偽娘",
    "伪娘", "雌墮", "雌堕", "惡墮", "恶堕", "床戲", "床戏", "發情", "发情", "癡漢", "痴汉",
    "痴女", "風俗", "风俗", "賣春", "卖春", "破處", "破处", "初夜", "肉欲", "肉慾",
    "肉體", "肉体", "不倫", "不伦", "偷情", "出軌", "出轨", "亂倫", "乱伦", "近親", "近亲",
    "背德", "ntr", "寝取られ", "蘿莉", "萝莉", "蘿莉控", "萝莉控", "ロリ", "正太", "ショタ",
    "幼女", "幼齒", "幼齿", "熟女", "人妻", "百合", "耽美", "男男", "女女",
    "內褲", "内裤", "胸罩", "絲襪", "丝袜", "媚藥", "媚药", "悶騷", "闷骚",
    "紳士向", "變態紳士", "变态绅士", "肉食紳士", "紳士的嗜好", "紳士漫", "紳士同人",
    "兄×妹", "姊×弟", "姐×弟", "妹×兄",
    "yaoi", "yuri", "bara", "futanari", "lolicon", "shota", "ahegao", "hentai",
    "porn", "porno", "pornography", "nsfw", "erotic", "erotica", "smut", "ecchi",
    "rape", "incest", "milf", "bdsm", "bondage", "doujinshi", "onlyfans", "orgasm",
    "blowjob", "handjob", "creampie", "threesome", "orgy", "xxx", "uncensored"
  ];
  function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // CJK / mixed markers match as substrings (obfuscation-proof once squeezed);
  // pure ASCII words match on word boundaries so they cannot fire inside
  // ordinary English words ("rape" in "grape", "bl" in "black").
  var CJK_TOKENS = [];
  var EN_TOKENS = [];
  for (var ti = 0; ti < BLOCK_TOKENS.length; ti++) {
    var token = BLOCK_TOKENS[ti].toLowerCase();
    if (/[^\x00-\x7f]/.test(token) || token === "18+") CJK_TOKENS.push(token);
    else EN_TOKENS.push(token);
  }
  var CJK_BLOCK_RE = new RegExp(CJK_TOKENS.map(escapeRegExp).join("|"), "i");
  var EN_BLOCK_RE = new RegExp("\\b(?:" + EN_TOKENS.map(escapeRegExp).join("|") + ")\\b", "i");

  function normalizeText(value) {
    return String(value == null ? "" : value).toLowerCase()
      .replace(/[\uff01-\uff5e]/g, function (ch) {
        return String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
      });
  }

  function squeezeText(value) {
    return normalizeText(value).replace(/[^\u3040-\u30ff\u3400-\u9fffa-z0-9]/g, "");
  }

  function matchesBlocked(value) {
    var raw = normalizeText(value);
    if (!raw) return false;
    if (CJK_BLOCK_RE.test(raw) || EN_BLOCK_RE.test(raw)) return true;
    var squeezed = squeezeText(raw);
    return squeezed !== raw && CJK_BLOCK_RE.test(squeezed);
  }

  function isSafeWork(detail) {
    if (!detail || !detail.title) return false;
    var genres = detail.genres || [];
    if (!genres.length) return false;
    for (var i = 0; i < genres.length; i++) {
      if (!GENRE_ALLOWED[genres[i]]) return false;
    }
    var fields = [detail.title, detail.description, (detail.authors || []).join(" ")];
    var chapters = detail.chapters || [];
    for (var c = 0; c < chapters.length; c++) fields.push(chapters[c] && chapters[c].title);
    for (var f = 0; f < fields.length; f++) {
      if (matchesBlocked(fields[f])) return false;
    }
    return true;
  }

  function rememberSafety(mid, safe) {
    safetyCache[mid] = { safe: safe, at: now() };
    var keys = Object.keys(safetyCache);
    if (keys.length > MAX_SAFETY_ENTRIES) {
      keys.sort(function (a, b) { return safetyCache[a].at - safetyCache[b].at; });
      var drop = keys.length - MAX_SAFETY_ENTRIES;
      for (var i = 0; i < drop; i++) delete safetyCache[keys[i]];
    }
  }

  // ---- URL helpers -------------------------------------------------------

  function midFromUrl(url) {
    var value = makeAbsolute(String(url || "").trim());
    var m = /\/(\d+)bz\/?(?:[?#]|$)/.exec(value);
    if (m) return m[1];
    m = /^(\d+)bz\/?(?:[?#]|$)/.exec(String(url || "").trim());
    return m ? m[1] : "";
  }

  function chapterIdFromUrl(url) {
    var value = makeAbsolute(String(url || "").trim());
    var m = /\/m(\d+)(?:-p\d+)?(?:-end)?\/?(?:[?#]|$)/.exec(value);
    return m ? m[1] : "";
  }

  function listUrl(page, gid, status, sort) {
    var path;
    if (!gid && !status && sort === "10") path = baseUrl + "/manga-list/";
    else path = baseUrl + "/manga-list-" + (gid || "0") + "-" + (status || "0") + "-" + (sort || "10") + "/";
    if (page > 1) path = path.replace(/\/$/, "") + "-p" + page + "/";
    return path;
  }

  // ---- list / detail parsing --------------------------------------------

  function pushCard(out, seen, mid, title, cover, status) {
    if (!mid || !title || seen[mid]) return;
    seen[mid] = true;
    out.push({
      mid: mid,
      title: title,
      coverUrl: cover,
      detailUrl: baseUrl + "/" + mid + "bz/",
      contentType: "manga",
      status: status || ""
    });
  }

  function parseListCards(html) {
    var text = String(html || "");
    var out = [];
    var seen = {};
    var re = /<div class="mh-item">([\s\S]*?)<p class="chapter">([\s\S]*?)<\/p>/g;
    var m;
    while ((m = re.exec(text))) {
      var body = m[1];
      var chapterBlock = m[2];
      var hrefM = /href="(?:https?:\/\/[^"\/]+)?\/(\d+)bz\/?"/i.exec(body);
      if (!hrefM) continue;
      var mid = hrefM[1];
      if (seen[mid]) continue;
      var title = "";
      var titleBlock = /<h2[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/h2>/i.exec(body);
      if (titleBlock) {
        var titleAttr = /title="([^"]*)"/i.exec(titleBlock[1]);
        title = stripHtml(titleAttr ? titleAttr[1] : titleBlock[1]);
      }
      if (!title) continue;
      var cover = "";
      var imgTag = /<img\b[^>]*class="[^"]*mh-cover[^"]*"[^>]*>/i.exec(body) ||
        /<img\b[^>]*>/i.exec(body);
      if (imgTag) {
        var srcM = /src="([^"]+)"/i.exec(imgTag[0]);
        if (srcM) cover = makeAbsolute(srcM[1]);
      }
      var status = "";
      var stM = /<span[^>]*>([\s\S]*?)<\/span>/i.exec(chapterBlock);
      if (stM) status = stripHtml(stM[1]);
      pushCard(out, seen, mid, title, cover, status);
    }

    // Mobile catalogue cards.
    var mobileRe = /<div\b([^>]*class="[^"]*\bmanga-i-list-item\b[^"]*"[^>]*)>([\s\S]*?)<\/div>/gi;
    while ((m = mobileRe.exec(text))) {
      var attrs = m[1];
      var card = m[2];
      var idM = /mid="(\d+)"/i.exec(attrs) || /href="\/(\d+)bz\/?"/i.exec(card);
      if (!idM) continue;
      var mTitleM = /<p[^>]*class="[^"]*manga-i-list-title[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(card);
      if (!mTitleM) continue;
      var mTitle = stripHtml(mTitleM[1]);
      var mCover = "";
      var mImg = /<img\b[^>]*class="[^"]*manga-i-cover[^"]*"[^>]*>/i.exec(card) ||
        /<img\b[^>]*>/i.exec(card);
      if (mImg) {
        var mSrc = /src="([^"]+)"/i.exec(mImg[0]);
        if (mSrc) mCover = makeAbsolute(mSrc[1]);
      }
      pushCard(out, seen, idM[1], mTitle, mCover, "");
    }

    // Mobile search result cards.
    var anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    while ((m = anchorRe.exec(text))) {
      var aAttrs = m[1];
      var classM = /class="([^"]*)"/i.exec(aAttrs);
      if (!classM || !/(?:^|\s)manga-item(?:\s|$)/.test(classM[1])) continue;
      var aIdM = /href="\/(\d+)bz\/?"/i.exec(aAttrs);
      if (!aIdM) continue;
      var aBody = m[2];
      var aTitleM = /<p[^>]*class="[^"]*manga-item-title[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(aBody);
      if (!aTitleM) continue;
      var aTitle = stripHtml(aTitleM[1]);
      var aCover = "";
      var aImg = /<img\b[^>]*class="[^"]*manga-item-cover[^"]*"[^>]*>/i.exec(aBody) ||
        /<img\b[^>]*>/i.exec(aBody);
      if (aImg) {
        var aSrc = /src="([^"]+)"/i.exec(aImg[0]);
        if (aSrc) aCover = makeAbsolute(aSrc[1]);
      }
      pushCard(out, seen, aIdM[1], aTitle, aCover, "");
    }

    return out;
  }

  function chapterNumberFromTitle(chapterTitle) {
    var numM = /第\s*(\d+(?:\.\d+)?)\s*(?:話|话|卷|章|回)/.exec(chapterTitle);
    if (!numM) numM = /^(\d+(?:\.\d+)?)\s*(?:話|话|卷|章|回)/.exec(chapterTitle);
    if (!numM) numM = /^(\d+(?:\.\d+)?)$/.exec(chapterTitle);
    return numM ? numM[1] : "0";
  }

  function collectAuthors(block, authors) {
    var aRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    var am;
    while ((am = aRe.exec(block))) {
      if (!/\/search\?/.test(am[1])) continue;
      var author = stripHtml(am[2]);
      if (author && authors.indexOf(author) === -1) authors.push(author);
    }
  }

  function parseDetail(html, mid) {
    var text = String(html || "");
    var mobileTitleM = /<p[^>]*class="[^"]*detail-main-title[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(text);
    var mobileSubM = /<p[^>]*class="[^"]*detail-main-subtitle[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(text);
    var isMobile = !!(mobileTitleM || mobileSubM || /class="[^"]*\bdetail-list-item\b[^"]*"/i.test(text));

    var title = "";
    if (mobileTitleM) title = stripHtml(mobileTitleM[1]);
    if (!title) {
      var titleM = /<p[^>]*class="[^"]*detail-info-title[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(text);
      if (titleM) title = stripHtml(titleM[1]);
    }
    if (!title) {
      var ogTitle = /<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i.exec(text) ||
        /<meta[^>]+content="([^"]+)"[^>]+property="og:title"/i.exec(text);
      if (ogTitle) title = stripHtml(ogTitle[1]);
    }
    if (!title) {
      var pageTitle = /<title>([\s\S]*?)<\/title>/i.exec(text);
      if (pageTitle) {
        var t = stripHtml(pageTitle[1]);
        var cut = t.indexOf("漫畫");
        title = cut > 0 ? t.slice(0, cut).trim() : t;
      }
    }

    var cover = "";
    var coverTag = /<img\b[^>]*class="[^"]*detail-bar-img[^"]*"[^>]*>/i.exec(text) ||
      /<img\b[^>]*class="[^"]*detail-info-cover[^"]*"[^>]*>/i.exec(text);
    if (coverTag) {
      var coverSrc = /src="([^"]+)"/i.exec(coverTag[0]);
      if (coverSrc) cover = makeAbsolute(coverSrc[1]);
    }
    if (!cover) {
      var ogImg = /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i.exec(text) ||
        /<meta[^>]+content="([^"]+)"[^>]+property="og:image"/i.exec(text);
      if (ogImg) cover = makeAbsolute(ogImg[1]);
    }

    var tip = "";
    var tipM = /<p[^>]*class="[^"]*detail-info-tip[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(text);
    if (tipM) tip = tipM[1];

    var authors = [];
    collectAuthors(isMobile ? (mobileSubM ? mobileSubM[1] : "") : tip, authors);
    if (!authors.length) {
      var auSource = isMobile ? (mobileSubM ? mobileSubM[1] : "") : tip;
      var auM = /作者：\s*([\s\S]*?)(?:<\/span>|狀態：|$)/.exec(auSource);
      if (auM) {
        var plainAuthor = stripHtml(auM[1].replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, " "));
        if (plainAuthor) authors.push(plainAuthor);
      }
    }

    var status = "";
    if (isMobile) {
      var mStatusM = /<span[^>]*class="[^"]*detail-list-left[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(text);
      if (mStatusM) status = stripHtml(mStatusM[1]);
    }
    if (!status) {
      var statusM = /狀態：\s*(?:<[^>]+>\s*)*([^<]+)/.exec(tip);
      if (statusM) status = stripHtml(statusM[1]);
    }
    if (SITE_STATUS[status]) status = SITE_STATUS[status];

    var genres = [];
    if (isMobile) {
      var sub = mobileSubM ? mobileSubM[1] : "";
      var gIdx = sub.indexOf("題材：");
      if (gIdx < 0) gIdx = sub.indexOf("題材:");
      if (gIdx >= 0) {
        var gBlock = sub.slice(gIdx + 3);
        var mgRe = /<span\b[^>]*>([\s\S]*?)<\/span>/gi;
        var mg;
        while ((mg = mgRe.exec(gBlock))) {
          var mGenre = stripHtml(mg[1]);
          if (mGenre && genres.indexOf(mGenre) === -1) genres.push(mGenre);
        }
      }
    } else {
      var gRe = /<span[^>]*class="[^"]*\bitem\b[^"]*"[^>]*>([\s\S]*?)<\/span>/gi;
      var gm;
      while ((gm = gRe.exec(tip))) {
        var genre = stripHtml(gm[1]);
        if (genre && genres.indexOf(genre) === -1) genres.push(genre);
      }
    }

    var description = "";
    var descM = (isMobile
      ? /<p[^>]*class="[^"]*detail-main-content[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(text)
      : /<p[^>]*class="[^"]*detail-info-content[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(text));
    if (descM) {
      var rawDesc = descM[1].replace(
        /<a\b[^>]*class="[^"]*fold_(?:open|close)[^"]*"[^>]*>[\s\S]*?<\/a>/gi,
        " "
      );
      description = stripHtml(rawDesc)
        .replace(/\[\+展開\]|\[-折疊\]|\[\+展开\]|\[-折叠\]/g, " ")
        .replace(/\s+/g, " ").trim();
    }

    var chapters = [];
    var seenCh = {};
    var cRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    var cm;
    while ((cm = cRe.exec(text))) {
      var attrs = cm[1];
      var inner = cm[2];
      var classM = /class="([^"]*)"/.exec(attrs);
      if (!classM || classM[1].indexOf("detail-list-form-item") === -1) continue;
      var hrefM = /href="([^"]+)"/.exec(attrs);
      if (!hrefM) continue;
      var href = hrefM[1];
      if (!/^\/m\d+\//.test(href)) continue;
      if (seenCh[href]) continue;
      var pages = 0;
      var pM = /[（(]\s*(\d+)\s*P\s*[）)]/i.exec(inner);
      if (pM) pages = parseInt(pM[1], 10) || 0;
      var chapterTitle = stripHtml(inner.replace(/<span\b[^>]*>[\s\S]*?<\/span>/gi, " "));
      if (!chapterTitle) continue;
      seenCh[href] = true;
      chapters.push({
        number: chapterNumberFromTitle(chapterTitle),
        title: chapterTitle,
        views: 0,
        url: makeAbsolute(href),
        isLocked: false,
        date: "",
        isFiller: false,
        _pages: pages
      });
    }

    if (isMobile) {
      var mChRe = /<div\b[^>]*class="[^"]*\bdetail-list-item\b[^"]*"[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>\s*<\/div>/gi;
      var mc;
      while ((mc = mChRe.exec(text))) {
        var mAttrs = mc[1];
        var ink = mc[2];
        var mHrefM = /href="([^"]+)"/.exec(mAttrs);
        if (!mHrefM) continue;
        var mHref = mHrefM[1];
        if (!/^\/m\d+\//.test(mHref)) continue;
        if (seenCh[mHref]) continue;
        var mChTitle = stripHtml(ink);
        if (!mChTitle) continue;
        seenCh[mHref] = true;
        chapters.push({
          number: chapterNumberFromTitle(mChTitle),
          title: mChTitle,
          views: 0,
          url: makeAbsolute(mHref),
          isLocked: false,
          date: "",
          isFiller: false,
          _pages: 0
        });
      }
    }

    return {
      mid: mid,
      title: title,
      coverUrl: cover,
      description: description,
      authors: authors,
      status: status,
      genres: genres,
      chapters: chapters
    };
  }

  function publicChapters(chapters) {
    var out = [];
    for (var i = 0; i < chapters.length; i++) {
      var c = chapters[i];
      out.push({
        number: c.number,
        title: c.title,
        views: c.views,
        url: c.url,
        isLocked: c.isLocked,
        date: c.date,
        isFiller: c.isFiller
      });
    }
    return out;
  }

  function publicDetail(detail) {
    return {
      title: detail.title,
      coverUrl: detail.coverUrl,
      description: detail.description,
      genres: detail.genres,
      chapters: publicChapters(detail.chapters),
      originalUrl: baseUrl + "/" + detail.mid + "bz/",
      hasMoreChapters: false,
      lastFetchedPage: 1,
      contentType: "manga",
      type: "",
      status: detail.status
    };
  }

  // ---- safety screening --------------------------------------------------

  async function fetchDetail(mid) {
    var url = baseUrl + "/" + mid + "bz/";
    var res = await request(url);
    return parseDetail(res.body || "", mid);
  }

  async function ensureSafeMid(mid, refusedUrl) {
    var cached = safetyCache[mid];
    if (cached && now() - cached.at < SAFETY_TTL) {
      if (!cached.safe) throw new Error("blocked_content: " + refusedUrl);
      return;
    }
    var detail = await fetchDetail(mid);
    var safe = isSafeWork(detail);
    rememberSafety(mid, safe);
    if (!safe) throw new Error("blocked_content: " + refusedUrl);
  }

  async function filterSafeCards(cards) {
    var candidates = [];
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      if (matchesBlocked(card.title)) continue;
      candidates.push(card);
    }
    var keep = new Array(candidates.length);
    var failure = null;
    var next = 0;
    async function worker() {
      while (!failure && next < candidates.length) {
        var idx = next++;
        var c = candidates[idx];
        var cached = safetyCache[c.mid];
        if (cached && now() - cached.at < SAFETY_TTL) {
          keep[idx] = cached.safe === true;
          continue;
        }
        try {
          var detail = await fetchDetail(c.mid);
          var safe = isSafeWork(detail);
          rememberSafety(c.mid, safe);
          keep[idx] = safe;
        } catch (e) {
          if (shouldPropagate(e)) {
            if (!failure) failure = e;
            return;
          }
          // Fail closed on a broken detail page, but do not cache the miss.
          keep[idx] = false;
        }
      }
    }
    var workers = [];
    for (var w = 0; w < 6 && w < candidates.length; w++) workers.push(worker());
    await Promise.all(workers);
    if (failure) throw failure;
    var out = [];
    for (var j = 0; j < candidates.length; j++) {
      if (!keep[j]) continue;
      var item = candidates[j];
      out.push({
        title: item.title,
        coverUrl: item.coverUrl,
        detailUrl: item.detailUrl,
        contentType: "manga"
      });
    }
    return out;
  }

  function pageHasClass(html, token) {
    var re = /class="([^"]*)"/gi;
    var m;
    while ((m = re.exec(html))) {
      if (m[1].split(/\s+/).indexOf(token) !== -1) return true;
    }
    return false;
  }

  function isRecognizedEmptyListPage(html, url) {
    if (pageHasClass(html, "mh-list") || pageHasClass(html, "manga-i-list")) return true;
    if (/\/search\?/.test(url) && pageHasClass(html, "search-bar") && /id="txtKeywords"/.test(html)) return true;
    return false;
  }

  async function fetchCardList(url) {
    var res = await request(url);
    var html = res.body || "";
    var cards = parseListCards(html);
    if (!cards.length && /just a moment|attention required|cf-chl|challenge-platform/i.test(html)) {
      throw new Error("cloudflare_blocked: " + url);
    }
    if (!cards.length && !isRecognizedEmptyListPage(html, url)) {
      throw new Error("parse_error: unrecognized mangabz list markup for " + url);
    }
    return filterSafeCards(cards);
  }

  // ---- reader ------------------------------------------------------------

  function grabVar(text, name) {
    var re = new RegExp("\\b" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^;\\s]+))");
    var m = re.exec(text);
    if (!m) return "";
    if (m[1] !== undefined) return m[1];
    if (m[2] !== undefined) return m[2];
    return m[3];
  }

  function unpackPacker(body) {
    var m = /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/.exec(body);
    if (!m) return "";
    var p = m[1];
    var a = parseInt(m[2], 10);
    var c = parseInt(m[3], 10);
    var k = m[4].split("|");
    var encode = function (x) {
      return (x < a ? "" : encode(parseInt(x / a, 10))) +
        ((x = x % a) > 35 ? String.fromCharCode(x + 29) : x.toString(36));
    };
    while (c--) {
      if (k[c]) {
        var word = encode(c);
        p = p.replace(new RegExp("\\b" + word + "\\b", "g"), (function (repl) {
          return function () { return repl; };
        })(k[c]));
      }
    }
    return p;
  }

  function parseMobileImageList(body) {
    var text = String(body || "");
    if (/eval\(function\(p,a,c,k,e,d\)/.test(text)) {
      var unpacked = unpackPacker(text);
      if (!unpacked) throw new Error("mangabz: could not unpack mobile chapter page");
      text = unpacked;
    }
    text = text.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\//g, "/");
    var arrM = /\bnewImgs\s*=\s*\[([\s\S]*?)\]/.exec(text);
    if (!arrM) return [];
    var urls = [];
    var seen = {};
    var re = /["']([^"']+)["']/g;
    var m;
    while ((m = re.exec(arrM[1]))) {
      var raw = decodeEntities(m[1]).trim();
      if (!/^(?:https?:)?\/\//i.test(raw)) continue;
      var url = makeAbsolute(raw);
      if (!url || seen[url]) continue;
      seen[url] = true;
      urls.push(url);
    }
    return urls;
  }

  function chapterTitleFromPage(html) {
    var ctitle = stripHtml(grabVar(html, "MANGABZ_CTITLE"));
    if (ctitle) return ctitle;
    var titleM = /<title>([\s\S]*?)<\/title>/i.exec(String(html || ""));
    if (!titleM) return "";
    var raw = stripHtml(titleM[1]);
    var parts = raw.split("_");
    if (parts.length >= 3) return parts.slice(1, -1).join("_").trim();
    return raw;
  }

  function parseImagePage(body, fallbackCid, page) {
    var text = String(body || "");
    if (/eval\(function\(p,a,c,k,e,d\)/.test(text)) {
      var unpacked = unpackPacker(text);
      if (!unpacked) throw new Error("mangabz: could not unpack image page");
      text = unpacked;
    }
    text = text.replace(/\\'/g, "'").replace(/\\"/g, '"');
    var arrM = /\bpvalue\s*=\s*\[([\s\S]*?)\]/.exec(text);
    if (!arrM) return [];
    var pix = grabLiteral(text, /\bpix\s*=\s*["']([^"']+)["']/);
    var cid = grabLiteral(text, /\bcid\s*=\s*["']?(\d+)/) || fallbackCid;
    var key = grabLiteral(text, /\bkey\s*=\s*["']([^"']*)["']/);
    var suffix = grabLiteral(text, /\+\s*["']([^"']*\?[^"']*)["']/);
    if (!suffix) suffix = "?cid=" + cid + "&key=" + key + "&uk=";
    suffix = suffix.replace(/&amp;/g, "&");
    var paths = [];
    var pre = /["']([^"']+)["']/g;
    var pm;
    while ((pm = pre.exec(arrM[1]))) paths.push(pm[1]);
    var out = [];
    for (var i = 0; i < paths.length; i++) {
      var path = paths[i];
      var url;
      if (/^https?:\/\//i.test(path)) url = path;
      else if (pix) url = pix.replace(/\/+$/, "") + (path.charAt(0) === "/" ? path : "/" + path) + suffix;
      else continue;
      var idxM = /\/(\d+)_[^\/]+$/.exec(path);
      var index = idxM ? parseInt(idxM[1], 10) : page + i;
      out.push({ url: url, index: index });
    }
    return out;
  }

  function grabLiteral(text, re) {
    var m = re.exec(text);
    return m ? m[1] : "";
  }

  async function fetchImagePair(chapterUrl, vars, page) {
    var url = baseUrl + "/chapterimage.ashx?cid=" + vars.cid +
      "&page=" + page + "&key=&_cid=" + vars.cid + "&_mid=" + vars.mid +
      "&_dt=" + encodeURIComponent(vars.dt) + "&_sign=" + encodeURIComponent(vars.sign);
    var lastErr = null;
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        var res = await request(url, {
          headers: {
            "Accept": "*/*",
            "Referer": chapterUrl,
            "X-Requested-With": "XMLHttpRequest"
          }
        });
        var items = parseImagePage(res.body || "", vars.cid, page);
        if (!items.length) throw new Error("mangabz: empty image page " + page);
        return items;
      } catch (e) {
        lastErr = e;
        if (shouldPropagate(e)) throw e;
      }
    }
    throw lastErr || new Error("mangabz: image page " + page + " failed");
  }

  async function loadChapterImages(rawUrl) {
    var inputUrl = String(rawUrl || "").trim();
    var cid = chapterIdFromUrl(inputUrl);
    if (!cid) throw new Error("mangabz: bad chapter url: " + inputUrl);
    var chapterUrl = baseUrl + "/m" + cid + "/";
    var res = await request(chapterUrl);
    var html = res.body || "";
    var mid = grabVar(html, "MANGABZ_MID") || grabVar(html, "COMIC_MID") || grabVar(html, "mid");
    var pageCid = grabVar(html, "MANGABZ_CID") || grabVar(html, "cid") || cid;
    var sign = grabVar(html, "MANGABZ_VIEWSIGN");
    var dt = grabVar(html, "MANGABZ_VIEWSIGN_DT");
    var count = parseInt(grabVar(html, "MANGABZ_IMAGE_COUNT"), 10);
    var chapterTitle = chapterTitleFromPage(html);
    if (!mid || !/^\d+$/.test(mid)) throw new Error("mangabz: missing manga id for " + chapterUrl);
    await ensureSafeMid(mid, inputUrl || chapterUrl);
    if (chapterTitle && matchesBlocked(chapterTitle)) {
      throw new Error("blocked_content: " + (inputUrl || chapterUrl));
    }

    if (!sign || !dt) {
      var inlineUrls = parseMobileImageList(html);
      if (!inlineUrls.length) {
        throw new Error("mangabz: missing view signature or inline images for " + chapterUrl);
      }
      lastChapterUrl = chapterUrl;
      return { imageUrls: inlineUrls, chapterTitle: chapterTitle };
    }
    if (!isFinite(count) || count <= 0) throw new Error("mangabz: no pages for " + chapterUrl);

    var pages = [];
    for (var p = 1; p <= count; p += 2) pages.push(p);
    var pairs = new Array(pages.length);
    var failure = null;
    var next = 0;
    var vars = { cid: pageCid, mid: mid, sign: sign, dt: dt };
    async function worker() {
      while (!failure && next < pages.length) {
        var idx = next++;
        try {
          pairs[idx] = await fetchImagePair(chapterUrl, vars, pages[idx]);
        } catch (e) {
          if (!failure) failure = e;
        }
      }
    }
    var workers = [];
    var workerCount = Math.min(10, pages.length);
    for (var w = 0; w < workerCount; w++) workers.push(worker());
    await Promise.all(workers);
    if (failure) throw failure;

    var byIndex = {};
    for (var i = 0; i < pairs.length; i++) {
      var items = pairs[i] || [];
      for (var j = 0; j < items.length; j++) {
        var item = items[j];
        if (!item || !item.url) continue;
        if (!(item.index >= 1 && item.index <= count)) continue;
        if (!byIndex[item.index]) byIndex[item.index] = item.url;
      }
    }
    var imageUrls = [];
    for (var n = 1; n <= count; n++) {
      if (!byIndex[n]) {
        throw new Error("mangabz: incomplete page list (" + imageUrls.length + "/" + count + ") for " + chapterUrl);
      }
      imageUrls.push(byIndex[n]);
    }
    lastChapterUrl = chapterUrl;
    return { imageUrls: imageUrls, chapterTitle: chapterTitle };
  }

  // ---- source object -----------------------------------------------------

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      try {
        var page = Math.max(1, parseInt((args && args.page) || 1, 10) || 1);
        return await fetchCardList(listUrl(page, "", "", "2"));
      } catch (e) {
        if (shouldPropagate(e)) throw e;
        return [];
      }
    },

    async search(args) {
      try {
        var query = String((args && args.query) || "").trim();
        if (!query) return [];
        var page = Math.max(1, parseInt((args && args.page) || 1, 10) || 1);
        var url = baseUrl + "/search?title=" + encodeURIComponent(query) + "&page=" + page;
        return await fetchCardList(url);
      } catch (e) {
        if (shouldPropagate(e)) throw e;
        return [];
      }
    },

    async getFilteredManga(args) {
      try {
        var page = Math.max(1, parseInt((args && args.page) || 1, 10) || 1);
        var genre = String((args && args.genre) || "").trim();
        var type = String((args && args.type) || "").trim();
        var typeKey = type.toLowerCase();
        var genreKey = genre.toLowerCase();
        if ((!type || ALL_VALUES[typeKey]) && genre && STATUS_TO_ID[genreKey] && ALL_VALUES[genreKey] !== true) {
          // Category chips send type names through genre.
          type = genre;
          typeKey = genreKey;
          genre = "";
        }
        var gid = "";
        if (genre && !ALL_VALUES[genreKey]) {
          gid = GENRE_IDS[genre];
          if (!gid) return [];
        }
        var status = "";
        if (type && !ALL_VALUES[typeKey]) {
          status = STATUS_TO_ID[typeKey] || "";
          if (!status) return [];
        }
        return await fetchCardList(listUrl(page, gid, status, "10"));
      } catch (e) {
        if (shouldPropagate(e)) throw e;
        return [];
      }
    },

    async getGenresAndTypes() {
      return { genres: GENRE_NAMES.slice(), types: TYPES.slice() };
    },

    async getMangaDetails(args) {
      var rawUrl = String((args && args.url) || "").trim();
      var mid = midFromUrl(rawUrl);
      if (!mid) throw new Error("mangabz: bad manga url: " + rawUrl);
      var refusedUrl = rawUrl || (baseUrl + "/" + mid + "bz/");
      var cached = safetyCache[mid];
      if (cached && !cached.safe && now() - cached.at < SAFETY_TTL) {
        throw new Error("blocked_content: " + refusedUrl);
      }
      var detail = await fetchDetail(mid);
      var safe = isSafeWork(detail);
      rememberSafety(mid, safe);
      if (!safe) throw new Error("blocked_content: " + refusedUrl);
      return publicDetail(detail);
    },

    async fetchMoreChapters() {
      return null;
    },

    async getChapterPages(args) {
      var data = await loadChapterImages(args && args.url);
      return data.imageUrls;
    },

    async getChapterContent(args) {
      var data = await loadChapterImages(args && args.url);
      return {
        kind: "image",
        imageUrls: data.imageUrls,
        chapterTitle: data.chapterTitle
      };
    },

    getImageHeaders() {
      var headers = {
        "Referer": lastChapterUrl || (baseUrl + "/"),
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"
      };
      if (userAgent) headers["User-Agent"] = userAgent;
      return headers;
    },

    sanitizeCoverUrl(args) {
      var url = String((args && args.url) || "").trim();
      if (!url || /^(data|blob|javascript):/i.test(url)) return "";
      return makeAbsolute(url);
    }
  };
}

if (typeof module !== "undefined") module.exports = { createSource: createSource };
