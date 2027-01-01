// HunterToon JS source for reanime.cz (Re:ANIME).
// SvelteKit site backed by public JSON APIs: /api/v1/home/latest-aired,
// /api/v1/search, /api/v1/anime/<slug> (+ /episodes) and /api/flix/<id>/<ep>.
// Playback is embed-only: the site's own /watch page asks /api/flix and
// injects the flixcloud iframe (flixcloud rejects top-level navigation), so
// each flix server becomes a /watch/<slug>?ep=N&lang=sub|dub&server=<name>
// embed URL loaded by the app's embed WebView.
function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://reanime.cz").replace(/\/+$/, "");
  // No hardcoded UA/fingerprint: the app profile identity flows through.
  var jsonHeaders = {
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
    "Referer": baseUrl + "/"
  };
  var HOME_PAGE_SIZE = 20;
  var PAGE_SIZE = 20;
  var EPISODE_PAGE_LIMIT = 1000;
  var TYPE_ORDER = ["TV", "Movie", "OVA", "ONA", "Special", "TV Special", "TV Short", "Music", "PV", "CM"];
  var TYPE_ALIASES = {
    "tv": "TV",
    "movie": "Movie",
    "ova": "OVA",
    "ona": "ONA",
    "special": "Special",
    "tv special": "TV Special",
    "tv_special": "TV Special",
    "tv short": "TV Short",
    "tv_short": "TV Short",
    "music": "Music",
    "pv": "PV",
    "cm": "CM"
  };

  // Cursor chain for the homepage feed (the API ignores offset there).
  var homeChain = [];

  function clean(value) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  }

  function abs(url) {
    url = String(url == null ? "" : url).trim();
    if (!url) return "";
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

  async function fetchJson(url) {
    var res = await api.http(url, { method: "GET", headers: jsonHeaders });
    if (!res || !res.ok) {
      var status = res ? res.status : 0;
      var body = String((res && res.body) || "");
      if (status === 403 && /just a moment|attention required|cf-chl|turnstile/i.test(body)) {
        throw new Error("cloudflare_blocked: " + url);
      }
      if (status === 429) throw new Error("rate_limited: " + url + " (HTTP 429)");
      throw new Error("HTTP " + status + " for " + url);
    }
    try {
      return JSON.parse(res.body || "{}");
    } catch (e) {
      throw new Error("Bad JSON: " + url);
    }
  }

  function titleOf(title) {
    if (title && typeof title === "object") {
      return clean(title.english || title.user_preferred || title.romaji || title.native || "");
    }
    return clean(title);
  }

  function coverOf(cover, preferExtraLarge) {
    if (!cover) return "";
    if (typeof cover === "string") return abs(cover);
    var url = preferExtraLarge
      ? (cover.extra_large || cover.large || cover.medium)
      : (cover.large || cover.extra_large || cover.medium);
    return abs(url || "");
  }

  function cardOf(item) {
    item = item || {};
    var id = clean(item.anime_id || item.slug || "");
    var title = titleOf(item.title);
    if (!id || !title) return null;
    return {
      title: title,
      coverUrl: coverOf(item.cover_image, false),
      detailUrl: baseUrl + "/anime/" + encodeURIComponent(id),
      contentType: "anime"
    };
  }

  function cardsOf(rows) {
    var out = [];
    var seen = {};
    rows = rows || [];
    for (var i = 0; i < rows.length; i++) {
      var card = cardOf(rows[i]);
      if (!card || seen[card.detailUrl]) continue;
      seen[card.detailUrl] = true;
      out.push(card);
    }
    return out;
  }

  function canonicalType(value) {
    var key = clean(value).toLowerCase();
    if (!key) return "";
    return TYPE_ALIASES[key] || clean(value);
  }

  function queryParam(url, name) {
    var m = String(url || "").match(new RegExp("[?&]" + name + "=([^&#]*)"));
    if (!m) return "";
    try {
      return decodeURIComponent(m[1].replace(/\+/g, " "));
    } catch (e) {
      return m[1];
    }
  }

  function slugFromUrl(url) {
    var s = String(url == null ? "" : url).trim();
    if (!s) return "";
    var m = s.match(/\/(?:anime|watch)\/([^/?#]+)/);
    if (m) {
      try {
        return decodeURIComponent(m[1]);
      } catch (e) {
        return m[1];
      }
    }
    if (s.indexOf("://") === -1 && s.indexOf("/") === -1) return s;
    return "";
  }

  function parseEpisodeUrl(url) {
    var m = String(url || "").match(/\/(?:watch|anime)\/([^/?#]+)/);
    if (!m) return null;
    var ep = parseInt(queryParam(url, "ep") || queryParam(url, "episode"), 10);
    if (!(ep > 0)) return null;
    var slug = m[1];
    try {
      slug = decodeURIComponent(slug);
    } catch (e) {}
    return { slug: slug, ep: ep };
  }

  async function requestHome(cursor) {
    var url = baseUrl + "/api/v1/home/latest-aired?limit=" + HOME_PAGE_SIZE;
    if (cursor) url += "&cursor=" + encodeURIComponent(cursor);
    var data = await fetchJson(url);
    if (!data || !Array.isArray(data.data)) throw new Error("Unexpected latest-aired payload");
    return {
      items: data.data,
      nextCursor: data.next_cursor ? String(data.next_cursor) : "",
      hasMore: !!data.has_more
    };
  }

  function formatEpisodeTitle(ep, num) {
    return clean(ep.title) || clean(ep.title_romaji) || clean(ep.title_japanese) || ("Episode " + num);
  }

  function episodesToChapters(episodes, slug) {
    var chapters = [];
    var seen = {};
    episodes = episodes || [];
    for (var i = 0; i < episodes.length; i++) {
      var ep = episodes[i] || {};
      var num = parseInt(ep.episode_number, 10);
      if (!(num > 0) || seen[num]) continue;
      seen[num] = true;
      var lang = ep.subbed === false && ep.dubbed ? "dub" : "sub";
      var chapter = {
        number: String(num),
        title: formatEpisodeTitle(ep, num),
        url: baseUrl + "/watch/" + encodeURIComponent(slug) + "?ep=" + num + "&lang=" + lang,
        date: clean(ep.aired),
        isFiller: ep.is_filler === true
      };
      if (ep.thumbnail) chapter.thumbnailUrl = abs(ep.thumbnail);
      var durationMin = parseInt(ep.duration, 10) || 0;
      if (durationMin > 0) chapter.durationSeconds = durationMin * 60;
      chapters.push(chapter);
    }
    chapters.sort(function (a, b) {
      return (parseInt(b.number, 10) || 0) - (parseInt(a.number, 10) || 0);
    });
    return chapters;
  }

  async function fetchAllEpisodes(slug) {
    var endpoint = baseUrl + "/api/v1/anime/" + encodeURIComponent(slug) +
      "/episodes?limit=" + EPISODE_PAGE_LIMIT + "&offset=";
    var first = await fetchJson(endpoint + "0");
    if (!first || !Array.isArray(first.data)) throw new Error("Unexpected episodes payload");
    var all = first.data;
    var total = parseInt(first.total, 10) || 0;
    var pages = Math.max(
      parseInt(first.totalPages, 10) || 0,
      Math.ceil(total / EPISODE_PAGE_LIMIT)
    );
    if (pages > 1) {
      var pending = [];
      for (var p = 1; p < pages; p++) {
        pending.push(fetchJson(endpoint + (p * EPISODE_PAGE_LIMIT)));
      }
      var rest = await Promise.all(pending);
      for (var i = 0; i < rest.length; i++) {
        if (!rest[i] || !Array.isArray(rest[i].data)) throw new Error("Unexpected episodes payload");
        all = all.concat(rest[i].data);
      }
    }
    return all;
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      var page = Math.max(1, parseInt((args && args.page) || 1, 10) || 1);
      // Pull-to-refresh (page 1) restarts the cursor chain.
      if (page === 1) homeChain = [];
      var cursor = null;
      if (page - 1 < homeChain.length) {
        if (page > 1 && homeChain[page - 2].hasMore === false) return [];
        cursor = homeChain[page - 1].cursor;
      } else {
        var nextPage = homeChain.length + 1;
        var nextCursor = "";
        if (nextPage > 1) {
          if (homeChain[nextPage - 2].hasMore === false) return [];
          nextCursor = homeChain[nextPage - 2].nextCursor;
          if (!nextCursor) return [];
        }
        while (nextPage < page) {
          var step = await requestHome(nextCursor || null);
          homeChain.push({
            cursor: nextCursor || null,
            nextCursor: step.nextCursor,
            hasMore: step.hasMore
          });
          if (!step.hasMore || !step.nextCursor) return [];
          nextCursor = step.nextCursor;
          nextPage++;
        }
        cursor = nextCursor || null;
      }
      var res = await requestHome(cursor);
      homeChain.length = page - 1;
      homeChain.push({
        cursor: cursor,
        nextCursor: res.nextCursor,
        hasMore: res.hasMore
      });
      return cardsOf(res.items);
    },

    async search(args) {
      var q = clean((args && args.query) || "");
      if (!q) return [];
      var page = Math.max(1, parseInt((args && args.page) || 1, 10) || 1);
      var url = baseUrl + "/api/v1/search?q=" + encodeURIComponent(q) +
        "&limit=" + PAGE_SIZE + "&offset=" + ((page - 1) * PAGE_SIZE);
      var data = await fetchJson(url);
      if (!data || !Array.isArray(data.results)) throw new Error("Unexpected search payload");
      return cardsOf(data.results);
    },

    async getFilteredManga(args) {
      var page = Math.max(1, parseInt((args && args.page) || 1, 10) || 1);
      var genre = clean((args && args.genre) || "");
      var type = canonicalType((args && args.type) || "");
      var url = baseUrl + "/api/v1/search?limit=" + PAGE_SIZE +
        "&offset=" + ((page - 1) * PAGE_SIZE);
      if (genre) url += "&genre=" + encodeURIComponent(genre);
      if (type) url += "&format=" + encodeURIComponent(type);
      var data = await fetchJson(url);
      if (!data || !Array.isArray(data.results)) throw new Error("Unexpected search payload");
      return cardsOf(data.results);
    },

    async getGenresAndTypes() {
      var data = await fetchJson(baseUrl + "/api/v1/search?facets=true&limit=0");
      if (!data || !data.facets) throw new Error("Unexpected facets payload");
      var facets = data.facets;
      var genres = [];
      var seenGenres = {};
      var genreKeys = Object.keys(facets.genres || {});
      for (var i = 0; i < genreKeys.length; i++) {
        var genre = clean(genreKeys[i]);
        if (genre && !seenGenres[genre]) {
          seenGenres[genre] = true;
          genres.push(genre);
        }
      }
      var labels = [];
      var seenTypes = {};
      var formatKeys = Object.keys(facets.format || {});
      for (var j = 0; j < formatKeys.length; j++) {
        var label = canonicalType(formatKeys[j]);
        if (label && !seenTypes[label]) {
          seenTypes[label] = true;
          labels.push(label);
        }
      }
      var types = [];
      for (var t = 0; t < TYPE_ORDER.length; t++) {
        if (seenTypes[TYPE_ORDER[t]]) {
          types.push(TYPE_ORDER[t]);
          seenTypes[TYPE_ORDER[t]] = false;
        }
      }
      for (var k = 0; k < labels.length; k++) {
        if (seenTypes[labels[k]]) types.push(labels[k]);
      }
      return { genres: genres, types: types };
    },

    async getMangaDetails(args) {
      var url = String((args && args.url) || "").trim();
      var slug = slugFromUrl(url);
      if (!slug) throw new Error("missing anime slug");
      var anime = await fetchJson(baseUrl + "/api/v1/anime/" + encodeURIComponent(slug));
      if (!anime || typeof anime !== "object" || !anime.anime_id) {
        throw new Error("anime not found: " + slug);
      }
      var episodes = await fetchAllEpisodes(slug);
      var genres = [];
      var rawGenres = anime.genres || [];
      for (var i = 0; i < rawGenres.length; i++) {
        var genre = clean(rawGenres[i]);
        if (genre && genres.indexOf(genre) === -1) genres.push(genre);
      }
      var trailerUrl = "";
      var trailer = anime.trailer || {};
      var trailerId = clean(trailer.id);
      if (trailerId && String(trailer.site || "").toLowerCase() === "youtube") {
        trailerUrl = "https://www.youtube.com/watch?v=" + encodeURIComponent(trailerId);
      }
      var malId = parseInt(anime.mal_id, 10) || 0;
      var year = parseInt(anime.season_year, 10) || 0;
      if (!year && anime.start_date) year = parseInt(anime.start_date.year, 10) || 0;
      var durationMin = parseInt(anime.duration, 10) || 0;
      return {
        title: titleOf(anime.title),
        coverUrl: coverOf(anime.cover_image, true),
        description: stripHtml(anime.description || ""),
        genres: genres,
        chapters: episodesToChapters(episodes, slug),
        originalUrl: baseUrl + "/anime/" + encodeURIComponent(slug),
        contentType: "anime",
        animeType: clean(anime.format || anime.type),
        status: clean(anime.status),
        season: clean(anime.season),
        year: year ? String(year) : "",
        episodeDurationMin: durationMin > 0 ? durationMin : null,
        sourceMaterial: clean(anime.source),
        trailerUrl: trailerUrl,
        malUrl: malId > 0 ? "https://myanimelist.net/anime/" + malId : "",
        contentRating: clean(anime.rating),
        hasMoreChapters: false,
        lastFetchedPage: 1
      };
    },

    async fetchMoreChapters() {
      // Episode lists ship complete inside the detail call.
      return null;
    },

    async getChapterPages() {
      // Anime episodes have no image pages.
      return [];
    },

    async getChapterContent(args) {
      var url = abs((args && args.url) || "");
      if (parseEpisodeUrl(url)) {
        var servers = await this.getEpisodeServers({ url: url });
        return { kind: "video", servers: servers };
      }
      return { kind: "image", imageUrls: [] };
    },

    async getEpisodeServers(args) {
      try {
        var target = parseEpisodeUrl(abs((args && args.url) || ""));
        if (!target) return [];
        var anime = await fetchJson(baseUrl + "/api/v1/anime/" + encodeURIComponent(target.slug));
        if (!anime || typeof anime !== "object") return [];
        var anilistId = parseInt(anime.anilist_id, 10) || 0;
        var malId = parseInt(anime.mal_id, 10) || 0;
        var tmdbId = parseInt(anime.themoviedb_id, 10) || 0;
        var season = parseInt(anime.external_seasons && anime.external_seasons.tmdb, 10) || 1;
        // Mirrors the watch page's flix lookup params.
        var params = [];
        if (malId > 0) params.push("mal=" + malId);
        if (!anilistId && tmdbId > 0) {
          params.push("tmdb=" + tmdbId);
          params.push("season=" + season);
        }
        var flixUrl = baseUrl + "/api/flix/" + anilistId + "/" + target.ep +
          (params.length ? "?" + params.join("&") : "");
        var flix = await fetchJson(flixUrl);
        if (!flix || !Array.isArray(flix.servers)) return [];
        var rows = flix.servers;
        var out = [];
        var seen = {};
        for (var i = 0; i < rows.length; i++) {
          var server = rows[i] || {};
          var dataLink = clean(server.dataLink);
          if (!dataLink) continue;
          var serverName = clean(server.serverName);
          if (!serverName) continue;
          var dataType = String(server.dataType || "").toLowerCase();
          var lang = dataType.indexOf("dub") !== -1 ? "dub" : "sub";
          var hardsub = server.hardsub === true;
          var embedUrl = baseUrl + "/watch/" + encodeURIComponent(target.slug) +
            "?ep=" + target.ep + "&lang=" + lang +
            "&server=" + encodeURIComponent(serverName);
          var id = clean(server.$id) || (target.slug + "-" + target.ep + "-" + serverName + "-" + lang + "-" + i);
          var dedupKey = embedUrl + "|" + dataLink;
          if (seen[id] || seen[dedupKey]) continue;
          seen[id] = true;
          seen[dedupKey] = true;
          out.push({
            id: id,
            name: serverName + " \u00B7 " + (lang === "dub" ? "Dub" : "Sub") +
              (hardsub ? " (Hardsub)" : ""),
            embedUrl: embedUrl,
            type: "embed",
            dataLink: dataLink
          });
        }
        return out;
      } catch (e) {
        var msg = String((e && e.message) || e || "");
        if (msg.indexOf("HTTP 403") !== -1 || msg.indexOf("HTTP 429") !== -1 ||
            msg.indexOf("HTTP 5") !== -1 || msg.indexOf("rate_limited") !== -1 ||
            msg.indexOf("cloudflare_blocked") !== -1 ||
            msg.indexOf("waf_block") !== -1) {
          throw e;
        }
        return [];
      }
    },

    async resolveServer() {
      // Embed-only: flixcloud refuses top-level navigation; the site's own
      // /watch page injects the player iframe inside the app embed WebView.
      return null;
    },

    getImageHeaders() {
      return {
        "Referer": baseUrl + "/",
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
      };
    },

    getVideoHeaders() {
      return {
        "Referer": baseUrl + "/",
        "Accept": "*/*"
      };
    },

    sanitizeCoverUrl(args) {
      return abs((args && args.url) || "");
    }
  };
}

if (typeof module !== "undefined") module.exports = { createSource: createSource };
