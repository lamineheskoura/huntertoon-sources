// Live test: the real Comix source against the public API (comix.st).
// Run: node tools/comix/comix_live_test.js
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "comix", "source.js"));

// The app bridge utf8-decodes and falls back to latin1 for binary bodies:
// every char code is then one original byte.
const decode = (buf) => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch (e) {
    return buf.toString("latin1");
  }
};

const api = {
  http: async (url, opts) => {
    const res = await fetch(url, {
      method: (opts && opts.method) || "GET",
      headers: (opts && opts.headers) || {},
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      headers: Object.fromEntries(res.headers),
      body: decode(buf),
    };
  },
};

const src = createSource(api, { base_url: "https://comix.st" });

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

(async () => {
  assert(src.requiresCloudflare === false, "no Cloudflare challenge needed");

  const genres = await src.getGenresAndTypes();
  console.log("genres:", genres.genres.length, "types:", genres.types.join(","));
  assert(!genres.genres.some((g) => /Mature|Ecchi|Hentai|Smut|Adult/i.test(g)),
    "adult genres are not offered as filters");
  assert(!genres.genres.some((g) => /Boys Love|Girls Love|Yaoi|Yuri/i.test(g)),
    "deviant genres are not offered as filters");
  assert((await src.getFilteredManga({ genre: "Boys Love" })).length === 0,
    "Boys Love filter resolves to nothing");
  assert((await src.getFilteredManga({ genre: "Girls Love" })).length === 0,
    "Girls Love filter resolves to nothing");

  const home = await src.getHomepageManga({ page: 1 });
  console.log("home:", home.length, home[0] && home[0].title);
  assert(home.length > 0, "homepage loads");
  assert(home.every((m) => /\/title\/[a-z0-9]+-/i.test(m.detailUrl)), "homepage detail urls");

  const search = await src.search({ query: "the almighty baby steps", page: 1 });
  console.log("search:", search.length, search[0] && search[0].title);
  assert(search.length > 0, "search returns results");

  const filtered = await src.getFilteredManga({ genre: "Action", type: "manhwa", page: 1 });
  console.log("filtered:", filtered.length, filtered[0] && filtered[0].title);
  assert(filtered.length > 0, "genre/type filter returns results");

  const details = await src.getMangaDetails({ url: search[0].detailUrl });
  console.log("details:", details.title, "| rating:", details.contentRating,
    "| chapters:", details.chapters.length, "| more:", details.hasMoreChapters);
  assert(details.title.length > 0, "details load");
  assert(details.contentRating === "safe", "only safe titles are served");
  assert(!details.genres.some((g) => /Boys Love|Girls Love|Yaoi|Yuri/i.test(g)),
    "no deviant genre on a served title");
  assert(details.chapters.length > 0, "chapter list loads");

  if (details.hasMoreChapters) {
    const more = await src.fetchMoreChapters({ url: details.originalUrl, nextPage: 2 });
    console.log("more chapters:", more.chapters.length, "page", more.lastFetchedPage);
    assert(more.chapters.length > 0, "chapter pagination works");
  }

  const chapterUrl = details.chapters[0].url;
  const content = await src.getChapterContent({ url: chapterUrl });
  console.log("pages:", content.imageUrls.length, "| first:", content.imageUrls[0]);
  assert(content.kind === "image" && content.imageUrls.length > 0, "chapter pages load");
  assert(content.imageAspects && content.imageAspects.length === content.imageUrls.length,
    "per-page aspect ratios load");

  const pageHeaders = src.getImageHeaders({ url: content.imageUrls[0] });
  // The CDN trims the Referer: a whitespace-only value is served, any other
  // non-empty value is 403.
  assert(pageHeaders.Referer.trim() === "", "page images are fetched without a Referer");
  const coverHeaders = src.getImageHeaders({ url: details.coverUrl });
  assert(coverHeaders.Referer.length > 0, "covers carry the site referer");

  // The page image CDN serves every page from a pool of throwaway hosts and
  // the API hands out a random host per page, so a good share of the pages
  // pointed at a host that times out. The source moves the whole chapter onto
  // one host that answers - check that, and that the pages really load.
  const pageHosts = {};
  for (const u of content.imageUrls) {
    const host = u.replace(/^https?:\/\/([^/]+).*/, "$1");
    pageHosts[host] = (pageHosts[host] || 0) + 1;
  }
  console.log("page image hosts:", Object.keys(pageHosts).length);
  assert(Object.keys(pageHosts).length === 1, "every page of the chapter uses one host");

  let imageOk = 0;
  let imageBad = 0;
  for (const u of content.imageUrls) {
    try {
      const res = await fetch(u, { headers: src.getImageHeaders({ url: u }), redirect: "follow" });
      if (res.body) res.body.cancel();
      if (res.status === 200) imageOk++;
      else imageBad++;
    } catch (e) {
      imageBad++;
    }
  }
  console.log("page images:", imageOk, "ok /", imageBad, "bad");
  assert(imageBad === 0, "every page image answers 200");

  const img = await fetch(content.imageUrls[0], { headers: pageHeaders });
  console.log("image:", img.status, img.headers.get("content-type"));
  assert(img.status === 200, "page image downloads");
  if (img.body) img.body.cancel();

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
