function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://w1.anime4up.rest").replace(/\/+$/, "");
  var configHeaders = (config && config.headers) || {};
  var userAgent =
    (config && config.user_agent) ||
    configHeaders["User-Agent"] ||
    "";
  var lastPageUrl = baseUrl + "/";

  var defaultHeaders = {
    "User-Agent": userAgent,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
    "Referer": baseUrl + "/",
    "Origin": baseUrl,
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "same-origin",
    "Upgrade-Insecure-Requests": "1"
  };

  var defaultGenres = [
    "أكشن", "مغامرات", "كوميدي", "دراما", "خيال", "خيال علمي",
    "رومانسي", "رعب", "غموض", "نفسي", "رياضي", "مدرسي",
    "شونين", "شوجو", "سينين", "ايسيكاي", "قوة خارقة", "شريحة من الحياة",
    "تاريخي", "عسكري", "فضاء", "ميكا", "موسيقى",
    "لعبة", "ساخر", "مصاصي دماء", "شياطين", "سحر", "ساموراي",
    "تحقيق", "بوليسي", "ايتشي", "حريم", "جوسي", "شوجو آي",
    "إثارة", "تشويق", "خارق للطبيعة", "فنون قتالية", "أطفال"
  ];
  var defaultTypes = ["TV", "Movie", "ONA", "OVA", "Special"];

  // Site taxonomy slugs use dashes, never spaces.
  function taxonomySlug(name) {
    return encodeURIComponent(cleanTitle(name).replace(/\s+/g, "-"));
  }

  function mergeHeaders(a, b) {
    var out = {};
    for (var k in a) out[k] = a[k];
    if (b) for (var x in b) out[x] = b[x];
    return out;
  }

  function isSameOriginUrl(url) {
    try {
      var u = String(url || "").match(/^https?:\/\/([^\/?#]+)/i);
      var b = String(baseUrl || "").match(/^https?:\/\/([^\/?#]+)/i);
      if (!u || !b) return true;
      return u[1].toLowerCase() === b[1].toLowerCase();
    } catch (e) {
      return false;
    }
  }

  function isFatalTransportError(e) {
    var msg = String((e && e.message) || e || "");
    return msg.indexOf("HTTP 429") !== -1 ||
      msg.indexOf("rate_limited") !== -1 ||
      msg.indexOf("cloudflare_blocked") !== -1 ||
      msg.indexOf("waf_block") !== -1;
  }

  async function fetchHtml(url, extraHeaders, method, body) {
    var sameSite = isSameOriginUrl(url);
    if (sameSite) lastPageUrl = url || lastPageUrl;
    var baseH;
    if (sameSite) {
      baseH = defaultHeaders;
    } else {
      // Never send anime4up Origin / Sec-Fetch-Site: same-origin to third-party
      // video hosts (triggers instant 403/WAF blocks).
      baseH = {
        "User-Agent": userAgent,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
        "Referer": baseUrl + "/"
      };
    }
    var headers = mergeHeaders(baseH, extraHeaders);
    if (api.http) {
      var res = await api.http(url, { method: method || "GET", headers: headers, body: body });
      if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : 0) + " for " + url);
      return res.body || "";
    }
    if (method && method !== "GET") return "";
    var html = await api.fetchText(url, headers);
    if (!html) throw new Error("Empty response: " + url);
    return html;
  }

  async function fetchText(url, referer, ua) {
    return await fetchHtml(url, {
      "Referer": referer || baseUrl + "/",
      "User-Agent": ua || userAgent,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
    });
  }

  // Pure-JS helpers (QuickJS-safe: var/Math/String/regex/atob only).

  function randStr(n) {
    var chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    var out = "";
    for (var i = 0; i < (n || 8); i++) {
      out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return out;
  }

  function randAlphaNum(n) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    var out = "";
    for (var i = 0; i < (n || 10); i++) {
      out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return out;
  }

  function budDec(bud) {
    if (!bud || bud.n <= 0) return false;
    bud.n--;
    return true;
  }

  function strToBytes(s) {
    var o = [];
    s = String(s || "");
    for (var i = 0; i < s.length; i++) o.push(s.charCodeAt(i) & 255);
    return o;
  }

  function rc4Bytes(data, key) {
    var s = [], i, j = 0, out = [];
    for (i = 0; i < 256; i++) s[i] = i;
    for (i = 0; i < 256; i++) {
      j = (j + s[i] + key[i % key.length]) & 255;
      var t = s[i]; s[i] = s[j]; s[j] = t;
    }
    i = 0; j = 0;
    for (var k = 0; k < data.length; k++) {
      i = (i + 1) & 255; j = (j + s[i]) & 255;
      var u = s[i]; s[i] = s[j]; s[j] = u;
      out.push(data[k] ^ s[(s[i] + s[j]) & 255]);
    }
    return out;
  }

  function bytesToText(b) {
    try {
      return new TextDecoder().decode(new Uint8Array(b));
    } catch (e) {
      var s = "";
      for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
      return s;
    }
  }

  function b64ToBytes(b64) {
    var clean = String(b64 || "").replace(/\s+/g, "");
    while (clean.length % 4 !== 0) clean += "=";
    var bin = "";
    try {
      bin = atob(clean);
    } catch (e) {
      return [];
    }
    return strToBytes(bin);
  }

  function rot13(s) {
    var out = "";
    s = String(s || "");
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 65 && c <= 90) c = 65 + ((c - 65 + 13) % 26);
      else if (c >= 97 && c <= 122) c = 97 + ((c - 97 + 13) % 26);
      out += String.fromCharCode(c);
    }
    return out;
  }

  // VOE payload: ROT13 -> strip tokens -> base64 -> byte-3 -> reverse ->
  // base64 -> UTF-8 JSON (mirrors the app extractor, verified live).
  function voeDecode(payload) {
    try {
      var s = rot13(payload);
      var toks = ["@$", "^^", "~@", "%?", "*~", "!!", "#&"];
      for (var i = 0; i < toks.length; i++) s = s.split(toks[i]).join("");
      var b1 = b64ToBytes(s);
      if (!b1.length) return "";
      var sh = [];
      for (var j = 0; j < b1.length; j++) sh.push((b1[j] - 3) & 255);
      var rev = "";
      for (var k = sh.length - 1; k >= 0; k--) rev += String.fromCharCode(sh[k]);
      var b2 = b64ToBytes(rev);
      if (!b2.length) return "";
      return bytesToText(b2);
    } catch (e) {
      return "";
    }
  }

  // Dean Edwards packer unpack (uqload JW setup). Pure regex + base36.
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

  var VIDEA_CONST = "xHb0ZvME5q8CBcoQi6AngerDu3FGO9fkUlwPmLVY_RTzj2hJIS4NasXWKy1td7p";

  function videaParams(xt, rnd) {
    try {
      var e = String(xt || "").split("");
      var r = ["e", "a", "g", "j", "d", "c", "h", "i", "b", "f"];
      var c = {}, i;
      for (i = 0; i < e.length; i++) {
        if (i % 8 === 0) c[r[Math.floor(i / 8) + 1]] = "";
        c[r[Math.floor(i / 8) + 1]] += e[i];
      }
      c[r[0]] = rnd;
      var d = (c.a || "") + (c.g || "") + (c.j || "") + (c.d || "");
      var u = (c.c || "") + (c.h || "") + (c.i || "") + (c.b || "");
      var mm = "";
      for (i = 0; i < d.length; i++) {
        var idx = VIDEA_CONST.indexOf(d.charAt(i));
        var at = i - (idx - 31);
        mm += (at >= 0 && at < u.length) ? u.charAt(at) : "";
      }
      r = ["f", "h", "c", "b", "i"];
      var n = {};
      for (i = 0; i < mm.length; i++) {
        if (i % 8 === 0) n[r[Math.floor(i / 8) + 1]] = "";
        n[r[Math.floor(i / 8) + 1]] += mm.charAt(i);
      }
      if (!n.h || !n.c) return null;
      return { s: rnd, t: n.h + n.c, kb: n.b || "", ki: n.i || "" };
    } catch (e2) {
      return null;
    }
  }

  function cleanTitle(s) {
    return String(s || "").replace(/\s+/g, " ").trim();
  }

  function makeAbsolute(url, base) {
    var root = base || baseUrl;
    if (!url) return "";
    url = String(url).trim();
    if (url.indexOf("http://") === 0) return "https:" + url.substring(5);
    if (url.indexOf("https://") === 0) return url;
    if (url.indexOf("//") === 0) return "https:" + url;
    if (url.indexOf("/") === 0) return root + url;
    return root + "/" + url;
  }

  function originOf(requestUrl) {
    var s = String(requestUrl || "");
    var i = s.indexOf("://");
    if (i === -1) return baseUrl;
    var j = s.indexOf("/", i + 3);
    return j === -1 ? s : s.substring(0, j);
  }

  function resolveAgainst(requestUrl, loc) {
    return makeAbsolute(loc, originOf(requestUrl));
  }

  function isDefaultThumb(url) {
    return !url || url.indexOf("thumbnail-default") !== -1;
  }

  // Theme lazy-loads covers: img.imgInit[data-image] (waLoadImages copies
  // data-image -> src in the browser). Prefer data-image, fall back to src.
  async function extractCover(inner) {
    var cover = "";
    try {
      cover = await api.cssAttr(inner, "img.imgInit", "data-image") || "";
    } catch (e) {}
    if (!cover) {
      try {
        cover = await api.cssAttr(inner, "img", "data-image") || "";
      } catch (e) {}
    }
    if (!cover) {
      try {
        cover = await api.cssAttr(inner, ".anime-card-poster img", "src") || "";
      } catch (e) {}
    }
    if (!cover) {
      try {
        cover = await api.cssAttr(inner, "img", "src") || "";
      } catch (e) {}
    }
    return makeAbsolute(cover);
  }

  function parseEpisodeNumber(url) {
    var m = String(url || "").match(/الحلقة-(\d+)/);
    if (m) return m[1];
    return "0";
  }

  function qualityOf(serverName) {
    var n = String(serverName || "").toUpperCase();
    if (n.indexOf("FHD") !== -1 || n.indexOf("1080") !== -1) return "FHD";
    if (n.indexOf("HD") !== -1 || n.indexOf("720") !== -1) return "HD";
    if (n.indexOf("SD") !== -1 || n.indexOf("480") !== -1) return "SD";
    return null;
  }

  // ---- card parsers (shared card markup on home/search/list/genre) ----

  async function parseAnimeCards(html) {
    var items = await api.cssAll(html, ".anime-card-container");
    var out = [];
    var seen = {};
    for (var i = 0; i < items.length; i++) {
      var item = items[i] || {};
      var attrs = item.attrs || {};
      var inner = item.html || "";
      var href = attrs.href || "";
      if (!href) {
        try {
          href = await api.cssAttr(inner, "a.overlay", "href") || "";
        } catch (e) {
          href = "";
        }
      }
      if (!href) continue;
      var detailUrl = makeAbsolute(href);
      if (seen[detailUrl]) continue;
      seen[detailUrl] = true;
      var title = "";
      try {
        title = cleanTitle(await api.cssText(inner, ".anime-card-title")) || "";
      } catch (e) {}
      if (!title) {
        try {
          title = cleanTitle(await api.cssAttr(inner, "img", "alt")) || "";
        } catch (e) {}
      }
      if (!title) continue;
      var cover = await extractCover(inner);
      out.push({
        title: title,
        coverUrl: isDefaultThumb(cover) ? "" : cover,
        detailUrl: detailUrl,
        contentType: "anime"
      });
    }
    return out;
  }

  // Full episode list: initial #episodesList page + follow
  // .episodes-load-more[href] (/anime/<slug>/page/N/, 48/page).
  // Bounded by data-max-pages with a hard cap of 40 pages.
  async function parseAllEpisodes(html) {
    var episodes = await parseEpisodeCards(html);
    var seen = {};
    var i;
    for (i = 0; i < episodes.length; i++) seen[episodes[i].url] = true;
    var nextUrl = "";
    var maxPages = 40;
    try {
      nextUrl = await api.cssAttr(html, ".episodes-load-more", "href") || "";
    } catch (e) {}
    try {
      var maxAttr = await api.cssAttr(html, ".episodes-load-more", "data-max-pages") || "";
      var maxNum = parseInt(maxAttr, 10);
      if (!isNaN(maxNum) && maxNum > 1 && maxNum < maxPages) maxPages = maxNum;
    } catch (e) {}
    var page = 1;
    while (nextUrl && page < maxPages) {
      page++;
      var pageHtml = "";
      try {
        pageHtml = await fetchHtml(makeAbsolute(nextUrl));
      } catch (e) {
        break;
      }
      var more = await parseEpisodeCards(pageHtml);
      if (!more.length) break;
      for (var j = 0; j < more.length; j++) {
        if (!seen[more[j].url]) {
          seen[more[j].url] = true;
          episodes.push(more[j]);
        }
      }
      nextUrl = "";
      try {
        nextUrl = await api.cssAttr(pageHtml, ".episodes-load-more", "href") || "";
      } catch (e) {}
    }
    episodes.sort(function(a, b) {
      return (parseFloat(b.number) || 0) - (parseFloat(a.number) || 0);
    });
    return episodes;
  }

  // Anime page episodes: DOM list #episodesList .anime-card-themex.
  // Number from .ep_num link text, URL from overlay or .ep_num href.
  async function parseEpisodeCards(html) {
    var items = await api.cssAll(html, "#episodesList .anime-card-themex");
    if (!items.length) {
      try {
        items = await api.cssAll(html, "#episodesList .anime-card-container");
      } catch (e) {}
    }
    var out = [];
    var seen = {};
    for (var i = 0; i < items.length; i++) {
      var item = items[i] || {};
      var inner = item.html || "";
      var href = "";
      try {
        href = await api.cssAttr(inner, "a.overlay[href*='/episode/']", "href") || "";
      } catch (e) {}
      if (!href) {
        try {
          href = await api.cssAttr(inner, ".ep_num a[href*='/episode/']", "href") || "";
        } catch (e) {}
      }
      if (!href || href.indexOf("/episode/") === -1) continue;
      var episodeUrl = makeAbsolute(href);
      if (seen[episodeUrl]) continue;
      seen[episodeUrl] = true;
      var num = "";
      try {
        var epText = await api.cssText(inner, ".ep_num") || "";
        var m = epText.match(/(\d+)/);
        num = m ? m[1] : parseEpisodeNumber(episodeUrl);
      } catch (e) {
        num = parseEpisodeNumber(episodeUrl);
      }
      var cover = await extractCover(inner);
      out.push({
        number: num,
        title: "الحلقة " + num,
        url: episodeUrl,
        views: 0,
        isLocked: false,
        date: "",
        isFiller: false,
        thumbnailUrl: isDefaultThumb(cover) ? null : cover,
        durationSeconds: null,
        servers: []
      });
    }
    out.sort(function(a, b) {
      return (parseFloat(b.number) || 0) - (parseFloat(a.number) || 0);
    });
    return out;
  }

  async function parseAnimeDetails(html, url) {
    var title = "";
    try {
      title = cleanTitle(await api.cssText(html, "h1.anime-details-title")) || "";
    } catch (e) {}
    if (!title) {
      try {
        title = cleanTitle(await api.cssAttr(html, "meta[property='og:title']", "content")) || "";
      } catch (e) {}
    }
    var cover = "";
    try {
      cover = makeAbsolute(await api.cssAttr(html, ".anime-thumbnail img", "src") || "");
    } catch (e) {}
    if (!cover) {
      try {
        cover = makeAbsolute(await api.cssAttr(html, "meta[property='og:image']", "content") || "");
      } catch (e) {}
    }
    var description = "";
    try {
      description = cleanTitle(await api.cssText(html, "p.anime-story")) || "";
    } catch (e) {}
    if (!description) {
      try {
        description = cleanTitle(await api.cssAttr(html, "meta[name='description']", "content")) || "";
      } catch (e) {}
    }
    var genres = [];
    try {
      genres = (await api.cssList(html, "ul.anime-genres li a") || []).map(cleanTitle).filter(Boolean);
    } catch (e) {}

    var animeType = "", season = "", year = "", status = "";
    var episodeDurationMin = null, sourceMaterial = "";
    try {
      var rows = await api.cssAll(html, ".anime-info");
      for (var i = 0; i < rows.length; i++) {
        var text = cleanTitle((rows[i] || {}).text || "");
        if (text.indexOf("النوع") !== -1) {
          animeType = text.replace(/.*النوع\s*:?\s*/, "").trim() || animeType;
        } else if (text.indexOf("بداية العرض") !== -1 || text.indexOf("سنة") !== -1) {
          var ym = text.match(/(\d{4})/);
          year = ym ? ym[1] : "";
        } else if (text.indexOf("حالة الأنمي") !== -1 || text.indexOf("الحالة") !== -1) {
          status = text.replace(/.*الحالة\s*:?\s*/, "").trim();
        } else if (text.indexOf("مدة الحلقة") !== -1 || text.indexOf("المدة") !== -1) {
          var dm = text.match(/(\d+)/);
          episodeDurationMin = dm ? parseInt(dm[1], 10) : null;
        } else if (text.indexOf("الموسم") !== -1) {
          season = text.replace(/.*الموسم\s*:?\s*/, "").trim();
        } else if (text.indexOf("المصدر") !== -1) {
          sourceMaterial = text.replace(/.*المصدر\s*:?\s*/, "").trim();
        }
      }
    } catch (e) {}

    var trailerUrl = "";
    try {
      trailerUrl = makeAbsolute(await api.cssAttr(html, "a.anime-trailer", "href") || "");
    } catch (e) {}
    var malUrl = "";
    try {
      malUrl = makeAbsolute(await api.cssAttr(html, "a.anime-mal", "href") || "");
    } catch (e) {}

    var episodes = await parseAllEpisodes(html);

    return {
      title: title || "غير معروف",
      coverUrl: isDefaultThumb(cover) ? "" : cover,
      description: description,
      genres: genres,
      status: status,
      chapters: episodes,
      originalUrl: url,
      hasMoreChapters: false,
      lastFetchedPage: 1,
      contentType: "anime",
      animeType: animeType || null,
      season: season || null,
      year: year || null,
      episodeDurationMin: episodeDurationMin,
      sourceMaterial: sourceMaterial || null,
      trailerUrl: trailerUrl || null,
      malUrl: malUrl || null
    };
  }

  async function resolveParentAnime(episodeUrl) {
    try {
      var html = await fetchHtml(episodeUrl);
      var parent = "";
      try {
        parent = makeAbsolute(await api.cssAttr(html, ".anime-page-link a[href*='/anime/']", "href") || "");
      } catch (e) {}
      if (parent && parent.indexOf("/anime/") !== -1) return parent;
    } catch (e) {}
    return "";
  }

  // First-party S1/S2 servers: data-watch points at a same-network page
  // that embeds a live HLS master (streamUrl). Any query change 403s, so the
  // master URL is used exactly as minted (verified live 2026-09-19).
  function isS1S2(name, rawUrl) {
    var n = String(name || "").toUpperCase();
    var u = String(rawUrl || "");
    return n.indexOf("S1") !== -1 || n.indexOf("S2") !== -1 ||
      u.indexOf("Anime4up-S1") !== -1 || u.indexOf("Anime4up-S2") !== -1 ||
      u.indexOf("Anime4up-S") !== -1;
  }

  function resolveUrl(base, rel) {
    var r = String(rel || "").trim();
    if (/^https?:\/\//i.test(r)) return r;
    if (r.indexOf("//") === 0) return "https:" + r;
    var baseStr = String(base || "");
    var hashIdx = baseStr.indexOf("#");
    var baseNoFrag = hashIdx !== -1 ? baseStr.substring(0, hashIdx) : baseStr;
    var qIdx = baseNoFrag.indexOf("?");
    var baseQuery = qIdx !== -1 ? baseNoFrag.substring(qIdx + 1) : "";
    var b = baseNoFrag.split("?")[0];
    var hm = b.match(/^(https?:\/\/[^\/]+)/);
    var joined;
    if (r.charAt(0) === "/") joined = hm ? (hm[1] + r) : r;
    else { var i = b.lastIndexOf("/"); joined = b.substring(0, i + 1) + r; }
    if (baseQuery && joined.indexOf("?") === -1) {
      var hIdx = joined.indexOf("#");
      if (hIdx !== -1) joined = joined.substring(0, hIdx) + "?" + baseQuery + joined.substring(hIdx);
      else joined = joined + "?" + baseQuery;
    }
    return joined;
  }

  function parseHlsVariants(masterUrl, body) {
    var lines = String(body || "").split("\n");
    var found = [];
    var i;
    for (i = 0; i < lines.length && found.length < 6; i++) {
      var inf = lines[i].match(/RESOLUTION=\d+x(\d+)/);
      if (inf) {
        var nextIdx = i + 1;
        while (nextIdx < lines.length) {
          var cand = cleanTitle(lines[nextIdx]);
          if (cand && cand.charAt(0) !== "#") {
            var abs = resolveUrl(masterUrl, cand);
            if (abs.indexOf("http") === 0) {
              found.push({ h: parseInt(inf[1], 10) || 0, url: abs });
            }
            i = nextIdx;
            break;
          }
          nextIdx++;
        }
      }
    }
    if (!found.length) {
      for (i = 0; i < lines.length && found.length < 6; i++) {
        var l = cleanTitle(lines[i]);
        if (l.charAt(0) !== "#") {
          var abs = l.indexOf("http") === 0 ? l : resolveUrl(masterUrl, l);
          if (abs.indexOf("http") === 0) found.push({ h: 0, url: abs });
        }
      }
    }
    var seen = {};
    var uniq = [];
    for (var j = 0; j < found.length; j++) {
      if (!seen[found[j].url]) {
        seen[found[j].url] = true;
        uniq.push(found[j]);
      }
    }
    uniq.sort(function (a, b) { return b.h - a.h; });
    var out = [];
    for (var k = 0; k < uniq.length; k++) {
      out.push({
        label: (uniq[k].h > 0 ? uniq[k].h + "p" : ("Q" + (k + 1))),
        url: uniq[k].url + "#.m3u8",
        height: uniq[k].h,
        isDefault: k === 0
      });
    }
    return out;
  }

  async function resolveS1S2(rawUrl, bud) {
    try {
      if (bud && !budDec(bud)) return null;
      var page = await fetchHtml(rawUrl);
      var m = page.match(/streamUrl\s*=\s*["']([^"']+)["']/);
      var master = m ? m[1] : "";
      if (!master || master.indexOf("http") !== 0) return null;
      if (bud && !budDec(bud)) return null;
      var body = await fetchHtml(master, { "Accept": "*/*", "Referer": rawUrl });
      if (body.indexOf("#EXTM3U") === -1) return null;
      var quals = parseHlsVariants(master, body);
      if (!quals.length) return null;
      return { master: master, qualities: quals };
    } catch (e) {
      return null;
    }
  }

  // Dean Edwards packer unpack (handles e,d/e,r and 4-arg/6-arg forms).
  function unpackPacker(src) {
    try {
      var m = String(src || "").match(/eval\(function\(p,a,c,k,e,[dr]\)[\s\S]*?\}\s*\(\s*(['"])([\s\S]*?)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])([\s\S]*?)\5\.split\(\s*['"]\|['"]\s*\)/);
      if (!m) return "";
      var quote = m[1];
      var p = m[2];
      p = quote === "'" ? p.replace(/\\'/g, "'") : p.replace(/\\"/g, '"');
      p = p.replace(/\\\//g, "/").replace(/\\\\/g, "\\");
      var a = parseInt(m[3], 10) || 36, c = parseInt(m[4], 10) || 0;
      var k = m[6].split("|");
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
          var val = k[c];
          var re = new RegExp("\\b" + enc(c) + "\\b", "g");
          p = p.replace(re, function () { return val; });
        }
      }
      return p;
    } catch (e) {
      return "";
    }
  }

  // 4shared page -> direct file (same shapes as witanime gates).
  async function resolve4sharedPage(embedUrl, bud) {
    try {
      if (!budDec(bud)) return "";
      var html = await fetchHtml(embedUrl);
      var m = html.match(/https?:\/\/dc\d+\.4shared\.com\/[^"'\s<>]+/);
      if (m) return withMp4Suffix(m[0]);
      var p = html.match(/player\.src\(\{\s*[^}]*src:\s*"([^"]+)"/) || html.match(/src:\s*"([^"]+\.mp4[^"]*)"/);
      if (p) return withMp4Suffix(p[1]);
      var g = html.match(/https?:\/\/[^\s"'<>]+\.mp4[^\s"'<>]*/);
      return g ? g[0] : "";
    } catch (e) {
      return "";
    }
  }

  // drive: alive-gate passthrough (many shares deleted).
  async function driveAlivePage(url, bud) {
    try {
      if (!budDec(bud)) return false;
      var html = await fetchText(url, "https://drive.google.com/");
      if (!html || html.length < 2000) return false;
      if (html.indexOf("Page Not Found") !== -1) return false;
      if (html.indexOf("no longer available") !== -1) return false;
      if (html.indexOf("cannot be found") !== -1) return false;
      if (html.indexOf("/file/d/") === -1 && html.indexOf("downloadUrl") === -1 &&
        html.indexOf("viewerng") === -1) return false;
      return true;
    } catch (e) {
      return false;
    }
  }

  // vidbem (vidhide/streamwish family): packer -> links/sources/m3u8/mp4.
  async function resolveVidbem(embedUrl, bud) {
    try {
      if (!budDec(bud)) return "";
      var html = await fetchHtml(embedUrl);
      var up = unpackPacker(html);
      var src = (up || html).replace(/\\\//g, "/");
      var lm = src.match(/["']?(?:hls4|hls3|hls2|hls1|hls)["']?\s*:\s*["']((?:https?:)?\/\/[^"']+)["']/i);
      if (lm) {
        var hlsUrl = lm[1].indexOf("//") === 0 ? ("https:" + lm[1]) : lm[1];
        return hlsUrl;
      }
      var m3u8 = src.match(/https?:\/\/[^\s"'<>]+\.(?:m3u8)(?:\?[^\s"'<>]*)?/i) ||
        src.match(/https?:\/\/[^\s"'<>]+\/(?:master|playlist)\.txt(?:\?[^\s"'<>]*)?/i);
      if (m3u8) return m3u8[0];
      var m = src.match(/sources\s*:\s*\[\s*\{\s*["']?file["']?\s*:\s*["']([^"']+)["']/i) ||
        src.match(/["']?file["']?\s*:\s*["'](https?:[^"']+\.(?:mp4|m3u8)[^"']*)["']/i) ||
        src.match(/(https?:\/\/[^\s"'<>]+\.mp4[^\s"'<>]*)/i);
      if (!m) return "";
      var hit = m[1] || m[0];
      return hit.toLowerCase().indexOf(".m3u8") !== -1 ? hit : withMp4Suffix(hit);
    } catch (e) {
      return "";
    }
  }

  function withMp4Suffix(url) {
    var u = String(url || "");
    if (!u) return "";
    if (u.indexOf(".mp4") !== -1) return u;
    return u + "#.mp4";
  }

  // mp4upload: embed page -> player.src mp4.
  async function resolveMp4Upload(embedUrl, bud) {
    try {
      if (!budDec(bud)) return "";
      var html = await fetchHtml(embedUrl);
      var m = html.match(/https?:\/\/[a-z0-9.:-]+\.mp4upload\.com[^\s"'<>]+\.mp4(?:\?[^\s"'<>]*)?/i);
      if (m) return m[0];
      var g = html.match(/src\s*:\s*["']([^"']+\.mp4[^"']*)["']/i);
      return g ? g[1] : "";
    } catch (e) {
      return "";
    }
  }

  // dood: page -> /pass_md5/ -> base + rand + token/expiry (2 fetches).
  async function resolveDood(embedUrl, bud) {
    try {
      if (!budDec(bud)) return "";
      var html = await fetchHtml(embedUrl);
      var m = html.match(/\/pass_md5\/[A-Za-z0-9\/_.\-]+/);
      if (!m) return "";
      var tm = html.match(/[?&]token=([A-Za-z0-9_-]+)/);
      var segs = m[0].split("/");
      var token = tm ? tm[1] : segs[segs.length - 1];
      if (!token) return "";
      if (!budDec(bud)) return "";
      var base = cleanTitle(await fetchHtml(resolveUrl(embedUrl, m[0]), { "Referer": embedUrl }));
      if (!base || base.indexOf("http") !== 0) return "";
      var now = 0;
      try {
        now = new Date().getTime();
      } catch (e) {}
      if (!now) return "";
      return withMp4Suffix(base + randAlphaNum(10) + "?token=" + token + "&expiry=" + now);
    } catch (e) {
      return "";
    }
  }

  // uqload: try original origin first, then uqload.vc fallback for .is.
  async function resolveUqload(embedUrl, bud) {
    try {
      var idm = String(embedUrl || "").match(/\/e\/([A-Za-z0-9]+)/);
      if (!idm || !budDec(bud)) return null;
      var hm = String(embedUrl).match(/^(https?:\/\/[^\/]+)/);
      var origBase = hm ? hm[1] : "";
      if (!origBase) return null;
      var bases = [origBase];
      if (origBase.indexOf("uqload.is") !== -1) bases.push("https://uqload.vc");
      var dlBase = origBase;
      var post = "";
      for (var bi = 0; bi < bases.length; bi++) {
        dlBase = bases[bi];
        try {
          post = await fetchHtml(dlBase + "/dl", {
            "Content-Type": "application/x-www-form-urlencoded",
            "Referer": embedUrl,
            "Origin": dlBase
          }, "POST", "op=embed&file_code=" + encodeURIComponent(idm[1]) + "&auto=1&referer=");
          if (post) break;
        } catch (e) {
          post = "";
        }
      }
      var file = "";
      var up = unpackPacker(post);
      if (up) {
        var fm = up.match(/file\s*:\s*"([^"]+)"/);
        if (fm) file = fm[1];
      }
      if (!file || file.indexOf("http") !== 0) return null;
      var quals = [];
      if (budDec(bud)) {
        try {
          var master = await fetchHtml(file, { "Accept": "*/*", "Referer": dlBase + "/dl" });
          if (master && master.indexOf("#EXTM3U") !== -1) quals = parseHlsVariants(file, master);
        } catch (e) {}
      }
      return { url: file, qualities: quals };
    } catch (e) {
      return null;
    }
  }

  // voe: wall -> explicit JS/meta redirect -> application/json -> decode -> master.
  async function resolveVoe(embedUrl, bud) {
    try {
      if (!budDec(bud)) return null;
      var current = embedUrl;
      var page = await fetchHtml(current);
      var redir = page.match(/window\.location(?:\.href)?\s*=\s*['"](https?:\/\/[^'"]+)['"]/i) ||
        page.match(/location\.replace\(\s*['"](https?:\/\/[^'"]+)['"]\s*\)/i) ||
        page.match(/<meta[^>]+http-equiv=["']refresh["'][^>]+url=(https?:\/\/[^"'>\s]+)/i);
      if (redir && redir[1] && redir[1] !== current && budDec(bud)) {
        current = redir[1];
        page = await fetchHtml(current, { "Referer": embedUrl });
      }
      var jm = page.match(/<script[^>]+type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/i);
      if (!jm) return null;
      var obj = null;
      try {
        obj = JSON.parse(voeDecode(cleanTitle(jm[1])));
        if (typeof obj === "string") {
          try {
            obj = JSON.parse(voeDecode(obj));
          } catch (e2) {}
        }
      } catch (e) {}
      if (!obj || !obj.source || String(obj.source).indexOf("http") !== 0) return null;
      return { url: obj.source, qualities: [] };
    } catch (e) {
      return null;
    }
  }

  // videa: player page -> xml crypto -> mp4 (verified end-to-end live).
  async function resolveVideaEmbed(embedUrl, bud) {
    try {
      if (!budDec(bud)) return "";
      var html = await fetchHtml(embedUrl);
      var xm = html.match(/var\s+_xt\s*=\s*"([^"]+)"/);
      var vm = html.match(/var\s+vcode\s*=\s*"([^"]+)"/);
      if (!xm || !vm || !budDec(bud)) return "";
      var pr = videaParams(xm[1], randStr(8));
      if (!pr) return "";
      var xmlUrl = "https://videa.hu/player/xml?v=" + encodeURIComponent(vm[1]) +
        "&_s=" + encodeURIComponent(pr.s) + "&_t=" + encodeURIComponent(pr.t);
      var res = await api.http(xmlUrl, {
        method: "GET",
        headers: mergeHeaders(defaultHeaders, {
          "Accept": "*/*",
          "Referer": "https://videa.hu/",
          "X-Requested-With": "XMLHttpRequest"
        })
      });
      if (!res || !res.ok) return "";
      var xs = "";
      try {
        var hs = res.headers || {};
        for (var k in hs) {
          if (String(k).toLowerCase() === "x-videa-xs") xs = hs[k];
        }
      } catch (e) {}
      if (!xs) return "";
      var dec = bytesToText(rc4Bytes(b64ToBytes(res.body || ""), strToBytes(pr.kb + pr.ki + pr.s + xs)));
      var expm = dec.match(/exp="(\d+)"/);
      var exp = expm ? expm[1] : "";
      var re = /<video_source\b([^>]*)>([^<]*)<\/video_source>/g, m;
      var best = "", bestH = -1, bestHash = "";
      while ((m = re.exec(dec)) !== null) {
        var attrs = m[1] || "";
        if (attrs.indexOf("video/mp4") === -1) continue;
        var src = cleanTitle(m[2]);
        if (!src) continue;
        var qm = attrs.match(/name="(\w+)"/);
        var qn = qm ? qm[1] : "";
        var h = 0;
        var hm = attrs.match(/height="(\d+)"/);
        if (hm) h = parseInt(hm[1], 10) || 0;
        if (!h) {
          var hm2 = qn.match(/(\d+)/);
          if (hm2) h = parseInt(hm2[1], 10) || 0;
        }
        var hhm = qn ? dec.match(new RegExp("<hash_value_" + qn + ">([^<]+)<")) : null;
        if (hhm && exp && h > bestH) {
          bestH = h;
          bestHash = hhm[1];
          best = src;
        }
      }
      if (!best || !bestHash) return "";
      if (best.indexOf("//") === 0) best = "https:" + best;
      else if (best.indexOf("http") !== 0) best = "https://videa.hu" + (best.charAt(0) === "/" ? "" : "/") + best;
      return withMp4Suffix(best + "?md5=" + bestHash + "&expires=" + exp);
    } catch (e) {
      return "";
    }
  }

  // Per-file headers: the app NEVER reads server.headers (zero consumers)
  // and getVideoHeaders(url) is the only channel reaching the player.
  // mp4upload-class hosts reject source-domain Referer (403), so every
  // resolved file remembers the embed page that serves it.
  var mediaHeaders = {};

  function rememberMedia(fileUrl, referer) {
    if (!fileUrl || !referer) return;
    mediaHeaders[String(fileUrl)] = String(referer);
    var bare = String(fileUrl).split("#")[0];
    if (bare && bare !== fileUrl) mediaHeaders[bare] = String(referer);
  }

  function embedRefererFor(url) {
    var u = String(url || "").toLowerCase();
    if (u.indexOf("mp4upload.com") !== -1) return "https://www.mp4upload.com/";
    if (u.indexOf("uqload.") !== -1) return "https://uqload.vc/";
    if (u.indexOf("videa.hu") !== -1) return "https://videa.hu/";
    if (u.indexOf("4shared.com") !== -1) return "https://www.4shared.com/";
    if (u.indexOf("vkvideo.ru") !== -1 || u.indexOf("okcdn.ru") !== -1) return "https://vkvideo.ru/";
    if (u.indexOf("drive.google") !== -1) return "https://drive.google.com/";
    if (u.indexOf("k1c6x8p.shop") !== -1 || u.indexOf("3bnh2lt.shop") !== -1) return baseUrl + "/";
    return "";
  }

  function videoHeadersFor(url) {
    var u = String(url || "");
    var ref = mediaHeaders[u] || mediaHeaders[u.split("#")[0]] || embedRefererFor(u) || baseUrl + "/";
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

  // Episode servers: ul#episode-servers li[data-watch="<opaque id>"]. The
  // opaque id is NOT a URL; the play URL is minted by POSTing
  // ?a4sl_media=1 with ep=<episodeId>&kind=watch&id=<id>. All 15 POSTs run
  // in parallel (~0.7s live vs 4.8s sequential) so the app's 10s sheet
  // budget keeps every server. Direct extraction is deferred to
  // resolveServer; the list stays honest embeds (play URLs).
  function canonicalOrigin(html, fallbackUrl) {
    var h = String(html || "");
    var m = h.match(/<link[^>]+rel=["']canonical["'][^>]*href=["'](https?:\/\/[^\/"']+)/i) ||
      h.match(/<meta[^>]+property=["']og:url["'][^>]*content=["'](https?:\/\/[^\/"']+)/i);
    return m ? m[1] : originOf(fallbackUrl);
  }

  function pathAndQuery(url) {
    var s = String(url || "");
    var i = s.indexOf("://");
    if (i === -1) return "/";
    var j = s.indexOf("/", i + 3);
    return j === -1 ? "/" : s.substring(j);
  }

  function mediaEndpoint(origin, episodeUrl) {
    var u = origin + pathAndQuery(episodeUrl).split("#")[0];
    u = u.replace(/([?&])a4sl_media=[^&]*/g, "$1").replace(/[?&]$/, "");
    return u + (u.indexOf("?") === -1 ? "?" : "&") + "a4sl_media=1";
  }

  async function decodeEpisodeServers(html, episodeUrl) {
    var out = [];
    try {
      var links = await api.cssAll(html, "#episode-servers li[data-watch]");
      if (!links.length) {
        try {
          links = await api.cssAll(html, "#watch-servers li[data-watch]");
        } catch (e) {}
      }
      var epM = String(html || "").match(/const\s+episodeId\s*=\s*(\d+)/) ||
        String(html || "").match(/episodeId["']?\s*[:=]\s*["']?(\d+)/);
      var epId = epM ? epM[1] : "";
      if (!links.length || !epId || !episodeUrl) return out;
      var origin = canonicalOrigin(html, episodeUrl);
      var endpoint = mediaEndpoint(origin, episodeUrl);
      var postHeaders = mergeHeaders(defaultHeaders, {
        "Accept": "application/json",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        "Origin": origin,
        "Referer": episodeUrl,
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin"
      });
      var items = [];
      for (var i = 0; i < links.length; i++) {
        var item = links[i] || {};
        var attrs = item.attrs || {};
        var watchId = cleanTitle(attrs["data-watch"] || "");
        if (!/^[a-f0-9]{64}$/.test(watchId)) continue;
        var inner = item.html || "";
        var name = "";
        try {
          name = cleanTitle(await api.cssText(inner, ".watch-server-name")) || "";
        } catch (e) {}
        if (!name) {
          try {
            name = cleanTitle(await api.cssText(inner, "bdi")) || "";
          } catch (e) {}
        }
        if (!name) {
          try {
            name = cleanTitle(await api.cssText(inner, "a")) || ("سيرفر " + (i + 1));
          } catch (e) {
            name = "سيرفر " + (i + 1);
          }
        }
        var qText = "";
        try {
          qText = await api.cssText(inner, ".quality") || "";
        } catch (e) {}
        items.push({
          watchId: watchId,
          name: name,
          quality: qualityOf(qText) || qualityOf(name) || "",
          idx: i
        });
      }
      if (!items.length) return out;
      // Throttle media endpoint POSTs (concurrency 3) instead of bursting all
      // servers at once and triggering HTTP 429 on the source.
      var plays = new Array(items.length);
      var nextPos = 0;
      async function worker() {
        while (nextPos < items.length) {
          var idx = nextPos++;
          var it = items[idx];
          try {
            var body = "ep=" + encodeURIComponent(epId) + "&kind=watch&id=" +
              encodeURIComponent(it.watchId);
            var res = await api.http(endpoint, { method: "POST", headers: postHeaders, body: body });
            if (res && (res.status === 429 || res.status === 403)) {
              throw new Error("HTTP " + res.status + " for " + endpoint);
            }
            if (!res || !res.ok) { plays[idx] = ""; continue; }
            var data = JSON.parse(res.body || "{}");
            var play = data && typeof data.play === "string" ? data.play.trim() : "";
            plays[idx] = /^https?:\/\//i.test(play) ? play : "";
          } catch (e) {
            if (isFatalTransportError(e)) throw e;
            plays[idx] = "";
          }
        }
      }
      await Promise.all([worker(), worker(), worker()]);
      for (var j = 0; j < items.length; j++) {
        var playUrl = plays[j];
        if (!playUrl) continue;
        var it = items[j];
        out.push({
          idx: out.length,
          id: "a4up-" + it.idx,
          name: it.name,
          embedUrl: playUrl,
          url: playUrl,
          type: "embed",
          quality: it.quality,
          directUrl: "",
          qualities: [],
          headers: { "Referer": episodeUrl, "User-Agent": userAgent }
        });
      }
      return out;
    } catch (e) {
      if (isFatalTransportError(e)) throw e;
    }
    return out;
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      try {
        var page = (args && args.page) || 1;
        if (page === 1) {
          var html = await fetchHtml(baseUrl + "/home8/");
          var cards = await parseAnimeCards(html);
          if (!cards.length) {
            cards = await parseAnimeCards(await fetchHtml(baseUrl + "/"));
          }
          return cards;
        }
        var listHtml = await fetchHtml(baseUrl + "/قائمة-الانمي/page/" + page + "/");
        return await parseAnimeCards(listHtml);
      } catch (e) {
        if (isFatalTransportError(e)) throw e;
        return [];
      }
    },

    async search(args) {
      try {
        var query = (args && args.query) || "";
        if (!query.trim()) return [];
        var page = (args && args.page) || 1;
        var url = page === 1
          ? baseUrl + "/?s=" + encodeURIComponent(query)
          : baseUrl + "/page/" + page + "/?s=" + encodeURIComponent(query);
        return await parseAnimeCards(await fetchHtml(url));
      } catch (e) {
        if (isFatalTransportError(e)) throw e;
        return [];
      }
    },

    async getMangaDetails(args) {
      var url = makeAbsolute((args && args.url) || "");
      try {
        if (url.indexOf("/episode/") !== -1) {
          var parent = await resolveParentAnime(url);
          if (parent) {
            var details = await parseAnimeDetails(await fetchHtml(parent), parent);
            details.originalUrl = parent;
            return details;
          }
          var epHtml = await fetchHtml(url);
          var epTitle = "";
          try {
            epTitle = cleanTitle(await api.cssText(epHtml, ".main-section h3")) || url;
          } catch (e) {
            epTitle = url;
          }
          return {
            title: epTitle,
            coverUrl: "",
            description: "",
            genres: [],
            status: "",
            chapters: [{
              number: parseEpisodeNumber(url),
              title: epTitle,
              url: url,
              views: 0,
              isLocked: false,
              date: "",
              isFiller: false,
              thumbnailUrl: null,
              durationSeconds: null,
              servers: []
            }],
            originalUrl: url,
            hasMoreChapters: false,
            lastFetchedPage: 1,
            contentType: "anime"
          };
        }
        return await parseAnimeDetails(await fetchHtml(url), url);
      } catch (e) {
        if (isFatalTransportError(e)) throw e;
        return {
          title: "غير معروف",
          coverUrl: "",
          description: "",
          genres: [],
          status: "",
          chapters: [],
          originalUrl: url,
          hasMoreChapters: false,
          lastFetchedPage: 1,
          contentType: "anime"
        };
      }
    },

    async getChapterPages() {
      return [];
    },

    async getChapterContent(args) {
      try {
        var url = makeAbsolute((args && args.url) || "");
        if (url.indexOf("/episode/") !== -1) {
          var servers = await this.getEpisodeServers({ url: url });
          return { kind: "video", servers: servers };
        }
        return { kind: "image", imageUrls: [] };
      } catch (e) {
        if (isFatalTransportError(e)) throw e;
        return { kind: "image", imageUrls: [] };
      }
    },

    async getEpisodeServers(args) {
      try {
        var url = makeAbsolute((args && args.url) || "");
        if (!url) return [];
        var html = await fetchHtml(url);
        return await decodeEpisodeServers(html, url);
      } catch (e) {
        if (isFatalTransportError(e)) throw e;
        return [];
      }
    },

    async resolveServer(args) {
      try {
        var serverUrl = makeAbsolute((args && (args.serverUrl || args.url)) || "");
        if (!serverUrl) return null;
        var ref = serverUrl;
        var headers = {
          "User-Agent": userAgent,
          "Referer": ref,
          "Accept": "*/*",
          "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
        };
        var dead = ["share4max", "rubyvidhub", "streamruby", "hgcloud",
          "yonaplay", "soraplay", "fembed", "uptostream", "jawcloud",
          "streamvid", "streamhub", "highstream", "vidlox", "tune.pk",
          "krakenfiles", "pixeldrain"];
        var u = serverUrl.toLowerCase();
        for (var di = 0; di < dead.length; di++) {
          if (u.indexOf(dead[di]) !== -1) return null;
        }
        var bud = { n: 6 };
        var direct = "";
        var quals = [];
        if (isS1S2("", serverUrl)) {
          var s1 = await resolveS1S2(serverUrl, bud);
          if (s1 && s1.qualities && s1.qualities.length) {
            quals = s1.qualities;
            direct = quals[0].url;
          }
        } else if (u.indexOf("mp4upload.com") !== -1) {
          direct = await resolveMp4Upload(serverUrl, bud);
        } else if (u.indexOf("uqload") !== -1) {
          var uq = await resolveUqload(serverUrl, bud);
          if (uq && uq.url) {
            if (uq.qualities && uq.qualities.length) quals = uq.qualities;
            direct = uq.url;
          }
        } else if (u.indexOf("playmogo") !== -1 || u.indexOf("dood") !== -1 ||
          u.indexOf("d0000d") !== -1 || u.indexOf("do0od") !== -1 ||
          u.indexOf("ds2play") !== -1 || u.indexOf("dsvplay") !== -1 ||
          u.indexOf("myvidplay") !== -1) {
          direct = await resolveDood(serverUrl, bud);
        } else if (u.indexOf("voe.") !== -1) {
          var vo = await resolveVoe(serverUrl, bud);
          if (vo && vo.url) {
            if (vo.qualities && vo.qualities.length) quals = vo.qualities;
            direct = vo.url;
          }
        } else if (u.indexOf("videa.hu") !== -1) {
          direct = await resolveVideaEmbed(serverUrl, bud);
        } else if (u.indexOf("4shared.com") !== -1) {
          direct = await resolve4sharedPage(serverUrl, bud);
        } else if (u.indexOf("vidbem") !== -1 || u.indexOf("filemoon") !== -1 ||
          u.indexOf("vidhide") !== -1 || u.indexOf("streamwish") !== -1 ||
          u.indexOf("swish") !== -1 || u.indexOf("earnvids") !== -1 ||
          u.indexOf("minochinos") !== -1 || u.indexOf("hglink") !== -1 ||
          u.indexOf("smoothpre") !== -1 || u.indexOf("premilkyway") !== -1) {
          direct = await resolveVidbem(serverUrl, bud);
        } else if (u.indexOf("drive.google") !== -1) {
          if (await driveAlivePage(serverUrl, bud)) {
            return { url: serverUrl, type: "embed", headers: headers };
          }
        }
        if (direct || quals.length) {
          var qh = [];
          for (var qi = 0; qi < quals.length; qi++) {
            var q = quals[qi];
            qh.push({
              label: q.label,
              url: q.url,
              height: q.height || 0,
              isDefault: qi === 0,
              headers: mergeHeaders(headers, {})
            });
            rememberMedia(q.url, ref);
          }
          if (!direct) direct = qh[0].url;
          if (direct) rememberMedia(direct, ref);
          return {
            url: direct,
            type: (quals.length || direct.indexOf(".m3u8") !== -1) ? "m3u8" : "mp4",
            qualities: qh,
            headers: headers
          };
        }
        // Honest embed passthrough: the app's extractors own megamax,
        // mega, vk and vikingfile; unresolved hosts fall back to generic.
        return { url: serverUrl, type: "embed", headers: headers };
      } catch (e) {
        if (isFatalTransportError(e)) throw e;
        return null;
      }
    },

    async getFilteredManga(args) {
      try {
        var page = (args && args.page) || 1;
        var genre = cleanTitle((args && args.genre) || "");
        var type = cleanTitle((args && args.type) || "");
        var status = cleanTitle((args && args.status) || "");
        var base = baseUrl;
        if (genre) {
          base = baseUrl + "/anime-genre/" + taxonomySlug(genre) + "/";
        } else if (type) {
          var t = type.toLowerCase();
          var slug = t.indexOf("movie") !== -1 || type.indexOf("فيلم") !== -1 ? "movie-3"
            : t.indexOf("tv") !== -1 ? "tv2"
            : t.indexOf("ova") !== -1 ? "ova"
            : t.indexOf("ona") !== -1 ? "ona"
            : t.indexOf("special") !== -1 ? "special" : "tv2";
          base = baseUrl + "/anime-type/" + slug + "/";
        } else if (status) {
          base = baseUrl + "/anime-status/" + taxonomySlug(status) + "/";
        } else {
          base = baseUrl + "/قائمة-الانمي/";
        }
        var url = page > 1 ? base.replace(/\/+$/, "") + "/page/" + page + "/" : base;
        return await parseAnimeCards(await fetchHtml(url));
      } catch (e) {
        return [];
      }
    },

    async getGenresAndTypes() {
      return { genres: defaultGenres, types: defaultTypes };
    },

    async fetchMoreChapters() {
      return null;
    },

    getImageHeaders() {
      return {
        "User-Agent": userAgent,
        "Referer": lastPageUrl || baseUrl + "/",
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
