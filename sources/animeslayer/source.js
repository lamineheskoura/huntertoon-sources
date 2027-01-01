function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://anslayer.com/anime/public").replace(/\/+$/, "");
  var siteUrl = "https://anslayer.com";
  var configHeaders = (config && config.headers) || {};
  var userAgent =
    (config && config.user_agent) ||
    configHeaders["User-Agent"] ||
    "";
  var lastPageUrl = baseUrl + "/";
  var CLIENT_ID = "android-app2";
  var CLIENT_SECRET = "7befba6263cc14c90d2f1d6da2c5cf9b251bfbbd";
  var LIST_LIMIT = 30;

  var defaultHeaders = {
    "User-Agent": userAgent,
    "Accept": "application/json",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
    "Referer": siteUrl + "/",
    "Origin": siteUrl,
    "Client-Id": CLIENT_ID,
    "Client-Secret": CLIENT_SECRET
  };

  // Site taxonomy for display only (getGenresAndTypes). NOTE: the list
  // endpoint honors anime_type/anime_status/anime_season plus
  // anime_genre_ids as STRING (array form is ignored server-side).
  var GENRE_IDS = {
    "اثارة": "36", "اطفال": "14", "اكشن": "1", "العاب": "11", "ايتشي": "9",
    "ايسيكاي": "39", "بوليسي": "34", "تاريخي": "12", "جنون": "5", "جوسي": "38",
    "حريم": "30", "خارق للطبيعة": "32", "خيال": "10", "خيال علمي": "23",
    "دراما": "8", "رعب": "13", "رومانسي": "21", "رياضي": "27", "ساموراي": "20",
    "سحر": "15", "سيارات": "3", "سينين": "37", "شريحة من الحياة": "31",
    "شوجو": "24", "شونين": "25", "شياطين": "6", "عسكري": "33", "غموض": "7",
    "فضاء": "26", "فنون قتالية": "16",     "قوى خارقة": "28", "كوميديا": "4",
    "محاكاة ساخرة": "19", "مدرسي": "22", "مصاص دماء": "29", "مغامرات": "2",
    "موسيقى": "18", "ميكا": "17", "نفسي": "35"
  };
  var genreMap = null;

  var TYPE_OK = ["TV", "ONA", "OVA", "Movie", "Music", "Special"];
  var STATUS_OK = ["Currently Airing", "Finished Airing", "Not Yet Aired"];
  var SEASON_OK = ["Winter", "Spring", "Summer", "Fall"];
  var STATUS_AR = { "مستمر": "Currently Airing", "مكتمل": "Finished Airing", "قادم": "Not Yet Aired" };
  var SEASON_AR = { "شتاء": "Winter", "ربيع": "Spring", "صيف": "Summer", "خريف": "Fall" };
  var TYPE_AR = { "فيلم": "Movie" };

  async function loadGenreMap() {
    if (genreMap) return genreMap;
    try {
      var data = await apiGet("/animes/get-anime-dropdowns");
      var gd = (data && data.response && data.response.anime_genres && data.response.anime_genres.data) || [];
      if (gd.length) {
        var m = {};
        for (var i = 0; i < gd.length; i++) {
          var on = cleanTitle(gd[i].option || "");
          var ov = cleanTitle(String(gd[i].value != null ? gd[i].value : ""));
          if (on && ov) m[on] = ov;
        }
        if (Object.keys(m).length) genreMap = m;
      }
    } catch (e) {}
    if (!genreMap) genreMap = GENRE_IDS;
    return genreMap;
  }

  function siteGenres() {
    var out = [];
    var src = genreMap || GENRE_IDS;
    for (var k in src) out.push(k);
    return out;
  }

  // Per-file headers: the app NEVER reads server.headers (zero consumers)
  // and getVideoHeaders(url) is the only channel reaching the player.
  var mediaHeaders = {};

  function rememberMedia(fileUrl, referer) {
    if (!fileUrl || !referer) return;
    mediaHeaders[String(fileUrl)] = String(referer);
    var bare = String(fileUrl).split("#")[0];
    if (bare && bare !== fileUrl) mediaHeaders[bare] = String(referer);
  }

  function embedRefererFor(url) {
    var u = String(url || "").toLowerCase();
    if (u.indexOf("mediafire.com") !== -1) return "https://www.mediafire.com/";
    if (u.indexOf("mixdrop") !== -1) return "https://mixdrop.co/";
    if (u.indexOf("streamtape") !== -1) return "https://streamtape.com/";
    if (u.indexOf("ok.ru") !== -1) return "https://ok.ru/";
    if (u.indexOf("drive.google") !== -1) return "https://drive.google.com/";
    if (u.indexOf("vkvideo") !== -1 || u.indexOf("vk.com") !== -1) return "https://vkvideo.ru/";
    if (u.indexOf("voe.") !== -1) return "https://voe.sx/";
    if (u.indexOf("videa") !== -1) return "https://videa.hu/";
    if (u.indexOf("dood") !== -1) return "https://doodstream.com/";
    if (u.indexOf("mp4upload") !== -1) return "https://www.mp4upload.com/";
    if (u.indexOf("uqload") !== -1) return "https://uqload.vc/";
    if (u.indexOf("filemoon") !== -1) return "https://filemoon.sx/";
    if (u.indexOf("vinovo") !== -1) return "https://vinovo.to/";
    if (u.indexOf("firestream") !== -1) return "https://firestream.to/";
    if (u.indexOf("playmate") !== -1) return "https://playmate.to/";
    return "";
  }

  function videoHeadersFor(url) {
    var u = String(url || "");
    var ref = mediaHeaders[u] || mediaHeaders[u.split("#")[0]] || embedRefererFor(u) || siteUrl + "/";
    return {
      "User-Agent": userAgent,
      "Referer": ref,
      "Accept": "*/*",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
      "Sec-Fetch-Dest": "video",
      "Sec-Fetch-Mode": "no-cors",
      "Sec-Fetch-Site": "cross-site"
    };
  }

  function mergeHeaders(a, b) {
    var out = {};
    for (var k in a) out[k] = a[k];
    if (b) for (var x in b) out[x] = b[x];
    return out;
  }

  async function apiGet(path) {
    var url = baseUrl + path;
    lastPageUrl = url;
    var res = await api.http(url, { method: "GET", headers: mergeHeaders(defaultHeaders, {}) });
    if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : 0) + " for " + url);
    try {
      return JSON.parse(res.body || "{}");
    } catch (e) {
      throw new Error("Bad JSON for " + url);
    }
  }

  async function apiPost(path, inner) {
    var url = baseUrl + path;
    lastPageUrl = url;
    var headers = mergeHeaders(defaultHeaders, { "Content-Type": "application/json" });
    var res = await api.http(url, {
      method: "POST",
      headers: headers,
      body: JSON.stringify({ json: JSON.stringify(inner) })
    });
    if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : 0) + " for " + url);
    try {
      return JSON.parse(res.body || "{}");
    } catch (e) {
      throw new Error("Bad JSON for " + url);
    }
  }

  async function fetchText(url, referer) {
    lastPageUrl = url || lastPageUrl;
    var headers = {
      "User-Agent": userAgent,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
      "Referer": referer || siteUrl + "/"
    };
    var res = await api.http(url, { method: "GET", headers: headers });
    if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : 0) + " for " + url);
    return res.body || "";
  }

  function unescapeHtml(s) {
    return String(s || "")
      .replace(/&quot;/g, "\"")
      .replace(/&#39;/g, "'")
      .replace(/&#x27;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">");
  }

  function resolveUrl(base, rel) {
    var r = String(rel || "").trim();
    if (/^https?:\/\//i.test(r)) return r;
    if (r.indexOf("//") === 0) return "https:" + r;
    var b = String(base || "").split("?")[0].split("#")[0];
    var hm = b.match(/^(https?:\/\/[^\/]+)/);
    if (r.charAt(0) === "/") return hm ? (hm[1] + r) : r;
    var i = b.lastIndexOf("/");
    return b.substring(0, i + 1) + r;
  }

  function cleanTitle(s) {
    return String(s || "").replace(/\s+/g, " ").trim();
  }

  function makeAbsolute(url) {
    if (!url) return "";
    url = String(url).trim();
    if (url.indexOf("http://") === 0) return "https:" + url.substring(5);
    if (url.indexOf("https://") === 0) return url;
    if (url.indexOf("//") === 0) return "https:" + url;
    if (url.indexOf("/") === 0) return siteUrl + url;
    return siteUrl + "/" + url;
  }

  function withMp4Suffix(url) {
    var u = String(url || "");
    if (!u) return "";
    if (u.indexOf(".mp4") !== -1) return u;
    return u + "#.mp4";
  }

  function budDec(bud) {
    if (!bud || bud.n <= 0) return false;
    bud.n--;
    return true;
  }

  function qualityOf(name) {
    var n = String(name || "").toUpperCase();
    if (n.indexOf("1080") !== -1) return "FHD";
    if (n.indexOf("720") !== -1) return "HD";
    if (n.indexOf("480") !== -1) return "SD";
    return null;
  }

  // List params use the underscore contract (_limit/_offset/_order_by +
  // just_info=Yes), verified live 2026-09-28: plain limit/offset are
  // ignored (same 25 always) while _offset paginates for real
  // (page1∩page2=0, _limit:30 returns 30). Matches the Kotatsu
  // reference (AnimeSlayer.kt) and the app's 10s server budget.
  function listUrl(listType, page, extra) {
    var q = {
      list_type: listType,
      _limit: LIST_LIMIT,
      _offset: ((page || 1) - 1) * LIST_LIMIT,
      just_info: "Yes"
    };
    if (extra) {
      for (var k in extra) q[k] = extra[k];
    }
    return baseUrl + "/animes/get-published-animes?json=" + encodeURIComponent(JSON.stringify(q));
  }

  function toCard(item) {
    if (!item || !item.anime_id) return null;
    var title = cleanTitle(item.anime_name || "");
    if (!title) return null;
    return {
      title: title,
      coverUrl: makeAbsolute(item.anime_cover_image_url || ""),
      detailUrl: siteUrl + "/anime/" + item.anime_id,
      contentType: "anime"
    };
  }

  // Homepage = latest updates first (the app's main list), with REAL
  // pagination via _offset (verified live: distinct pages). Per-list
  // seen-guards stay as a fail-closed net (browse/search/filter are
  // independent; a shared map would corrupt one list with another).
  var seenBrowse = {};
  var seenSearch = {};
  var seenFilter = {};

  // HEAD-probe with Range fallback: file pages can masquerade as mp4 (URL
  // contains .mp4 but serves HTML). Accept 2xx with non-HTML/non-JSON
  // content-type; if HEAD returns 403/405/501 or fails, verify with a tiny
  // GET Range: bytes=0-0 before rejecting a working CDN.
  async function probeMedia(url, referer) {
    var hdrs = {
      "User-Agent": userAgent,
      "Accept": "*/*",
      "Referer": referer || siteUrl + "/"
    };
    function isGoodCt(res) {
      var ct = "";
      try {
        var hs = res.headers || {};
        for (var k in hs) {
          if (String(k).toLowerCase() === "content-type") ct = hs[k];
        }
      } catch (e) {}
      ct = String(ct).toLowerCase();
      if (ct.indexOf("text/html") !== -1) return false;
      if (ct.indexOf("application/json") !== -1) return false;
      return true;
    }
    try {
      var res = await api.http(url, { method: "HEAD", headers: hdrs });
      if (res && res.ok) return isGoodCt(res);
      if (res && (res.status === 404 || res.status === 410)) return false;
    } catch (e) {}
    try {
      var gHdrs = mergeHeaders(hdrs, { "Range": "bytes=0-0" });
      var gRes = await api.http(url, { method: "GET", headers: gHdrs });
      if (!gRes) return false;
      if (gRes.status === 200 || gRes.status === 206) return isGoodCt(gRes);
      if (gRes.status === 405 || gRes.status === 501) return true;
      return false;
    } catch (e) {
      return false;
    }
  }

  function guardCards(cards, seen) {
    var out = [];
    for (var i = 0; i < cards.length; i++) {
      if (!seen[cards[i].detailUrl]) {
        seen[cards[i].detailUrl] = true;
        out.push(cards[i]);
      }
    }
    return out;
  }

  async function browsePage(page) {
    page = page || 1;
    if (page <= 1) seenBrowse = {};
    return await parseList(
      listUrl("latest_updated_episode_new", page, { _order_by: "latest_first" }),
      page, seenBrowse);
  }

  async function parseList(url, page, seen) {
    var data = await apiGet(url.substring(baseUrl.length));
    var items = (data && data.response && data.response.data) || [];
    return guardCards(items.map(toCard).filter(Boolean), seen || {});
  }

  function animeIdFromUrl(url) {
    var m = String(url || "").match(/\/anime\/(\d+)/);
    return m ? m[1] : "";
  }

  function parseEpisodeRef(url) {
    var m = String(url || "").match(/\/anime\/(\d+)\/episode\/(\d+)/);
    if (!m) return null;
    var em = String(url || "").match(/[?&]eid=([0-9]+)/);
    return { aid: m[1], num: m[2], eid: em ? em[1] : "" };
  }

  function genresOf(d) {
    var g = d ? d.anime_genres : "";
    var out = [];
    if (!g) return out;
    var arr = (g instanceof Array) ? g : String(g).split(",");
    for (var i = 0; i < arr.length; i++) {
      var t = cleanTitle(arr[i]);
      if (t && out.indexOf(t) === -1) out.push(t);
    }
    return out;
  }

  async function fetchEpisodes(aid) {
    // limit:1 + episode_ids:[0] still returns the FULL list live (verified).
    var data = await apiPost("/episodes/get-episodes-new", {
      anime_id: parseInt(aid, 10) || aid,
      episode_ids: [0],
      limit: 1
    });
    var items = (data && data.response && data.response.data) || [];
    return items;
  }

  function episodeToChapter(aid, ep) {
    var num = String(ep.episode_number != null ? ep.episode_number : "0");
    var eid = ep.episode_id != null ? String(ep.episode_id) : "";
    return {
      number: num,
      title: "الحلقة " + num,
      url: siteUrl + "/anime/" + aid + "/episode/" + num + (eid ? "?eid=" + eid : ""),
      views: 0,
      isLocked: false,
      date: "",
      isFiller: false,
      thumbnailUrl: null,
      durationSeconds: null,
      servers: []
    };
  }

  // ---- direct resolvers (native playback only, fail-closed) ----

  function extractMediafireCandidate(html, pageUrl) {
    var body = String(html || "");
    var m = body.match(/kDownloadUrl\s*=\s*"([^"]+)"/);
    var cand = m ? unescapeHtml(m[1]).trim() : "";
    if (!cand) {
      var aria = body.match(/aria-label="Download file"[\s\S]{0,600}?href="([^"]+)"/i);
      if (aria) cand = unescapeHtml(aria[1]).trim();
    }
    if (!cand) {
      var btn = body.match(/id="downloadButton"[\s\S]{0,400}?href="([^"]+)"/i);
      if (btn) cand = unescapeHtml(btn[1]).trim();
    }
    if (!cand) {
      var rawDl = body.match(/https?:\/\/download\d*\.mediafire\.com[^"'\s<>]+/i);
      if (rawDl) cand = unescapeHtml(rawDl[0]).trim();
    }
    if (!cand) {
      var am = body.match(/<a\b[^>]+href="([^"]+)"[^>]*>(?:[^<]*download[^<]*)?</i);
      if (am) {
        var ah = unescapeHtml(am[1]).trim();
        if (ah.indexOf(".mp4") !== -1 && ah.indexOf("http") === 0 &&
          ah.indexOf("/file/") === -1 && ah.indexOf("/file_premium/") === -1 &&
          ah !== pageUrl) {
          cand = ah;
        }
      }
    }
    if (cand.indexOf("//") === 0) cand = "https:" + cand;
    return cand;
  }

  function isDeadMediafireResponse(res, body) {
    var st = res ? res.status : 0;
    if (st === 404 || st === 410) return true;
    var finalUrl = String((res && res.url) || "").toLowerCase();
    if (finalUrl.indexOf("error.php") !== -1 || finalUrl.indexOf("errno=320") !== -1) {
      return true;
    }
    var low = String(body || "").toLowerCase();
    if (low.indexOf("invalid or deleted file") !== -1 ||
      low.indexOf("errno=320") !== -1 ||
      low.indexOf("file you requested has been blocked") !== -1 ||
      low.indexOf("this file is no longer available") !== -1) {
      return true;
    }
    return false;
  }

  // mediafire: multi-line button/kDownloadUrl/download host + jump page +
  // get_info API (/file/ and /file_premium/). Returns { url } or { dead: true }.
  async function resolveMediafire(pageUrl, bud) {
    try {
      if (!budDec(bud)) return { url: "", dead: false };
      var res = await api.http(pageUrl, {
        method: "GET",
        headers: {
          "User-Agent": userAgent,
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
          "Referer": "https://www.mediafire.com/"
        }
      });
      var html = (res && res.body) || "";
      if (isDeadMediafireResponse(res, html)) return { url: "", dead: true };
      var direct = extractMediafireCandidate(html, pageUrl);
      if (direct && direct.indexOf("http") === 0 && direct.indexOf("https://download") !== 0 &&
        direct.indexOf("http://download") !== 0 && direct.indexOf("/download") !== -1 &&
        budDec(bud)) {
        try {
          var jumpHtml = await fetchText(direct, pageUrl);
          var jm = jumpHtml.match(/window\.location\.href\s*=\s*['"]([^'"]+)['"]/i);
          if (jm) direct = unescapeHtml(jm[1]).trim();
          else {
            var jalt = extractMediafireCandidate(jumpHtml, direct);
            if (jalt) direct = jalt;
          }
        } catch (e) {}
      }
      if (!direct) {
        var km = String(pageUrl).match(/\/file(?:_premium)?\/([A-Za-z0-9]+)/i);
        if (km && budDec(bud)) {
          try {
            var apiBody = await fetchText("https://www.mediafire.com/api/file/get_info.php?quick_key=" +
              encodeURIComponent(km[1]) + "&response_format=json", pageUrl);
            var jo = null;
            try {
              jo = JSON.parse(apiBody);
            } catch (e) {}
            var nd = jo && jo.response && jo.response.file_info && jo.response.file_info.links &&
              jo.response.file_info.links.normal_download;
            if (nd) {
              var prem = await fetchText(nd, pageUrl);
              direct = extractMediafireCandidate(prem, nd);
            }
          } catch (e) {}
        }
      }
      if (!direct || direct.indexOf("http") !== 0) return { url: "", dead: false };
      if (direct.indexOf("//") === 0) direct = "https:" + direct;
      if (!budDec(bud)) return { url: direct, dead: false };
      return (await probeMedia(direct, pageUrl))
        ? { url: direct, dead: false }
        : { url: "", dead: false };
    } catch (e) {
      return { url: "", dead: false };
    }
  }

  // Dean Edwards packer unpack (mixdrop Wise). Pure regex + base36.
  function unpackPacker(src) {
    try {
      var m = String(src || "").match(/eval\(function\(p,a,c,k,e,d\)[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/);
      if (!m) return "";
      var p = m[1], a = parseInt(m[2], 10) || 36, c = parseInt(m[3], 10) || 0;
      var k = m[4].split("|");
      function enc(n) {
        var s = "";
        do {
          var d = n % a;
          s = (d > 35 ? String.fromCharCode(d + 29) : d.toString(36)) + s;
          n = Math.floor(n / a);
        } while (n > 0);
        return s || "0";
      }
      while (c--) {
        if (k[c]) {
          var re = new RegExp("\\b" + enc(c) + "\\b", "g");
          p = p.replace(re, k[c]);
        }
      }
      return p;
    } catch (e) {
      return "";
    }
  }

  // mixdrop: /e/ page -> Wise unpack -> mp4.
  async function resolveMixdrop(embedUrl, bud) {
    try {
      if (!budDec(bud)) return "";
      var html = await fetchText(embedUrl, embedUrl);
      var up = unpackPacker(html);
      if (!up) return "";
      var m = up.match(/(https?:\/\/[^\s"'<>]+\.mp4[^\s"'<>]*)/);
      if (m) return m[1];
      var g = html.match(/(https?:\/\/[^\s"'<>]+\.mp4[^\s"'<>]*)/);
      return g ? g[1] : "";
    } catch (e) {
      return "";
    }
  }

  // streamtape: node text must contain /get_video? (else invalid token),
  // else evaluate ONLY string-concat/substring ops (never page JS).
  function applyJsTransforms(value, calls) {
    var res = String(value || "");
    var re = /\.(substring|substr|slice)\(\s*(-?\d+)(?:\s*,\s*(-?\d+))?\s*\)/gi, m;
    while ((m = re.exec(calls)) !== null) {
      var op = m[1].toLowerCase();
      var a = parseInt(m[2], 10) || 0;
      var b = (m[3] === undefined || m[3] === "") ? null : (parseInt(m[3], 10) || 0);
      if (op === "substring") {
        var s1 = Math.max(0, Math.min(a, res.length));
        var e1 = b === null ? res.length : Math.max(0, Math.min(b, res.length));
        res = res.substring(Math.min(s1, e1), Math.max(s1, e1));
      } else if (op === "substr") {
        var st = a < 0 ? Math.max(0, res.length + a) : Math.min(a, res.length);
        var en = b === null ? res.length : Math.min(st + Math.max(0, b), res.length);
        res = res.substring(st, en);
      } else if (op === "slice") {
        var s2 = a < 0 ? Math.max(0, res.length + a) : Math.min(a, res.length);
        var r2 = b === null ? res.length : (b < 0 ? Math.max(0, res.length + b) : Math.min(b, res.length));
        res = (r2 < s2) ? "" : res.substring(s2, r2);
      }
    }
    return res;
  }

  function evalConcat(expr) {
    var out = "";
    var re = /(["'])((?:\\.|(?!\1).)*)\1((?:\s*\)*\s*\.\s*(?:substring|substr|slice)\s*\([^)]*\))*)/g, m;
    while ((m = re.exec(expr)) !== null) {
      var part = m[2].replace(/\\\//g, "/").replace(/\\u0026/gi, "&")
        .replace(/\\"/g, "\"").replace(/\\'/g, "'");
      out += applyJsTransforms(part, m[3] || "");
    }
    return out;
  }

  function ensureStreamtapeUrl(url) {
    var u = String(url || "");
    if (!u) return "";
    if (/[?&]stream=/i.test(u)) return u;
    return u + (u.indexOf("?") !== -1 ? "&" : "?") + "stream=1";
  }

  // NOTE: node text like "/streamtape.com/get_video?.." is a
  // protocol-relative URL missing one slash -> repair to https://, it is
  // NOT a site-relative path (verified live: naive resolve doubles host).
  function fixSingleSlash(u) {
    var m = String(u || "").match(/^\/([^\/][^\/]*\.[^\/]+\/.*)$/);
    if (m) return "https:/" + u;
    return u;
  }

  function streamtapeMirrors(embedUrl) {
    var out = [embedUrl];
    var u = String(embedUrl || "");
    // Player variant /v/ is the proven pattern; try it alongside /e/.
    if (u.indexOf("/e/") !== -1) out.push(u.replace("/e/", "/v/"));
    if (u.indexOf("streamtape.to/") !== -1) {
      out.push(u.replace("streamtape.to/", "streamtape.com/"));
    } else if (u.indexOf("streamtape.com/") !== -1) {
      out.push(u.replace("streamtape.com/", "streamtape.to/"));
    }
    return out;
  }

  async function resolveStreamtape(embedUrl, bud) {
    try {
      var pages = streamtapeMirrors(embedUrl);
      for (var pi = 0; pi < pages.length; pi++) {
        if (!budDec(bud)) return "";
        var html = "";
        try {
          html = await fetchText(pages[pi], pages[pi]);
        } catch (e) {
          continue;
        }
        var got = extractStreamtapeDirect(html, pages[pi]);
        if (got) return got;
      }
      return "";
    } catch (e) {
      return "";
    }
  }

  function extractStreamtapeDirect(html, base) {
    try {
      var dec = String(html).replace(/\\\//g, "/");
      var validGetVideo = /(?:^|\/)get_video\?/i;
      // 1. JS innerHTML assembly FIRST: static HTML nodes carry a decoy token
      // (returns HTTP 500 JSON), and ideoooolink often produces /dget_video (404).
      var re = /document\.getElementById\(\s*(["'])(captchalink|ideoooolink|norobotlink|robotlink)\1\s*\)\.innerHTML\s*=\s*([^;]+);/gi, m;
      var cands = [];
      while ((m = re.exec(dec)) !== null) cands.push({ id: m[2].toLowerCase(), expr: m[3] });
      cands.sort(function (a, b) {
        var w = function (x) {
          if (x.id === "captchalink") return 0;
          if (x.id === "norobotlink") return 1;
          if (x.id === "robotlink") return 2;
          return 3;
        };
        return w(a) - w(b);
      });
      for (var ci = 0; ci < cands.length; ci++) {
        var val = fixSingleSlash(evalConcat(cands[ci].expr));
        if (val && validGetVideo.test(val)) {
          return ensureStreamtapeUrl(resolveUrl(base, val));
        }
      }
      // 2. Fallback to static node ONLY when no JS assignment exists.
      var nm = dec.match(/id=["'](?:captchalink|norobotlink|robotlink)["'][^>]*>([^<]*\/get_video\?[^<]*)</i);
      if (nm) {
        var nv = fixSingleSlash(cleanTitle(nm[1]));
        if (validGetVideo.test(nv)) return ensureStreamtapeUrl(resolveUrl(base, nv));
      }
      // 3. robotlink fragment + generic fallbacks.
      var r = dec.match(/(?:robotlink|norobotlink)[^=]{0,100}=\s*["']([^"']+)["']/i);
      if (r && validGetVideo.test(r[1])) {
        return ensureStreamtapeUrl(resolveUrl(base, fixSingleSlash(r[1])));
      }
      var g = dec.match(/(https?:\/\/[^\s"'<>]*streamtape[^\s"'<>]*\/get_video\?[^\s"'<>]+)/i);
      if (g) return ensureStreamtapeUrl(g[1]);
      return "";
    } catch (e) {
      return "";
    }
  }

  // ok.ru: [data-options] JSON -> flashvars.metadata/videos[]/hlsManifest.
  // Structure mirrors the proven reference implementation.
  function okRuEmbedUrl(value) {
    var m = String(value || "").match(/\/(?:video|videoembed)\/(\d+)/i);
    return m ? ("https://ok.ru/videoembed/" + m[1]) : "";
  }

  function okRuQuality(name) {
    var n = String(name || "").toLowerCase();
    if (n === "mobile") return "144p";
    if (n === "lowest") return "240p";
    if (n === "low") return "360p";
    if (n === "sd") return "480p";
    if (n === "hd") return "720p";
    if (n === "full") return "1080p";
    if (n === "quad") return "1440p";
    if (n === "ultra") return "2160p";
    return "";
  }

  async function resolveOk(embedUrl, bud) {
    try {
      var page = okRuEmbedUrl(embedUrl) || embedUrl;
      if (!budDec(bud)) return null;
      var html = await fetchText(page, siteUrl + "/");
      var re = /<[^>]+data-options\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/g, m;
      var found = {};
      var order = [];
      while ((m = re.exec(html)) !== null) {
        var raw = unescapeHtml(m[1] || m[2] || "");
        var obj = null;
        try {
          obj = JSON.parse(raw);
        } catch (e) {}
        if (!obj) continue;
        var meta = null;
        try {
          var fv = obj.flashvars;
          var mstr = (fv && fv.metadata) || obj.metadata;
          if (typeof mstr === "string") {
            try {
              meta = JSON.parse(mstr);
            } catch (e2) {}
          } else if (mstr) {
            meta = mstr;
          }
        } catch (e) {}
        if (!meta) continue;
        var singles = ["hlsManifestUrl", "hlsMasterPlaylistUrl", "manifestUrl"];
        for (var s = 0; s < singles.length; s++) {
          var su = cleanTitle(meta[singles[s]] || "");
          if (su && !found[su]) {
            found[su] = true;
            order.push({ url: su, q: "" });
          }
        }
        var mov = meta.movie;
        var vids = meta.videos || (mov && mov.videos) || [];
        for (var v = 0; v < (vids instanceof Array ? vids.length : 0); v++) {
          var vu = cleanTitle(vids[v].url || "");
          if (!vu) continue;
          var vl = vu.toLowerCase();
          if (vl.indexOf("http://") !== 0 && vl.indexOf("https://") !== 0 && vu.indexOf("//") !== 0) continue;
          if (vl.indexOf("youtube.com/") !== -1 || vl.indexOf("youtu.be/") !== -1) continue;
          if (vu.indexOf("//") === 0) vu = "https:" + vu;
          if (!found[vu]) {
            found[vu] = true;
            order.push({ url: vu, q: okRuQuality(vids[v].name || "") });
          }
        }
        if (mov) {
          var mu = [mov.hlsManifestUrl, mov.hlsMasterPlaylistUrl, mov.manifestUrl];
          for (var mi = 0; mi < mu.length; mi++) {
            var muu = cleanTitle(mu[mi] || "");
            if (muu && !found[muu]) {
              found[muu] = true;
              order.push({ url: muu, q: "" });
            }
          }
        }
      }
      if (!order.length) {
        // m.ok.ru fallback: data-video JSON -> videoSrc -> redirect mp4.
        var idm = String(page).match(/\/(\d+)(?:[?#]|$)/);
        if (idm && budDec(bud)) {
          try {
            var mob = await fetchText("https://m.ok.ru/video/" + idm[1], page);
            var dm = mob.match(/data-video\s*=\s*"([^"]+)"/) || mob.match(/data-video\s*=\s*'([^']+)'/);
            if (dm) {
              var dobj = null;
              try {
                dobj = JSON.parse(unescapeHtml(dm[1]));
              } catch (e) {}
              var vsrc = dobj && (dobj.videoSrc || dobj.video_src);
              if (vsrc) {
                var vhead = null;
                try {
                  vhead = await api.http(vsrc, {
                    method: "HEAD",
                    headers: { "User-Agent": userAgent, "Referer": page, "Accept": "*/*" }
                  });
                } catch (e) {}
                var vfin = (vhead && vhead.headers) || {};
                var vloc = "";
                for (var vk in vfin) {
                  if (String(vk).toLowerCase() === "location") vloc = vfin[vk];
                }
                if (vloc) order.push({ url: vloc, q: "" });
                else if (vsrc.toLowerCase().indexOf(".mp4") !== -1) {
                  order.push({ url: vsrc, q: "" });
                }
              }
            }
          } catch (e) {}
        }
      }
      if (!order.length) return null;
      var quals = [];
      for (var q = 0; q < order.length; q++) {
        var h = 0;
        var qm = String(order[q].q || "").match(/(\d+)/);
        if (qm) h = parseInt(qm[1], 10) || 0;
        quals.push({ label: order[q].q || ("Q" + (q + 1)), url: order[q].url, height: h });
      }
      quals.sort(function (a, b) { return b.height - a.height; });
      var hasM3u8 = false;
      for (var qi = 0; qi < quals.length; qi++) {
        if (quals[qi].url.toLowerCase().indexOf(".m3u8") !== -1) hasM3u8 = true;
      }
      var out = [];
      for (qi = 0; qi < quals.length; qi++) {
        out.push({ label: quals[qi].label, url: quals[qi].url, height: quals[qi].height, isDefault: qi === 0,
          headers: { "Referer": page, "User-Agent": userAgent } });
        rememberMedia(quals[qi].url, page);
      }
      return { type: hasM3u8 ? "m3u8" : "mp4", qualities: out };
    } catch (e) {
      return null;
    }
  }

  // drive: passthrough only when the share link is alive (many are
  // deleted: "Page Not Found"). 1 cheap GET, fail-closed.
  async function driveAlive(url, bud) {
    try {
      if (!budDec(bud)) return false;
      var html = await fetchText(url, "https://drive.google.com/");
      if (!html || html.length < 2000) return false;
      if (html.indexOf("Page Not Found") !== -1) return false;
      if (html.indexOf("no longer available") !== -1) return false;
      if (html.indexOf("cannot be found") !== -1) return false;
      // Positive marker required: live file pages embed viewer/download refs.
      if (html.indexOf("/file/d/") === -1 && html.indexOf("downloadUrl") === -1 &&
        html.indexOf("viewerng") === -1) return false;
      return true;
    } catch (e) {
      return false;
    }
  }

  // mystream (embed.mystream.to): verified dead 2026-09-28 (DNS/fetch
  // failed; page sweep impossible) and absent from resolveServer
  // allow-list, so emitting it as honest embed only builds a dead
  // button. Drop at emission like the other static-dead hosts.
  var DROP_HOSTS = ["vidlox", "fembed", "uptostream", "jawcloud", "streamvid",
    "streamhub", "highstream", "tune.pk", "krakenfiles", "pixeldrain",
    "mystream", "roberteachfinal"];

  function dropHost(url) {
    var u = String(url || "").toLowerCase();
    for (var i = 0; i < DROP_HOSTS.length; i++) {
      if (u.indexOf(DROP_HOSTS[i]) !== -1) return true;
    }
    return false;
  }

  function isDrive(url) {
    return String(url || "").toLowerCase().indexOf("drive.google") !== -1;
  }

  function isFilemoon(url) {
    return String(url || "").toLowerCase().indexOf("filemoon") !== -1;
  }

  // muilt: the official /la/public/api/f2 mirror answers in ~130-220ms with
  // the full host set. The episode's own entry URL may point at the slow
  // a-reslayer.com mirror (~10s timeouts per attempt) or a dead /f path, so
  // it is not tried here.
  async function fetchMuiltLinks(n, bud) {
    var seen = {};
    var out = [];
    if (!n) return out;
    try {
      if (bud && !budDec(bud)) return out;
      var res = await api.http(siteUrl + "/la/public/api/f2?n=" + encodeURIComponent(n), {
        method: "GET",
        headers: {
          "User-Agent": userAgent,
          "Accept": "application/json",
          "Referer": siteUrl + "/"
        }
      });
      if (!res || !res.ok) return out;
      var arr = null;
      try {
        arr = JSON.parse(res.body || "[]");
      } catch (e) {}
      if (!(arr instanceof Array)) return out;
      for (var j = 0; j < arr.length; j++) {
        // Normalize: some entries escape slashes (mediafire\/?h8...) which
        // 404s verbatim; real file otherwise.
        var u = makeAbsolute(String(arr[j] || "").replace(/\\/g, "/"));
        if (u && !seen[u]) {
          seen[u] = true;
          out.push(u);
        }
      }
    } catch (e) {}
    return out;
  }

  function serverNameFor(url) {
    var u = String(url || "").toLowerCase();
    if (u.indexOf("mediafire") !== -1) return "mediafire";
    if (u.indexOf("mixdrop") !== -1) return "mixdrop";
    if (u.indexOf("streamtape") !== -1) return "streamtape";
    if (u.indexOf("ok.ru") !== -1) return "ok";
    if (u.indexOf("drive.google") !== -1) return "drive";
    if (u.indexOf("voe") !== -1) return "voe";
    if (u.indexOf("videa") !== -1) return "videa";
    if (u.indexOf("dood") !== -1) return "dood";
    if (u.indexOf("mp4upload") !== -1) return "mp4upload";
    if (u.indexOf("uqload") !== -1) return "uqload";
    if (u.indexOf("vkvideo") !== -1 || u.indexOf("vk.com") !== -1) return "vk";
    if (u.indexOf("vinovo") !== -1) return "vinovo";
    if (u.indexOf("playmate") !== -1) return "playmate";
    if (u.indexOf("firestream") !== -1) return "firestream";
    if (u.indexOf("qiwi") !== -1) return "qiwi";
    return "سيرفر";
  }

  // Episode servers: the API lists a muilt entry carrying the n token; the
  // official f2 mirror expands it to the live host set. No host page is
  // fetched here: resolveServer (per tap, after the sheet closes) owns direct
  // extraction so the app's 10s server-sheet budget never races slow landers.
  async function decodeEpisodeServers(aid, num, eid) {
    var out = [];
    try {
      var eps = await fetchEpisodes(aid);
      var ep = null;
      if (eid) {
        for (var e = 0; e < eps.length; e++) {
          if (String(eps[e].episode_id) === String(eid)) {
            ep = eps[e];
            break;
          }
        }
      }
      if (!ep) {
        for (var i = 0; i < eps.length; i++) {
          if (String(eps[i].episode_number) === String(num)) {
            ep = eps[i];
            break;
          }
        }
      }
      if (!ep) return [];
      var muiltN = "";
      var urls = ep.episode_urls || [];
      var fallback = [];
      for (var u = 0; u < urls.length; u++) {
        var raw = urls[u] && urls[u].episode_url ? String(urls[u].episode_url) : "";
        var nm = (urls[u] && urls[u].episode_server_name) || "";
        if (nm === "muilt") {
          var mm = raw.match(/[?&]n=([^&]+)/);
          if (mm && !muiltN) muiltN = decodeURIComponent(mm[1]);
        } else if (raw.indexOf("http") === 0 &&
          raw.indexOf("/la/public/api/") === -1 &&
          raw.indexOf("/anime/public/v") === -1) {
          fallback.push(raw);
        }
      }
      var links = [];
      if (muiltN) {
        var bud = { n: 2 };
        links = await fetchMuiltLinks(muiltN, bud);
      }
      if (!links.length) links = fallback;
      if (!links.length) return [];
      var seen = {};
      var idx = 0;
      for (var l = 0; l < links.length; l++) {
        var link = links[l];
        if (!link || dropHost(link) || seen[link]) continue;
        seen[link] = true;
        var label = serverNameFor(link);
        out.push({
          id: label + "-" + idx,
          name: label,
          embedUrl: link,
          url: link,
          type: "embed",
          quality: qualityOf(label),
          headers: { "Referer": link, "User-Agent": userAgent }
        });
        idx++;
      }
    } catch (e) {}
    return out;
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      try {
        var page = (args && args.page) || 1;
        return await browsePage(page);
      } catch (e) {
        return [];
      }
    },

    async search(args) {
      try {
        var query = (args && args.query) || "";
        if (!query.trim()) return [];
        var page = (args && args.page) || 1;
        if (page <= 1) seenSearch = {};
        return await parseList(listUrl("filter", page, { anime_name: query }), page, seenSearch);
      } catch (e) {
        return [];
      }
    },

    async getMangaDetails(args) {
      var url = makeAbsolute((args && args.url) || "");
      var aid = animeIdFromUrl(url);
      if (!aid) throw new Error("Bad anime URL: " + url);
      var data = await apiGet("/anime/get-anime-details?anime_id=" + encodeURIComponent(aid) +
        "&fetch_episodes=Yes&more_info=Yes");
      var d = (data && data.response) || {};
      if (!d.anime_id) throw new Error("Anime not found: " + aid);
      var eps = await fetchEpisodes(aid);
      var chapters = [];
      var seen = {};
      for (var i = 0; i < eps.length; i++) {
        var ch = episodeToChapter(aid, eps[i]);
        if (!seen[ch.url]) {
          seen[ch.url] = true;
          chapters.push(ch);
        }
      }
      chapters.sort(function (a, b) {
        return (parseFloat(b.number) || 0) - (parseFloat(a.number) || 0);
      });
      var cover = d.anime_cover_image_full_url || d.anime_cover_image_url || "";
      var mi = (d && d.more_info_result) || {};
      var durNum = parseInt(mi.duration, 10);
      return {
        title: cleanTitle(d.anime_name || "") || "غير معروف",
        coverUrl: makeAbsolute(cover),
        description: cleanTitle(d.anime_description || ""),
        genres: genresOf(d),
        status: cleanTitle(d.anime_status || ""),
        chapters: chapters,
        originalUrl: url,
        hasMoreChapters: false,
        lastFetchedPage: 1,
        contentType: "anime",
        animeType: cleanTitle(d.anime_type || "") || null,
        season: cleanTitle(d.anime_season || "") || null,
        year: cleanTitle(d.anime_release_year ? String(d.anime_release_year) : "") || null,
        episodeDurationMin: isNaN(durNum) ? null : durNum,
        sourceMaterial: cleanTitle(mi.source || "") || null,
        trailerUrl: makeAbsolute(mi.trailer_url || "") || null,
        malUrl: null
      };
    },

    async getChapterPages() {
      return [];
    },

    async getChapterContent(args) {
      try {
        var url = makeAbsolute((args && args.url) || "");
        var ref = parseEpisodeRef(url);
        if (ref) {
          var servers = await this.getEpisodeServers({ url: url });
          return { kind: "video", servers: servers };
        }
        return { kind: "image", imageUrls: [] };
      } catch (e) {
        return { kind: "video", servers: [] };
      }
    },

    async getEpisodeServers(args) {
      try {
        var url = makeAbsolute((args && args.url) || "");
        var ref = parseEpisodeRef(url);
        if (!ref) return [];
        return await decodeEpisodeServers(ref.aid, ref.num, ref.eid);
      } catch (e) {
        return [];
      }
    },

    async resolveServer(args) {
      try {
        var serverUrl = makeAbsolute((args && (args.serverUrl || args.url)) || "");
        if (!serverUrl) return null;
        if (dropHost(serverUrl)) return null;
        var headers = {
          "User-Agent": userAgent,
          "Referer": serverUrl,
          "Accept": "*/*",
          "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
        };
        var incomingDirect = (args && (args.directUrl || args.direct_url)) || "";
        var lower = serverUrl.toLowerCase();
        // File pages can carry .mp4 in their slug (mediafire ..._h.mp4/file);
        // only a URL whose path actually ends in the media extension is direct.
        var isDirectMedia = /\.(?:mp4|m3u8)(?:$|[?#])/i.test(serverUrl);
        if (incomingDirect && incomingDirect.indexOf("http") === 0) {
          rememberMedia(incomingDirect, serverUrl);
          return { url: incomingDirect, directUrl: incomingDirect, type: "mp4", headers: headers };
        }
        if (isDirectMedia) {
          rememberMedia(serverUrl, serverUrl);
          return {
            url: serverUrl,
            directUrl: serverUrl,
            type: lower.indexOf(".m3u8") !== -1 ? "m3u8" : "mp4",
            headers: headers
          };
        }
        var direct = "";
        var bud = { n: 8 };
        var label = serverNameFor(serverUrl);
        try {
          if (isDrive(serverUrl)) {
            // Drive is resolved natively by the app extractor: passthrough
            // only when the share is alive (many are deleted).
            if (!(await driveAlive(serverUrl, bud))) return null;
          } else if (label === "mediafire") {
            var mfRes = await resolveMediafire(serverUrl, bud);
            if (mfRes && mfRes.dead) return null;
            direct = (mfRes && mfRes.url) || "";
          } else if (label === "mixdrop") {
            direct = await resolveMixdrop(serverUrl, bud);
          } else if (label === "streamtape") {
            direct = await resolveStreamtape(serverUrl, bud);
          } else if (label === "ok" || lower.indexOf("ok.ru") !== -1 || lower.indexOf("odnoklassniki.ru") !== -1) {
            var okRes = await resolveOk(serverUrl, bud);
            if (okRes && okRes.qualities && okRes.qualities.length) {
              var bestOk = okRes.qualities[0];
              if (bestOk && bestOk.url) {
                return {
                  url: bestOk.url,
                  directUrl: bestOk.url,
                  type: okRes.type || (String(bestOk.url).toLowerCase().indexOf(".m3u8") !== -1 ? "m3u8" : "mp4"),
                  quality: bestOk.label || undefined,
                  qualities: okRes.qualities,
                  headers: bestOk.headers || headers
                };
              }
            }
          }
        } catch (e) {}
        if (direct) {
          rememberMedia(direct, serverUrl);
          return {
            url: direct,
            directUrl: direct,
            type: direct.toLowerCase().indexOf(".m3u8") !== -1 ? "m3u8" : "mp4",
            headers: headers
          };
        }
        // Honest embed passthrough: ok.ru, vk, drive, vinovo, firestream,
        // voe, mp4upload, ... are handled by the app's native extractors or
        // its WebView embed track.
        return { url: serverUrl, type: "embed", headers: headers };
      } catch (e) {
        return null;
      }
    },

    async getFilteredManga(args) {
      try {
        // Real filters (verified live): exact-case type, status, season,
        // plus anime_genre_ids as STRING (array form is ignored server-side).
        // Year has no app-contract slot (getFilteredManga passes only
        // genre/type/page) so it stays unwired by design.
        // Filters paginate for real via
        // _offset (verified live 2026-09-28); the seen-guard dedups any
        // server-side repeats so the scroll stops honestly.
        var page = (args && args.page) || 1;
        if (page <= 1) seenFilter = {};
        var q = { list_type: "filter", _limit: LIST_LIMIT, _offset: (page - 1) * LIST_LIMIT, just_info: "Yes" };
        var type = cleanTitle((args && args.type) || "");
        var status = cleanTitle((args && args.status) || "");
        var season = cleanTitle((args && args.season) || "");
        var genre = cleanTitle((args && args.genre) || "");
        if (type) {
          var tv = "";
          for (var ti = 0; ti < TYPE_OK.length; ti++) {
            if (type === TYPE_OK[ti]) {
              tv = type;
              break;
            }
          }
          if (!tv && TYPE_AR[type]) tv = TYPE_AR[type];
          if (tv) q.anime_type = tv;
        }
        if (status) {
          var sv = STATUS_AR[status] || "";
          if (!sv) {
            for (var si = 0; si < STATUS_OK.length; si++) {
              if (status === STATUS_OK[si]) {
                sv = status;
                break;
              }
            }
          }
          if (sv) q.anime_status = sv;
        }
        if (season) {
          var sn = SEASON_AR[season] || "";
          if (!sn) {
            for (var ni = 0; ni < SEASON_OK.length; ni++) {
              if (season === SEASON_OK[ni]) {
                sn = season;
                break;
              }
            }
          }
          if (sn) q.anime_season = sn;
        }
        if (genre) {
          var gm = await loadGenreMap();
          var gid = cleanTitle(String(gm[genre] || ""));
          if (gid) q.anime_genre_ids = gid;
        }
        var hasFilter = q.anime_type || q.anime_status || q.anime_season || q.anime_genre_ids;
        if (!hasFilter) return await browsePage(page);
        return await parseList(listUrl("filter", page, q), page, seenFilter);
      } catch (e) {
        return [];
      }
    },

    async getGenresAndTypes() {
      try {
        await loadGenreMap();
        var t = ["TV", "Movie", "ONA", "OVA", "Special", "Music"];
        return { genres: siteGenres(), types: t };
      } catch (e) {
        return { genres: siteGenres(), types: ["TV", "Movie", "ONA", "OVA", "Special", "Music"] };
      }
    },

    async fetchMoreChapters() {
      // Episode lists ship complete inside get-episodes-new.
      return null;
    },

    getImageHeaders() {
      return {
        "User-Agent": userAgent,
        "Referer": lastPageUrl || siteUrl + "/",
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
        "Sec-Fetch-Dest": "image",
        "Sec-Fetch-Mode": "no-cors",
        "Sec-Fetch-Site": "cross-site"
      };
    },

    getVideoHeaders(args) {
      return videoHeadersFor(args && args.url);
    },

    sanitizeCoverUrl(args) {
      return makeAbsolute((args && args.url) || "");
    }
  };
}

if (typeof module !== "undefined") module.exports = { createSource: createSource };
