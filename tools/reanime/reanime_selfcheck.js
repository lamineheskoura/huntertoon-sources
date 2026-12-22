// Offline self-check for the reanime source: cursor-paged home feed, search,
// facets/filters, details + full episode list, and watch-page embed servers.
// No network: every api.http call is answered by the handler below.
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "reanime", "source.js"));

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

function hasHeader(headers, name) {
  return Object.keys(headers || {}).some((k) => k.toLowerCase() === name.toLowerCase());
}

function response(body, status) {
  const code = status || 200;
  return {
    ok: code >= 200 && code < 300,
    status: code,
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: {},
  };
}

function json(body) {
  return response(body, 200);
}

const ALL_CALLS = [];
function mock(handler) {
  const calls = [];
  const api = {
    async http(url, opts) {
      const o = opts || {};
      const call = { url: String(url), method: o.method || "GET", headers: o.headers || {} };
      calls.push(call);
      ALL_CALLS.push(call);
      return handler(String(url), o);
    },
  };
  return { calls, api };
}

function makeSource(handler, config) {
  const m = mock(handler);
  return {
    calls: m.calls,
    src: createSource(m.api, config || { base_url: "https://reanime.cz" }),
  };
}

async function expectThrow(fn, part, label) {
  try {
    await fn();
    assert(false, label + " (did not throw)");
  } catch (e) {
    const message = String((e && e.message) || e);
    assert(message.indexOf(part) !== -1, label + " (" + message + ")");
  }
}

function item(id, title, cover) {
  return {
    anime_id: id,
    title: { english: title, native: title + " native", romaji: title + " romaji" },
    cover_image: {
      extra_large: cover ? "/cover/large/" + cover : "",
      large: cover ? "/cover/medium/" + cover : "",
      medium: cover ? "/cover/small/" + cover : "",
    },
  };
}

function homePage(data, next, more) {
  return json({ data: data, next_cursor: next || null, has_more: !!more });
}

// ---------------------------------------------------------------------------
// Homepage: opaque cursor chain, cache, reset and has_more stop.
// ---------------------------------------------------------------------------
const HOME1 = homePage([item("psyren-9qpamm", "PSYREN", "psyren.jpg"), item("aoashi", "Aoashi", "aoashi.jpg")], "C1", true);
const HOME2 = homePage([item("yozakura", "Yozakura Family", "yozakura.jpg")], "C2", true);
const HOME3 = homePage([item("last", "Last Page Show", "last.jpg")], null, false);

function homeHandler(url) {
  const cursor = new URL(url).searchParams.get("cursor");
  if (!cursor) return HOME1;
  if (cursor === "C1") return HOME2;
  if (cursor === "C2") return HOME3;
  return homePage([], null, false);
}

