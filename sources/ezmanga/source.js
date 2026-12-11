// EzManga (ezmanga.org) - English manhwa source.
//
// The site is an Angular SSR app whose frontend talks to a JSON API on
// vapi.ezmanga.org. The API serves the same data the pages render, with real
// pagination and the chapter lock flags, so the source uses it directly:
//
//   GET /api/v1/series?page=&perPage=            catalog (860 series)
//   GET /api/v1/series?genre=<slug>&page=        genre filter
//   GET /api/v1/series?type=MANHWA&page=         type filter
//   GET /api/v1/series/search?q=&page=           search
//   GET /api/v1/series/genres                    genre taxonomy
//   GET /api/v1/series/<slug>                    details (title, cover, genres)
//   GET /api/v1/series/<slug>/chapters?page=     chapters (price / lock flags)
//   GET /api/v1/series/<slug>/chapters/<chapter> reader pages
//
// Chapters that the site sells (price > 0, requiresPurchase) are marked
// locked and the site serves no page images for them.
//
// The site and its media host sit behind Cloudflare, so the source declares
// requiresCloudflare and lets the app drive its CF-aware transport.
function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://ezmanga.org").replace(/\/+$/, "");
  var apiBase = "https://vapi.ezmanga.org/api/v1";
  var configHeaders = (config && config.headers) || {};
  var userAgent =
    configHeaders["User-Agent"] ||
    "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
  var PER_PAGE = 24;
  var CHAPTERS_PER_PAGE = 100;

  var defaultHeaders = {
    "User-Agent": userAgent,
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": baseUrl + "/",
    "Origin": baseUrl
  };

  function decodeEntities(text) {
    return String(text || "")
      .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); })
      .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
      .replace(/&(quot|apos|nbsp|lt|gt|amp);/g, function (_, name) {
        if (name === "quot") return '"';
        if (name === "apos") return "'";
        if (name === "nbsp") return " ";
        if (name === "lt") return "<";
        if (name === "gt") return ">";
        return "&";
      });
  }

  function clean(text) {
    return decodeEntities(String(text || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  }

  function makeAbsolute(url) {
    if (!url) return "";
    url = String(url).trim();
    if (url.indexOf("https://") === 0 || url.indexOf("http://") === 0) return url;
    if (url.indexOf("//") === 0) return "https:" + url;
    return baseUrl.replace(/\/$/, "") + (url.indexOf("/") === 0 ? url : "/" + url);
  }

  function isCloudflare(body) {
    return /Attention Required|Just a moment|cf-mitigated|cf_chl|challenge-platform|Enable JavaScript and cookies/i.test(
      String(body || "")
    );
  }

  async function fetchJson(url) {
    var res = await api.http(url, { method: "GET", headers: defaultHeaders });
    if (!res || !res.ok) {
      var status = res ? res.status : 0;
      var body = (res && res.body) || "";
      if (status === 403 && isCloudflare(body)) throw new Error("cloudflare_blocked: " + url);
      if (status === 429) throw new Error("rate_limited: " + url + " (HTTP 429)");
      throw new Error("HTTP " + status + " for " + url);
    }
    try {
      return JSON.parse(res.body || "{}");
    } catch (e) {
      throw new Error("Bad JSON: " + url);
    }
  }

  function slugFromUrl(url) {
    var m = String(url || "").match(/\/series\/([^/?#]+)/);
    return m ? m[1] : "";
  }

  function seriesUrl(slug) {
    return baseUrl + "/series/" + slug;
  }

  function mapSeries(item) {
    return {
      title: clean(item.title),
      coverUrl: item.cover || "",
      detailUrl: seriesUrl(item.slug),
      contentType: "manga"
    };
  }

  function mapSeriesList(payload) {
    var out = [];
    var list = (payload && payload.data) || [];
    for (var i = 0; i < list.length; i++) {
      if (!list[i] || !list[i].slug) continue;
      out.push(mapSeries(list[i]));
    }
    return out;
  }

  function mapChapters(list, slug) {
    var out = [];
    for (var i = 0; i < (list || []).length; i++) {
      var c = list[i] || {};
      if (!c.slug) continue;
      out.push({
        number: c.number != null ? String(c.number) : "",
        title: clean(c.title || ""),
        url: seriesUrl(slug) + "/" + c.slug,
        views: 0,
        isLocked: !!(c.requiresPurchase && !c.isFree),
        date: c.createdAt ? String(c.createdAt).slice(0, 10) : "",
        thumbnailUrl: c.cover || ""
      });
    }
    return out;
  }

  function slugify(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  }

  // genre name -> site slug (the site slugs do not always match the label)
  var genreSlugs = {};

  // the API returns the page size with every image; keep it for the reader
  var lastAspects = null;

  return {
    requiresCloudflare: true,

    async getHomepageManga(args) {
      try {
        var page = (args && args.page) || 1;
        var payload = await fetchJson(apiBase + "/series?page=" + page + "&perPage=" + PER_PAGE);
        return mapSeriesList(payload);
      } catch (e) {
        return [];
      }
    },

    async search(args) {
      try {
        var query = (args && args.query) || "";
        if (!query.trim()) return [];
        var page = (args && args.page) || 1;
        var payload = await fetchJson(
          apiBase + "/series/search?q=" + encodeURIComponent(query) + "&page=" + page + "&perPage=" + PER_PAGE
        );
        return mapSeriesList(payload);
      } catch (e) {
        return [];
      }
    },

    async getFilteredManga(args) {
      try {
        var page = (args && args.page) || 1;
        var genre = (args && args.genre) || "";
        var type = (args && args.type) || "";
        var url = apiBase + "/series?page=" + page + "&perPage=" + PER_PAGE;
        if (genre) url += "&genre=" + encodeURIComponent(genreSlugs[genre] || slugify(genre));
        else if (type) url += "&type=" + encodeURIComponent(String(type).toUpperCase());
        return mapSeriesList(await fetchJson(url));
      } catch (e) {
        return [];
      }
    },

    async getGenresAndTypes() {
      try {
        var list = await fetchJson(apiBase + "/series/genres");
        var out = [];
        var seen = {};
        for (var i = 0; i < (list || []).length; i++) {
          var name = clean(list[i] && list[i].name);
          if (!name || seen[name]) continue;
          seen[name] = true;
          out.push(name);
          genreSlugs[name] = (list[i] && list[i].slug) || slugify(name);
        }
        if (out.length) return { genres: out, types: ["manhwa"] };
      } catch (e) {}
      return { genres: [], types: ["manhwa"] };
    },

    async getMangaDetails(args) {
      var url = makeAbsolute((args && args.url) || "");
      var slug = slugFromUrl(url);
      var key = encodeURIComponent(slug);
      var detail = await fetchJson(apiBase + "/series/" + key);
      var chapters = await fetchJson(
        apiBase + "/series/" + key + "/chapters?page=1&perPage=" + CHAPTERS_PER_PAGE
      );
      var genres = [];
      var rawGenres = detail.genres || [];
      for (var i = 0; i < rawGenres.length; i++) {
        var name = clean(rawGenres[i] && rawGenres[i].name);
        if (name) genres.push(name);
      }
      return {
        title: clean(detail.title),
        coverUrl: detail.cover || "",
        description: clean(detail.description),
        genres: genres,
        chapters: mapChapters(chapters.data, slug),
        originalUrl: url,
        hasMoreChapters: (chapters.totalPages || 1) > 1,
        lastFetchedPage: 1,
        contentType: "manga",
        type: clean(detail.type || "manhwa"),
        status: clean(detail.status || ""),
        year: detail.releaseDate ? String(detail.releaseDate).slice(0, 4) : ""
      };
    },

    async fetchMoreChapters(args) {
      var url = makeAbsolute((args && args.url) || "");
      var slug = slugFromUrl(url);
      var page = Math.max(2, parseInt((args && args.nextPage), 10) || 2);
      var payload = await fetchJson(
        apiBase + "/series/" + encodeURIComponent(slug) + "/chapters?page=" + page + "&perPage=" + CHAPTERS_PER_PAGE
      );
      return {
        title: "",
        coverUrl: "",
        description: "",
        genres: [],
        chapters: mapChapters(payload.data, slug),
        originalUrl: url,
        hasMoreChapters: (payload.totalPages || 1) > page,
        lastFetchedPage: page,
        contentType: "manga"
      };
    },

    async getChapterPages(args) {
      var url = makeAbsolute((args && args.url) || "");
      var m = url.match(/\/series\/([^/?#]+)\/([^/?#]+)$/);
      if (!m) return [];
      var payload = await fetchJson(
        apiBase + "/series/" + encodeURIComponent(m[1]) + "/chapters/" + encodeURIComponent(m[2])
      );
      var images = payload.images || [];
      var urls = [];
      var aspects = [];
      var sized = true;
      for (var i = 0; i < images.length; i++) {
        var img = images[i] || {};
        if (!img.url) continue;
        urls.push(img.url);
        var aspect = Number(img.width) / Number(img.height);
        if (!isFinite(aspect) || aspect <= 0) sized = false;
        else aspects.push(aspect);
      }
      lastAspects = sized && aspects.length === urls.length && urls.length ? aspects : null;
      return urls;
    },

    async getChapterContent(args) {
      var urls = await this.getChapterPages(args);
      var content = { kind: "image", imageUrls: urls };
      if (lastAspects) content.imageAspects = lastAspects;
      return content;
    },

    getImageHeaders() {
      return {
        "User-Agent": userAgent,
        "Referer": baseUrl + "/",
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Sec-Fetch-Dest": "image",
        "Sec-Fetch-Mode": "no-cors",
        "Sec-Fetch-Site": "cross-site"
      };
    },

    sanitizeCoverUrl(args) {
      return makeAbsolute((args && args.url) || "");
    }
  };
}

if (typeof module !== "undefined") module.exports = { createSource: createSource };
