function createSource(api, config) {
  var baseUrl = ((config && config.base_url) || "https://fareeqx.com").replace(/\/+$/, "");
  var selectors = (config && config.selectors) || {};
  var configHeaders = (config && config.headers) || {};
  var userAgent = configHeaders["User-Agent"] || (config && config.user_agent) || "";
  var imageReferer = (config && config.image_referer) || baseUrl + "/";

  var defaultHeaders = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
    "Referer": baseUrl + "/",
  };
  if (userAgent) defaultHeaders["User-Agent"] = userAgent;
  for (var hk in configHeaders) defaultHeaders[hk] = configHeaders[hk];

  var lastChapterUrl = imageReferer;
  var defaultGenres = [
    "أكشن", "تشويق", "دراما", "خيال", "فنتازيا", "خيال علمي",
    "رومانسي", "كوميديا", "سوبر", "إثارة", "رعب", "مدرسة",
    "حياتي", "شونن", "شوجو",
  ];
  var defaultTypes = [
    "مانجا ياباني", "مانهوا كورية", "مانهوا صينية", "ويب تون",
  ];

  function sel(key, fallback) {
    return selectors[key] || fallback;
  }

  async function fetchHtml(url, extraHeaders) {
    url = canonicalizeHost(String(url || "").trim());
    var headers = {};
    for (var k in defaultHeaders) headers[k] = defaultHeaders[k];
    if (extraHeaders) {
      for (var k in extraHeaders) headers[k] = extraHeaders[k];
    }
    var html = await api.fetchText(url, headers);
    if (!html) throw new Error("Empty response: " + url);
    return html;
  }

  function canonicalizeHost(url) {
    if (!url) return "";
    return String(url).replace(/^https?:\/\/(?:www\.)?olympustaff\.com(?=[\/?#]|$)/i, baseUrl);
  }

  function makeAbsolute(url) {
    if (!url) return "";
    url = String(url).trim();
    if (url.indexOf("http") === 0) return canonicalizeHost(url);
    if (url.indexOf("//") === 0) return canonicalizeHost("https:" + url);
    if (url.indexOf("/") === 0) return canonicalizeHost(baseUrl + url);
    return canonicalizeHost(baseUrl + "/" + url);
  }

  async function tryText(html, selectorStr) {
    var list = selectorStr.split(",");
    for (var i = 0; i < list.length; i++) {
      var s = list[i].trim();
      if (!s) continue;
      var text = await api.cssText(html, s);
      if (text && text.trim()) return text.trim();
    }
    for (var i = 0; i < list.length; i++) {
      var s = list[i].trim();
      if (!s) continue;
      if (s.indexOf("meta") !== -1) {
        var val = await api.cssAttr(html, s, "content");
        if (val && val.trim()) return val.trim();
      }
    }
    return "";
  }

  async function tryAttr(html, selectorStr, attr) {
    var list = selectorStr.split(",");
    for (var i = 0; i < list.length; i++) {
      var s = list[i].trim();
      if (!s) continue;
      var val = await api.cssAttr(html, s, attr);
      if (val) return val;
    }
    return "";
  }

  async function toMangaList(html, listSel, opts) {
    opts = opts || {};
    var items = await api.cssAll(html, listSel);
    var mangas = [];
    var seen = {};

    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var href = (item.attrs && item.attrs.href) || "";
      if (!href) href = await tryAttr(item.html, opts.urlSel || "a", "href");
      if (!href) continue;
      var detailUrl = makeAbsolute(href);
      if (seen[detailUrl]) continue;
      seen[detailUrl] = true;

      var cover = await tryAttr(item.html, opts.coverSel || "img", "src");
      if (!cover) cover = await tryAttr(item.html, opts.coverSel || "img", "data-src");

      var title = await tryText(item.html, opts.titleSel || "img");
      if (!title) title = (item.text || "").trim();
      title = String(title || "").replace(/\s+/g, " ").trim();

      if (title) {
        mangas.push({
          title: title,
          coverUrl: makeAbsolute(cover),
          detailUrl: detailUrl,
          contentType: "manga",
        });
      }
    }
    return mangas;
  }

  async function fetchAllChapters(detailUrl) {
    var allChapters = [];
    var seenUrls = {};
    var page = 1;
    var maxPages = 100;
    var cleanDetail = String(detailUrl || "").replace(/[?#].*$/, "").replace(/\/+$/, "");
    var seriesMatch = cleanDetail.match(/\/series\/([^\/]+)$/i);
    var seriesBase = seriesMatch ? baseUrl + "/series/" + seriesMatch[1] : "";

    while (page <= maxPages) {
      var url = page === 1 ? detailUrl : detailUrl + "?page=" + page;
      var html;
      try {
        html = await fetchHtml(url);
      } catch (e) {
        break;
      }

      var listSel = sel("chapter_list", ".chapter-card, .wp-manga-chapter, .chapter-item, .list-chapter li");
      var cards = await api.cssAll(html, listSel);
      if (!cards || cards.length === 0) break;

      var addedThisPage = 0;

      for (var c = 0; c < cards.length; c++) {
        try {
          var card = cards[c];
          var buyTarget = await api.cssAttr(card.html, "a.chapter-link, a", "data-bs-target");
          var isLocked = buyTarget === "#buyModel" ||
            (card.html && (card.html.indexOf("#buyModel") !== -1 || /class="[^"]*\blocked\b/i.test(card.html)));
          if (!isLocked) {
            var lockSel = sel("chapter_locked", ".status-badge.locked, .locked, .fa-lock, .paywall, .premium");
            if (lockSel) {
              var locked = await api.cssText(card.html, lockSel);
              isLocked = !!locked;
            }
          }

          var link = await tryAttr(card.html, "a.chapter-link, a", "href");
          var rawLink = String(link || "").trim();
          var numAttr = sel("chapter_number_attr", "data-number");
          var chapterNumber = String((card.attrs && card.attrs[numAttr]) || "").trim();
          if (!chapterNumber && rawLink) {
            var nm = rawLink.match(/\/(\d+(?:\.\d+)?)(?:[/?#]|$)/);
            if (nm) chapterNumber = nm[1];
          }
          if (!chapterNumber || chapterNumber === "0") chapterNumber = "0";

          var chapterUrl = "";
          if (rawLink && rawLink !== "#" && rawLink.indexOf("#") !== 0) {
            chapterUrl = makeAbsolute(rawLink);
          }
          if (!chapterUrl && seriesBase && chapterNumber !== "0") {
            chapterUrl = seriesBase + "/" + chapterNumber;
          }
          if (!chapterUrl || seenUrls[chapterUrl]) continue;
          seenUrls[chapterUrl] = true;

          var viewsAttr = sel("chapter_views_attr", "data-views");
          var viewsStr = (card.attrs && card.attrs[viewsAttr]) || "0";
          var views = parseInt(viewsStr, 10) || 0;

          var date = "";
          var dateSec = parseInt((card.attrs && card.attrs["data-date"]) || "", 10);
          if (dateSec) {
            var dateObj = new Date(dateSec * 1000);
            if (!isNaN(dateObj.getTime())) date = dateObj.toISOString().slice(0, 10);
          }
          if (!date) {
            var dateSel = sel("chapter_date", ".chapter-date, .date, .meta-date");
            if (dateSel) date = await tryText(card.html, dateSel);
          }

          var title = await tryText(card.html, sel("chapter_title", ".chapter-title"));

          allChapters.push({
            number: chapterNumber,
            title: title,
            views: views,
            url: chapterUrl,
            isLocked: isLocked,
            date: date,
          });
          addedThisPage++;
        } catch (e) {}
      }

      if (addedThisPage === 0 || cards.length < 5) break;
      page++;
    }

    allChapters.sort(function (a, b) {
      var numA = parseFloat(a.number) || 0;
      var numB = parseFloat(b.number) || 0;
      return numB - numA;
    });

    return allChapters;
  }

  return {
    requiresCloudflare: false,

    async getHomepageManga(args) {
      try {
        var page = (args && args.page) || 1;
        var url = page === 1 ? baseUrl : baseUrl + "?page=" + page;
        var html = await fetchHtml(url);
        var listSel = sel("homepage_list", ".last-chapter .box, .page-listing-item .row .col-6, .listupd .bs");
        return await toMangaList(html, listSel, {
          titleSel: sel("homepage_title", ".info h3 a, .info h3, h3 a, img"),
          coverSel: sel("homepage_cover", ".imgu img, img"),
          urlSel: sel("homepage_url", "a"),
        });
      } catch (e) {
        return [];
      }
    },

    async search(args) {
      try {
        var query = (args && args.query) || "";
        if (!query.trim()) return [];
        var page = (args && args.page) || 1;

        var searchUrl = baseUrl + "/search?keyword=" + encodeURIComponent(query.trim()) +
          (page > 1 ? "&page=" + page : "");
        var html = await fetchHtml(searchUrl);
        var listSel = sel("search_list", "a.tx-card, .tx-card");
        return await toMangaList(html, listSel, {
          titleSel: sel("search_title", ".tx-card-title, h3"),
          coverSel: sel("search_cover", ".tx-card-poster img, img"),
          urlSel: "a",
        });
      } catch (e) {
        return [];
      }
    },

    async getMangaDetails(args) {
      var url = canonicalizeHost(makeAbsolute((args && args.url) || ""));
      var html = await fetchHtml(url);

      var titleSel = sel("manga_title", "h1, meta[property='og:title']");
      var title = await tryText(html, titleSel) || "بدون عنوان";

      var coverSel = sel("manga_cover", ".whitebox img.shadow-sm, .summary_image img, meta[property='og:image']");
      var cover = await tryAttr(html, coverSel, "src");
      if (!cover) cover = await tryAttr(html, coverSel, "content");
      if (!cover) cover = await tryAttr(html, coverSel, "data-src");

      var descSel = sel("manga_description", ".review-content p, .summary__content p, .description p");
      var description = await tryText(html, descSel);

      var genresSel = sel("manga_genres", ".review-author-info a, .genres-content a, .genres a");
      var genreItems = await api.cssList(html, genresSel);
      var genres = [];
      for (var i = 0; i < genreItems.length; i++) {
        var g = genreItems[i].trim();
        if (g) genres.push(g);
      }

      var chapters = await fetchAllChapters(url);

      return {
        title: title,
        coverUrl: makeAbsolute(cover),
        description: description,
        genres: genres,
        chapters: chapters,
        originalUrl: url,
        hasMoreChapters: false,
        lastFetchedPage: 1,
        contentType: "manga",
      };
    },

    async getChapterPages(args) {
      try {
        var chapterUrl = canonicalizeHost(makeAbsolute((args && args.url) || ""));
        lastChapterUrl = chapterUrl || imageReferer;
        var html = await fetchHtml(chapterUrl);
        var imgSel = sel("chapter_page_image", ".image_list .page-break img.manga-chapter-img, .image_list .page-break img, .reading-content img.manga-chapter-img");
        var images = await api.cssAll(html, imgSel);
        var urls = [];

        for (var i = 0; i < images.length; i++) {
          var attrs = (images[i] && images[i].attrs) || {};
          var candidates = [attrs.src, attrs["data-src"], attrs["data-lazy-src"], attrs["data-original"]];
          var src = "";
          for (var ci = 0; ci < candidates.length; ci++) {
            var cand = String(candidates[ci] || "").trim();
            if (!cand) continue;
            var candLower = cand.toLowerCase();
            if (candLower.indexOf("data:") === 0) continue;
            if (candLower.indexOf("http") === 0 || candLower.indexOf("//") === 0 || candLower.charAt(0) === "/") {
              src = cand;
              break;
            }
          }
          if (!src) continue;

          var lower = src.toLowerCase();
          if (lower.indexOf(".svg") !== -1) continue;
          if (lower.indexOf(".gif") !== -1 && lower.indexOf("icon") !== -1) continue;

          var absolute = makeAbsolute(src);
          if (absolute && urls.indexOf(absolute) === -1) {
            urls.push(absolute);
          }
        }
        return urls;
      } catch (e) {
        throw e;
      }
    },

    async fetchMoreChapters() {
      return null;
    },

    async getFilteredManga(args) {
      try {
        var genre = (args && args.genre) || null;
        var type = (args && args.type) || null;
        var page = (args && args.page) || 1;

        var queryParams = [];
        if (genre) queryParams.push("genre=" + encodeURIComponent(genre));
        if (type) queryParams.push("type=" + encodeURIComponent(type));
        if (args && args.state) queryParams.push("state=" + encodeURIComponent(args.state));
        queryParams.push("page=" + page);

        var url = baseUrl + "/series?" + queryParams.join("&");
        var html = await fetchHtml(url);

        var listSel = sel("filter_list", ".listupd .bs, .page-listing-item .row .col-6");
        return await toMangaList(html, listSel, {
          titleSel: sel("filter_title", ".tt, img"),
          coverSel: sel("filter_cover", "img"),
          urlSel: sel("filter_url", "a"),
        });
      } catch (e) {
        return [];
      }
    },

    async getGenresAndTypes() {
      try {
        var html = await fetchHtml(baseUrl + "/series");
        var genreItems = await api.cssAll(html, "select[name='genre'] option, select#select_genre option, select#genre option");
        var genres = [];
        for (var i = 0; i < genreItems.length; i++) {
          var opt = genreItems[i];
          var rawVal = opt.attrs && opt.attrs.value;
          var value = String(rawVal === undefined || rawVal === null ? (opt.text || "") : rawVal).trim();
          if (value && value !== "all") {
            genres.push(value);
          }
        }

        var typeItems = await api.cssAll(html, "select[name='type'] option, select#select_type option, select#type option");
        var types = [];
        for (var i = 0; i < typeItems.length; i++) {
          var opt = typeItems[i];
          var rawVal = opt.attrs && opt.attrs.value;
          var value = String(rawVal === undefined || rawVal === null ? (opt.text || "") : rawVal).trim();
          if (value && value !== "all") {
            types.push(value);
          }
        }

        return {
          genres: genres.length > 0 ? genres : defaultGenres,
          types: types.length > 0 ? types : defaultTypes,
        };
      } catch (e) {
        return { genres: defaultGenres, types: defaultTypes };
      }
    },

    async getChapterContent(args) {
      var imageUrls = await this.getChapterPages(args);
      return { kind: "image", imageUrls: imageUrls };
    },

    getImageHeaders() {
      var referer = lastChapterUrl || imageReferer;
      var headers = {
        "Referer": canonicalizeHost(referer),
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
        "Sec-Fetch-Dest": "image",
        "Sec-Fetch-Mode": "no-cors",
        "Sec-Fetch-Site": "same-origin",
      };
      if (userAgent) headers["User-Agent"] = userAgent;
      return headers;
    },

    sanitizeCoverUrl(args) {
      return canonicalizeHost((args && args.url) || "");
    },
  };
}
