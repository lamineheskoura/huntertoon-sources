// MangaDex (mangadex.org) - English manga / manhwa / manhua source.
//
// The source drives the public MangaDex API (api.mangadex.org). Every list,
// search and filter is restricted to safe titles that have English chapters:
//
//   GET /manga?contentRating[]=safe&availableTranslatedLanguage[]=en
//              &hasAvailableChapters=true
//   GET /manga?title=<q> (same filters)          search
//   GET /manga?includedTags[]=<tag>&...           genre filter
//   GET /manga?originalLanguage[]=<lang>&...      type filter
//   GET /manga/tag                                genre taxonomy
//   GET /manga/<id>?includes[]=cover_art          details
//   GET /manga/<id>/feed?translatedLanguage[]=en  chapters
//   GET /at-home/server/<chapterId>               reader pages
//
// Boys' Love, Girls' Love, Incest, Loli and Shota are excluded from every
// request and re-checked on the details (the app's Block Filter keeps the
// final say). Chapters that MangaDex only links to on an official publisher
// are listed as locked - MangaDex serves no page images for them.
//
// MangaDex asks every client for an honest, non-browser User-Agent and
// answers a browser-like one with a bot challenge, so the source sends its
// own UA on both the API and the cover host.
function createSource(api, config) {
  var baseUrl = "https://mangadex.org";
  var apiBase = "https://api.mangadex.org";
  var uploadsBase = "https://uploads.mangadex.org";
  var userAgent = "HunterToon/1.0 (https://github.com/lamineheskoura/huntertoon-sources)";
  var PAGE_SIZE = 24;
  var CHAPTERS_PER_PAGE = 100;

  var TYPES = ["manhwa", "manga", "manhua"];
  var TYPE_LANGUAGE = { manhwa: "ko", manga: "ja", manhua: "zh" };

  // Server-side exclusions for every list/search/filter call.
  var EXCLUDED_TAGS = [
    "5920b825-4181-4a17-beeb-9918b0ff7a30", // Boys' Love
    "a3c67850-4684-404e-9b7f-c69850ee5da6", // Girls' Love
    "5bd0e105-4481-44ca-b6e7-7544da56b1a3", // Incest
    "2d1f5d56-a1e5-4d0d-a961-2193588b08ec", // Loli
    "ddefd648-5140-4e5f-ba18-4eca4071d19b"  // Shota
  ];
  var BLOCKED_NAMES = {
    boyslove: 1, girlslove: 1, yaoi: 1, yuri: 1,
    shounenai: 1, shoujoai: 1, bara: 1,
    incest: 1, loli: 1, shota: 1
  };

  var requestHeaders = {
    "User-Agent": userAgent,
    "Accept": "application/json"
  };

  // the tag list is fetched at most once per source instance
  var tagCache = null;

  function plain(value) {
    return String(value == null ? "" : value)
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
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

  async function fetchJson(url) {
    var res = await api.http(url, { method: "GET", headers: requestHeaders });
    if (!res || !res.ok) {
      var status = res ? res.status : 0;
      if (status === 429) {
        var retry = parseInt(header(res, "retry-after"), 10);
        if (!(retry > 0)) {
          var epoch = parseInt(header(res, "x-ratelimit-retry-after"), 10);
          var nowSeconds = api && api.now ? Math.floor(api.now() / 1000) : Math.floor(Date.now() / 1000);
          if (epoch > 0) retry = Math.max(0, epoch - nowSeconds);
        }
        throw new Error(
          "rate_limited: " + url + " (HTTP 429" + (retry > 0 ? ", " + retry + "s" : "") + ")"
        );
      }
      throw new Error("HTTP " + status + " for " + url);
    }
    try {
      return JSON.parse(res.body || "{}");
    } catch (e) {
      throw new Error("Bad JSON: " + url);
    }
  }

  function normalizedName(name) {
    return String(name == null ? "" : name).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function titleOf(attrs) {
    var title = (attrs && attrs.title) || {};
    var value = title.en || "";
    var alts = (attrs && attrs.altTitles) || [];
    var i;
    if (!value) {
      for (i = 0; i < alts.length; i++) {
        if (alts[i] && alts[i].en) { value = alts[i].en; break; }
      }
    }
    if (!value) {
      for (var key in title) {
        if (title[key]) { value = title[key]; break; }
      }
    }
    if (!value) {
      for (i = 0; i < alts.length; i++) {
        var alt = alts[i] || {};
        for (var altKey in alt) {
          if (alt[altKey]) { value = alt[altKey]; break; }
        }
        if (value) break;
      }
    }
    return plain(value);
  }

  function descriptionOf(attrs) {
    var map = (attrs && attrs.description) || {};
    var value = map.en || "";
    if (!value) {
      for (var key in map) {
        if (map[key]) { value = map[key]; break; }
      }
    }
    return String(value == null ? "" : value)
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\*\*|__/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function coverOf(manga, size) {
    var relationships = (manga && manga.relationships) || [];
    for (var i = 0; i < relationships.length; i++) {
      var rel = relationships[i] || {};
      var attrs = rel.attributes || {};
      if (rel.type === "cover_art" && attrs.fileName) {
        return uploadsBase + "/covers/" + manga.id + "/" + encodeURIComponent(attrs.fileName) + "." + size + ".jpg";
      }
    }
    return "";
  }

  function genreNames(tags) {
    var out = [];
    for (var i = 0; i < (tags || []).length; i++) {
      var name = tags[i] && tags[i].attributes && tags[i].attributes.name && tags[i].attributes.name.en;
      if (name) out.push(plain(name));
    }
    return out;
  }

  function hasBlockedTag(tags) {
    var names = genreNames(tags);
    for (var i = 0; i < names.length; i++) {
      if (BLOCKED_NAMES[normalizedName(names[i])]) return true;
    }
    return false;
  }

  function isSafe(manga) {
    return !!(manga && manga.attributes && manga.attributes.contentRating === "safe");
  }

  function mangaIdFromUrl(url) {
    var value = String(url || "");
    var m = value.match(/\/title\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (!m) m = value.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    return m ? m[1] : "";
  }

  function chapterIdFromUrl(url) {
    var value = String(url || "");
    var m = value.match(/\/chapter\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (!m) m = value.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    return m ? m[1] : "";
  }

  function listUrl(page, order, extra) {
    var p = Math.max(1, parseInt(page, 10) || 1);
    var url =
      apiBase + "/manga?limit=" + PAGE_SIZE +
      "&offset=" + ((p - 1) * PAGE_SIZE) +
      "&contentRating[]=safe" +
      "&availableTranslatedLanguage[]=en" +
      "&hasAvailableChapters=true" +
      "&includes[]=cover_art";
    if (order) url += "&order[" + order + "]=desc";
    for (var i = 0; i < EXCLUDED_TAGS.length; i++) {
      url += "&excludedTags[]=" + EXCLUDED_TAGS[i];
    }
    return url + (extra || "");
  }

  function toItems(payload) {
    var data = (payload && payload.data) || [];
    var out = [];
    for (var i = 0; i < data.length; i++) {
      var manga = data[i];
      if (!manga || !manga.attributes) continue;
      if (!isSafe(manga) || hasBlockedTag(manga.attributes.tags)) continue;
      var title = titleOf(manga.attributes);
      if (!title) continue;
      out.push({
        title: title,
        coverUrl: coverOf(manga, "256"),
        detailUrl: baseUrl + "/title/" + manga.id,
        contentType: "manga"
      });
    }
    return out;
  }

  async function loadTags() {
    if (tagCache) return tagCache;
    var payload = await fetchJson(apiBase + "/manga/tag");
    var data = (payload && payload.data) || [];
    var tags = [];
    for (var i = 0; i < data.length; i++) {
      var attrs = data[i].attributes || {};
      var name = attrs.name && attrs.name.en;
      if (!name || BLOCKED_NAMES[normalizedName(name)]) continue;
      tags.push({ id: data[i].id, name: plain(name), group: attrs.group || "" });
    }
    tagCache = tags;
    return tags;
  }

  function genreId(name, tags) {
    var want = normalizedName(name);
    for (var i = 0; i < tags.length; i++) {
      if (normalizedName(tags[i].name) === want) return tags[i].id;
    }
    return "";
  }

  // The app parses these errors: let them through instead of hiding them in
  // an empty grid (the reader then shows the 429 wait or clears cookies).
  function browseFailed(e) {
    var message = String((e && e.message) || e);
    if (/^(rate_limited:|HTTP 403|waf_block|cloudflare_blocked)/.test(message)) throw e;
    return [];
  }

  function feedUrl(mangaId, page) {
    var p = Math.max(1, parseInt(page, 10) || 1);
    return (
      apiBase + "/manga/" + mangaId + "/feed?limit=" + CHAPTERS_PER_PAGE +
      "&offset=" + ((p - 1) * CHAPTERS_PER_PAGE) +
      "&translatedLanguage[]=en" +
      "&order[chapter]=desc"
    );
  }

  function chapterKey(chapter) {
    var attrs = chapter.attributes || {};
    return (attrs.volume || "") + "|" +
      (attrs.chapter != null && String(attrs.chapter) !== "" ? String(attrs.chapter) : chapter.id);
  }

  function chapterEntry(chapter, locked) {
    var attrs = chapter.attributes || {};
    var date = attrs.readableAt || attrs.publishAt || "";
    return {
      number: attrs.chapter != null ? String(attrs.chapter) : "",
      title: plain(attrs.title || ""),
      url: baseUrl + "/chapter/" + chapter.id,
      views: 0,
      isLocked: !!locked,
      date: date ? String(date).slice(0, 10) : "",
      thumbnailUrl: ""
    };
  }

  function mapChapters(payload) {
    var data = (payload && payload.data) || [];
    var seen = {};
    var internal = [];
    var external = [];
    var i;
    for (i = 0; i < data.length; i++) {
      var chapter = data[i];
      var attrs = (chapter && chapter.attributes) || {};
      if (!chapter || !chapter.id) continue;
      if (attrs.externalUrl || attrs.isUnavailable) continue;
      if (!(Number(attrs.pages) > 0)) continue;
      var key = chapterKey(chapter);
      if (seen[key]) continue;
      seen[key] = 1;
      internal.push(chapterEntry(chapter, false));
    }
    // Chapters that only exist as an official publisher link carry no pages;
    // they stay visible but locked so the reader never opens an empty one.
    for (i = 0; i < data.length; i++) {
      var ext = data[i];
      var extAttrs = (ext && ext.attributes) || {};
      if (!ext || !ext.id || !extAttrs.externalUrl || extAttrs.isUnavailable) continue;
      var extKey = chapterKey(ext);
      if (seen[extKey]) continue;
      seen[extKey] = 1;
      external.push(chapterEntry(ext, true));
    }
    var out = internal.concat(external);
    out.sort(function (a, b) {
      var av = parseFloat(a.number);
      var bv = parseFloat(b.number);
      if (isNaN(av)) av = -1;
      if (isNaN(bv)) bv = -1;
      return bv - av;
    });
    return out;
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      try {
        var page = (args && args.page) || 1;
        return toItems(await fetchJson(listUrl(page, "latestUploadedChapter")));
      } catch (e) {
        return browseFailed(e);
      }
    },

    async search(args) {
      try {
        var query = String((args && args.query) || "").trim();
        if (!query) return [];
        var page = (args && args.page) || 1;
        return toItems(await fetchJson(listUrl(page, "", "&title=" + encodeURIComponent(query))));
      } catch (e) {
        return browseFailed(e);
      }
    },

    async getFilteredManga(args) {
      try {
        var page = (args && args.page) || 1;
        var genre = (args && args.genre) || "";
        var type = (args && args.type) || "";
        var extra = "";
        if (genre) {
          var tags = await loadTags();
          var tagId = genreId(genre, tags);
          if (!tagId) return [];
          extra += "&includedTags[]=" + tagId;
        }
        if (type) {
          var language = TYPE_LANGUAGE[String(type).toLowerCase()];
          if (!language) return [];
          extra += "&originalLanguage[]=" + language;
        }
        return toItems(await fetchJson(listUrl(page, "latestUploadedChapter", extra)));
      } catch (e) {
        return browseFailed(e);
      }
    },

    async getGenresAndTypes() {
      try {
        var tags = await loadTags();
        var genres = [];
        var seen = {};
        for (var i = 0; i < tags.length; i++) {
          if (tags[i].group !== "genre" || seen[tags[i].name]) continue;
          seen[tags[i].name] = true;
          genres.push(tags[i].name);
        }
        if (genres.length) return { genres: genres, types: TYPES.slice() };
      } catch (e) {}
      return { genres: [], types: TYPES.slice() };
    },

    async getMangaDetails(args) {
      var url = String((args && args.url) || "");
      var mangaId = mangaIdFromUrl(url);
      if (!mangaId) throw new Error("Bad manga url: " + url);
      var payload = await fetchJson(apiBase + "/manga/" + mangaId + "?includes[]=cover_art");
      var manga = payload && payload.data;
      if (!manga || !manga.attributes) throw new Error("Manga not found: " + mangaId);
      if (!isSafe(manga) || hasBlockedTag(manga.attributes.tags)) {
        throw new Error("blocked_content: " + url);
      }
      var attrs = manga.attributes;
      var chapters = await fetchJson(feedUrl(mangaId, 1));
      var originalLanguage = attrs.originalLanguage || "";
      var type = originalLanguage === "ko" ? "manhwa"
        : originalLanguage === "ja" ? "manga"
        : (originalLanguage === "zh" || originalLanguage === "zh-hk") ? "manhua"
        : "manga";
      return {
        title: titleOf(attrs),
        coverUrl: coverOf(manga, "512"),
        description: descriptionOf(attrs),
        genres: genreNames(attrs.tags),
        chapters: mapChapters(chapters),
        originalUrl: baseUrl + "/title/" + mangaId,
        hasMoreChapters: (chapters.total || 0) > CHAPTERS_PER_PAGE,
        lastFetchedPage: 1,
        contentType: "manga",
        type: type,
        status: attrs.status || "",
        year: attrs.year != null ? String(attrs.year) : ""
      };
    },

    async fetchMoreChapters(args) {
      var url = String((args && args.url) || "");
      var mangaId = mangaIdFromUrl(url);
      if (!mangaId) return null;
      var page = Math.max(2, parseInt((args && args.nextPage), 10) || 2);
      var chapters = await fetchJson(feedUrl(mangaId, page));
      return {
        title: "",
        coverUrl: "",
        description: "",
        genres: [],
        chapters: mapChapters(chapters),
        originalUrl: url,
        hasMoreChapters: (chapters.total || 0) > page * CHAPTERS_PER_PAGE,
        lastFetchedPage: page,
        contentType: "manga"
      };
    },

    async getChapterPages(args) {
      var url = String((args && args.url) || "");
      var chapterId = chapterIdFromUrl(url);
      if (!chapterId) return [];
      var payload;
      try {
        payload = await fetchJson(apiBase + "/at-home/server/" + chapterId);
      } catch (e) {
        if (/^HTTP 404/.test(e.message || "")) return [];
        throw e;
      }
      var node = payload && payload.baseUrl;
      var chapter = payload && payload.chapter;
      if (!node || !chapter || !chapter.hash) return [];
      var base = String(node).replace(/\/+$/, "");
      var files = chapter.data || [];
      var folder = "data";
      if (!files.length && chapter.dataSaver) {
        files = chapter.dataSaver;
        folder = "data-saver";
      }
      var out = [];
      for (var i = 0; i < files.length; i++) {
        out.push(base + "/" + folder + "/" + chapter.hash + "/" + files[i]);
      }
      return out;
    },

    async getChapterContent(args) {
      return { kind: "image", imageUrls: await this.getChapterPages(args) };
    },

    getImageHeaders() {
      return {
        "User-Agent": userAgent,
        "Referer": baseUrl + "/",
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9"
      };
    },

    sanitizeCoverUrl(args) {
      var url = String((args && args.url) || "").trim();
      if (!url) return "";
      if (url.indexOf("https://") === 0 || url.indexOf("http://") === 0) return url;
      if (url.indexOf("//") === 0) return "https:" + url;
      return baseUrl + (url.charAt(0) === "/" ? url : "/" + url);
    }
  };
}

if (typeof module !== "undefined") module.exports = { createSource: createSource };
