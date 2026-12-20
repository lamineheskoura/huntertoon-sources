// Offline self-check for kolnovel source.js: cursor-paginated discover,
// q= search, genre scan filter, SSR + AJAX chapter index, reader text chapter.
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "kolnovel", "source.js"));

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

function hasHeader(headers, name) {
  return Object.keys(headers || {}).some((k) => k.toLowerCase() === name.toLowerCase());
}

function chapterRow(id, number, title, url, views, date) {
  return (
    '<li class="kol-series-chapter" data-kol-chapter-row data-ID="' + id + '" data-chapter-id="' + id + '">' +
    '<label class="kol-series-chapter__selection" hidden><input type="checkbox" data-kol-chapter-select value="' + id + '"><span class="screen-reader-text">تحديد الفصل ' + number + '</span></label>' +
    '<a class="kol-ui-link kol-ui-link--primary kol-series-chapter__link" href="' + url + '" data-kol-chapter-transition-link data-kol-chapter-id="' + id + '">' +
    '<span class="kol-series-chapter__number" dir="ltr" data-kol-chapter-number="' + number + '">' +
    '<span class="screen-reader-text">فصل ' + number + '</span>' +
    '<span class="kol-series-chapter__numeral" aria-hidden="true" title="' + number + '">' + number + '</span></span>' +
    '<span class="kol-series-chapter__title"><span class="kol-series-chapter__title-copy" title="' + title + '" data-kol-chapter-title>' + title + '</span></span>' +
    '<span class="kol-series-chapter__meta"><span class="kol-series-chapter__volume">المجلد 3</span>' +
    '<span class="kol-series-chapter__views" aria-label="المشاهدات ' + views + '"><svg viewBox="0 0 24 24"></svg>' +
    '<span class="kol-series-chapter__views-count" dir="ltr">' + views + '</span></span>' +
    '<time class="kol-series-chapter__date" data-kol-chapter-date dir="ltr" datetime="2026-12-20T20:37:56+02:00">' + date + '</time>' +
    '</span></a></li>'
  );
}

const ROW_107 = chapterRow("310601", "107", "الفصل الثاني: اتفاق (الجزء 5)", "https://kolnovel.com/shaag24slug-310601/", "2", "20/12/2026");
const ROW_106 = chapterRow("310540", "106", "الفصل الثاني: اتفاق (الجزء 4)", "https://kolnovel.com/shaag24slug-310540/", "5", "19/12/2026");
const ROW_105 = chapterRow("310500", "105", "البداية", "https://kolnovel.com/shaag24slug-310500/", "9", "18/12/2026");

const SERIES_HTML =
  '<!doctype html><html dir="rtl"><head><title>سلسلة</title>' +
  '<meta property="og:image" content="https://kolnovel.com/wp-content/uploads/site-logo.png">' +
  '</head><body><article>' +
  '<header class="kol-series-dossier__masthead"><h1 class="kol-series-dossier__title" itemprop="name">كيف أعاد بطل واقعي بناء المملكة</h1>' +
  '<div class="kol-series-dossier__title-meta"><p class="kol-series-dossier__byline"><span>بقلم</span> <a href="https://kolnovel.com/writer/x/">دوجيومارو</a></p></div></header>' +
  '<div class="kol-series-dossier__aside"><div class="kol-ui-cover kol-series-dossier__cover" itemprop="image">' +
  '<img width="442" height="640" src="https://kolnovel.com/wp-content/uploads/2026/08/RealistHero-LN-v03-Cover.jpg" alt="غلاف">' +
  '</div><dl><div><dt>الحالة</dt><dd>مستمرة</dd></div></dl></div>' +
  '<div class="kol-series-dossier__synopsis" data-kol-synopsis><div class="kol-series-dossier__prose entry-content is-clamped" id="kol-series-synopsis-1" itemprop="description" data-kol-synopsis-body><p>وصف الصفحة.</p></div></div>' +
  '<div class="kol-series-dossier__genres"><a href="https://kolnovel.com/genre/action/">أكشن</a></div>' +
  '<section data-kol-series-id="289182" data-post-id="289182" data-kol-volume-nonce="f5939985d2">' +
  '<details class="kol-series-editorial__volume" data-kol-chapter-volume="__kol_all__" open data-kol-volume-page="1" data-kol-volume-pages="2">' +
  '<ul>' + ROW_107 + ROW_106 + '</ul></details></section>' +
  '</article></body></html>';

