function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://vortexscans.org").replace(/\/+$/, "");
  var apiBase = ((config && config.api_url) || "https://api.vortexscans.org").replace(/\/+$/, "");
  var userAgent = (config && config.user_agent) || "";

  // The site serves comics (manhwa/manga) and novels; this source is a comic
  // (manhwa) source, so every list/search/filter request asks the API for
  // comic series only.
  var COMIC_TYPES = "MANHWA,MANGA";
  var STATUSES = ["ONGOING", "COMPLETED", "HIATUS"];
  // The site's own genre dropdown shows the first 54 genres (ids 1..54) and
  // hides the rest, so the source exposes exactly that list.
  var MAX_GENRE_ID = 54;
  var genreCache = null;

  var headers = {
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": baseUrl + "/",
    "Origin": baseUrl
  };
  if (userAgent) headers["User-Agent"] = userAgent;

  var AMP = String.fromCharCode(38);
  var ENTITIES = {
    amp: AMP,
    quot: String.fromCharCode(34),
    lt: String.fromCharCode(60),
    gt: String.fromCharCode(62),
    apos: String.fromCharCode(39),
    nbsp: " "
  };

  function decodeEntities(text) {
    return String(text || "")
      .replace(/&#x([0-9a-f]+);/gi, function (match, hex) {
        var code = parseInt(hex, 16);
        return isFinite(code) ? String.fromCharCode(code) : match;
      })
      .replace(/&#([0-9]+);/g, function (match, dec) {
        var code = parseInt(dec, 10);
        return isFinite(code) ? String.fromCharCode(code) : match;
      })
      .replace(new RegExp(AMP + "(amp|quot|lt|gt|apos|nbsp);", "g"), function (match, name) {
        return ENTITIES[name] || match;
      });
  }

  function buildQuery(params) {
    var parts = [];
    for (var key in params) {
      if (!params.hasOwnProperty(key)) continue;
      var value = params[key];
      if (value !== null && value !== undefined && value !== "") {
        parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
      }
    }
    return parts.length ? "?" + parts.join("&") : "";
  }

  // A throttled or blocked origin must reach the app (it shows the wait and
  // the honest error) instead of being flattened into an empty grid; a broken
  // payload must not look like "this source has nothing".
  function shouldPropagate(e) {
    var message = String((e && e.message) || e || "");
    return (
      message.indexOf("HTTP 403") !== -1 ||
      message.indexOf("HTTP 429") !== -1 ||
      message.indexOf("rate_limited") !== -1 ||
      message.indexOf("waf_block") !== -1 ||
      message.indexOf("cloudflare_blocked") !== -1 ||
      message.indexOf("Unexpected ") !== -1
    );
  }

  async function getText(url) {
    var res;
    if (api.http) {
      res = await api.http(url, { method: "GET", headers: headers });
    } else {
      var text = await api.fetchText(url, headers);
      res = { ok: !!text, status: text ? 200 : 0, body: text };
    }
    if (!res || !res.ok) {
      throw new Error("HTTP " + (res ? res.status : 0) + " for " + url);
    }
    return String(res.body || "");
  }

  async function getJson(url) {
    return JSON.parse((await getText(url)) || "{}");
  }

  async function queryPosts(params) {
    params = params || {};
    var query = {
      page: params.page || 1,
      perPage: params.perPage || 20,
      seriesType: COMIC_TYPES
    };
    if (params.searchTerm) query.searchTerm = params.searchTerm;
    if (params.genreIds) query.genreIds = params.genreIds;
    if (params.seriesStatus) query.seriesStatus = params.seriesStatus;
    if (!params.searchTerm) {
      query.orderBy = "lastChapterAddedAt";
      query.orderDirection = "desc";
    }
    var data = await getJson(apiBase + "/api/query" + buildQuery(query));
    if (!data || !Array.isArray(data.posts)) throw new Error("Unexpected /api/query payload");
    var posts = data.posts;
    return posts.filter(function (post) {
      var type = String((post && post.seriesType) || "").toUpperCase();
      return type === "MANHWA" || type === "MANGA";
    });
  }

  function toManga(post) {
    if (!post) return null;
    var slug = String(post.slug || "");
    var title = String(post.postTitle || post.title || "");
    if (!slug || !title) return null;
    return {
      title: title,
      coverUrl: String(post.featuredImage || ""),
      detailUrl: baseUrl + "/series/" + slug,
      contentType: "manga"
    };
  }

  async function loadGenres() {
    if (genreCache) return genreCache;
    var list = await getJson(apiBase + "/api/genres");
    if (!Array.isArray(list)) throw new Error("Unexpected /api/genres payload");
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var genre = list[i] || {};
      var id = parseInt(genre.id, 10);
      var name = String(genre.name || "").trim();
      if (!id || !name || id > MAX_GENRE_ID) continue;
      out.push({ id: id, name: name });
    }
    if (!out.length) throw new Error("Unexpected /api/genres payload (no genres)");
    genreCache = out;
    return genreCache;
  }

  function genreIdFor(name) {
    var wanted = String(name || "").trim().toLowerCase();
    if (!wanted) return "";
    var list = genreCache || [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].name).trim().toLowerCase() === wanted) return String(list[i].id);
    }
    return "";
  }

  function extractSeriesSlug(url) {
    var match = String(url || "").match(/\/series\/([^/?#]+)/);
    return match ? match[1] : "";
  }

  function stripHtml(text) {
    var raw = String(text || "")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/p>/gi, " ")
      .replace(/<[^>]*>/g, " ");
    return decodeEntities(raw).replace(/\s+/g, " ").trim();
  }

  function chapterNumber(value) {
    var match = String(value || "").match(/chapter-(\d+(?:\.\d+)?)/i);
    return match ? match[1] : "0";
  }

  // /api/chapter goes through the site's reader (401/403 for anonymous
  // calls), while the public chapter page is server-rendered with the reader
  // pages in order; locked chapters render an unlock card and no reader div.
  function chapterImagesFromHtml(html) {
    var text = String(html || "");
    var start = text.indexOf("comic-images-wrapper");
    if (start === -1) return [];
    var end = text.indexOf("</section>", start);
    var chunk = end === -1 ? text.slice(start) : text.slice(start, end);
    var urls = [];
    var seen = {};
    var figureRe = /<figure[^>]*class="[^"]*image-container[^"]*"[\s\S]*?<\/figure>/g;
    var figure;
    while ((figure = figureRe.exec(chunk))) {
      var img = figure[0].match(/<img[^>]+src="([^"]+)"/);
      if (!img) continue;
      var url = decodeEntities(img[1]).trim();
      if (url && !seen[url]) {
        seen[url] = true;
        urls.push(url);
      }
    }
    return urls;
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      try {
        var posts = await queryPosts({ page: (args && args.page) || 1, perPage: 20 });
        return posts.map(toManga).filter(function (item) { return !!item; });
      } catch (e) {
        if (shouldPropagate(e)) throw e;
        return [];
      }
    },

    async search(args) {
      try {
        var query = String((args && args.query) || "").trim();
        if (!query) return [];
        var posts = await queryPosts({
          searchTerm: query,
          page: (args && args.page) || 1,
          perPage: 20
        });
        return posts.map(toManga).filter(function (item) { return !!item; });
      } catch (e) {
        if (shouldPropagate(e)) throw e;
        return [];
      }
    },

    async getFilteredManga(args) {
      try {
        var params = { page: (args && args.page) || 1, perPage: 20 };
        var type = String((args && args.type) || "").trim().toUpperCase();
        var genre = String((args && args.genre) || "").trim();
        // The app's category chips merge statuses into genres and call
        // filter(genre: "ONGOING") with no type; route those to seriesStatus.
        if (!type && STATUSES.indexOf(genre.toUpperCase()) !== -1) {
          type = genre.toUpperCase();
          genre = "";
        }
        if (type) {
          if (STATUSES.indexOf(type) === -1) return [];
          params.seriesStatus = type;
        }
        if (genre) {
          await loadGenres();
          var id = genreIdFor(genre);
          if (!id) return [];
          params.genreIds = id;
        }
        var posts = await queryPosts(params);
        return posts.map(toManga).filter(function (item) { return !!item; });
      } catch (e) {
        if (shouldPropagate(e)) throw e;
        return [];
      }
    },

    async getMangaDetails(args) {
      var url = String((args && args.url) || "");
      var slug = extractSeriesSlug(url);
      if (!slug) throw new Error("Unsupported series url: " + url);

      var data = await getJson(apiBase + "/api/post?postSlug=" + encodeURIComponent(slug));
      var post = data && data.post;
      if (!post) throw new Error("Series not found: " + slug);

      var chapterData = await getJson(apiBase + "/api/chapters?postId=" + encodeURIComponent(post.id));
      if (!chapterData || !chapterData.post || !Array.isArray(chapterData.post.chapters)) {
        throw new Error("Unexpected /api/chapters payload for " + slug);
      }
      var list = chapterData.post.chapters;
      var chapters = list.map(function (chapter) {
        var number = String(
          chapter.number !== undefined && chapter.number !== null ? chapter.number : chapterNumber(chapter.slug)
        );
        return {
          number: number,
          title: String(chapter.title || "") || ("Chapter " + number),
          views: 0,
          url: baseUrl + "/series/" + slug + "/" + String(chapter.slug || ("chapter-" + number)),
          isLocked:
            chapter.isLocked === true ||
            chapter.isAccessible === false ||
            chapter.isPermanentlyLocked === true,
          date: String(chapter.createdAt || "")
        };
      });

      var genres = [];
      if (Array.isArray(post.genres)) {
        genres = post.genres
          .map(function (genre) { return String((genre && (genre.name || genre.title)) || "").trim(); })
          .filter(function (genre) { return !!genre; });
      }

      return {
        title: String(post.postTitle || post.title || "").trim(),
        coverUrl: String(post.featuredImage || ""),
        description: stripHtml(post.postContent || post.content || ""),
        genres: genres,
        chapters: chapters,
        originalUrl: url,
        hasMoreChapters: false,
        lastFetchedPage: 1,
        contentType: "manga",
        status: String(post.seriesStatus || ""),
        year: String(post.releaseYear || post.releaseDate || "")
      };
    },

    async getChapterPages(args) {
      var url = String((args && args.url) || "");
      var match = url.match(/\/series\/([^/?#]+)\/([^/?#]+)/);
      if (!match) throw new Error("Unsupported chapter url: " + url);
      var html = await getText(baseUrl + "/series/" + match[1] + "/" + match[2]);
      return chapterImagesFromHtml(html);
    },

    async getChapterContent(args) {
      var pages = await this.getChapterPages(args);
      return { kind: "image", imageUrls: pages };
    },

    async fetchMoreChapters() {
      return null;
    },

    async getGenresAndTypes() {
      var genres = await loadGenres();
      return {
        genres: genres.map(function (genre) { return genre.name; }),
        types: STATUSES.slice()
      };
    },

    getImageHeaders() {
      var out = {
        "Referer": baseUrl + "/",
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8"
      };
      if (userAgent) out["User-Agent"] = userAgent;
      return out;
    },

    sanitizeCoverUrl(args) {
      return String((args && args.url) || "");
    }
  };
}

if (typeof module !== "undefined") module.exports = { createSource: createSource };
