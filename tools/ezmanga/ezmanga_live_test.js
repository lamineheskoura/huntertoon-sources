// Live test for the EzManga source: runs the REAL source.js against the live
// site with a Node stand-in for the app's JS bridge (http + now).
//
// The JSON API (vapi.ezmanga.org) answers from anywhere. The media host that
// serves the covers and the reader pages sits behind the same Cloudflare
// firewall that blocks datacenter IPs, so the image bytes cannot be fetched
// from here - the test checks the URLs the API hands out instead.
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "ezmanga", "source.js"));

const api = {
  http: async (url, opts) => {
    const res = await fetch(url, {
      method: (opts && opts.method) || "GET",
      headers: (opts && opts.headers) || {},
      redirect: "follow",
      signal: AbortSignal.timeout(40000),
    });
    const body = await res.text();
    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      headers: Object.fromEntries(res.headers),
      body,
    };
  },
  now: () => Date.now(),
};

const src = createSource(api, { base_url: "https://ezmanga.org" });

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

(async () => {
  const home = await src.getHomepageManga({ page: 1 });
  console.log("home:", home.length, home.slice(0, 3).map((x) => x.title).join(" | "));
  assert(home.length > 0, "homepage returns manga cards");
  assert(home.every((x) => x.title && x.detailUrl && x.coverUrl), "cards carry title, cover and detail url");
  assert(home.every((x) => x.coverUrl.indexOf("media.ezmanga.org") > 0), "covers point at the site media host");

  const home2 = await src.getHomepageManga({ page: 2 });
  console.log("home page 2:", home2.length);
  assert(home2.length > 0, "catalog paginates");
  assert(home2[0].detailUrl !== home[0].detailUrl, "page 2 is not a repeat of page 1");

  const search = await src.search({ query: "dragon", page: 1 });
  console.log("search:", search.length, search.slice(0, 3).map((x) => x.title).join(" | "));
  assert(search.length > 0, "search returns results");

  const tax = await src.getGenresAndTypes();
  console.log("genres:", tax.genres.length, tax.genres.slice(0, 8).join(", "));
  assert(tax.genres.length > 5, "genre taxonomy loads");

  const filtered = await src.getFilteredManga({ genre: tax.genres[0], page: 1 });
  console.log("filtered:", filtered.length, filtered.slice(0, 3).map((x) => x.title).join(" | "));
  assert(filtered.length > 0, "genre filter returns results");

  const byType = await src.getFilteredManga({ type: "manhwa", page: 1 });
  assert(byType.length > 0, "type filter returns results");

  const detail = await src.getMangaDetails({ url: home[0].detailUrl });
  console.log("detail:", detail.title, "| chapters:", detail.chapters.length, "| genres:", detail.genres.join(", "));
  assert(!!detail.title, "details load");
  assert(detail.chapters.length > 0, "chapters load");
  assert(!!detail.description, "description loads");
  assert(!!detail.status, "status loads");

  if (detail.hasMoreChapters) {
    const more = await src.fetchMoreChapters({ url: home[0].detailUrl, nextPage: 2 });
    console.log("more chapters:", more.chapters.length);
    assert(more.chapters.length > 0, "chapter pagination works");
  } else {
    console.log("more chapters: (series fits in one page)");
  }

  // a free chapter: the API returns its page images
  const free = detail.chapters.filter((c) => !c.isLocked)[0] || detail.chapters[0];
  const locked = detail.chapters.filter((c) => c.isLocked)[0];
  console.log("free chapter:", free && free.number, "| locked chapter:", locked && locked.number);
  const pages = await src.getChapterPages({ url: free.url });
  console.log("chapter", free.number, "pages:", pages.length, pages[0]);
  assert(pages.length > 0, "reader pages load");
  assert(pages.every((u) => u.indexOf("media.ezmanga.org") > 0), "pages point at the site media host");

  const content = await src.getChapterContent({ url: free.url });
  assert(content.kind === "image" && content.imageUrls.length === pages.length, "chapter content wraps the pages");
  assert(!!content.imageAspects, "page aspects come from the API");

  if (locked) {
    const lockedPages = await src.getChapterPages({ url: locked.url });
    assert(lockedPages.length === 0, "a paid chapter carries no page images");
  }

  const headers = src.getImageHeaders({ url: pages[0] });
  assert(!!headers["User-Agent"] && !!headers["Referer"], "image headers carry a UA and a referer");

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
