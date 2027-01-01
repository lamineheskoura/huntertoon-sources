function createSource(api, config) {
  var PROJECT = "animewitcher-1c66d";
  var FS_KEY = "AIzaSyAcbWRwfFNnCpoydDXlEALWnM_TYVcJOMU";
  var FS_BASE = "https://firestore.googleapis.com/v1/projects/" + PROJECT + "/databases/(default)/documents";
  var ALG_HOST = "tvnesh8ozy-dsn.algolia.net";
  var ALG_APP = "TVNESH8OZY";
  var ALG_KEY = "54098ae17637c217f486e6165c8a913c";
  var SITE = "https://www.animewitcher.com";
  var UA = (config && config.user_agent) || "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
  var PAGE_SIZE = 20;
  var HOME_INDEX = "series_date_created";
  var CATALOG_INDEX = "series";
  var RETRY_TRIES = 3;
  var RETRY_WINDOW_MS = 8000;
  // Only the fields the grids need; the full record carries a long story.
  var CATALOG_ATTRS = [
    "name", "doc_ref", "type", "tags", "objectID",
    "poster.medium", "aniList_poster.medium", "cover_uri", "poster_uri",
    "details.year", "details.state", "details.age", "date_created"
  ];

  function baseHeaders(extra) {
    var h = {
      "User-Agent": UA,
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
    };
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
      }
    }
    return h;
  }

  async function httpOnce(url, opts) {
    opts = opts || {};
    var res = await api.http(url, {
      method: opts.method || "GET",
      headers: baseHeaders(opts.headers),
      body: opts.body
    });
    if (!res || !res.ok) {
      var err = new Error("HTTP " + (res ? res.status : 0) + " for " + url);
      err.status = res ? res.status : 0;
      throw err;
    }
    return res.body == null ? "" : String(res.body);
  }

  // Retries are immediate (the runtime kills timers when an invoke ends) and
  // stop once the app's wall budget is half spent.
  async function httpText(url, opts) {
    var t0 = Date.now();
    var lastErr = null;
    for (var attempt = 0; attempt < RETRY_TRIES; attempt++) {
      try {
        return await httpOnce(url, opts);
      } catch (e) {
        lastErr = e;
        if (e && (e.status === 403 || e.status === 404 || e.status === 400 || e.status === 429)) throw e;
        if (Date.now() - t0 >= RETRY_WINDOW_MS) break;
      }
    }
    throw lastErr || new Error("request failed: " + url);
  }

  async function httpJson(url, opts) {
    var txt = await httpText(url, opts);
    try {
      return JSON.parse(txt || "null");
    } catch (e) {
      throw new Error("bad JSON from " + url);
    }
  }

  // ---------- Firestore (public read; the rules reject an explicit pageSize)
  function fsValue(v) {
    if (!v || typeof v !== "object") return v;
    if ("stringValue" in v) return v.stringValue;
    if ("booleanValue" in v) return v.booleanValue;
    if ("integerValue" in v) return parseInt(v.integerValue, 10);
    if ("doubleValue" in v) return v.doubleValue;
    if ("timestampValue" in v) return v.timestampValue;
    if ("nullValue" in v) return null;
    if ("mapValue" in v) return fsFields(v.mapValue.fields || {});
    if ("arrayValue" in v) {
      var vals = v.arrayValue.values || [];
      var out = [];
      for (var i = 0; i < vals.length; i++) out.push(fsValue(vals[i]));
      return out;
    }
    return null;
  }

  function fsFields(fields) {
    var out = {};
    for (var k in fields) {
      if (Object.prototype.hasOwnProperty.call(fields, k)) out[k] = fsValue(fields[k]);
    }
    return out;
  }

  function fsPath(parts) {
    var out = [];
    for (var i = 0; i < parts.length; i++) out.push(encodeURIComponent(String(parts[i])));
    return out.join("/");
  }

  async function fsDoc(parts) {
    var j = await httpJson(FS_BASE + "/" + fsPath(parts) + "?key=" + FS_KEY);
    if (!j || !j.fields) throw new Error("missing Firestore doc: " + parts.join("/"));
    return fsFields(j.fields);
  }

  async function fsColl(parts) {
    var j = await httpJson(FS_BASE + "/" + fsPath(parts) + "?key=" + FS_KEY);
    return (j && j.documents) || [];
  }

  // ---------- Algolia (the app's own public search index)
  async function algolia(index, payload) {
    return await httpJson("https://" + ALG_HOST + "/1/indexes/" + index + "/query", {
      method: "POST",
      headers: {
        "X-Algolia-Application-Id": ALG_APP,
        "X-Algolia-API-Key": ALG_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });
  }

  async function algoliaFacet(facet) {
    // Facet counts come back with a normal query (hitsPerPage 0); the
    // /facets/{name} endpoint is admin-only.
    var j = await algolia(CATALOG_INDEX, { query: "", hitsPerPage: 0, facets: [facet] });
    return (j && j.facets && j.facets[facet]) || {};
  }

  // ---------- model helpers
  function enc(s) {
    return encodeURIComponent(String(s == null ? "" : s));
  }

  function animeIdOf(rec) {
    var ref = String((rec && rec.doc_ref) || "");
    var i = ref.indexOf("anime_list/");
    if (i !== -1) return ref.slice(i + 11);
    return String((rec && (rec.objectID || rec.name)) || "");
  }

  function coverOf(rec) {
    var p = (rec && rec.poster) || {};
    if (p.medium) return String(p.medium);
    var ap = (rec && rec.aniList_poster) || {};
    if (ap.medium) return String(ap.medium);
    if (rec && rec.cover_uri) return String(rec.cover_uri);
    if (rec && rec.poster_uri) return String(rec.poster_uri);
    return "";
  }

  function animeDetailUrl(id) {
    return "animewitcher:anime:" + enc(id);
  }

  function episodeUrl(id, ep) {
    return "animewitcher:ep:" + enc(id) + ":" + enc(ep);
  }

  function parseAnimeUrl(url) {
    var m = String(url || "").match(/^animewitcher:anime:(.+)$/);
    if (!m) return null;
    try {
      return { id: decodeURIComponent(m[1]) };
    } catch (e) {
      return null;
    }
  }

  function parseEpisodeUrl(url) {
    var m = String(url || "").match(/^animewitcher:ep:([^:]+):(.+)$/);
    if (!m) return null;
    try {
      return { id: decodeURIComponent(m[1]), ep: decodeURIComponent(m[2]) };
    } catch (e) {
      return null;
    }
  }

  function itemOf(rec) {
    return {
      title: String((rec && rec.name) || ""),
      coverUrl: coverOf(rec),
      detailUrl: animeDetailUrl(animeIdOf(rec)),
      contentType: "anime"
    };
  }

  function hostOf(url) {
    var s = String(url || "");
    var m = s.match(/^https?:\/\/([^\/:?#]+)/i);
    return m ? m[1].toLowerCase() : "";
  }

  function hostLabel(host, rawName) {
    var h = String(host || "");
    if (h.indexOf("pixeldrain.com") !== -1) return "Pixeldrain";
    if (h.indexOf("mediafire.com") !== -1) return "MediaFire";
    if (h.indexOf("firestream.to") !== -1) return "Firestream";
    if (h.indexOf("streamtape.com") !== -1) return "StreamTape";
    if (h.indexOf("krakenfiles.com") !== -1) return "KrakenFiles";
    if (h.indexOf("mega.nz") !== -1) return "Mega";
    var n = String(rawName || "").trim();
    return n || h || "سيرفر";
  }

  function between(text, w1, w2) {
    var i = text.indexOf(w1);
    if (i === -1) return "";
    i += w1.length;
    var j = text.indexOf(w2, i);
    if (j === -1) return "";
    return text.slice(i, j);
  }

  function decodeAmp(s) {
    // MediaFire/Firestream HTML escapes the query separator as &
    return String(s || "").split("&" + "amp;").join("&");
  }

  function evalStreamtapeExpr(expr) {
    var out = "";
    var re = /(["'])((?:\\.|(?!\1).)*)\1((?:\s*\)*\s*\.\s*(?:substring|substr|slice)\s*\([^)]*\))*)/g, m;
    while ((m = re.exec(String(expr || ""))) !== null) {
      var val = m[2].replace(/\\\//g, "/").replace(/\\u0026/gi, "&")
        .replace(/\\"/g, '"').replace(/\\'/g, "'");
      var calls = m[3] || "";
      var cr = /\.(substring|substr|slice)\(\s*(-?\d+)(?:\s*,\s*(-?\d+))?\s*\)/gi, cm;
      while ((cm = cr.exec(calls)) !== null) {
        var op = cm[1].toLowerCase();
        var a = parseInt(cm[2], 10) || 0;
        var b = (cm[3] === undefined || cm[3] === "") ? null : (parseInt(cm[3], 10) || 0);
        if (op === "substring") {
          var s1 = Math.max(0, Math.min(a, val.length));
          var e1 = b === null ? val.length : Math.max(0, Math.min(b, val.length));
          val = val.substring(Math.min(s1, e1), Math.max(s1, e1));
        } else if (op === "substr") {
          var st = a < 0 ? Math.max(0, val.length + a) : Math.min(a, val.length);
          var en = b === null ? val.length : Math.min(st + Math.max(0, b), val.length);
          val = val.substring(st, en);
        } else if (op === "slice") {
          var s2 = a < 0 ? Math.max(0, val.length + a) : Math.min(a, val.length);
          var r2 = b === null ? val.length : (b < 0 ? Math.max(0, val.length + b) : Math.min(b, val.length));
          val = r2 < s2 ? "" : val.substring(s2, r2);
        }
      }
      out += val;
    }
    return out;
  }

  function normalizeStreamtapeUrl(v) {
    var u = String(v || "").trim();
    if (!/(?:^|\/)get_video\?/i.test(u)) return "";
    if (/^\/[^\/][^\/]*\.[^\/]+\//.test(u)) u = "https:/" + u;
    else if (u.indexOf("//") === 0) u = "https:" + u;
    else if (u.indexOf("http") !== 0) u = "https://streamtape.com" + (u.charAt(0) === "/" ? "" : "/") + u;
    if (!/[?&]stream=/i.test(u)) u += (u.indexOf("?") !== -1 ? "&" : "?") + "stream=1";
    return u;
  }

  // ---------- playback extraction (the app's own recipes, host by host)
  async function resolveDirect(link) {
    var host = hostOf(link);
    if (host.indexOf("pixeldrain.com") !== -1) {
      var pid = link.replace(/\/+$/, "").split("/").pop();
      if (!pid) return null;
      return { url: "https://pixeldrain.com/api/file/" + pid, type: "mp4" };
    }
    if (host.indexOf("mediafire.com") !== -1) {
      if (link.indexOf("/folder/") !== -1 || link.indexOf("/file/http") !== -1) return null;
      var page = await httpText(link, { headers: { "Accept": "text/html,application/xhtml+xml,*/*" } });
      // MediaFire wraps the attributes over several lines, so the app's
      // fixed "word1 + word2" recipe no longer matches - match with a regex.
      var m = page.match(/aria-label="Download file"[\s\S]{0,600}?href="([^"]+)"/i);
      if (!m) m = page.match(/id="downloadButton"[\s\S]{0,400}?href="([^"]+)"/i);
      if (!m) m = page.match(/href="(https:\/\/download[^"]+)"/i);
      if (!m) return null;
      var href = decodeAmp(m[1]).trim();
      if (href.indexOf("//") === 0) href = "https:" + href;
      if (href.indexOf("https://download") === 0) return { url: href, type: "mp4" };
      var page2 = await httpText(href, { headers: { "Accept": "text/html,application/xhtml+xml,*/*" } });
      var jump = page2.match(/window\.location\.href\s*=\s*['"]([^'"]+)['"]/i);
      if (jump) return { url: decodeAmp(jump[1].trim()), type: "mp4" };
      var alt = page2.match(/href="(https:\/\/download[^"]+)"/i);
      if (alt) return { url: decodeAmp(alt[1]), type: "mp4" };
      return null;
    }
    if (host.indexOf("firestream.to") !== -1) {
      var fsPage = await httpText(link, { headers: { "Accept": "text/html,application/xhtml+xml,*/*" } });
      var dl = between(fsPage, '"downloadUrl":"', '","posterUrl"').split("\\/").join("/");
      if (!dl) return null;
      return { url: decodeAmp(dl), type: "mp4" };
    }
    if (host.indexOf("streamtape.com") !== -1 || host.indexOf("streamtape.to") !== -1) {
      var stPage = await httpText(link, { headers: { "Accept": "text/html,application/xhtml+xml,*/*" } });
      var dec = stPage.replace(/\\\//g, "/");
      // Prefer JS innerHTML assignments (captchalink -> norobotlink -> robotlink);
      // static HTML nodes carry a decoy token that returns HTTP 500 JSON.
      var jre = /document\.getElementById\(\s*(["'])(captchalink|norobotlink|robotlink|ideoooolink)\1\s*\)\.innerHTML\s*=\s*([^;]+);/gi, jm;
      var cands = [];
      while ((jm = jre.exec(dec)) !== null) cands.push({ id: jm[2].toLowerCase(), expr: jm[3] });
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
        var built = normalizeStreamtapeUrl(evalStreamtapeExpr(cands[ci].expr));
        if (built) return { url: built, type: "mp4" };
      }
      var m = dec.match(/id=["'](?:captchalink|norobotlink|robotlink)["'][^>]*>([^<]*\/get_video\?[^<]*)</i);
      if (m) {
        var fallback = normalizeStreamtapeUrl(m[1]);
        if (fallback) return { url: fallback, type: "mp4" };
      }
      return null;
    }
    if (host.indexOf("krakenfiles.com") !== -1) {
      var kPage = await httpText(link, { headers: { "Accept": "text/html,application/xhtml+xml,*/*" } });
      var src = between(kPage, '<source src="https://', '" type="video/mp4" />');
      if (!src) src = between(kPage, '<source src="', '"');
      if (!src) return null;
      if (src.indexOf("http") !== 0) src = "https://" + src;
      return { url: src, type: src.indexOf(".m3u8") !== -1 ? "m3u8" : "mp4" };
    }
    return null;
  }

  function videoHeaders(url) {
    var host = hostOf(url);
    var referer = host ? "https://" + host + "/" : SITE + "/";
    return {
      "User-Agent": UA,
      "Referer": referer,
      "Accept": "*/*",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
    };
  }

  // One entry per host+quality, exactly how the reference app lists them.
  async function episodeServers(url) {
    var ref = parseEpisodeUrl(url);
    if (!ref) return [];
    var docs = await fsColl(["anime_list", ref.id, "episodes", ref.ep, "servers"]);
    var out = [];
    var seen = {};
    for (var i = 0; i < docs.length; i++) {
      var f = fsFields(docs[i].fields || {});
      var link = String(f.link || "");
      var rawName = String(f.name || "");
      if (!link || !rawName) continue;
      if (f.visible === false) continue;
      var quality = String(f.quality || "");
      var key = rawName + "|" + quality + "|" + link;
      if (seen[key]) continue;
      seen[key] = true;
      var host = hostOf(link);
      var server = {
        id: "aw-" + rawName + "-" + (quality || String(i)),
        name: hostLabel(host, rawName) + (quality ? " " + quality : ""),
        embedUrl: link,
        url: link,
        type: "embed",
        quality: quality,
        qualities: [],
        selectedQualityIndex: 0,
        headers: videoHeaders(link)
      };
      // Pixeldrain serves the file straight from its API - no page fetch.
      if (host.indexOf("pixeldrain.com") !== -1) {
        var pid = link.replace(/\/+$/, "").split("/").pop();
        if (pid) {
          server.directUrl = "https://pixeldrain.com/api/file/" + pid;
          server.type = "mp4";
        }
      }
      out.push(server);
    }
    return out;
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      var page = (args && args.page) || 1;
      if (page < 1) page = 1;
      var j = await algolia(HOME_INDEX, {
        query: "",
        hitsPerPage: PAGE_SIZE,
        page: page - 1,
        attributesToRetrieve: CATALOG_ATTRS
      });
      var hits = (j && j.hits) || [];
      var out = [];
      for (var i = 0; i < hits.length; i++) out.push(itemOf(hits[i]));
      return out;
    },

    async search(args) {
      var q = String((args && args.query) || "").trim();
      if (!q) return [];
      var page = (args && args.page) || 1;
      if (page < 1) page = 1;
      var j = await algolia(CATALOG_INDEX, {
        query: q,
        hitsPerPage: PAGE_SIZE,
        page: page - 1,
        attributesToRetrieve: CATALOG_ATTRS
      });
      var hits = (j && j.hits) || [];
      var out = [];
      for (var i = 0; i < hits.length; i++) out.push(itemOf(hits[i]));
      return out;
    },

    async getFilteredManga(args) {
      var genre = String((args && args.genre) || "").trim();
      var page = (args && args.page) || 1;
      if (page < 1) page = 1;
      if (!genre) return [];
      var j = await algolia(CATALOG_INDEX, {
        query: "",
        hitsPerPage: PAGE_SIZE,
        page: page - 1,
        facetFilters: [["tags:" + genre.split("\\").join("\\\\").split('"').join('\\"')]],
        attributesToRetrieve: CATALOG_ATTRS
      });
      var hits = (j && j.hits) || [];
      var out = [];
      for (var i = 0; i < hits.length; i++) out.push(itemOf(hits[i]));
      return out;
    },

    async getMangaDetails(args) {
      var ref = parseAnimeUrl(args && args.url);
      if (!ref) throw new Error("bad anime url");
      var doc = await fsDoc(["anime_list", ref.id]);
      var summary = null;
      try {
        summary = await fsDoc(["anime_list", ref.id, "episodes_summery", "summery"]);
      } catch (e) {
        summary = null;
      }
      var eps = (summary && summary.episodes) || [];
      var chapters = [];
      for (var i = 0; i < eps.length; i++) {
        var e = eps[i] || {};
        var num = parseInt(e.doc_id, 10);
        if (isNaN(num)) num = i + 1;
        chapters.push({
          number: num,
          title: String(e.name || ("الحلقة " + num)),
          views: 0,
          url: episodeUrl(ref.id, e.doc_id),
          isLocked: false,
          date: "",
          isFiller: e.filler === true,
          thumbnailUrl: String(e.thumb_uri || ""),
          durationSeconds: 0,
          servers: []
        });
      }
      var details = doc.details || {};
      var genres = [];
      var tags = doc.tags || [];
      for (var t = 0; t < tags.length; t++) {
        var g = String(tags[t] || "").trim();
        if (g) genres.push(g);
      }
      var state = String(details.state || "");
      var status = state.indexOf("مكتمل") !== -1 ? "مكتملة" : (state ? state : "مستمرة");
      var out = {
        title: String(doc.name || ""),
        coverUrl: coverOf(doc),
        description: String(doc.story || ""),
        genres: genres,
        status: status,
        year: String(details.year || ""),
        season: String(details.season_name || details.season || ""),
        animeType: String(doc.type || ""),
        sourceMaterial: String(details.source || ""),
        malUrl: doc.mal_id ? "https://myanimelist.net/anime/" + doc.mal_id : "",
        trailerUrl: doc.youtube_video_id ? "https://www.youtube.com/watch?v=" + doc.youtube_video_id : "",
        chapters: chapters,
        originalUrl: animeDetailUrl(ref.id),
        hasMoreChapters: false,
        lastFetchedPage: 1,
        contentType: "anime"
      };
      // The site's own age mark - omitted when it publishes none.
      if (details.age) out.contentRating = String(details.age);
      return out;
    },

    async fetchMoreChapters(args) {
      return null;
    },

    async getChapterPages(args) {
      return [];
    },

    async getEpisodeServers(args) {
      return await episodeServers(args && args.url);
    },

    async getChapterContent(args) {
      var servers = [];
      try {
        servers = await episodeServers(args && args.url);
      } catch (e) {
        servers = [];
      }
      return { kind: "video", servers: servers };
    },

    async resolveServer(args) {
      var link = String((args && (args.serverUrl || args.url)) || "");
      if (!link) return null;
      var known = String((args && args.directUrl) || "");
      var host = hostOf(link);
      var headers = videoHeaders(link);
      if (known) {
        return {
          url: known,
          directUrl: known,
          type: "mp4",
          headers: headers,
          qualities: [{ label: (args && args.quality) || "Auto", url: known, isDefault: true, headers: headers }]
        };
      }
      var direct = null;
      try {
        direct = await resolveDirect(link);
      } catch (e) {
        direct = null;
      }
      if (!direct) return null;
      return {
        url: direct.url,
        directUrl: direct.url,
        type: direct.type || "mp4",
        headers: videoHeaders(direct.url),
        qualities: [{
          label: (args && args.quality) || "Auto",
          url: direct.url,
          isDefault: true,
          headers: videoHeaders(direct.url)
        }]
      };
    },

    async getGenresAndTypes() {
      var genres = [];
      try {
        var counts = await algoliaFacet("tags");
        var keys = [];
        for (var k in counts) {
          if (Object.prototype.hasOwnProperty.call(counts, k)) keys.push(k);
        }
        keys.sort(function (a, b) { return (counts[b] || 0) - (counts[a] || 0); });
        for (var i = 0; i < keys.length && genres.length < 30; i++) genres.push(keys[i]);
      } catch (e) {
        genres = [];
      }
      return { genres: genres, types: ["anime"] };
    },

    getVideoHeaders(args) {
      return videoHeaders(args && args.url);
    },

    getImageHeaders(args) {
      var url = String((args && args.url) || "");
      var host = hostOf(url);
      var referer = host ? "https://" + host + "/" : SITE + "/";
      return {
        "User-Agent": UA,
        "Referer": referer,
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
      };
    },

    sanitizeCoverUrl(args) {
      var url = String((args && args.url) || "");
      if (url.indexOf("http://") === 0) return "https://" + url.substring(7);
      return url;
    }
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { createSource };
}
