// Live test for the ReadComicsOnline source: runs the REAL source.js against
// the live site with a Node stand-in for the app's JS bridge (http + now).
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "readcomicsonline", "source.js"));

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

const src = createSource(api, { base_url: "https://readcomicsonline.lol" });

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

(async () => {
  const home = await src.getHomepageManga({ page: 1 });
  console.log("home:", home.length, home.slice(0, 3).map((x) => x.title).join(" | "));
  assert(home.length > 0, "homepage returns manga cards");
  assert(home.every((x) => x.title && x.detailUrl && x.coverUrl), "cards carry title, cover and detail url");
  assert(home.every((x) => x.coverUrl.includes("cdn.readcomicsonline.lol/covers/")), "covers point at the site CDN");

  const home2 = await src.getHomepageManga({ page: 2 });
  console.log("home page 2:", home2.length);
  assert(home2.length > 0, "catalog paginates");
  assert(home2[0].detailUrl !== home[0].detailUrl, "page 2 is not a repeat of page 1");

  const search = await src.search({ query: "batman", page: 1 });
  console.log("search:", search.length, search.slice(0, 3).map((x) => x.title).join(" | "));
  assert(search.length > 0, "search returns results");

  const tax = await src.getGenresAndTypes();
  console.log("genres:", tax.genres.length, tax.genres.slice(0, 8).join(", "));
  assert(tax.genres.length > 5, "genre taxonomy loads");

  const filtered = await src.getFilteredManga({ genre: tax.genres[0], page: 1 });
  console.log("filtered:", filtered.length, filtered.slice(0, 3).map((x) => x.title).join(" | "));
  assert(filtered.length > 0, "genre filter returns results");

  // a label whose site slug is not the slugified label
  const odd = tax.genres.filter((g) => /[^a-z0-9 ]/i.test(g))[0];
  if (odd) {
    const oddFiltered = await src.getFilteredManga({ genre: odd, page: 1 });
    console.log("filtered [" + odd + "]:", oddFiltered.length);
    assert(oddFiltered.length > 0, "a label with punctuation filters through its site slug");
  }

  // every genre of the taxonomy must return something
  for (const g of tax.genres) {
    const r = await src.getFilteredManga({ genre: g, page: 1 });
    assert(r.length > 0, 'genre "' + g + '" returns results');
  }

  const detail = await src.getMangaDetails({ url: home[0].detailUrl });
  console.log("detail:", detail.title, "| chapters:", detail.chapters.length, "| genres:", detail.genres.join(", "));
  assert(!!detail.title, "details load");
  assert(detail.chapters.length > 0, "chapters load");
  assert(detail.genres.length > 0, "genres load");
  assert(!!detail.description, "description loads");
  // the genres must be the comic's own, not the site-wide nav menu
  assert(detail.genres.length < tax.genres.length, "detail genres are the comic's own, not the whole nav menu");

  const chapter = detail.chapters[0];
  const pages = await src.getChapterPages({ url: chapter.url });
  console.log("chapter", chapter.number, "pages:", pages.length, pages[0]);
  assert(pages.length > 0, "reader pages load");
  assert(pages.every((u) => u.includes("cdn.readcomicsonline.lol/pages/")), "pages point at the page CDN");

  const headers = src.getImageHeaders({ url: pages[0] });
  assert(!!headers["User-Agent"] && !!headers["Referer"], "image headers carry a UA and a referer");

  const img = await fetch(pages[0], { headers, signal: AbortSignal.timeout(30000) });
  console.log("first image:", img.status, img.headers.get("content-type"));
  assert(img.status === 200, "page image downloads");
  if (img.body) await img.body.cancel();

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