(async () => {
  const home = makeSource(homeHandler);
  const p1 = await home.src.getHomepageManga({ page: 1 });
  assert(p1.length === 2, "home page 1 maps both cards");
  assert(p1[0].title === "PSYREN", "home title prefers title.english");
  assert(p1[0].coverUrl === "https://reanime.cz/cover/medium/psyren.jpg", "home card cover uses the large card field");
  assert(p1[0].detailUrl === "https://reanime.cz/anime/psyren-9qpamm", "home card detail URL is /anime/<slug>");
  assert(p1[0].contentType === "anime", "home card content type is anime");
  assert(home.calls.length === 1 && !home.calls[0].url.includes("cursor="), "home page 1 requests without a cursor");
  assert(!hasHeader(home.calls[0].headers, "user-agent"), "home request carries no User-Agent");
  assert(home.calls[0].headers["Accept-Language"] === "ar,en-US;q=0.9,en;q=0.8", "home request keeps Accept-Language");
  assert(home.calls[0].headers["Referer"] === "https://reanime.cz/", "home request keeps Referer");

  const p2 = await home.src.getHomepageManga({ page: 2 });
  assert(p2.length === 1 && p2[0].title === "Yozakura Family", "home page 2 follows next_cursor");
  assert(home.calls.length === 2 && home.calls[1].url.includes("cursor=C1"), "home page 2 sends cursor C1");
  const p2again = await home.src.getHomepageManga({ page: 2 });
  assert(p2again.length === 1 && home.calls.length === 3, "home page 2 reuses the cached cursor");
  const p3 = await home.src.getHomepageManga({ page: 3 });
  assert(p3.length === 1 && p3[0].title === "Last Page Show", "home page 3 follows cursor C2");
  assert(home.calls.length === 4 && home.calls[3].url.includes("cursor=C2"), "home page 3 sends cursor C2");
  const p4 = await home.src.getHomepageManga({ page: 4 });
  assert(p4.length === 0 && home.calls.length === 4, "home page 4 stops without a request when has_more is false");
  const p1again = await home.src.getHomepageManga({ page: 1 });
  assert(p1again.length === 2 && home.calls.length === 5 && !home.calls[4].url.includes("cursor="), "home page 1 resets the cursor chain");

  const fresh2 = makeSource(homeHandler);
  const f2 = await fresh2.src.getHomepageManga({ page: 2 });
  assert(f2.length === 1 && f2[0].title === "Yozakura Family" && fresh2.calls.length === 2, "fresh page 2 rebuilds page 1 then page 2");
  const fresh3 = makeSource(homeHandler);
  const f3 = await fresh3.src.getHomepageManga({ page: 3 });
  assert(f3.length === 1 && f3[0].title === "Last Page Show" && fresh3.calls.length === 3, "fresh page 3 rebuilds the whole chain");

  const emptyHome = makeSource(() => homePage([], null, false));
  assert((await emptyHome.src.getHomepageManga({ page: 1 })).length === 0, "empty home page returns []");
  const brokenHome = makeSource(() => json({ items: [] }));
  await expectThrow(() => brokenHome.src.getHomepageManga({ page: 1 }), "Unexpected latest-aired", "broken home payload throws");
  const errorHome = makeSource(() => response("boom", 500));
  await expectThrow(() => errorHome.src.getHomepageManga({ page: 1 }), "HTTP 500", "home HTTP 500 throws");
  const dupHome = makeSource(() => homePage([item("same", "Same", "same.jpg"), item("same", "Same", "same.jpg")], null, false));
  assert((await dupHome.src.getHomepageManga({ page: 1 })).length === 1, "home cards are deduped by detail URL");

  // -------------------------------------------------------------------------
  // Search: q + offset, results key, no request for a blank query.
  // -------------------------------------------------------------------------
  function searchHandler(url) {
    const u = new URL(url);
    if (u.searchParams.get("q") === "naruto" && u.searchParams.get("offset") === "0") {
      return json({ results: [item("naruto", "Naruto", "naruto.jpg")], total: 21 });
    }
    if (u.searchParams.get("q") === "naruto" && u.searchParams.get("offset") === "20") {
      return json({ results: [item("naruto2", "Naruto 2", "naruto2.jpg")], total: 21 });
    }
    return json({ results: [], total: 0 });
  }
  const search = makeSource(searchHandler);
  const s1 = await search.src.search({ query: "  naruto  ", page: 1 });
  assert(s1.length === 1 && s1[0].title === "Naruto", "search maps results (not data)");
  assert(search.calls[0].url.includes("q=naruto") && search.calls[0].url.includes("offset=0"), "search trims q and sends offset 0");
  const s2 = await search.src.search({ query: "naruto", page: 2 });
  assert(s2.length === 1 && s2[0].title === "Naruto 2" && search.calls[1].url.includes("offset=20"), "search page 2 sends offset 20");
  const blank = await search.src.search({ query: "   ", page: 1 });
  assert(blank.length === 0 && search.calls.length === 2, "blank search returns [] without a request");
  const noHits = await search.src.search({ query: "nothing", page: 1 });
  assert(noHits.length === 0, "search with no hits returns []");

  await expectThrow(() => makeSource(() => json({ data: [] })).src.search({ query: "x" }), "Unexpected search", "broken search payload throws");
  await expectThrow(() => makeSource(() => response("oops", 500)).src.search({ query: "x" }), "HTTP 500", "search HTTP 500 throws");
  await expectThrow(() => makeSource(() => response("too many", 429)).src.search({ query: "x" }), "rate_limited", "search HTTP 429 maps to rate_limited");
  await expectThrow(() => makeSource(() => response("Just a moment...", 403)).src.search({ query: "x" }), "cloudflare_blocked", "search CF 403 maps to cloudflare_blocked");
  await expectThrow(() => makeSource(() => response("<html>", 200)).src.search({ query: "x" }), "Bad JSON", "search bad JSON throws");

  // -------------------------------------------------------------------------
  // Facets and filters: canonical formats, one genre/type per request.
  // -------------------------------------------------------------------------
  const FACETS = {
    facets: {
      genres: { Action: { count: 1 }, "Sci-Fi": { count: 2 }, Romance: { count: 3 } },
      format: {
        TV: { count: 1 }, MOVIE: { count: 2 }, Movie: { count: 3 }, TV_SHORT: { count: 4 },
        Special: { count: 5 }, "TV Special": { count: 6 }, Music: { count: 7 }, OVA: { count: 8 },
        ONA: { count: 9 }, PV: { count: 10 }, CM: { count: 11 },
      },
    },
  };
  const facets = makeSource(() => json(FACETS));
  const taxonomy = await facets.src.getGenresAndTypes();
  assert(taxonomy.genres.join(",") === "Action,Sci-Fi,Romance", "facets genres keep the live keys");
  assert(taxonomy.types.join(",") === "TV,Movie,OVA,ONA,Special,TV Special,TV Short,Music,PV,CM", "facets formats canonicalise and dedupe");
  assert(facets.calls.length === 1 && facets.calls[0].url.endsWith("/api/v1/search?facets=true&limit=0"), "facets request is limit=0");
  await expectThrow(() => makeSource(() => json({ results: [] })).src.getGenresAndTypes(), "Unexpected facets", "broken facets payload throws");

  function filterHandler(url) {
    const u = new URL(url);
    return json({ results: [item("hit", "Hit", "hit.jpg")], total: 1, offset: Number(u.searchParams.get("offset")) });
  }
  const filtered = makeSource(filterHandler);
  const fr = await filtered.src.getFilteredManga({ genre: "Action", type: "TV", page: 2 });
  assert(fr.length === 1, "filter maps results");
  const fu = new URL(filtered.calls[0].url);
  assert(fu.searchParams.get("limit") === "20" && fu.searchParams.get("offset") === "20", "filter page 2 sends limit 20 + offset 20");
  assert(fu.searchParams.get("genre") === "Action" && fu.searchParams.get("format") === "TV", "filter sends genre and format");
  await filtered.src.getFilteredManga({ type: "movie" });
  assert(new URL(filtered.calls[1].url).searchParams.get("format") === "Movie", "filter canonicalises movie -> Movie");
  await filtered.src.getFilteredManga({ type: "TV_SHORT" });
  assert(new URL(filtered.calls[2].url).searchParams.get("format") === "TV Short", "filter canonicalises TV_SHORT -> TV Short");
  const fn = await filtered.src.getFilteredManga({ page: 1 });
  const fnu = new URL(filtered.calls[3].url);
  assert(fn.length === 1 && !fnu.searchParams.has("genre") && !fnu.searchParams.has("format"), "empty filter sends no genre/format");
  await expectThrow(() => makeSource(() => response("oops", 500)).src.getFilteredManga({ page: 1 }), "HTTP 500", "filter propagates HTTP 500");
  await expectThrow(() => makeSource(() => json({ data: [] })).src.getFilteredManga({ page: 1 }), "Unexpected search", "broken filter payload throws");

  // -------------------------------------------------------------------------
  // Details: anime sheet + every episode page, descending chapter list.
  // -------------------------------------------------------------------------
  function episode(n, extra) {
    return Object.assign({
      episode_number: n,
      title: "Episode " + n,
      title_romaji: "",
      title_japanese: "",
      aired: "2024-01-07T00:00:00Z",
      description: "",
      dubbed: true,
      subbed: true,
      duration: 24,
      episodeId: "ep" + n,
      is_filler: false,
      is_recap: false,
      playable: true,
      site: "",
      thumbnail: "",
      updated_at: "",
      url: "",
    }, extra || {});
  }

  function detailHandler(anime, episodes, slug) {
    return (url) => {
      if (url.indexOf("/api/v1/anime/" + slug + "/episodes") !== -1) {
        const u = new URL(url);
        const offset = parseInt(u.searchParams.get("offset") || "0", 10);
        return json({
          data: episodes.slice(offset, offset + 1000),
          total: episodes.length,
          totalPages: Math.ceil(episodes.length / 1000),
          limit: 1000,
          offset: offset,
          source: "test",
        });
      }
      if (url.indexOf("/api/v1/anime/" + slug) !== -1) return json(anime);
      return response({ error: "not found" }, 404);
    };
  }

  const AOT = {
    anime_id: "attack-on-titan-p9y2p9",
    anilist_id: 16498,
    mal_id: 16498,
    themoviedb_id: 1429,
    external_seasons: { tmdb: 1 },
    title: { english: "Attack on Titan", native: "AoT native", romaji: "Shingeki no Kyojin" },
    description: "<p>Several hundred years ago, humans were nearly exterminated by titans &amp; more.</p><br>\n<i>Note</i><script>bad()</script>",
    genres: ["Action", "Drama", "Action"],
    format: "TV",
    status: "Finished",
    season: "SPRING",
    season_year: 2013,
    episodes_total: 2,
    duration: 24,
    cover_image: { extra_large: "/cover/large/aot.jpg", large: "/cover/medium/aot.jpg" },
    banner_image: { extra_large: "/banner/large/aot.jpg" },
    trailer: { id: "LHtdKWJdif4\t", site: "youtube", thumbnail: "" },
    source: "MANGA",
    country_of_origin: "JP",
    start_date: { day: 7, month: 4, year: 2013 },
    average_score: 85,
    popularity: 100,
    rating: "R - 17+ (violence & profanity)",
    is_adult: false,
    subbed: true,
    dubbed: true,
    can_watch: true,
  };

  const AOT_EPS = [
    episode(1, { title: "To You, in 2000 Years", thumbnail: "https://image.tmdb.org/t/p/w780/aot1.jpg" }),
    episode(2, { title: "", title_romaji: "That Day", subbed: false, dubbed: true, duration: 0, is_filler: true }),
  ];
  const details = makeSource(detailHandler(AOT, AOT_EPS, "attack-on-titan-p9y2p9"));
  const det = await details.src.getMangaDetails({ url: "https://reanime.cz/anime/attack-on-titan-p9y2p9?ref=x" });
  assert(det.title === "Attack on Titan", "detail title prefers title.english");
  assert(det.coverUrl === "https://reanime.cz/cover/large/aot.jpg", "detail cover prefers extra_large");
  assert(det.description.indexOf("& more.") !== -1 && det.description.indexOf("Note") !== -1 && det.description.indexOf("bad()") === -1, "detail strips HTML and decodes entities");
  assert(det.genres.join(",") === "Action,Drama", "detail dedupes genres");
  assert(det.chapters.length === 2 && det.chapters[0].number === "2" && det.chapters[1].number === "1", "chapters are descending");
  assert(det.chapters[0].title === "That Day", "episode title falls back to title_romaji");
  assert(det.chapters[0].url === "https://reanime.cz/watch/attack-on-titan-p9y2p9?ep=2&lang=dub", "dub-only episode gets lang=dub");
  assert(det.chapters[0].date === "2024-01-07T00:00:00Z" && det.chapters[0].isFiller === true, "chapter keeps air date and filler flag");
  assert(!("thumbnailUrl" in det.chapters[0]) && !("durationSeconds" in det.chapters[0]), "empty thumbnail / zero duration are omitted");
  assert(det.chapters[1].title === "To You, in 2000 Years" && det.chapters[1].url.endsWith("?ep=1&lang=sub"), "subbed episode gets lang=sub");
  assert(det.chapters[1].thumbnailUrl === "https://image.tmdb.org/t/p/w780/aot1.jpg", "chapter thumbnail is kept");
  assert(det.chapters[1].durationSeconds === 1440, "24 minute episode -> 1440 seconds");
  assert(det.originalUrl === "https://reanime.cz/anime/attack-on-titan-p9y2p9", "originalUrl is canonical");
  assert(det.contentType === "anime" && det.animeType === "TV" && det.status === "Finished" && det.season === "SPRING" && det.year === "2013", "detail type/status/season/year");
  assert(det.episodeDurationMin === 24 && det.sourceMaterial === "MANGA", "detail duration and source material");
  assert(det.trailerUrl === "https://www.youtube.com/watch?v=LHtdKWJdif4", "trailer id is trimmed and linked");
  assert(det.malUrl === "https://myanimelist.net/anime/16498" && det.contentRating === "R - 17+ (violence & profanity)", "detail MAL url and rating");
  assert(det.hasMoreChapters === false && det.lastFetchedPage === 1, "detail declares a complete chapter list");
  assert(details.calls.length === 2, "detail fetches the sheet and the first episode page");

  const watchSlug = makeSource(detailHandler(AOT, [], "attack-on-titan-p9y2p9"));
  const watchDetail = await watchSlug.src.getMangaDetails({ url: "https://reanime.cz/watch/attack-on-titan-p9y2p9?ep=1" });
  assert(watchDetail.title === "Attack on Titan", "watch URL is accepted for details");
  const rawSlug = await watchSlug.src.getMangaDetails({ url: "attack-on-titan-p9y2p9" });
  assert(rawSlug.title === "Attack on Titan", "raw slug is accepted for details");

  const invalidDetail = makeSource(() => json({}));
  await expectThrow(() => invalidDetail.src.getMangaDetails({ url: "https://reanime.cz/" }), "missing anime slug", "detail rejects a non-anime URL");
  assert(invalidDetail.calls.length === 0, "invalid detail URL makes no request");
  await expectThrow(() => makeSource(() => response({ error: "could not extract anime ID" }, 400)).src.getMangaDetails({ url: "https://reanime.cz/anime/bad" }), "HTTP 400", "detail propagates API 400");
  await expectThrow(() => makeSource(() => json({ title: { english: "x" } })).src.getMangaDetails({ url: "https://reanime.cz/anime/bad" }), "anime not found", "detail rejects a payload without anime_id");
  await expectThrow(() => makeSource((url) => url.indexOf("/episodes") !== -1 ? json({ data: null }) : json(AOT)).src.getMangaDetails({ url: "https://reanime.cz/anime/attack-on-titan-p9y2p9" }), "Unexpected episodes", "detail rejects a broken episode payload");

  const many = Array.from({ length: 1005 }, (_, i) => episode(i + 1));
  const manySource = makeSource(detailHandler(AOT, many, "attack-on-titan-p9y2p9"));
  const manyDetail = await manySource.src.getMangaDetails({ url: "https://reanime.cz/anime/attack-on-titan-p9y2p9" });
  assert(manyDetail.chapters.length === 1005, "multi-page episode list is merged");
  assert(manyDetail.chapters[0].number === "1005" && manyDetail.chapters[1004].number === "1", "merged chapters stay descending");
  const episodeCalls = manySource.calls.filter((c) => c.url.indexOf("/episodes") !== -1);
  assert(episodeCalls.length === 2 && episodeCalls[0].url.includes("offset=0") && episodeCalls[1].url.includes("offset=1000"), "remaining episode pages are fetched with offset");

  const emptyEps = makeSource(detailHandler(AOT, [], "attack-on-titan-p9y2p9"));
  const emptyDetail = await emptyEps.src.getMangaDetails({ url: "https://reanime.cz/anime/attack-on-titan-p9y2p9" });
  assert(emptyDetail.chapters.length === 0, "upcoming anime with no episodes yields []");

  const fallbackAnime = JSON.parse(JSON.stringify(AOT));
  fallbackAnime.season_year = 0;
  fallbackAnime.duration = 0;
  fallbackAnime.title = { english: "", user_preferred: "Preferred", romaji: "Romaji", native: "Native" };
  const fallbackDetail = await makeSource(detailHandler(fallbackAnime, [], "attack-on-titan-p9y2p9")).src.getMangaDetails({ url: "attack-on-titan-p9y2p9" });
  assert(fallbackDetail.title === "Preferred", "title falls back to user_preferred");
  assert(fallbackDetail.year === "2013" && fallbackDetail.episodeDurationMin === null, "year falls back to start_date and zero duration is null");

  // -------------------------------------------------------------------------
  // Episode servers: flix lookup -> /watch embed URL (sub/dub/hardsub).
  // -------------------------------------------------------------------------
  const SL = { anime_id: "solo-leveling-gyycz8", anilist_id: 151807, mal_id: 52299, themoviedb_id: 0, external_seasons: { tmdb: 0 } };
  const FLIX = {
    success: true,
    servers: [
      { $id: "hd1-sub", serverName: "HD-1", dataLink: "https://flixcloud.cc/e/abc?v=1", dataType: "sub", hardsub: false },
      { $id: "hd1-dub", serverName: "HD-1", dataLink: "https://flixcloud.cc/e/abc?v=1&a=1", dataType: "dub" },
      { $id: "hd2-sub", serverName: "HD-2", dataLink: "https://flixcloud.cc/e/abc?v=2", dataType: "sub" },
      { $id: "hd2-dub", serverName: "HD-2", dataLink: "https://flixcloud.cc/e/abc?v=2&a=1", dataType: "dub" },
      { $id: "hsub-sub", serverName: "H-SUB", dataLink: "https://flixcloud.cc/e/abc?v=3", dataType: "sub", hardsub: true },
      { $id: "empty", serverName: "HD-3", dataLink: "" },
      { $id: "dup", serverName: "HD-1", dataLink: "https://flixcloud.cc/e/abc?v=1", dataType: "sub" },
    ],
  };
  function flixHandler(anime, flix) {
    return (url) => {
      if (url.indexOf("/api/v1/anime/") !== -1) return json(anime);
      if (url.indexOf("/api/flix/") !== -1) return json(flix);
      return response({ error: "not found" }, 404);
    };
  }
  const serversSource = makeSource(flixHandler(SL, FLIX));
  const servers = await serversSource.src.getEpisodeServers({ url: "https://reanime.cz/watch/solo-leveling-gyycz8?ep=12&lang=sub" });
  assert(servers.length === 5, "five usable flix servers are mapped");
  assert(serversSource.calls.length === 2, "server lookup fetches the anime sheet then flix");
  assert(serversSource.calls[1].url === "https://reanime.cz/api/flix/151807/12?mal=52299", "flix URL mirrors the watch page (anilist id + mal)");
  assert(servers[0].id === "hd1-sub" && servers[0].name === "HD-1 \u00B7 Sub" && servers[0].type === "embed", "HD-1 sub server shape");
  assert(servers[0].embedUrl === "https://reanime.cz/watch/solo-leveling-gyycz8?ep=12&lang=sub&server=HD-1", "sub server embeds the watch page");
  assert(servers[1].embedUrl.endsWith("lang=dub&server=HD-1") && servers[1].name === "HD-1 \u00B7 Dub", "dub server embeds lang=dub");
  assert(servers[2].name === "HD-2 \u00B7 Sub" && servers[3].name === "HD-2 \u00B7 Dub", "HD-2 keeps its two variants");
  assert(servers[4].name === "H-SUB \u00B7 Sub (Hardsub)" && servers[4].embedUrl.endsWith("lang=sub&server=H-SUB"), "hardsub server is labelled and embedded");
  assert(servers.every((s) => s.embedUrl.indexOf("flixcloud.cc") === -1), "no flixcloud top-level URL is exposed");
  assert(!hasHeader(serversSource.calls[0].headers, "user-agent"), "server lookup carries no User-Agent");

  const tmdbOnly = { anime_id: "tmdb-only", anilist_id: 0, mal_id: 0, themoviedb_id: 1429, external_seasons: { tmdb: 2 } };
  const tmdbSource = makeSource(flixHandler(tmdbOnly, { servers: [{ $id: "hd1", serverName: "HD-1", dataLink: "x", dataType: "sub" }] }));
  await tmdbSource.src.getEpisodeServers({ url: "https://reanime.cz/watch/tmdb-only?ep=3" });
  assert(tmdbSource.calls[1].url === "https://reanime.cz/api/flix/0/3?tmdb=1429&season=2", "flix falls back to tmdb + season");
  const malOnly = { anime_id: "mal-only", anilist_id: 0, mal_id: 16498, themoviedb_id: 0, external_seasons: { tmdb: 0 } };
  const malSource = makeSource(flixHandler(malOnly, { servers: [] }));
  await malSource.src.getEpisodeServers({ url: "https://reanime.cz/watch/mal-only?ep=1" });
  assert(malSource.calls[1].url === "https://reanime.cz/api/flix/0/1?mal=16498", "flix falls back to mal id");
  const noIds = { anime_id: "none", anilist_id: 0, mal_id: 0, themoviedb_id: 0, external_seasons: { tmdb: 0 } };
  const noIdSource = makeSource(flixHandler(noIds, { servers: [] }));
  await noIdSource.src.getEpisodeServers({ url: "https://reanime.cz/watch/none?ep=1" });
  assert(noIdSource.calls[1].url === "https://reanime.cz/api/flix/0/1", "flix lookup without ids stays parameterless");

  const invalidServers = makeSource(() => json({}));
  assert((await invalidServers.src.getEpisodeServers({ url: "https://reanime.cz/" })).length === 0, "non-episode URL returns no servers");
  assert((await invalidServers.src.getEpisodeServers({ url: "https://reanime.cz/watch/solo-leveling-gyycz8" })).length === 0, "watch URL without ep returns no servers");
  assert(invalidServers.calls.length === 0, "invalid server URLs make no request");
  const emptyServers = makeSource(flixHandler(SL, { success: true, servers: [] }));
  assert((await emptyServers.src.getEpisodeServers({ url: "https://reanime.cz/watch/solo-leveling-gyycz8?ep=9999" })).length === 0, "unknown episode returns no servers");
  const malformedServers = makeSource(flixHandler(SL, {}));
  assert((await malformedServers.src.getEpisodeServers({ url: "https://reanime.cz/watch/solo-leveling-gyycz8?ep=1" })).length === 0, "missing flix servers key yields no servers");

  const flix403 = makeSource((url) => url.indexOf("/api/v1/anime/") !== -1 ? json(SL) : response("Just a moment...", 403));
  await expectThrow(() => flix403.src.getEpisodeServers({ url: "https://reanime.cz/watch/solo-leveling-gyycz8?ep=1" }), "cloudflare_blocked", "flix CF 403 propagates");
  const flix429 = makeSource((url) => url.indexOf("/api/v1/anime/") !== -1 ? json(SL) : response("wait", 429));
  await expectThrow(() => flix429.src.getEpisodeServers({ url: "https://reanime.cz/watch/solo-leveling-gyycz8?ep=1" }), "rate_limited", "flix 429 propagates");
  const flix500 = makeSource((url) => url.indexOf("/api/v1/anime/") !== -1 ? json(SL) : response("oops", 500));
  await expectThrow(() => flix500.src.getEpisodeServers({ url: "https://reanime.cz/watch/solo-leveling-gyycz8?ep=1" }), "HTTP 500", "flix 5xx propagates");

  // -------------------------------------------------------------------------
  // Chapter content contract + headers + cover sanitising.
  // -------------------------------------------------------------------------
  const contentSource = makeSource(flixHandler(SL, FLIX));
  const video = await contentSource.src.getChapterContent({ url: "https://reanime.cz/watch/solo-leveling-gyycz8?ep=12" });
  assert(video.kind === "video" && video.servers.length === 5, "watch URL yields a video chapter with servers");
  const image = await contentSource.src.getChapterContent({ url: "https://reanime.cz/anime/solo-leveling-gyycz8" });
  assert(image.kind === "image" && image.imageUrls.length === 0, "non-episode URL yields an empty image chapter");
  assert((await contentSource.src.getChapterPages()).length === 0, "getChapterPages is empty for anime");
  assert((await contentSource.src.fetchMoreChapters()) === null, "fetchMoreChapters is null (complete list)");
  assert((await contentSource.src.resolveServer({ serverUrl: "https://reanime.cz/watch/solo-leveling-gyycz8?ep=1" })) === null, "resolveServer is null (embed-only)");
  assert(contentSource.src.requiresCloudflare === false, "source declares no Cloudflare bypass");

  const imageHeaders = contentSource.src.getImageHeaders();
  assert(!hasHeader(imageHeaders, "user-agent") && imageHeaders["Referer"] === "https://reanime.cz/", "image headers keep Referer and no User-Agent");
  assert(imageHeaders["Accept"].indexOf("image/") === 0 && imageHeaders["Accept-Language"].length > 0, "image headers keep Accept/Accept-Language");
  const videoHeaders = contentSource.src.getVideoHeaders();
  assert(!hasHeader(videoHeaders, "user-agent") && videoHeaders["Referer"] === "https://reanime.cz/" && videoHeaders["Accept"] === "*/*", "video headers keep Referer/Accept and no User-Agent");
  assert(contentSource.src.sanitizeCoverUrl({ url: "/x.jpg" }) === "https://reanime.cz/x.jpg", "cover sanitizer absolutises paths");
  assert(contentSource.src.sanitizeCoverUrl({ url: "http://x.test/x.jpg" }) === "https://x.test/x.jpg", "cover sanitizer upgrades http to https");
  assert(contentSource.src.sanitizeCoverUrl({ url: "" }) === "", "cover sanitizer keeps empty input empty");

  const trailing = makeSource(searchHandler, { base_url: "https://reanime.cz///" });
  await trailing.src.search({ query: "naruto", page: 1 });
  assert(trailing.calls[0].url.indexOf("https://reanime.cz/api/v1/search") === 0, "base_url trailing slashes are stripped");

  assert(ALL_CALLS.every((c) => !hasHeader(c.headers, "user-agent")), "no request in the whole run carries a User-Agent");
  assert(ALL_CALLS.every((c) => c.method === "GET"), "every request is GET");

  if (process.exitCode) {
    console.log("FAILED");
  } else {
    console.log("PASS: reanime self-check");
  }
})().catch((e) => {
  console.error("self-check crashed:", e && e.stack ? e.stack : e);
  process.exit(1);
});
