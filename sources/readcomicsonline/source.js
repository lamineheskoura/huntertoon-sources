// ReadComicsOnline (readcomicsonline.lol) - English comic source.
//
// The site is a Next.js app that renders every list, detail and reader page
// server side, so plain GETs return the full HTML. Nothing is loaded through
// the private JSON API (robots.txt disallows /api/).
//
// Shapes found on the live site (2026-12-11):
//   /comics            JSON-LD ItemList with the whole catalog
//   /search?q=..       SSR cards (anchor + cover alt text)
//   /genre/<slug>      JSON-LD ItemList (24 entries)
//   /comic/<slug>      h1 title, /genre/<slug> links, /comic/<slug>/<n> rows
//   /comic/<slug>/<n>  reader pages on cdn.readcomicsonline.lol/pages/...
function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://readcomicsonline.lol").replace(/\/+$/, "");
  var configHeaders = (config && config.headers) || {};
  var userAgent =
    configHeaders["User-Agent"] ||
    "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
  var cdn = "https://cdn.readcomicsonline.lol";
  var PAGE_SIZE = 24;

  var defaultHeaders = {
    "User-Agent": userAgent,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": baseUrl + "/",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "same-origin",
    "Upgrade-Insecure-Requests": "1"
  };

  // The catalog page is ~1 MB; keep it for a minute so paging does not refetch it.
  var pageCache = {};
  var CACHE_TTL = 60000;

  function now() {
    return api && api.now ? api.now() : Date.now();
  }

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

  function slugOf(url) {
    var m = String(url || "").match(/\/comic\/([^/?#]+)/);
    return m ? m[1] : "";
  }

  function prettySlug(slug) {
    return String(slug || "").replace(/-/g, " ").replace(/\s+/g, " ").trim();
  }

  function coverFor(url) {
    var slug = slugOf(url);
    return slug ? cdn + "/covers/" + slug + "/1.webp" : "";
  }

  async function fetchHtml(url) {
    var cached = pageCache[url];
    if (cached && now() - cached.at < CACHE_TTL) return cached.html;
    var res = await api.http(url, { method: "GET", headers: defaultHeaders });
    if (!res || !res.ok) {
      var status = res ? res.status : 0;
      if (status === 429) throw new Error("rate_limited: " + url + " (HTTP 429)");
      throw new Error("HTTP " + status + " for " + url);
    }
    var html = res.body || "";
    pageCache[url] = { at: now(), html: html };
    return html;
  }

  // JSON-LD ItemList -> [{title, url}]
  function parseItemList(html) {
    var blocks = String(html || "").match(/<script[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/g) || [];
    for (var i = 0; i < blocks.length; i++) {
      var body = blocks[i].replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "");
      try {
        var data = JSON.parse(body);
        if (data && data["@type"] === "ItemList" && data.itemListElement) {
          var out = [];
          for (var j = 0; j < data.itemListElement.length; j++) {
            var item = data.itemListElement[j] || {};
            if (!item.url) continue;
            out.push({ title: clean(item.name || ""), url: item.url });
          }
          return out;
        }
      } catch (e) {}
    }
    return [];
  }

  // SSR cards (search page): anchor + the alt text of its cover.
  function parseCards(html) {
    var out = [];
    var seen = {};
    var re = /<a[^>]+href="(\/comic\/[^"?#]+)"[^>]*>[\s\S]{0,1200}?alt="([^"]*)"/g;
    var m;
    while ((m = re.exec(String(html || "")))) {
      var url = m[1];
      if (seen[url]) continue;
      seen[url] = true;
      var title = clean(m[2]).replace(/\s*comic cover$/i, "");
      if (!title) title = prettySlug(url.replace(/^\/comic\//, ""));
      out.push({ title: title, url: baseUrl + url, coverUrl: coverFor(url) });
    }
    return out;
  }

  function toItems(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var title = list[i].title || prettySlug(slugOf(list[i].url));
      if (!title) continue;
      out.push({
        title: title,
        coverUrl: coverFor(list[i].url),
        detailUrl: makeAbsolute(list[i].url),
        contentType: "manga"
      });
    }
    return out;
  }

  function pageSlice(items, page) {
    var p = page && page > 1 ? page : 1;
    var start = (p - 1) * PAGE_SIZE;
    return items.slice(start, start + PAGE_SIZE);
  }

  // genre name -> site slug (the site slugs do not always match the label)
  var genreSlugs = {};

  function parseGenres(html) {
    // the detail page carries the comic's own genres as chips (the only
    // genre links with an "inline-flex" class); the nav menu and the
    // "Popular:" row carry other genre links that are NOT this comic's.
    var out = [];
    var seen = {};
    var re = /<a\s([^>]*href="\/genre\/[^"]+"[^>]*)>([^<]*)<\/a>/g;
    var m;
    while ((m = re.exec(String(html || "")))) {
      if (!/\binline-flex\b/.test(m[1])) continue;
      var name = clean(m[2]);
      if (!name || seen[name]) continue;
      seen[name] = true;
      out.push(name);
    }
    return out;
  }

  function parseChapters(html, slug) {
    var out = [];
    var seen = {};
    var re = /href="(?:https?:\/\/[^"\/]+)?\/comic\/([^"?#]+)\/([^"?#]+)"/g;
    var m;
    while ((m = re.exec(String(html || "")))) {
      if (m[1] !== slug) continue;
      var num = m[2];
      if (!num || seen[num]) continue;
      seen[num] = true;
      out.push({
        number: num,
        title: "Issue " + num,
        url: baseUrl + "/comic/" + slug + "/" + num,
        views: 0,
        isLocked: false,
        date: ""
      });
    }
    out.sort(function (a, b) {
      var av = parseFloat(a.number);
      var bv = parseFloat(b.number);
      if (isNaN(av)) av = 0;
      if (isNaN(bv)) bv = 0;
      return bv - av;
    });
    return out;
  }

  function metaContent(html, name) {
    var re = new RegExp("<meta[^>]+(?:name|property)=\"" + name + "\"[^>]+content=\"([^\"]*)\"", "i");
    var m = String(html || "").match(re);
    return m ? clean(m[1]) : "";
  }

  // the year is in the title of the long runs ("The Walking Dead Deluxe (2020-)")
  function yearOf(title) {
    var m = String(title || "").match(/\((\d{4})/);
    return m ? m[1] : "";
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      try {
        var page = (args && args.page) || 1;
        var html = await fetchHtml(baseUrl + "/comics");
        var list = parseItemList(html);
        var items = toItems(list);
        if (!items.length) items = toItems(parseCards(html));
        return pageSlice(items, page);
      } catch (e) {
        return [];
      }
    },

    async search(args) {
      try {
        var query = (args && args.query) || "";
        if (!query.trim()) return [];
        var page = (args && args.page) || 1;
        var html = await fetchHtml(baseUrl + "/search?q=" + encodeURIComponent(query));
        return pageSlice(toItems(parseCards(html)), page);
      } catch (e) {
        return [];
      }
    },

    async getFilteredManga(args) {
      try {
        var page = (args && args.page) || 1;
        var genre = (args && args.genre) || "";
        if (genre) {
          // the catalog accepts the genre LABEL as a query param and renders
          // the filtered cards; the /genre/<slug> pages carry a JSON-LD
          // ItemList, but the slug of the site's own "Movies & TV" link is
          // broken there (404), so the catalog filter is the reliable one.
          var html = await fetchHtml(baseUrl + "/comics?genre=" + encodeURIComponent(genre));
          var items = toItems(parseCards(html));
          if (!items.length) {
            var slug = genreSlugs[genre] || String(genre).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
            var genreHtml = await fetchHtml(baseUrl + "/genre/" + slug);
            items = toItems(parseItemList(genreHtml));
            if (!items.length) items = toItems(parseCards(genreHtml));
          }
          return pageSlice(items, page);
        }
        return await this.getHomepageManga({ page: page });
      } catch (e) {
        return [];
      }
    },

    async getGenresAndTypes() {
      try {
        var html = await fetchHtml(baseUrl + "/genres");
        // the page lists the genres twice: a counter row (span) and a card grid (h2)
        var patterns = [
          /<a[^>]+href="\/genre\/([^"]+)"[^>]*>\s*<span[^>]*>([^<]*)<\/span>/g,
          /<a[^>]+href="\/genre\/([^"]+)"[^>]*>[\s\S]{0,400}?<h2[^>]*>([^<]*)<\/h2>/g
        ];
        var out = [];
        var seen = {};
        for (var p = 0; p < patterns.length; p++) {
          var m;
          while ((m = patterns[p].exec(html))) {
            var name = clean(m[2]);
            if (!name || seen[name]) continue;
            seen[name] = true;
            out.push(name);
            genreSlugs[name] = m[1];
          }
        }
        if (out.length) return { genres: out, types: ["manga"] };
      } catch (e) {}
      return { genres: [], types: ["manga"] };
    },

    async getMangaDetails(args) {
      var url = makeAbsolute((args && args.url) || "");
      var html = await fetchHtml(url);
      var slug = slugOf(url);
      var h1 = html.match(/<h1[^>]*>([\s\S]{0,300}?)<\/h1>/);
      var title = h1 ? clean(h1[1]) : prettySlug(slug);
      if (!title) title = prettySlug(slug);
      // og:description carries the publisher blurb, the meta one a one-liner
      var description = metaContent(html, "og:description") || metaContent(html, "description");
      // no status: the only status badge on the page belongs to the
      // "You May Also Like" cards, not to this comic
      return {
        title: title,
        coverUrl: coverFor(url),
        description: description,
        genres: parseGenres(html),
        chapters: parseChapters(html, slug),
        originalUrl: url,
        hasMoreChapters: false,
        lastFetchedPage: 1,
        contentType: "manga",
        year: yearOf(title)
      };
    },

    async getChapterPages(args) {
      var url = makeAbsolute((args && args.url) || "");
      var html = await fetchHtml(url);
      var m = url.match(/\/comic\/([^/?#]+)\/([^/?#]+)/);
      if (!m) return [];
      var slug = m[1];
      var issue = m[2];
      var re = /pages\\?\/[^"'\\\s]+?\\?\/p(\d{3})\.webp/g;
      var seen = {};
      var out = [];
      var hit;
      while ((hit = re.exec(html))) {
        var page = hit[1];
        if (seen[page]) continue;
        seen[page] = true;
        out.push(cdn + "/pages/" + slug + "/" + issue + "/p" + page + ".webp");
      }
      out.sort();
      return out;
    },

    async getChapterContent(args) {
      return { kind: "image", imageUrls: await this.getChapterPages(args) };
    },

    async fetchMoreChapters() {
      return null;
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
