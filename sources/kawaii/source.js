function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://kawaiimanga.org").replace(/\/+$/, "");
  var apiBase = "https://manga-api.kawaii-anime.com/api/manga/own";
  var apiKey = "km_2026_live";
  var userAgent = (config && config.user_agent) || "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

  var headers = {
    "User-Agent": userAgent,
    "Accept": "application/json",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
    "Referer": baseUrl + "/",
    "x-app-key": apiKey
  };

  var defaultGenres = ["أكشن","رومانسي","خيال","إثارة","كوميديا","دراما","رعب","مدرسي","خارق للطبيعة","شونين","شوجو","إيسيكاي","رياضة","غموض"];
  var defaultTypes = ["مانجا","مانهوا","مانها"];
  var sortMap = { "popular": "views", "latest": "", "rating": "rating", "alphabetical": "alphabetical" };
  var cache = {};
  var TOKEN_URL = apiBase.replace(/\/own\/?$/, "") + "/token";
  var tokenCache = { token: "", expiresAt: 0, pending: null };
  // The pages action answers with an AES-GCM envelope (box) instead of plain
  // URLs. Key material mirrors the site's own reader script: SHA-256 over the
  // four key parts joined + "|" + the last 24 chars of the API token.
  var ENC_KEY_PARTS = ["1153b3c53436", "8ded1f8386fe", "03beaa5ebb16", "6a15f4275e25"];
  var pageCache = {};

  function tokenHeaders() {
    var h = {};
    for (var k in headers) if (headers.hasOwnProperty(k)) h[k] = headers[k];
    if (tokenCache.token) h["x-app-token"] = tokenCache.token;
    return h;
  }

  async function fetchToken() {
    if (tokenCache.pending) {
      try {
        return await tokenCache.pending;
      } catch (e) {
        return "";
      }
    }
    var self = tokenCache;
    self.pending = (async function () {
      var res = await api.http(TOKEN_URL, { method: "GET", headers: headers });
      if (!res || !res.ok) throw new Error("token HTTP " + (res ? res.status : 0));
      var data = JSON.parse(res.body || "{}");
      var tok = String((data && data.token) || "");
      var exp = parseInt((data && data.expiresIn) || "0", 10);
      if (!tok || !exp || isNaN(exp) || exp <= 0) throw new Error("bad token");
      self.token = tok;
      self.expiresAt = Date.now() + (exp - 120) * 1000;
      return tok;
    })();
    try {
      return await self.pending;
    } catch (e) {
      return "";
    } finally {
      self.pending = null;
    }
  }

  async function getToken() {
    if (tokenCache.token && Date.now() < tokenCache.expiresAt) return tokenCache.token;
    tokenCache.token = "";
    tokenCache.expiresAt = 0;
    return await fetchToken();
  }

  function invalidateToken() {
    tokenCache.token = "";
    tokenCache.expiresAt = 0;
  }

  // ASCII-only helper (the key material and the token tail are ASCII).
  function asciiHex(str) {
    var s = "";
    for (var i = 0; i < str.length; i++) s += ("0" + (str.charCodeAt(i) & 255).toString(16)).slice(-2);
    return s;
  }

  function bytesHex(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i++) s += ("0" + (bytes[i] & 255).toString(16)).slice(-2);
    return s;
  }

  function base64Bytes(b64) {
    var raw = atob(String(b64 || "").replace(/\s+/g, ""));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i) & 255;
    return out;
  }

  // Drops the promo cards the API injects into chapter 1 (_shared/…) and any
  // repeated page URL: both break the page flow of the reader.
  function cleanPages(list) {
    var out = [];
    var seen = {};
    for (var i = 0; i < list.length; i++) {
      var u = String(list[i] || "").trim();
      if (!u) continue;
      if (u.indexOf("http") !== 0) u = sanitizeImage(u);
      if (!u) continue;
      if (u.indexOf("/_shared/") !== -1) continue;
      var key = u.split("?")[0];
      if (seen[key]) continue;
      seen[key] = true;
      out.push(u);
    }
    return out;
  }

  async function decryptBox(box, token) {
    try {
      if (!box || !token || !api.cryptoOp || !api.aesGcmDecrypt) return null;
      var material = ENC_KEY_PARTS.join("") + "|" + token.slice(-24);
      var keyHex = await api.cryptoOp("sha256", asciiHex(material));
      if (!keyHex) return null;
      var iv = base64Bytes(box.i);
      var raw = base64Bytes(box.d);
      if (iv.length !== 12 || raw.length <= 16) return null;
      var rawHex = bytesHex(raw);
      var ctHex = rawHex.slice(0, rawHex.length - 32);
      var tagHex = rawHex.slice(rawHex.length - 32);
      var obj = await api.aesGcmDecrypt(
        bytesHex(iv) + ":" + ctHex + ":" + tagHex,
        keyHex,
        ""
      );
      if (typeof obj === "string") {
        try { obj = JSON.parse(obj); } catch (e) { return null; }
      }
      return obj && Array.isArray(obj.pages) ? obj.pages : null;
    } catch (e) {
      return null;
    }
  }

  // Fetch + decrypt the page list of one chapter. The box is encrypted with
  // the token used for THIS request, so both must stay in sync.
  async function fetchPages(chapterId) {
    if (!chapterId) return [];
    if (pageCache[chapterId]) return pageCache[chapterId];
    var tok = await getToken();
    if (!tok) return [];
    var url = apiBase + "?action=pages&chapterId=" + encodeURIComponent(chapterId);
    var data = null;
    try {
      data = await apiGetJson(url, tokenHeaders());
    } catch (e) {
      if (e && e.status === 401) {
        invalidateToken();
        tok = await getToken();
        if (!tok) return [];
        try { data = await apiGetJson(url, tokenHeaders()); } catch (e2) { return []; }
      } else {
        return [];
      }
    }
    if (!data) return [];
    var pages = null;
    if (Array.isArray(data.pages)) pages = data.pages;
    else if (data.box) pages = await decryptBox(data.box, tok);
    if (!pages) return [];
    var clean = cleanPages(pages);
    if (clean.length) pageCache[chapterId] = clean;
    return clean;
  }

  async function apiGetJson(url, hdrs) {
    if (api.http) {
      var res = await api.http(url, { method: "GET", headers: hdrs });
      if (!res || !res.ok) {
        var err = new Error("HTTP " + (res ? res.status : 0) + " for " + url);
        err.status = res ? res.status : 0;
        throw err;
      }
      return JSON.parse(res.body || "{}");
    }
    var text = await api.fetchText(url, hdrs);
    if (!text) throw new Error("Empty response: " + url);
    return JSON.parse(text);
  }

  async function apiCall(action, params) {
    var cacheKey = action + ":" + JSON.stringify(params || {});
    if (cache[cacheKey]) return cache[cacheKey];
    var url = apiBase + "?action=" + encodeURIComponent(action);
    if (params) {
      for (var key in params) {
        if (params[key] !== null && params[key] !== undefined && params[key] !== "") {
          url += "&" + encodeURIComponent(key) + "=" + encodeURIComponent(String(params[key]));
        }
      }
    }
    await getToken();
    var data = null;
    try {
      data = await apiGetJson(url, tokenHeaders());
    } catch (e) {
      if (e && e.status === 401) {
        invalidateToken();
        await getToken();
        try {
          data = await apiGetJson(url, tokenHeaders());
        } catch (e2) {
          return null;
        }
      } else {
        return null;
      }
    }
    if (data) cache[cacheKey] = data;
    return data;
  }

  function sanitizeImage(url) {
    if (!url) return "";
    url = String(url).trim();
    if (url.indexOf("http://") === 0) return "https:" + url.substring(5);
    if (url.indexOf("https://") === 0) return url;
    if (url.indexOf("//") === 0) return "https:" + url;
    if (url.indexOf("/") === 0) return baseUrl + url;
    if (url.indexOf("data:") === 0) return "";
    if (url.indexOf("http") !== 0) return baseUrl + "/" + url;
    return url;
  }

  function extractSlug(url) {
    var m = String(url || "").match(/\/(?:manga|reader)\/([^\/?#]+)/);
    return m ? m[1] : "";
  }

  function mapStatus(status) {
    if (status === "completed") return "مكتملة";
    if (status === "ongoing") return "مستمرة";
    return status || "";
  }

  function mapType(type) {
    if (type === "manhwa") return "مانهوا";
    if (type === "manhua") return "مانها";
    if (type === "manga") return "مانجا";
    return type || "";
  }

  function toManga(item) {
    return {
      title: item.title || "",
      coverUrl: sanitizeImage(item.coverUrl || ""),
      detailUrl: baseUrl + "/manga/" + (item.slug || item.id || ""),
      contentType: "manga"
    };
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      try {
        var page = (args && args.page) || 1;
        var data = await apiCall("browse", { page: page, limit: 30, sort: "" });
        if (!data || !data.results) return [];
        return data.results.map(toManga);
      } catch (e) { return []; }
    },

    async search(args) {
      try {
        var query = (args && args.query) || "";
        if (!query.trim()) return [];
        var data = await apiCall("search", { q: query });
        if (!data || !data.results) return [];
        return data.results.map(toManga);
      } catch (e) { return []; }
    },

    async getFilteredManga(args) {
      try {
        var page = (args && args.page) || 1;
        var sort = "";
        if (args && args.sort && sortMap[args.sort]) sort = sortMap[args.sort];
        var data = await apiCall("browse", { page: 1, limit: 200, sort: sort });
        if (!data || !data.results) return [];
        var results = data.results;
        if (args && args.genre) {
          results = results.filter(function(item) {
            return item.genres && item.genres.indexOf(args.genre) !== -1;
          });
        }
        if (args && args.type) {
          results = results.filter(function(item) {
            return mapType(item.type) === args.type || item.type === args.type;
          });
        }
        if (args && args.status) {
          results = results.filter(function(item) {
            return item.status === args.status;
          });
        }
        var perPage = 30;
        var start = (page - 1) * perPage;
        var paged = results.slice(start, start + perPage);
        return paged.map(toManga);
      } catch (e) { return this.getHomepageManga(args); }
    },

    async getMangaDetails(args) {
      var url = (args && args.url) || "";
      var slug = extractSlug(url);
      if (!slug) {
        return {
          title: "بدون عنوان", coverUrl: "", description: "",
          genres: [], chapters: [], originalUrl: url,
          hasMoreChapters: false, lastFetchedPage: 1, contentType: "manga"
        };
      }
      var data = await apiCall("series", { slug: slug });
      if (!data) {
        return {
          title: slug, coverUrl: "", description: "",
          genres: [], chapters: [], originalUrl: url,
          hasMoreChapters: false, lastFetchedPage: 1, contentType: "manga"
        };
      }
      var chapters = [];
      if (data.chapters && data.chapters.length) {
        for (var i = 0; i < data.chapters.length; i++) {
          var ch = data.chapters[i];
          var num = String(ch.number);
          chapters.push({
            number: num,
            title: ch.title || "الفصل " + num,
            views: 0,
            url: JSON.stringify({ slug: slug, num: num, id: ch.id }),
            isLocked: false,
            date: ch.createdAt || ""
          });
        }
        chapters.sort(function(a, b) {
          return (parseFloat(b.number) || 0) - (parseFloat(a.number) || 0);
        });
      }
      return {
        title: data.title || slug,
        coverUrl: sanitizeImage(data.coverUrl || ""),
        description: data.description || "",
        genres: data.genres || [],
        chapters: chapters,
        originalUrl: url,
        hasMoreChapters: false,
        lastFetchedPage: 1,
        contentType: "manga"
      };
    },

    async getChapterPages(args) {
      var raw = (args && args.url) || "";
      var ref = {};
      try { ref = JSON.parse(raw); } catch (e) {
        var m = String(raw).match(/\/(?:manga|reader)\/([^\/]+)\/(\d+)/);
        if (m) ref = { slug: m[1], num: m[2] };
        else return [];
      }
      if (ref.id) {
        var pages = await fetchPages(ref.id);
        if (pages.length) return pages;
      }
      if (ref.slug && ref.num) {
        var series = await apiCall("series", { slug: ref.slug });
        if (series && series.chapters) {
          for (var i = 0; i < series.chapters.length; i++) {
            if (String(series.chapters[i].number) === String(ref.num)) {
              var cid = series.chapters[i].id;
              if (cid) {
                var found = await fetchPages(cid);
                if (found.length) return found;
              }
              break;
            }
          }
        }
      }
      // No unsigned fallback: the CDN rejects every URL without its md5
      // signature (403), so a guessed pattern would only show broken images.
      return [];
    },

    async getChapterContent(args) {
      return { kind: "image", imageUrls: await this.getChapterPages(args) };
    },

    async fetchMoreChapters() {
      return null;
    },

    async getGenresAndTypes() {
      return { genres: defaultGenres, types: defaultTypes };
    },

    getImageHeaders() {
      return {
        "User-Agent": userAgent,
        "Referer": baseUrl + "/",
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
        "Sec-Fetch-Dest": "image",
        "Sec-Fetch-Mode": "no-cors",
        "Sec-Fetch-Site": "cross-site"
      };
    },

    sanitizeCoverUrl(args) {
      return sanitizeImage((args && args.url) || "");
    }
  };
}

if (typeof module !== "undefined") module.exports = { createSource: createSource };