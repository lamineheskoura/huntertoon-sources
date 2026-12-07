function createSource(api, config) {
  var BASE = "https://www.arabic-toons.com";
  var UA = (config && config.user_agent) || "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
  var REFERER = BASE + "/";
  var PAGE_SIZE = 20;
  var RETRY_TRIES = 3;

  function decodeEnt(s) {
    s = String(s == null ? "" : s);
    var amp = String.fromCharCode(38);
    var ents = [
      [amp + "amp;", amp],
      [amp + "quot;", '"'],
      [amp + "#39;", "'"],
      [amp + "apos;", "'"],
      [amp + "lt;", "<"],
      [amp + "gt;", ">"]
    ];
    for (var i = 0; i < ents.length; i++) {
      s = s.split(ents[i][0]).join(ents[i][1]);
    }
    s = s.replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); });
    return s.trim();
  }

  function abs(url) {
    url = decodeEnt(url);
    if (!url) return "";
    if (url.indexOf("//") === 0) return "https:" + url;
    if (url.indexOf("https://") === 0) return url;
    if (url.indexOf("http://") === 0) return "https://" + url.substring(7);
    return BASE + "/" + url.replace(/^\/+/, "");
  }

  function enc(s) {
    return encodeURIComponent(String(s == null ? "" : s));
  }

  function animeUrl(path) {
    return "arabictoons:anime:" + enc(path);
  }

  function epUrl(path) {
    return "arabictoons:ep:" + enc(path);
  }

  function parsePath(url, kind) {
    var m = String(url || "").match(new RegExp("^arabictoons:" + kind + ":(.+)$"));
    if (!m) return "";
    try {
      return decodeURIComponent(m[1]);
    } catch (e) {
      return "";
    }
  }

  function baseHeaders(extra) {
    var h = {
      "User-Agent": UA,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
      "Referer": REFERER
    };
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
      }
    }
    return h;
  }

  async function httpOnce(url) {
    var res = await api.http(url, { method: "GET", headers: baseHeaders() });
    if (!res || !res.ok) {
      var err = new Error("HTTP " + (res ? res.status : 0) + " for " + url);
      err.status = res ? res.status : 0;
      throw err;
    }
    return res.body == null ? "" : String(res.body);
  }

  // Retries are immediate: the runtime kills timers when an invoke ends.
  async function getText(url) {
    var last = null;
    for (var attempt = 0; attempt < RETRY_TRIES; attempt++) {
      try {
        return await httpOnce(url);
      } catch (e) {
        last = e;
        var st = e && e.status;
        if (st === 403 || st === 404 || st === 429 || st === 400) throw e;
      }
    }
    throw last || new Error("request failed: " + url);
  }

  async function getJson(url) {
    var txt = await getText(url);
    try {
      return JSON.parse(txt || "null");
    } catch (e) {
      throw new Error("bad JSON from " + url);
    }
  }

  // ---------- page parsing (the site ships plain server-rendered HTML)
  function metaOf(html, key) {
    var tags = String(html || "").match(/<meta[^>]*>/g) || [];
    for (var i = 0; i < tags.length; i++) {
      // The key is an attribute VALUE (property="og:image"), not an attribute.
      if (tags[i].indexOf(key + "\"") !== -1) {
        var c = tags[i].match(/content="([^"]*)"/);
        if (c) return decodeEnt(c[1]);
      }
    }
    return "";
  }

  function h1Of(html) {
    var m = String(html || "").match(/<h1[^>]*class="[^"]*series-title[^"]*"[^>]*>([^<]*)<\/h1>/);
    if (m) return decodeEnt(m[1]);
    var h = String(html || "").match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
    return h ? decodeEnt(h[1].replace(/<[^>]+>/g, "")) : "";
  }

  // The catalog grid: <a href="<slug>-<id>-anime-streaming.html" title="...">
  // with the poster inside the same anchor.
  function cardsOf(html) {
    var out = [];
    var re = /<a\b([^>]*?)>([\s\S]*?)<\/a>/g;
    var m;
    while ((m = re.exec(String(html || "")))) {
      var attrs = m[1];
      var hm = attrs.match(/href="([^"]+)"/);
      if (!hm) continue;
      var href = decodeEnt(hm[1]).split("#")[0];
      var kind = "";
      if (/-(\d+)-anime-streaming\.html$/.test(href)) kind = "series";
      else if (/-(\d+)-movies-streaming\.html$/.test(href)) kind = "movie";
      if (!kind) continue;
      var im = m[2].match(/<img[^>]+src="([^"]+)"/);
      out.push({
        path: href,
        kind: kind,
        title: decodeEnt((attrs.match(/title="([^"]*)"/) || [])[1] || ""),
        cover: im ? abs(im[1]) : ""
      });
    }
    return out;
  }

  // The episode grid of a series page: one anchor per episode.
  function episodesOf(html) {
    var out = [];
    var start = String(html || "").indexOf("episodes-grid");
    if (start === -1) return out;
    var section = String(html).slice(start);
    var re = /<a\b([^>]*?)>([\s\S]*?)<\/a>/g;
    var m;
    while ((m = re.exec(section))) {
      var attrs = m[1];
      var hm = attrs.match(/href="([^"]+)"/);
      if (!hm) continue;
      var href = decodeEnt(hm[1]).split("#")[0];
      if (!/-\d+\.html$/.test(href)) continue;
      var epId = (m[2].match(/data-episode-id="(\d+)"/) || [])[1];
      if (!epId) continue;
      var num = decodeEnt((m[2].match(/episode-number">([^<]*)</) || [])[1] || "");
      var title = decodeEnt((m[2].match(/cinema-title">([^<]*)</) || [])[1] || "");
      var im = m[2].match(/<img[^>]+src="([^"]+)"/);
      out.push({
        path: href,
        number: parseInt(num, 10) || parseInt(epId, 10),
        title: title,
        cover: im ? abs(im[1]) : ""
      });
    }
    return out;
  }

  // The player source is embedded in the page as a plain JS constant.
  function videoSrcOf(html) {
    var m = String(html || "").match(/videoSrc\s*=\s*"([^"]+)"/);
    if (!m) return "";
    return decodeEnt(m[1]).replace(/\\\//g, "/");
  }

  function cardItem(card) {
    return {
      title: card.title,
      coverUrl: card.cover,
      detailUrl: animeUrl(card.path),
      contentType: "anime"
    };
  }

  function listUrl(kind, page) {
    var file = kind === "movie" ? "movies.php" : "cartoon.php";
    return BASE + "/" + file + (page > 1 ? "?next=" + page : "");
  }

  async function listCards(kind, page) {
    return cardsOf(await getText(listUrl(kind, page)));
  }

  function videoHeaders(url) {
    return {
      "User-Agent": UA,
      "Referer": REFERER,
      "Accept": "*/*",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
    };
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      var page = parseInt((args && args.page) || 1, 10);
      if (!page || page < 1) page = 1;
      var cards = await listCards("series", page);
      var out = [];
      for (var i = 0; i < cards.length; i++) out.push(cardItem(cards[i]));
      return out;
    },

    async search(args) {
      var q = String((args && (args.query || args.q)) || "").trim();
      if (!q) return [];
      var page = parseInt((args && args.page) || 1, 10);
      if (!page || page < 1) page = 1;
      var j = await getJson(BASE + "/search_results.php?q=" + enc(q) + "&ajax=1");
      var res = (j && j.results) || {};
      var out = [];
      var kinds = ["series", "movies"];
      for (var k = 0; k < kinds.length; k++) {
        var list = Array.isArray(res[kinds[k]]) ? res[kinds[k]] : [];
        for (var i = 0; i < list.length; i++) {
          var it = list[i] || {};
          var id = String(it.id || "");
          var slug = String(it.subtitle || "").trim().replace(/\s+/g, "-");
          if (!id || !slug) continue;
          var isMovie = kinds[k] === "movies" || it.type === "movie";
          var suffix = isMovie ? "movies-streaming" : "anime-streaming";
          out.push({
            title: decodeEnt(it.title || ""),
            coverUrl: abs(it.image || ""),
            detailUrl: animeUrl(enc(slug) + "-" + enc(id) + "-" + suffix + ".html"),
            contentType: "anime"
          });
        }
      }
      var start = (page - 1) * PAGE_SIZE;
      return out.slice(start, start + PAGE_SIZE);
    },

    async getFilteredManga(args) {
      var g = String((args && (args.genre || args.type)) || "").trim();
      var page = parseInt((args && args.page) || 1, 10);
      if (!page || page < 1) page = 1;
      if (!g) return [];
      var cards = await listCards(g === "أفلام" ? "movie" : "series", page);
      var out = [];
      for (var i = 0; i < cards.length; i++) out.push(cardItem(cards[i]));
      return out;
    },

    async getMangaDetails(args) {
      var path = parsePath(args && args.url, "anime");
      if (!path) throw new Error("bad anime url");
      var html = await getText(abs(path));
      var isMovie = /-movies-streaming\.html$/.test(path);
      var title = h1Of(html) || metaOf(html, "og:title");
      var cover = abs(metaOf(html, "og:image"));
      var description = metaOf(html, "description") || metaOf(html, "og:description");
      var chapters = [];
      if (isMovie) {
        chapters.push({
          number: 1,
          title: "الفيلم",
          views: 0,
          url: epUrl(path),
          isLocked: false,
          date: "",
          isFiller: false,
          thumbnailUrl: cover,
          durationSeconds: 0,
          servers: []
        });
      } else {
        var eps = episodesOf(html);
        for (var i = 0; i < eps.length; i++) {
          chapters.push({
            number: eps[i].number,
            title: eps[i].title || ("الحلقة " + eps[i].number),
            views: 0,
            url: epUrl(eps[i].path),
            isLocked: false,
            date: "",
            isFiller: false,
            thumbnailUrl: eps[i].cover,
            durationSeconds: 0,
            servers: []
          });
        }
      }
      return {
        title: title,
        coverUrl: cover,
        description: description,
        genres: [],
        animeType: isMovie ? "فيلم" : "مسلسل",
        chapters: chapters,
        originalUrl: animeUrl(path),
        hasMoreChapters: false,
        lastFetchedPage: 1,
        contentType: "anime"
      };
    },

    async fetchMoreChapters(args) {
      return null;
    },

    async getChapterPages(args) {
      return [];
    },

    async getEpisodeServers(args) {
      var path = parsePath(args && args.url, "ep");
      if (!path) return [];
      var pageUrl = abs(path);
      return [{
        id: "at-mp4",
        name: "سيرفر مباشر",
        embedUrl: pageUrl,
        url: pageUrl,
        type: "embed",
        quality: "",
        qualities: [],
        selectedQualityIndex: 0,
        headers: videoHeaders(pageUrl)
      }];
    },

    async getChapterContent(args) {
      var servers = [];
      try {
        servers = await this.getEpisodeServers({ url: args && args.url });
      } catch (e) {
        servers = [];
      }
      return { kind: "video", servers: servers };
    },

    async resolveServer(args) {
      var pageUrl = String((args && args.serverUrl) || "").trim();
      if (!pageUrl) {
        var path = parsePath(args && args.episodeUrl, "ep");
        if (!path) return null;
        pageUrl = abs(path);
      }
      var mp4 = videoSrcOf(await getText(pageUrl));
      if (!mp4) return null;
      var h = videoHeaders(mp4);
      return {
        url: mp4,
        directUrl: mp4,
        type: "mp4",
        quality: "عادية",
        headers: h,
        qualities: [{ label: "عادية", url: mp4, isDefault: true, headers: h }]
      };
    },

    async getGenresAndTypes() {
      return { genres: ["مسلسلات", "أفلام"], types: ["anime"] };
    },

    getVideoHeaders(args) {
      return videoHeaders(args && args.url);
    },

    getImageHeaders(args) {
      return {
        "User-Agent": UA,
        "Referer": REFERER,
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
      };
    },

    sanitizeCoverUrl(args) {
      return abs(args && args.url);
    }
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { createSource };
}
