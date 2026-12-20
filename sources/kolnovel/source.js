// HunterToon JS source for kolnovel.com (ملوك الروايات / KolNovel).
// WordPress "starless" theme: the app/v2 REST API serves the catalog and the
// reader, while the series page (SSR) carries the chapter index and the
// per-page AJAX nonce used to page through it.
function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://kolnovel.com").replace(/\/+$/, "");
  var apiBase = baseUrl + "/wp-json/app/v2";
  // No User-Agent here: the app fingerprint/profile identity flows through.
  var headers = {
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
    "Referer": baseUrl + "/"
  };
  var htmlHeaders = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
    "Referer": baseUrl + "/",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "same-origin",
    "Upgrade-Insecure-Requests": "1"
  };
  var FILTER_SCAN_PAGES = 5;
  var GENRES = ["أكشن", "إثارة", "انتقام", "ايسيكاي", "الخيال العلمي", "بطل شرير", "بناء مملكة", "تدريب", "تقمص شخصيات", "تناسخ", "جريمة", "جوسي", "حروب", "حريم", "حياة مدرسية", "خارق للطبيعة", "خيال", "دراما", "دموي", "رعب", "رومانسي", "سحر", "سوداوي", "سياسة", "سينن", "شريحة من الحياة", "شونين", "شيانشيا", "ظواهر خارقة للطبيعة", "عسكري", "غموض", "فان فيكشن", "فانتازيا", "فنون القتال", "فنون قتال", "قوى خارقة", "كوميدي", "كوميديا", "مأساوي", "مؤامرة", "ما بعد الكارثة", "مضاد البطل", "مغامرة", "مكر و خداع", "ناضج", "نظام", "نفسي"];

  function clean(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }

  function abs(url) {
    if (!url) return "";
    url = String(url).replace(/&amp;/g, "&").trim();
    if (!url || url.indexOf("data:image") === 0) return "";
    if (url.indexOf("//") === 0) return "https:" + url;
    if (url.indexOf("http://") === 0) return "https://" + url.substring(7);
    if (url.indexOf("https://") === 0) return url;
    if (url.charAt(0) === "/") return baseUrl + url;
    return baseUrl + "/" + url;
  }

  var NAMED_ENTITIES = {
    amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ",
    ldquo: "\u201C", rdquo: "\u201D", lsquo: "\u2018", rsquo: "\u2019",
    hellip: "\u2026", mdash: "\u2014", ndash: "\u2013"
  };

  function codePoint(cp) {
    if (!isFinite(cp) || cp <= 0 || cp > 0x10ffff) return "";
    if (cp > 0xffff) {
      var v = cp - 0x10000;
      return String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
    }
    return String.fromCharCode(cp);
  }

  function decodeEntities(value) {
    return String(value == null ? "" : value)
      .replace(/&#x([0-9a-fA-F]+);/g, function (m, hex) { return codePoint(parseInt(hex, 16)); })
      .replace(/&#(\d+);/g, function (m, dec) { return codePoint(parseInt(dec, 10)); })
      .replace(/&([a-zA-Z]+);/g, function (m, name) {
        var lower = name.toLowerCase();
        return NAMED_ENTITIES[lower] === undefined ? m : NAMED_ENTITIES[lower];
      });
  }

  function stripHtml(value) {
    return decodeEntities(String(value == null ? "" : value)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li)>/gi, "\n")
      .replace(/<[^>]*>/g, ""))
      .replace(/[ \t\u00A0]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  // The reader hands the app an HTML fragment (parseNovelHtmlToRows), so the
  // body keeps its <p>/<strong> structure; only scripts/styles are removed.
  function cleanChapterHtml(value) {
    return String(value == null ? "" : value)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .trim();
  }

  function firstGroup(re, html) {
    var m = String(html == null ? "" : html).match(re);
    return m && m[1] !== undefined ? m[1] : "";
  }

  async function fetchText(url, hdrs) {
    if (api.http) {
      var res = await api.http(url, { method: "GET", headers: hdrs || htmlHeaders });
      if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : 0) + " for " + url);
      return res.body || "";
    }
    var text = await api.fetchText(url, hdrs || htmlHeaders);
    if (!text) throw new Error("Empty response: " + url);
    return text;
  }

  async function getJson(url) {
    return JSON.parse(await fetchText(url, headers) || "{}");
  }

  function toNovel(item) {
    item = item || {};
    var title = clean(decodeEntities(item.title));
    if (!title) return null;
    var detailUrl = abs(item.url || (item.slug ? baseUrl + "/series/" + item.slug + "/" : ""));
    if (!detailUrl) return null;
    return {
      title: title,
      coverUrl: abs(item.cover_url || ""),
      detailUrl: detailUrl,
      contentType: "novel"
    };
  }

  function cardsOf(items) {
    var out = [];
    for (var i = 0; i < (items || []).length; i++) {
      var card = toNovel(items[i]);
      if (card) out.push(card);
    }
    return out;
  }

  // The discover cursor is opaque and strictly sequential: page N is only
  // reachable by following meta.next_cursor from page 1 (a numeric offset
  // answer is 400 invalid_cursor). Cursors are cached per query so load-more
  // continues the walk instead of restarting it; a repeated or stale page
  // number restarts (pull-to-refresh always asks for page 1 again).
  var cursorState = {};

  function discoverUrl(params, cursor) {
    var qs = [];
    for (var k in params) {
      if (params[k] !== null && params[k] !== undefined && params[k] !== "") {
        qs.push(encodeURIComponent(k) + "=" + encodeURIComponent(String(params[k])));
      }
    }
    if (cursor) qs.push("cursor=" + encodeURIComponent(cursor));
    var url = apiBase + "/discover";
    if (qs.length) url += "?" + qs.join("&");
    return url;
  }

  async function discoverPage(key, params, page) {
    if (!page || page < 1) page = 1;
    var st = cursorState[key];
    if (!st || page <= st.pages) st = { cursor: null, pages: 0 };
    var items = [];
    while (st.pages < page) {
      if (st.pages > 0 && !st.cursor) break; // no next_cursor: catalog ended
      var json = await getJson(discoverUrl(params, st.cursor));
      var meta = (json && json.meta) || {};
      st.pages++;
      st.cursor = meta.next_cursor || null;
      if (st.pages === page) items = (json && json.data) || [];
    }
    cursorState[key] = st;
    return items;
  }

  // Genre filtering has no server-side support (discover ignores genre
  // params), so the catalog is scanned page by page and matched client side.
  var filterState = {};

  async function filteredCards(genre, page) {
    var st = filterState[genre] || { items: [], pages: 0, seen: {} };
    var want = page * 30;
    while (st.items.length < want && st.pages < FILTER_SCAN_PAGES) {
      var items = await discoverPage("filter:" + genre, {}, st.pages + 1);
      if (!items.length) break;
      st.pages++;
      for (var i = 0; i < items.length; i++) {
        var gs = (items[i] && items[i].genres) || [];
        var keep = false;
        for (var g = 0; g < gs.length; g++) {
          if (clean(gs[g] && gs[g].name) === genre) { keep = true; break; }
        }
        if (!keep) continue;
        var card = toNovel(items[i]);
        if (card && !st.seen[card.detailUrl]) {
          st.seen[card.detailUrl] = true;
          st.items.push(card);
        }
      }
    }
    filterState[genre] = st;
    var start = (page - 1) * 30;
    return st.items.slice(start, start + 30);
  }

  function mapStatus(value) {
    var v = clean(value);
    if (!v) return "";
    if (/^ongoing$/i.test(v)) return "مستمرة";
    if (/^(completed|complete)$/i.test(v)) return "مكتملة";
    return v;
  }

  // Series page chapter rows: <li data-kol-chapter-row data-chapter-id="...">
  // with the number, title, volume, views and date inline.
  function parseChapterRows(html) {
    var out = [];
    var re = /<li\b[^>]*data-kol-chapter-row[^>]*>[\s\S]*?<\/li>/g;
    var m;
    while ((m = re.exec(String(html == null ? "" : html)))) {
      var row = m[0];
      var id = firstGroup(/data-chapter-id="(\d+)"/, row) || firstGroup(/data-ID="(\d+)"/, row);
      if (!id) continue;
      var url = abs(firstGroup(/<a[^>]+href="([^"]+)"/, row));
      if (!url) continue;
      var number = clean(decodeEntities(firstGroup(/data-kol-chapter-number="([^"]*)"/, row)));
      if (!number) number = clean(decodeEntities(firstGroup(/kol-series-chapter__numeral[^>]*title="([^"]*)"/, row)));
      if (!number) {
        var sr = row.match(/فصل\s*(\d+)/);
        number = sr ? sr[1] : "";
      }
      var title = clean(stripHtml(firstGroup(/<span[^>]*data-kol-chapter-title[^>]*>([\s\S]*?)<\/span>/, row)));
      if (!title) title = number ? "الفصل " + number : "";
      var views = parseInt(clean(decodeEntities(firstGroup(/kol-series-chapter__views-count[^>]*>([\s\S]*?)<\/span>/, row))).replace(/[^\d]/g, ""), 10);
      var date = clean(decodeEntities(firstGroup(/<time[^>]*>([\s\S]*?)<\/time>/, row))) ||
        clean(firstGroup(/<time[^>]+datetime="([^"]+)"/, row));
      out.push({
        number: number,
        title: title,
        views: isNaN(views) ? 0 : views,
        url: url,
        isLocked: false,
        date: date
      });
    }
    return out;
  }

  function ajaxUrl(nonce, seriesId, page) {
    return baseUrl + "/wp-admin/admin-ajax.php?action=kol_series_volume_chapters" +
      "&nonce=" + encodeURIComponent(nonce) +
      "&series_id=" + encodeURIComponent(seriesId) +
      "&volume=__kol_all__&page=" + page +
      "&anchor_id=0&search=&order=newest&translators=1";
  }

  async function chapterPageHtml(nonce, seriesId, seriesUrl, page) {
    if (nonce && seriesId) {
      return ((((await getJson(ajaxUrl(nonce, seriesId, page))) || {}).data) || {}).html || "";
    }
    return await fetchText(seriesUrl + (seriesUrl.indexOf("?") === -1 ? "?" : "&") +
      "chapter_volume=__kol_all__&chapter_order=newest&chapter_page=" + page, htmlHeaders);
  }

  // Page 1 is already in the series HTML; the rest comes from the chapter
  // AJAX index (24 rows per page) or, without a nonce, from the same
  // ?chapter_page= pagination the site's own links use.
  async function getChapterList(seriesUrl, html) {
    var rows = parseChapterRows(html);
    var seriesId = firstGroup(/data-post-id="(\d+)"/, html) || firstGroup(/data-kol-series-id="(\d+)"/, html);
    var nonce = firstGroup(/data-kol-volume-nonce="([^"]+)"/, html);
    var pages = parseInt(firstGroup(/<details[^>]*data-kol-chapter-volume="__kol_all__"[^>]*data-kol-volume-pages="(\d+)"/, html), 10);

    if (isNaN(pages) && nonce && seriesId) {
      var probe = ((await getJson(ajaxUrl(nonce, seriesId, 1))) || {}).data || {};
      pages = parseInt(probe.pages, 10) || 1;
      if (!rows.length) rows = parseChapterRows(probe.html || "");
    }
    if (isNaN(pages) || pages < 1) pages = 1;

    // Small parallel batches: a 700-chapter series is 30 pages and one
    // runtime invoke is capped at 35s, so serial fetching would time out.
    var CHUNK = 5;
    for (var start = 2; start <= pages; start += CHUNK) {
      var batch = [];
      for (var p = start; p <= pages && p < start + CHUNK; p++) batch.push(p);
      var pageHtmls = await Promise.all(batch.map(function (n) {
        return chapterPageHtml(nonce, seriesId, seriesUrl, n);
      }));
      for (var bi = 0; bi < pageHtmls.length; bi++) {
        rows = rows.concat(parseChapterRows(pageHtmls[bi]));
      }
    }

    var seen = {};
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      if (seen[rows[i].url]) continue;
      seen[rows[i].url] = true;
      out.push(rows[i]);
    }
    out.sort(function (a, b) { return (parseInt(b.number, 10) || 0) - (parseInt(a.number, 10) || 0); });
    return out;
  }

  function chapterIdFromUrl(url) {
    var path = String(url == null ? "" : url).split(/[?#]/)[0];
    var m = path.match(/(\d{2,})\/?$/);
    return m ? m[1] : "";
  }

  // The reader entry title is "<novel> <number>"; the real chapter heading is
  // the first block of the body ("الفصل 107: <title>").
  function chapterTitleOf(html) {
    var m = String(html == null ? "" : html).match(/<(p|h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/);
    if (!m) return "";
    var head = clean(stripHtml(m[2]));
    var t = head.match(/^الفصل\s*\d+\s*[:：]\s*(.+)$/);
    return t ? clean(t[1]) : "";
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      var page = (args && args.page) || 1;
      return cardsOf(await discoverPage("home", {}, page));
    },

    async search(args) {
      var q = clean((args && args.query) || "");
      if (!q) return [];
      var page = (args && args.page) || 1;
      return cardsOf(await discoverPage("q:" + q, { q: q }, page));
    },

    async getFilteredManga(args) {
      var genre = clean((args && args.genre) || "");
      var page = (args && args.page) || 1;
      if (!genre) return cardsOf(await discoverPage("home", {}, page));
      return filteredCards(genre, page);
    },

    async getMangaDetails(args) {
      var url = abs((args && args.url) || "");
      if (!url) throw new Error("missing novel url");
      var html = await fetchText(url, htmlHeaders);
      var seriesId = firstGroup(/data-post-id="(\d+)"/, html) || firstGroup(/data-kol-series-id="(\d+)"/, html);
      var meta = null;
      if (seriesId) {
        try {
          meta = ((await getJson(apiBase + "/titles/" + seriesId)) || {}).data || null;
        } catch (e) {
          meta = null;
        }
      }

      var title = clean(stripHtml(firstGroup(/<h1[^>]*kol-series-dossier__title[^>]*>([\s\S]*?)<\/h1>/, html)));
      if (!title && meta) title = clean(meta.title);

      var cover = abs(firstGroup(/<div[^>]*kol-series-dossier__cover[^>]*>[\s\S]*?<img[^>]*src="([^"]+)"/, html));
      if (!cover && meta) cover = abs(meta.cover_url);
      if (!cover) cover = abs(firstGroup(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/, html));

      var description = meta ? clean(stripHtml(meta.description)) : "";
      if (!description) {
        description = stripHtml(firstGroup(/<div[^>]*data-kol-synopsis-body[^>]*>([\s\S]*?)<\/div>/, html));
      }

      var genres = [];
      if (meta && meta.genres) {
        for (var gi = 0; gi < meta.genres.length; gi++) {
          var gname = clean(meta.genres[gi] && meta.genres[gi].name);
          if (gname && genres.indexOf(gname) === -1) genres.push(gname);
        }
      }
      if (!genres.length) {
        var gre = /<a[^>]+href="[^"]*\/genre\/[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
        var gm;
        while ((gm = gre.exec(html))) {
          var gtext = clean(stripHtml(gm[1]));
          if (gtext && genres.indexOf(gtext) === -1) genres.push(gtext);
        }
      }

      var status = mapStatus(meta ? meta.status : "");
      if (!status) {
        status = clean(stripHtml(firstGroup(/<dt[^>]*>\s*الحالة\s*<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/, html)));
      }
      var year = meta ? clean(meta.year) : "";

      var chapters = await getChapterList(url, html);
      var declared = meta ? parseInt(meta.chapter_count, 10) : 0;
      return {
        title: title,
        coverUrl: cover,
        description: description,
        genres: genres,
        chapters: chapters,
        originalUrl: url,
        hasMoreChapters: !isNaN(declared) && declared > chapters.length,
        lastFetchedPage: 1,
        year: year,
        status: status,
        contentType: "novel"
      };
    },

    async fetchMoreChapters() { return null; },

    async getChapterPages() { return []; },

    async getChapterContent(args) {
      var url = abs((args && args.url) || "");
      var chapterId = chapterIdFromUrl(url);
      if (!chapterId) throw new Error("bad chapter url: " + url);

      var content = "";
      try {
        var entry = (((await getJson(apiBase + "/reader/" + chapterId)) || {}).data || {}).entry || {};
        content = cleanChapterHtml(entry.content || "");
      } catch (e) {
        content = "";
      }
      if (!stripHtml(content)) {
        // Reader API empty or unavailable: read the chapter page body instead.
        var pageHtml = await fetchText(url, htmlHeaders);
        content = cleanChapterHtml(await api.cssHtml(pageHtml, "#kol_content"));
      }
      if (!stripHtml(content)) return { kind: "text", chapterTitle: "", textContent: "" };

      return { kind: "text", chapterTitle: chapterTitleOf(content), textContent: content };
    },

    async getGenresAndTypes() {
      return { genres: GENRES, types: ["novel"] };
    },

    getImageHeaders() {
      return {
        "Referer": baseUrl + "/",
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
      };
    },

    sanitizeCoverUrl(args) {
      return abs((args && args.url) || "");
    }
  };
}

if (typeof module !== "undefined") module.exports = { createSource: createSource };