const CHAPTER_PAGE_HTML =
  '<!doctype html><html><head><title>فصل</title></head><body><article>' +
  '<h1 id="kol-chapter-context-title" data-kol-reader-title>عنوان الفصل من الصفحة</h1>' +
  '<div id="kol_content" class="epcontent entry-content" data-kol-reader-content itemprop="text">' +
  '<p><strong>الفصل 105: البداية</strong></p><p>نص بديل من صفحة الفصل &#8221;سليم&#8221;.</p>' +
  '</div><div class="kol-chapter-reading__endnote"><p>ملاحظة الموقع</p></div>' +
  '</article></body></html>';

// A series page without the volume nonce: the extra pages must come from the
// site's own ?chapter_page= pagination instead of the AJAX index.
const NO_NONCE_HTML =
  '<!doctype html><html><head><title>سلسلة</title></head><body><article>' +
  '<h1 class="kol-series-dossier__title">سلسلة بلا نونص</h1>' +
  '<section data-post-id="777">' +
  '<details data-kol-chapter-volume="__kol_all__" data-kol-volume-pages="2"><ul>' + ROW_107 + '</ul></details>' +
  '</section></article></body></html>';

const SINGLE_PAGE_HTML =
  '<!doctype html><html><head><title>سلسلة</title></head><body><article>' +
  '<h1 class="kol-series-dossier__title">سلسلة بصفحة واحدة</h1>' +
  '<section data-post-id="888" data-kol-volume-nonce="abc123">' +
  '<details data-kol-chapter-volume="__kol_all__" data-kol-volume-pages="1"><ul>' + ROW_106 + '</ul></details>' +
  '</section></article></body></html>';

const TITLES_JSON = JSON.stringify({
  data: {
    id: 289182,
    title: "كيف أعاد بطل واقعي بناء المملكة",
    cover_url: "https://kolnovel.com/wp-content/uploads/2026/08/RealistHero-LN-v03-Cover-207x300.jpg",
    description: "بعد وفاة جده، يجد كازويا سوما نفسه وحيدًا.",
    genres: [{ name: "أكشن", slug: "action" }, { name: "خيال", slug: "%d8%ae%d9%8a%d8%a7%d9%84" }],
    status: "Ongoing",
    year: "2016",
    chapter_count: 3,
  },
});

const READER_JSON = JSON.stringify({
  data: {
    access: { entry_id: 310601, is_locked: false, has_access: true },
    entry: {
      id: 310601,
      title: "كيف أعاد بطل واقعي بناء المملكة 107",
      content:
        '<p><strong>الفصل 107: الفصل الثاني: اتفاق (الجزء 5)</strong></p>\n' +
        '<p>قالت جان: &#8221; هل تفكرين في إعادة السيد ألبرت إلى العرش؟&#8221;</p>\n',
    },
  },
});

function discoverPage(items, nextCursor) {
  return JSON.stringify({
    data: items.map((t) => ({
      id: t.id,
      title: t.title,
      slug: "slug-" + t.id,
      url: "https://kolnovel.com/series/slug-" + t.id + "/",
      cover_url: "https://kolnovel.com/wp-content/uploads/" + t.id + ".jpg",
      status: "Ongoing",
      year: "2020",
      chapter_count: 3,
      genres: [{ name: t.genre, slug: t.genre }],
    })),
    meta: { has_more: !!nextCursor, next_cursor: nextCursor || null, catalog_summary_version: 2 },
  });
}

(async () => {
  const calls = [];
  const api = {
    async http(url, opts) {
      calls.push({ url, headers: (opts && opts.headers) || {} });
      if (url.indexOf("/wp-json/app/v2/discover") !== -1) {
        const q = /[?&]q=([^&]*)/.exec(url);
        if (q) {
          const term = decodeURIComponent(q[1]);
          if (term !== "سيف") return { ok: true, status: 200, body: discoverPage([], null), headers: {} };
          return { ok: true, status: 200, body: discoverPage([{ id: 900, title: "تجسيد أقوى إله سيف", genre: "أكشن" }], null), headers: {} };
        }
        const cursor = /[?&]cursor=([^&]*)/.exec(url);
        if (!cursor) return { ok: true, status: 200, body: discoverPage([{ id: 1, title: "رواية أولى", genre: "أكشن" }, { id: 2, title: "رواية ثانية", genre: "دراما" }], "CURSOR2"), headers: {} };
        if (decodeURIComponent(cursor[1]) === "CURSOR2") {
          return { ok: true, status: 200, body: discoverPage([{ id: 3, title: "رواية ثالثة", genre: "أكشن" }], null), headers: {} };
        }
        return { ok: true, status: 200, body: discoverPage([], null), headers: {} };
      }
      if (url.indexOf("/wp-json/app/v2/titles/289182") !== -1) return { ok: true, status: 200, body: TITLES_JSON, headers: {} };
      if (url.indexOf("/wp-json/app/v2/reader/310601") !== -1) return { ok: true, status: 200, body: READER_JSON, headers: {} };
      if (url.indexOf("/wp-admin/admin-ajax.php") !== -1) {
        const page = /[?&]page=(\d+)/.exec(url)[1];
        if (page === "2") {
          return { ok: true, status: 200, body: JSON.stringify({ success: true, data: { html: ROW_105, page: 2, pages: 2, total: 3 } }), headers: {} };
        }
        return { ok: true, status: 200, body: JSON.stringify({ success: true, data: { html: ROW_107 + ROW_106, page: 1, pages: 2, total: 3 } }), headers: {} };
      }
      if (url.indexOf("/series/slug-289182/") !== -1) {
        return { ok: true, status: 200, body: SERIES_HTML, headers: {} };
      }
      if (url.indexOf("/series/slug-777/") !== -1) {
        if (url.indexOf("chapter_page=2") !== -1) {
          return { ok: true, status: 200, body: '<html><body><ul>' + ROW_105 + '</ul></body></html>', headers: {} };
        }
        return { ok: true, status: 200, body: NO_NONCE_HTML, headers: {} };
      }
      if (url.indexOf("/series/slug-888/") !== -1) {
        return { ok: true, status: 200, body: SINGLE_PAGE_HTML, headers: {} };
      }
      if (url.indexOf("-310500/") !== -1) return { ok: true, status: 200, body: CHAPTER_PAGE_HTML, headers: {} };
      return { ok: false, status: 404, body: "", headers: {} };
    },
    async cssHtml(html, selector) {
      if (selector === "#kol_content") {
        const i = String(html).indexOf('id="kol_content"');
        if (i === -1) return "";
        const start = String(html).indexOf(">", i) + 1;
        const end = String(html).indexOf("</div>", start);
        return String(html).slice(start, end);
      }
      return "";
    },
    async cssAttr() { return ""; },
    async cssText() { return ""; },
    async cssAll() { return []; },
    async cssListHtml() { return []; },
  };

  const SERIES_URL = "https://kolnovel.com/series/slug-289182/";
  const src = createSource(api, { base_url: "https://kolnovel.com" });

  // 1) Homepage: page 1 then page 2 through the opaque cursor.
  const home1 = await src.getHomepageManga({ page: 1 });
  assert(home1.length === 2, "homepage page 1 returns the discover items");
  assert(home1[0].title === "رواية أولى" && home1[0].detailUrl === "https://kolnovel.com/series/slug-1/", "homepage card title/detailUrl");
  assert(home1[0].coverUrl === "https://kolnovel.com/wp-content/uploads/1.jpg", "homepage coverUrl is absolute");
  assert(home1[0].contentType === "novel", "homepage card is a novel");
  assert(!hasHeader(calls[0].headers, "user-agent"), "homepage request leaves User-Agent to the app fingerprint");

  const home2 = await src.getHomepageManga({ page: 2 });
  assert(home2.length === 1 && home2[0].title === "رواية ثالثة", "homepage page 2 follows meta.next_cursor");
  assert(calls[1].url.indexOf("cursor=CURSOR2") !== -1, "page 2 request carries the cached cursor");

  const home1Again = await src.getHomepageManga({ page: 1 });
  assert(home1Again.length === 2 && home1Again[0].title === "رواية أولى", "re-requesting page 1 restarts the walk (pull-to-refresh)");

  // 2) Search uses q= (the site ignores ?search=).
  const found = await src.search({ query: "سيف", page: 1 });
  assert(found.length === 1 && found[0].title === "تجسيد أقوى إله سيف", "search returns q= matches");
  assert(calls[calls.length - 1].url.indexOf("q=") !== -1 && calls[calls.length - 1].url.indexOf("search=") === -1, "search request uses q= not search=");
  assert((await src.search({ query: "سيف", page: 2 })).length === 0, "search past the last page returns empty (load-more stops)");

  // 3) Genre filter scans the catalog and matches genre names.
  const filtered = await src.getFilteredManga({ genre: "أكشن", page: 1 });
  assert(filtered.length === 2, "genre filter collects matching cards across scanned pages");
  assert(filtered.every((c) => c.title !== "رواية ثانية"), "genre filter drops non-matching titles");
  assert((await src.getFilteredManga({ genre: "دراما", page: 1 })).length === 1, "second genre filter scans independently");

  // 4) Detail: SSR page + titles API + AJAX chapter pages.
  const detail = await src.getMangaDetails({ url: SERIES_URL });
  assert(detail.title === "كيف أعاد بطل واقعي بناء المملكة", "detail title from the SSR dossier");
  assert(detail.coverUrl === "https://kolnovel.com/wp-content/uploads/2026/08/RealistHero-LN-v03-Cover.jpg", "detail cover is the dossier cover, not og:image");
  assert(detail.description === "بعد وفاة جده، يجد كازويا سوما نفسه وحيدًا.", "detail description from the titles API");
  assert(detail.genres.join(",") === "أكشن,خيال", "detail genres from the titles API");
  assert(detail.status === "مستمرة", "detail status Ongoing mapped to Arabic");
  assert(detail.year === "2016", "detail year from the titles API");
  assert(detail.chapters.length === 3, "detail merges SSR page 1 with AJAX page 2");
  assert(detail.chapters.map((c) => c.number).join(",") === "107,106,105", "chapters sorted newest first");
  assert(detail.chapters[0].title === "الفصل الثاني: اتفاق (الجزء 5)", "chapter title from data-kol-chapter-title");
  assert(detail.chapters[0].url === "https://kolnovel.com/shaag24slug-310601/", "chapter url is the row link");
  assert(detail.chapters[0].views === 2 && detail.chapters[0].date === "20/12/2026", "chapter views/date parsed");
  assert(detail.chapters[0].isLocked === false, "chapter is not locked");
  assert(detail.hasMoreChapters === false && detail.contentType === "novel", "detail flags");
  assert(calls.some((c) => c.url.indexOf("admin-ajax.php") !== -1 && c.url.indexOf("nonce=f5939985d2") !== -1 && c.url.indexOf("series_id=289182") !== -1), "chapter AJAX carries the page nonce and series id");

  // 4b) No nonce on the series page: extra pages come from ?chapter_page=.
  calls.length = 0;
  const noNonce = await src.getMangaDetails({ url: "https://kolnovel.com/series/slug-777/" });
  assert(noNonce.chapters.map((c) => c.number).join(",") === "107,105", "series without a nonce pages through ?chapter_page=");
  assert(!calls.some((c) => c.url.indexOf("admin-ajax.php") !== -1), "series without a nonce never calls the AJAX index");
  assert(calls.some((c) => c.url.indexOf("chapter_page=2") !== -1), "the ?chapter_page= request was made");

  // 4c) A single-page series makes no extra request at all.
  calls.length = 0;
  const single = await src.getMangaDetails({ url: "https://kolnovel.com/series/slug-888/" });
  assert(single.chapters.length === 1 && single.chapters[0].number === "106", "single-page series returns its one page");
  assert(!calls.some((c) => c.url.indexOf("admin-ajax.php") !== -1), "single-page series makes no chapter AJAX request");

  // 5) Chapter text through the reader API.
  const ch = await src.getChapterContent({ url: "https://kolnovel.com/shaag24slug-310601/" });
  assert(ch.kind === "text", "chapter kind is text");
  assert(ch.chapterTitle === "الفصل الثاني: اتفاق (الجزء 5)", "chapter title stripped of the الفصل N: prefix");
  assert(ch.textContent.indexOf("<p><strong>الفصل 107") === 0, "chapter body keeps its HTML paragraphs");
  assert(ch.textContent.indexOf("هل تفكرين في إعادة السيد ألبرت إلى العرش؟") !== -1, "chapter body keeps the decoded text");

  // 6) Reader API failure falls back to the chapter page body.
  const fallback = await src.getChapterContent({ url: "https://kolnovel.com/shaag24slug-310500/" });
  assert(fallback.chapterTitle === "البداية", "fallback chapter title from the page body heading");
  assert(fallback.textContent.indexOf("نص بديل من صفحة الفصل") !== -1, "fallback reads #kol_content");
  assert(fallback.textContent.indexOf("ملاحظة الموقع") === -1, "fallback stops at the chapter body, not the site endnote");

  // 7) Legacy reader-API chapter URLs still resolve.
  const legacy = await src.getChapterContent({ url: "https://kolnovel.com/wp-json/app/v2/reader/310601" });
  assert(legacy.chapterTitle === "الفصل الثاني: اتفاق (الجزء 5)", "legacy /reader/<id> URL resolves to the chapter id");

  // 8) Image headers leave the fingerprint to the app.
  const img = src.getImageHeaders({ url: "https://kolnovel.com/wp-content/uploads/1.jpg" });
  assert(!hasHeader(img, "user-agent"), "image headers leave User-Agent to the app fingerprint");
  assert(img.Referer === "https://kolnovel.com/", "image headers keep Referer");

  const taxonomy = await src.getGenresAndTypes();
  assert(taxonomy.genres.indexOf("أكشن") !== -1 && taxonomy.types.join(",") === "novel", "genres/types taxonomy");
})();
