## JS Source Notes

This file documents how HunterToon installable JS sources are expected to work.

### Goals

- JS sources must behave as close as possible to the built-in Dart sources.
- JS source behavior must be self-contained.
- Cloudflare decisions for JS sources must come from `source.js`, not from the built-in remote source config.
- JS sources must provide their own scraping logic, headers, image referer behavior, and Cloudflare metadata.

### Current runtime model

1. The app downloads a source entry from `config/js_sources_config.json`.
2. The JS file is installed locally.
3. The raw JS manifest entry is persisted with the installed record.
4. `DynamicJsSource` passes that raw config to `JsSourceRuntime`.
5. The runtime executes `createSource(api, config)` from the JS file.

### Wire contract (engine <-> script)

This is the load-bearing section. A breaking change here silently kills every
installed source, so it is written down rather than inferred from the runtime.

**Entry.** The runtime evaluates the script then calls
`<entryFunction>(api, config)` and stores the result as the source object.
`entryFunction` defaults to `createSource`; the manifest overrides it via
`script.entry`. `config` is the raw manifest entry (JSON), with
`requires_cf`/`requiresCloudflare`/`capabilities.requires_cloudflare` stripped
and `user_agent` replaced by a platform-coherent value.

**Calling convention.** Every method receives ONE object argument and must
return a JSON-serializable value (or a Promise of one). A method that is
absent returns `null` and is treated as "empty", never as a crash — so old
scripts keep working when a new optional method lands.

**Methods the app invokes** (arg keys are exact):

| Method | Arg | Return |
| --- | --- | --- |
| `getHomepageManga` | `{page}` | manga list |
| `search` | `{query, page}` | manga list |
| `getFilteredManga` | `{genre, type, page}` | manga list |
| `getGenresAndTypes` | — | `{genres, types}` |
| `getMangaDetails` | `{url}` | details |
| `fetchMoreChapters` | `{url, nextPage}` | details or `null` |
| `getChapterPages` | `{url}` | `[string]` |
| `getChapterContent` | `{url}` | content object |
| `getEpisodeServers` | `{url}` | server list |
| `resolveServer` | `{episodeUrl, serverId, serverUrl}` | video source or `null` |
| `getImageHeaders` | `{url}` | header map (sync) |
| `getVideoHeaders` | `{url}` | header map (sync) |
| `sanitizeCoverUrl` | `{url}` | string (sync) |

**Shapes.**

- manga item: `{title, coverUrl, detailUrl, contentType}` — `contentType` is
  one of `manga | novel | anime | overlay | unknown` (anything else reads as
  `manga`).
- details: `{title, coverUrl, description, genres[], chapters[], originalUrl,
  hasMoreChapters, lastFetchedPage, contentType, animeType|type, season, year,
  status, episodeDurationMin, sourceMaterial|source, trailerUrl, malUrl,
  contentRating}`.
- chapter: `{number, title, views, url, isLocked, date, isFiller,
  thumbnailUrl|thumbnail, durationSeconds|duration, servers[]}`.
- content: `{kind: 'image'|'text'|'video'|'overlay', imageUrls[],
  imageAspects[], textContent, chapterTitle, servers[], pageOverlays[][],
  naturalImageWidth, naturalImageHeight}`. `imageAspects` is per-page
  width/height; omit it (or send a non-positive/non-finite entry) and the
  reader measures instead. A missing `getChapterContent` falls back to
  `getChapterPages` and is wrapped as `image`.
- `needsTranslation: true` marks a chapter whose pages carry NO translated
  text (the source serves the raw foreign scans, so the Arabic the reader
  wants is missing). The reader uses it to offer its own translation lane for
  that chapter only - a chapter that already carries the server's overlay must
  NOT set it. The flag is ignored by the app versions that predate it.

**Error strings are part of the wire.** The app parses them, not a human:

- `rate_limited: <url> (HTTP 429, <N>s)` — matched by `http 429,\s*(\d+)\s*s`.
  Nothing may sit between `429` and the comma, or the countdown silently dies
  and the caller hammers a held host. The undated form `(HTTP 429)` means
  "the server did not say", not "wait zero".
- `HTTP 403`, `waf_block`, `cloudflare_blocked`, `rate_limited` are
  **propagated** (they clear cookies / drive the reader's wait) instead of
  being swallowed into an empty list. Any other throw degrades to empty on
  browse surfaces, and rethrows when the caller passes `strict`.

**Budgets.** One invoke has a 35s ceiling; at most 12 queued per runtime;
the inner send bound is 8s; `setTimeout` delays are clamped to 0..60000ms and
suppressed while the reader is open. Timer chains are killed when an invoke
ends, so a script must not rely on a background timer outliving a call.

**`api` bridge** (all Promise-returning unless noted):

- `api.version` — `'1.0'`.
- `api.http(url, {method, headers, body, transport, fingerprint})` →
  `{ok, status, statusText, url, headers, body}`. Routes through the full
  CF-aware stack or the light path per the transport matrix.
- `api.fetchText(url, headers, {transport, fingerprint})` → body string;
  rejects when the bridge reports `ok: false`.
- `api.parseHtml(html)` → opaque doc id; then `api.cssText/cssAttr/cssHtml/
  cssList/cssListAttr/cssListHtml/cssAll/cssMap(html|docId, selector, ...)`.
  Queries on one payload are memoized — one parse, not one isolate per query.
- `api.browser(url, {waitForSelector, timeoutSeconds})` — headless WebView.
- `api.cryptoOp(op, dataHex, extra)` / `api.crypto(...)` — `sha256|sha384|
  sha512|hmacSha256|hmacSha384|hmacSha512|hkdf`.
- `api.aesGcmDecrypt(blob, keyHex, aadHex)` / `api.decryptAesGcm(blob, keyHex)`.
- `api.xorUtf8(dataB64, keyB64)`, `api.dilarChapter(relId)`.
- `api.now()` (sync).

**Globals polyfilled** by the bootstrap: `fetch`, `setTimeout`, `clearTimeout`,
`atob`, `btoa`, `TextDecoder`, `TextEncoder`, `URLSearchParams`. Anything else
is absent — QuickJS has no DOM, no `XMLHttpRequest`, no `localStorage`.

### Source of truth for Cloudflare

For JS sources, Cloudflare authority must come from the JS file itself:

```js
return {
  requiresCloudflare: true,
  ...
};
```

Rules:

- `team_x`, `azora`, `swat`, `dilar` and other non-CF JS sources must return `requiresCloudflare: false`.
- CF-protected JS sources such as `mangastarz`, `lekmanga`, and any source that really needs challenge cookies should return `requiresCloudflare: true`.
- The app must not trust built-in `sources_config.json` for JS Cloudflare behavior.
- The app must not trust stale manifest CF flags over the JS script metadata.

### Why JS sources broke before

The main contradictions were:

1. Installed JS records only passed a tiny config subset to the runtime.
   - That dropped `headers`, `image_referer`, and any future JS-specific config.
2. `getImageHeaders()` for JS sources could run before the JS runtime was initialized.
   - Result: empty headers, missing `Referer`, broken covers, broken reader images.
3. The image downloader treated any `403`/`503` as Cloudflare.
   - Result: non-CF sources like Team-X could be treated as CF sources.
4. The JS browse screen used built-in source update logic.
   - Result: JS source update flow was mixed with built-in remote config flow.

### Required JS source behavior

Each `source.js` should include:

- A correct `baseUrl`
- Stable request headers
- Reader extraction logic inside the script
- `getImageHeaders()`
- `sanitizeCoverUrl()` if the source uses proxied image URLs
- Accurate `requiresCloudflare`

### Reader and image extraction guidance

To match built-in sources:

- Prefer direct HTML parsing strategies inside `source.js`.
- Do not rely on a single selector strategy if the built-in source uses multiple fallbacks.
- Use these common fallbacks where applicable:
  - selector
  - noscript
  - regex
  - source-specific JSON payloads
- Normalize URLs aggressively:
  - decode proxied `?url=` params
  - force absolute URLs
  - ignore `data:image/...`
  - ignore logos, icons, and non-page assets

### Content classification (Block Filter)

The app classifies every external work with one shared taxonomy before it
shows or downloads anything. A JS source feeds that classifier through two
fields on the `getMangaDetails` result:

- `genres` — the site's own genre/category labels, exactly as published
  (the classifier normalizes case, Arabic orthography, full-width
  characters and punctuation itself).
- `contentRating` — OPTIONAL. The site's OWN content rating when it
  publishes one, e.g. `safe`, `suggestive`, `erotica`, `pornographic`
  (the MangaDex-style vocabulary). Omit the field when the site has no
  rating — do not invent one, and never map an unknown value to `safe`.

Rules for a source:

- Return the raw site labels. Never pre-filter, translate or "clean" a
  genre: the app owns the vocabulary, a source owns the truth.
- Never put the rating in `genres` — it is its own channel.
- A work with no genres and no rating is UNKNOWN, not safe: the app asks
  the user to verify it instead of hiding it.

The app never blocks a work because of its title or description alone —
only genres and the site's own rating are evidence.

### Image headers

JS sources must behave like built-ins:

- Always provide a usable `Referer`
- Always provide a `User-Agent`
- Return image-oriented `Accept` headers
- Let the app append Cloudflare cookies only when the JS source truly requires CF

The app also provides a fallback image-header layer if the runtime is not ready yet.

### Download and Cloudflare handling

Downloader rules:

- A plain `403` is not automatically a Cloudflare challenge.
- Cloudflare must be detected from CF headers or challenge HTML markers.
- Only real CF challenges should trigger the Cloudflare solve flow.
- Normal image hotlink failures must remain normal HTTP failures.

### Checklist when adding or fixing a JS source

1. Compare against the built-in Dart source first.
2. Copy the same URL normalization behavior.
3. Copy the same image extraction fallback order.
4. Set `requiresCloudflare` correctly inside `source.js`.
5. Keep `baseUrl` and image referer canonical and consistent.
6. Verify homepage covers, detail cover, chapter page images, and downloads.
7. Update the SHA256 in `config/js_sources_config.json` after editing the script.

### Notes for specific sources

- `arabic_toons`
  - Built on `arabic-toons.com`, the OPEN upstream site of the same Arabic
    cartoon catalog the `Anime Cartoon Full` APK serves. The APK's own API
    (`base-v16.apps-anime.com`) is Cloudflare-blocked per IP, and its video
    gateway needs an AndroidKeyStore ECDSA signature plus Play Integrity, so
    it cannot be replayed from a JS source.
  - Plain HTTPS, no CF challenge: `requiresCloudflare: false`.
  - Catalog: `cartoon.php` (series) / `movies.php` (movies), paginated with
    `?next=<page>`. Search: `search_results.php?q=<q>&ajax=1` (JSON).
  - A "series page" IS episode 1: it carries the poster (`og:image`), the
    series title (`h1.series-title`) and the whole episode grid
    (`data-episode-id` + `episode-number`).
  - The playable file is embedded in the episode page as a plain JS constant
    (`const videoSrc = "<mp4>?tkn=...">`). The token is minted for the
    requesting IP, so the page must be fetched on the device that plays it.
  - The poster host answers 403 without a site Referer - `image_referer`
    must stay `https://www.arabic-toons.com/`.
- `animewitcher`
  - Backend is Cloud Firestore + Algolia, both plain HTTPS (`requiresCloudflare: false`).
  - Firestore rules reject an explicit `pageSize` (HTTP 403 "Missing or insufficient
    permissions"); list with the default page size and paginate with `pageToken`
    only. `anime_list/{id}/episodes` (the parent collection) is not listable, but
    `anime_list/{id}/episodes/{epId}` and
    `anime_list/{id}/episodes/{epId}/servers` are - the episode ids come from
    `anime_list/{id}/episodes_summery/summery`.
  - Catalog + search: the app's own public Algolia index (`series`,
    `series_date_created`, facets on `tags`).
  - Server links are page URLs; the source resolves them on demand
    (`resolveServer`): Pixeldrain -> `api/file/<id>`, MediaFire -> the
    "Download file" button (the attributes wrap over several lines, so a
    regex is required, not the app's fixed word pair), Firestream ->
    `downloadUrl`, StreamTape -> the `norobotlink` token.
- `azora`
  - API pages can work while reader HTML still fails.
  - Reader extraction should prefer raw reader HTML parsing and proxied URL normalization.
  - **Detail + chapter list** still work through the API: `/api/post?postSlug=<slug>` gives the post id and `/api/chapters?postId=<id>&perPage=999` lists every chapter with its `isLocked` flag (verified 24 chapters for `a-king-is-born-on-the-road`, 60 for the novel `a-maid-with-a-child1`).
  - **`/api/chapter` is dead: HTTP 403 `{"error":"Open this chapter on the website"}` for every chapter.** `getChapterPages` / `getChapterContent` therefore read `https://azorafly.com/series/<slug>/chapter-N` (HTTP 200, Next.js App Router).
  - **Image chapters**: the SSR `<meta itemProp="image" content="...">` tags inside the hidden `articleBody` section list the page URLs in reading order (same count/order as the RSC `readerImages[].displaySrc`). Pages live on `storage.azorafly.com` and answer `200 image/*` with the chapter Referer (also without one).
  - **Novel chapters**: the SSR `<div class="novel-reader-content ...">` block holds the chapter HTML (the same content as the RSC `publicContentHtml`); headings and paragraphs are converted to text.
  - **Locked chapters fail closed**: their HTML carries `requiresProtectedFetch:!0`, zero page meta tags and preview-only text, so `getChapterPages` returns `[]` and `getChapterContent` returns empty text. No page or text is returned when that marker is set.
  - Live test: `tools/azora/azora_live_test.js` (home, detail + full chapter list + lock flags for the reported series, 13 reader pages + first/last image download, locked chapter, novel text chapter, and no `/api/chapter` calls).
- `team_x`
  - Not a Cloudflare source.
  - Canonical host must stay consistent to avoid fake image 403s.
- `lavascans`
  - JS must match the built-in image extraction behavior closely.
  - Covers and reader images both need valid headers and correct URL normalization.
- `manhasama`
  - The site gates some chapters behind a rewarded ad and withholds their
    translated overlay until the account unlocks them. The source serves the
    site's own Arabic (the `bubbles` overlay) whenever the server sends it -
    including a chapter the account unlocked - and raises an explicit
    `ad_locked` error for a chapter the server still withholds. It never
    substitutes another site's scans for it, and it never spends the site's
    points.
  - Every page comes from realmnovel itself (v1.8.6): the chapter list is
    realmnovel's own list of ids, so a free chapter is opened on the server
    and carries the Arabic overlay. There is no other-publisher fallback and
    no `needsTranslation` lane - a chapter the server refuses is refused here
    too, and a closed chapter-list route falls back to the gate-free number
    list with every chapter locked.
- `comix`
  - One source for the three mirrors of the same platform: `comix.st`,
    `comix.li`, `comix.ws`. The first host that answers wins and stays in use
    until it fails.
  - SAFE titles only. Every list/search/filter asks the API for
    `content_rating[]=safe`, every returned item is re-checked
    (`contentRating === "safe"`), the adult genres (Adult, Ecchi, Hentai,
    Mature, Smut) are not in the filter taxonomy, and a detail page whose
    rating is not `safe` is refused instead of returned.
  - The deviant relationship genres are blocked too, not just the adult ones.
    `Boys Love` (genre id 8) and `Girls Love` (id 13) are gone from the
    filter taxonomy, every list/search/filter request asks the API for
    `genres_ex=[8,13]` (the API honours it: a `genres_in=[8]` browse drops
    from 28 rows to 0), and a detail page whose genres carry a blocked name
    (Boys Love, Girls Love, Yaoi, Yuri, Shounen Ai, Shoujo Ai, Bara) is
    refused. List rows carry no genres, so the server-side exclusion is the
    only way to keep them out of a grid - the detail check is the second
    line, for stale links.
  - The API signs every request. The source fetches the live
    `secure-*.js` module from the homepage and evaluates it in QuickJS with
    browser shims; the module installs the request interceptor that mints the
    `_` token and the response interceptor that decrypts the payload. The
    module arms an anti-tamper probe through `setTimeout`/`setInterval` at
    eval time, so both are made inert for the eval and restored afterwards.
    The app's QuickJS build rejects BigInt literals (`0x1n`), so a parse
    failure retries the eval with numeric `n` suffixes dropped (never on
    runtime errors). v1.0.5: that rewrite is a string/comment-aware scan; the
    old blind regex also stripped `45n`/`0006n` inside the module's encoded
    payload strings, corrupting its VM bytecode (`RangeError: Invalid array
    length`) and leaving the list empty in the app. Verified in the app's
    QuickJS runtime: home 28, details 100 chapters, chapter 140 pages.
  - No hardcoded fingerprint (v1.0.5): no `User-Agent` in the source or
    manifest headers; `config.user_agent` / the app profile identity flows
    (when empty the header is omitted and the app injects its profile UA).
    The secure-module browser shim keeps its non-UA fields because the module
    reads `navigator.appCodeName` for its token salt. Offline self-check:
    `tools/comix/comix_selfcheck.js` (BigInt rewrite keeps strings/comments,
    no hardcoded UA). Live verification: `tools/comix/comix_live_test.js`.
  - Answers come in three shapes: plain JSON, a JSON envelope (`{"e":...}`,
    `x-enc: 2`) and a binary body (`x-enc: 3`) that is `deflate-raw`
    compressed. QuickJS has no `DecompressionStream`, so the source ships its
    own inflate plus `Blob`/`DecompressionStream`/`Response` shims.
  - Reader images must be fetched WITHOUT a Referer: the image CDN answers
    403 to any non-empty one (including the site's own). `getImageHeaders`
    returns the site referer only for the covers on `comix.st/images/` and a
    SINGLE SPACE for the page images: the CDN trims the value and serves the
    image, while an empty value cannot survive the app's fallback path (an
    empty manifest `image_referer` falls back to the site URL, which the CDN
    rejects). The manifest carries the same single space so both paths agree.
    Verified live on the app's Dart stack: space referer => 200 image/webp,
    site referer => 403.
  - The page image CDN serves every page from a pool of throwaway hosts
    (`1xx.<something>.site`) and the chapter API hands out a RANDOM host per
    page: a chapter of 119 pages was spread over 66 hosts, and about a quarter
    of those hosts time out (`UND_ERR_CONNECT_TIMEOUT`). Those pages hung in
    the app forever (the app retried the same dead URL) while the rest of the
    chapter displayed fine.
  - Every host serves EVERY path (verified live: a path that failed on one
    host answers 200 on another, and one host served 119/119 pages of a
    chapter and 20/20 pages of another series). So the chapter is moved onto
    ONE host that answers: the hosts are probed with a HEAD request (up to 6
    candidates, in parallel, the winner is cached in the session state and
    reused), and the page URLs are rewritten onto it. If no host answers, the
    original URLs are kept. Verified live: 244/244 page images answer 200
    (before: 15-20 of 119 timed out per chapter).
- `ezmanga`
  - The site (ezmanga.org) is an Angular SSR app whose frontend talks to a
    JSON API on `vapi.ezmanga.org/api/v1`. The source uses that API: it is
    the same data the pages render, with real pagination and the chapter lock
    flags, and it answers from anywhere.
  - Endpoints used: `/series?page=&perPage=` (catalog, 860 series),
    `/series?genre=<slug>` and `/series?type=MANHWA` (filters),
    `/series/search?q=` (search), `/series/genres` (40 genres),
    `/series/<slug>` (details), `/series/<slug>/chapters?page=&perPage=100`
    (chapters, `totalPages` drives `fetchMoreChapters`) and
    `/series/<slug>/chapters/<chapter>` (the reader pages, each with its real
    width/height - the source sends them as `imageAspects`).
  - Slugs can carry an apostrophe (`the-tyrant's-overprotective-contract-mother`).
    The API accepts the percent-encoded slug, so the source always encodes the
    slug it puts in an API URL.
  - The chapters the site sells (`price > 0`, `requiresPurchase`) are listed as
    locked, and the site serves no page images for them. The source does not
    try to work around that.
  - The genre filter uses the slug the API hands out (`/series/genres` returns
    `{name, slug}` pairs), never a slug made up from the label.
  - The site and its media host sit behind Cloudflare and answer datacenter
    IPs with a firewall block, so the source declares `requiresCloudflare` and
    lets the app drive its CF-aware transport. The reader image bytes could
    not be fetched from the build network for that reason; the cover and the
    page URLs come straight from the API.
- `readcomicsonline`
  - The site (readcomicsonline.lol) is a Next.js app that renders every list,
    detail and reader page server side, so plain GETs return the markup.
  - The private JSON API is NOT used - robots.txt disallows `/api/`.
  - The catalog (`/comics`) and the genre pages carry a JSON-LD `ItemList`;
    the search page has no JSON-LD, so its SSR cards are read instead (the
    anchor href plus the alt text of its cover). The cover URL is built from
    the slug (`cdn.readcomicsonline.lol/covers/<slug>/1.webp`).
  - A detail page lists every issue the site knows (the long runs carry
    hundreds of them), so the chapter list needs no paging - the issue slug
    is the second path segment, which is not always a number (`Spawn-Collection-TPB-8`).
  - The reader page carries the page URLs of the whole issue in its RSC
    payload; the source reads the `pNNN` numbers and rebuilds the URLs from
    the known slug and issue.
  - The image CDN answers 200 with any Referer (or none), so the site referer
    is enough. No Cloudflare challenge is needed.
  - The genre filter uses `/comics?genre=<label>` (the catalog renders the
    filtered cards), with the `/genre/<slug>` page as the fallback. The site's
    own "Movies & TV" link is broken ON THE SITE (its slug `movies-%26-tv`
    answers the site's own 404 page with no items, although the site's
    counters say 5) - the catalog filter is the path that returns those 5.
  - The genre label -> site slug map is read from the site (`/genres` counter
    rows carry `href="/genre/<slug>"` plus the name), never slugified from the
    label.
  - The genres of a detail page are the COMIC's own, read from the genre
    chips of the title card (they appear twice: mobile + desktop markup, so
    they are de-duplicated). The nav menu and the "Popular:" row carry other
    genre links that belong to no comic.
- `mangadex`
  - The public REST API (`api.mangadex.org`) is plain HTTPS with no
    authentication and no Cloudflare challenge, so `requiresCloudflare` is
    false. It asks every client for an **honest, non-browser User-Agent**:
    a browser-like UA gets a 302 to a bot challenge from both the API and
    `uploads.mangadex.org` (the cover host). The source sends its own
    `HunterToon/1.0 (...)` UA and the manifest headers carry the same one.
    The reader image hosts (the random MangaDex@Home nodes) accept any UA.
  - Every browse/search/filter request carries the owner's filters:
    `contentRating[]=safe`, `availableTranslatedLanguage[]=en`,
    `hasAvailableChapters=true`; every chapter feed carries
    `translatedLanguage[]=en`. The source never lists catalog-only works
    without the English lane.
  - Excluded server-side from every list/search/filter (and re-checked on
    details): Boys' Love, Girls' Love, Incest, Loli, Shota
    (`excludedTags[]` with OR semantics - verified live: total drops and
    none leak into the first page). The prior tags are the site's own
    labels; the app's Block Filter keeps the final say.
  - `hasAvailableChapters=true` counts chapters that MangaDex only links to
    on an official publisher as available, but those chapters carry
    `pages: 0` and `externalUrl` set and the at-home server has no images
    for them. They are listed as `isLocked: true` instead of pretending
    they are readable; `getChapterPages` returns `[]` (at-home 404).
  - Do NOT send `includeExternalUrl=1` to `/manga/{id}/feed`: the live API
    answers `total: 0` (verified on 3.0.8-era data, 2026-12). The default
    already returns the external rows. `includeFutureUpdates=0` does the
    same - omit both.
  - `attributes.title` is usually the original language; the English title
    is in `title.en` or `altTitles[].en`. The source picks English first,
    then the first available title/alt title.
  - Genre taxonomy is `/manga/tag` filtered to `group === "genre"`; the
    source maps the label the API hands out to its id (never slugifies).
    Types map the site's original languages: manhwa = `ko`, manga = `ja`,
    manhua = `zh`/`zh-hk`.
  - Home and filters are ordered by `order[latestUploadedChapter]=desc`.
    `order[followedCount]=desc` surfaced official-only titles (Solo Leveling,
    Frieren, Slime) whose English feed has zero readable pages; the latest
    order surfaced 10/10 readable titles in a live sample.
  - Chapter feed is paged 100 at a time (`limit`), ordered
    `order[chapter]=desc`, and de-duplicated by `volume|chapter` **with
    internal chapters taking precedence** over an external link for the same
    number (a single loop would keep whichever appeared first).
  - Reader pages come from `GET /at-home/server/<chapterId>`:
    `baseUrl + /data/<hash>/<file>` (or `/data-saver/` when `data` is
    empty). The node host is random per chapter and must not be cached
    across chapters. Covers are `uploads.mangadex.org/covers/<id>/<file>`
    with a `.256.jpg` / `.512.jpg` suffix.
  - Live test: `tools/mangadex/mangadex_live_test.js` (records every URL and
    asserts the filters are on all list/feed calls).
- `mgeko`
  - The catalog/search/filters are the site's `/browse-comics/data/` JSON
    (`results_html`), but the **detail page lists only the latest 50
    chapters** (`ul.chapter-list`). The site's own "show all chapters" page,
    `/manga/<slug>/all-chapters/`, renders the same markup with the complete
    list (674 for `age-of-terror`, all in one page, no pagination). The
    source fetches that page for the chapter list and keeps the detail page's
    50-chapter list only as a fallback.
  - `data-chapterno` on the chapter rows is always `1` (unusable); the
    chapter number is read from the reader slug
    (`/reader/en/<slug>-chapter-<n>/`).
  - The chapter list is parsed with one regex over the `chapter-list` block:
    the 674-item page would otherwise pay one CSS-bridge query per item.
  - Reader pages keep every `img.mgr-page` (the pages live on `imgsrv5.com`);
    the rest of the page is ads/trackers. Verified live: 150 pages,
    `chapter-664/0.jpg` answers `200 image/jpeg`.
- `wfwf`
  - Korean manhwa site 늑대닷컴 (`https://wfwf562.com`), served as
    `text/html; Charset=euc-kr`. It is a direct fetch (no CF challenge
    observed), `requires_cf: false`.
  - **The site rotates domains** (wfwf559.com → wfwf562.com → …). An OLD
    domain does not die: it keeps answering every path with a ~2KB
    "address changed" page whose single `<a class="main-btn" href="…">`
    points at the NEW domain. `fetchHtml` therefore self-heals: after each
    fetch it checks the body with `redirectTarget` (a page with NO site
    markup - t-card/gtag/list-sec/… - that carries the main-btn link, or any
    <4000-char page whose only absolute link is foreign). On a hit it records
    old→new in `domainMap`, adopts the new base (updating `baseUrl` and the
    Referer), rewrites the URL origin and retries - up to 4 hops for a chain.
    `rewriteSiteUrl` applies `domainMap` BEFORE fetching, so URLs stored
    earlier (favorites / history pointing at an old domain) are moved to the
    live domain without paying the moved-page fetch. The manifest `base_url`
    is only the seed; the source finds the live domain on its own, so a future
    rotation needs no app/config change. Verified live 2026-12-18: seeding
    wfwf559.com returns wfwf562.com cards, and a stored
    `wfwf559.com/list?toon=3652` detail loads 576 chapters.
  - **EUC-KR is handled inside `source.js`.** The app's http bridge
    (`_decodeResponseBody`) tries strict UTF-8 on the raw bytes and, when
    that throws, falls back to `response.body` (latin1 for the unknown
    `euc-kr` charset). The source therefore carries the 94x94 KS X 1001
    table (8836 chars) as a string: `decodeEucKr` turns the latin1 byte
    string back into Korean text (and leaves real Unicode bodies alone),
    and the same table is reverse-mapped lazily to percent-encode Korean
    search queries and `t3` genre filters. The site's pages contain no
    CP949 extension bytes (0x80-0xA0), so the KS X 1001 table is complete.
  - **Safety model (load-bearing, not just server params):** the site's
    own `t2=1` (일반) filter is not enough on every page - `/end?t2=1` leaks
    성인-tagged completed titles and `/sh?t2=1` leaks `/cl` (만화책) comics
    with 백합 etc. Therefore:
    - every `/ing`, `/end`, `/sh` request forces `t2=1` and sends
      `Cookie: btn19off=1` (hides 19-badge cards on unfiltered pages);
    - `/cm` (만화책), `/cl`, `/zzal`, `/bz` are never requested; cards keep
      only `/list?toon=<id>` links;
    - `parseCards` drops any card with `badge-19` or a blocked genre token
      (성인, BL, 백합, 붕탁, TS, 여장, 게이, 레즈*, 로리, 쇼타, 근친, NTR,
      스와핑, 하드코어);
    - `getMangaDetails` re-checks the `a.gtag` genres and the title block's
      19 badge and throws `Blocked content (...)` instead of loading; only
      `/list?toon=` detail URLs are accepted (`/cl` is rejected);
    - `getFilteredManga` only accepts the 14 safe site genres (드라마, 판타지,
      액션, 로맨스, 일상, 개그, 미스터리, 순정, 스포츠, 스릴러, 무협, 학원,
      공포, 스토리) and returns `[]` for anything else (e.g. 성인/BL).
    - Types offered are `مستمر` (`/ing`) and `مكتمل` (`/end`).
  - Pagination quirk: out-of-range pages are clamped to the last page (or
    repeat page 1 when there is no pagination). `listTooFar` reads the
    `pg-btn on` current page and `pagi-wrap` and returns `[]` when the
    server clamped backwards, so infinite scroll stops instead of repeating.
  - Detail is `/list?toon=<id>`; genre tags are `a.gtag` (`#판타지`), cover
    is `.thumb-wrap img`, description `#summary`. The detail page lists
    **100 episodes per page** (newest first) with `총 N화` in
    `.list-header-title`; the source reads `s=n&pg=1..ceil(N/100)` so all
    chapters are returned (사신소년: 357 chapters across 4 pages, newest
    first). Page cap is 20 (2000 chapters).
  - Reader is `/view?toon=<id>&num=<n>`; pages are `img[data-src]` inside
    `#vimg-area` (140 pages for 사신소년 357). The image hosts
    (`v10on.com`, cover hosts like `i5.bacloud2.com` / `acloud10.com`) answer
    403 without a site Referer - `getImageHeaders` sends
    `Referer: https://wfwf559.com/`, verified `200 image/jpeg` for both the
    page and the cover.
  - Live test: `tools/wfwf/wfwf_live_test.js` (mock http bridge mimics the
    latin1 fallback; checks EUC-KR titles/search, full 357-chapter detail,
    adult/BL detail rejection, filtered `성인` leak from `/end`, request
    policy `t2=1` + `btn19off=1`).
- `vortexscans`
  - Vortex Scans (`https://vortexscans.org`) is an English manhwa scanlation
    site. The **website HTML sits behind a vShield redirect loop** (307 to
    the same URL with the `_1__vShield_v` cookie), but the **public API
    `https://api.vortexscans.org` is plain HTTPS - no Cloudflare, no login,
    no challenge**, so the source never requests an HTML page.
  - Endpoints used (verified live 2026-12-15):
    - `/api/query` - home / search / filters. Params: `page`, `perPage`
      (the API caps it at 100), `searchTerm`, `seriesType` (comma list),
      `genreIds`, `seriesStatus`, `orderBy` + `orderDirection`.
      `searchTerm` ignores single-letter queries (they return the whole
      catalogue), so a search page is only as long as the real hit count.
    - `/api/post?postSlug=<slug>` - the series sheet (title, description
      HTML, genres, cover). A slug may contain `'` and `:`; percent-encode
      it when it goes into a query string.
    - `/api/chapters?postId=<id>` - the **complete** chapter list in ONE
      response (Solo Leveling 201/201, Tower of God 641/641), newest first,
      with `isLocked` / `isAccessible` / `price` / `unlockAt` on every row.
    - `/api/chapter?mangaslug=<slug>&chapterslug=<chapter-slug>` - the
      reader images (`chapter.images[]`, ordered by `order`).
    - `/api/genres` - the genre table (id + name).
  - The site sells its newest chapters (100 coins); a locked chapter carries
    no images, so the source lists it with `isLocked: true` and returns NO
    pages instead of faking an empty reader.
  - Genre filter: the site's own dropdown exposes the **first 54 genres**
    (ids 1..54, `Action` .. `Necromancer`) and hides the rest, so the source
    offers exactly that list and maps a genre name to its id through the
    cached `/api/genres` table. The status filters map to `seriesStatus`
    (`ONGOING`, `COMPLETED`, `HIATUS`).
  - This is a **comic** source: every list/search/filter request asks for
    `seriesType=MANHWA,MANGA` and the rows are re-checked client side, so a
    novel never leaks into the manhwa grid.
  - Images live on `storage.vortexscans.org` and answer 200 **without** a
    Referer (verified with and without); `getImageHeaders` still sends the
    site UA + Referer.
  - **Fail closed** (house pattern, see `goodtoon010` / `mangadex`): the
    list/search/filter calls re-throw `HTTP 403` / `HTTP 429` /
    `rate_limited` / `waf_block` / `cloudflare_blocked` so the app shows the
    wait instead of an empty grid, and a broken payload (`posts`,
    `post.chapters`, `chapter`, `chapter.images` missing) is reported as
    `Unexpected ...` instead of being flattened into "this source has
    nothing". A failed `/api/genres` is NOT cached as a taxonomy with empty
    genres (the app caches a taxonomy as soon as one of the two lists is
    non-empty), so it throws instead.
  - Live test: `tools/vortexscans/vortexscans_live_test.js` (runs the real
    source.js against the live API: home + pagination, search, the 54 genres
    and the status filters, the full 201-chapter detail of Solo Leveling,
    reader pages + image download, the locked chapter, the request policy -
    every request goes to api.vortexscans.org - and the fail-closed paths:
    a 429 and a malformed payload must throw, not return an empty list).
- `galaxy_novels`
  - Arabic novels site (`https://galaxynovels.com`, WordPress WOR-Reader,
    sid 140), `requiresCloudflare: true`.
  - **Detail + chapter list**: the detail page SSR carries 30 slugged chapter
    links (`article.wor-novel-chapter-item`), `data-rendered-total` (85 for
    `the-epic-of-the-scion-of-fear`) and `data-manifest-url`. The manifest
    JSON (`/wp-content/uploads/wor-reader-cache/chapters/manifest/novel-<id>.json`,
    schema 2) points to a pack JSON with all chapters (`pack_url`); every
    chapter URL includes its Arabic slug (`/chapter-80/<slug>/`). Slugless
    `/chapter-N/` is 404; a wrong slug redirects to the canonical slug (200).
    The source loads the full pack first and falls back to SSR + manifest
    `live_tail`.
  - **Reader cookie guard (v1.0.6)**: a chapter request without the reader
    cookie gets HTTP 303 -> `?wor_start=1` -> HTTP 409 `متابعة القراءة`
    (`x-wor-decision: wor_guard_start`, body `فعّل ملفات تعريف الارتباط
    لمتابعة القراءة.`) with `Set-Cookie: __Host-wor_read=...`; a retry
    carrying that cookie returns 200 with `div.wor-reader-text-surface`
    paragraphs. The app's `CfCookieStore.captureFromSetCookie` ignores
    non-CF cookies while the host jar is empty, so v1.0.5's app-side capture
    never happened on a fresh domain and the retry still hit 409.
    v1.0.6 keeps a source-side cookie jar: `fetchHtml` parses `Set-Cookie`
    (case-insensitive header lookup, array or Cronet comma/newline-joined
    values, preserving `=` in values), replays `Cookie` on 303/409/403 guard
    responses (up to 2 retries; newer Set-Cookie rotates the stored value),
    and throws `cloudflare_blocked` when the guard persists or serves the
    403 puzzle verify page (`التحقق قبل متابعة القراءة`, `reader-puzzle.js`)
    instead of letting the app swallow it into "no pages". Guard pages
    served as 200 are also rejected (`cloudflare_blocked`). The allowed
    chapter page legitimately contains `متابعة القراءة` once, so only the
    guard-specific phrases/headers are markers. `fetchJson` also captures
    cookies; `fetchMoreChapters` prev-chain fetches go through `fetchHtml`.
  - **No hardcoded default fingerprint (v1.0.5)**: the source and manifest no
    longer send the Pixel-7 Chrome/124 `User-Agent`. The app's fingerprint /
    engine identity and client hints must travel coherently with the CF
    clearance cookie; caller headers win in
    `FetchOrchestrator._stealthHeaders`, so a hardcoded UA overrode the app
    identity and broke chapter access. `getImageHeaders` also leaves UA to the
    app (Referer + Accept kept).
  - Live verification (real Chrome via CDP, fresh profile; plain curl/Node
    gets CF 403): detail `the-epic-of-the-scion-of-fear` = 30 SSR items +
    manifest/pack 85 chapters (pack 200, 38 KB); chapter 80 = 303 with
    `Set-Cookie __Host-wor_read` -> 200 `?wor_start=1` page (184 surface
    `<p>`; source extracts `الفصل 80 : كوابيس`, 98 non-empty paragraphs =
    9555 chars); empty-jar browser probe 409 `wor_guard_start` with
    Set-Cookie -> next request 200. Offline self-check (covers 409 replay,
    joined cookies, 303->409 rotation, persistent guard, 200 guard/verify
    rejection): `tools/galaxy_novels/galaxy_novels_selfcheck.js`.
- `mknov`
  - Arabic novels site (`https://www.mknov.com`, sid 122),
    `requiresCloudflare: false`. Pages are Next.js App Router; all data is in
    the single `self.__next_f.push` RSC payload. API: `/api/works?limit=30&offset=N`
    (pagination; `?page=` is ignored), `/api/works/<id>/chapters` (full chapter
    list), `/library?q=<q>` (server-rendered search in RSC `donghuaList`).
  - **Detail (v1.0.3)**: the `WorkHero` props object `"donghua":{id, slug,
    titleAr, title, author, translator, genres, year, totalChapters, status,
    description, image}` can be on a row other than 18 (live detail row 14),
    so the source searches the whole RSC payload for `"donghua":{`. Raw
    control characters/newlines inside description strings break
    `JSON.parse`, so `[\u0000-\u001F\u007F]` are replaced with spaces first.
    Chapter list comes from `/api/works/<id>/chapters` (volumes/chapters,
    sorted desc by chapter number, URLs `/novel/<id>/chapter/<chapterId>`).
  - **Chapter text (v1.0.3)**: the body is not always row 18. `ReaderView`
    props reference a text row with `"content":"$<rowKey>"` (live row `23`).
    Text rows (`<key>:T<hex byte length>,<text>`) are length-prefixed in
    **UTF-8 bytes** and have no newline separator before the next row, so
    `readTextRow` slices by decoded byte count (counting surrogate pairs as
    4 bytes) instead of regex row boundaries. The page's scrambled text uses
    a per-request `ArabicProtected-N` font; `detectFontNumber` finds `N` and
    `decodeScramble` maps each char through the embedded `MK_DECODERS[N]`
    (empty mapping drops filler; unmapped spaces/punctuation pass through).
    Verified live: chapter 2 (font 8) = 2802 chars, 40 paragraphs; chapter 1
    = 3964 chars, 45 paragraphs, clean Arabic.
  - **No hardcoded fingerprint (v1.0.3)**: the source and manifest headers no
    longer send a `User-Agent`; the app's fingerprint/profile identity flows,
    and `getImageHeaders` also leaves UA to the app (Referer + Accept kept).
  - Live verification: detail `/novel/1703` = title `سيف ثاندر`, author
    `رضا علاء`, year 2026, 2 chapters (`مالذي حصل` id 5870237 and `بدايتي` id
    5869897); chapter title `الفصل 2 من رواية سيف ثاندر - مالذي حصل`.
    Offline self-check: `tools/mknov/mknov_selfcheck.js`.
- `kolnovel`
  - Arabic novels site (`https://kolnovel.com`, sid 142),
    `requiresCloudflare: false` (any UA is served; the app fingerprint is used
    anyway). WordPress with the "starless" theme: the old v1.0.0 selectors
    (`chapterAjaxView`, `.eplister`, `h1.entry-title`, `.bsx img`,
    `.sersys.entry-content`) are all gone, so the source was rewritten.
  - **Catalog**: `/wp-json/app/v2/discover` (40 items/page). Pagination is an
    opaque cursor — `?cursor=40` is a 400 `invalid_cursor`, so page N is only
    reachable by following `meta.next_cursor` from page 1 (cursors are cached
    per query; a repeated page number restarts the walk). Search is `?q=<term>`
    (`?search=` is silently ignored). Genre/status filters: `status=` and
    `sort=` work, but genre params are ignored, so `getFilteredManga` scans up
    to 5 discover pages and matches `genres[].name` client side.
  - **Detail (v1.1.0)**: the series page carries `data-post-id`, the chapter
    nonce and the SSR chapter rows; `/wp-json/app/v2/titles/<id>` supplies
    title/cover/description/genres/`status` (`Ongoing` → `مستمرة`,
    `Completed` → `مكتملة`)/year. The dossier cover `<img src>` is the full
    size cover — `og:image` is the site logo, so it is only a last fallback.
  - **Chapters (v1.1.0)**: page 1 is already in the series HTML; pages 2..N
    come from `admin-ajax.php?action=kol_series_volume_chapters` with
    `nonce` (`data-kol-volume-nonce`), `series_id` (`data-post-id`),
    `volume=__kol_all__`, `page=N` (24 rows/page, `data.pages` total). Rows are
    `<li data-kol-chapter-row data-chapter-id>` with
    `data-kol-chapter-number`, `[data-kol-chapter-title]`,
    `.kol-series-chapter__views-count` and `<time>`. Without a nonce the same
    rows are reachable through `?chapter_page=N`. Remaining pages are fetched
    in batches of 5 — a 700-chapter series is 30 pages and one runtime invoke
    is capped at 35s (serial took 11s, batched 3.2s live).
  - **Chapter text (v1.1.0)**: `/wp-json/app/v2/reader/<entryId>` returns
    `data.entry.content` as the same HTML the chapter page renders in
    `#kol_content` (verified byte-identical text), so the body is returned as
    HTML for `parseNovelHtmlToRows` (paragraphs + bold kept). The entry title
    is `<novel> <number>`, so the real chapter heading is taken from the first
    body block (`الفصل 107: <title>` → `<title>`); an empty/unavailable reader
    response falls back to scraping `#kol_content` from the chapter page.
  - **No hardcoded fingerprint (v1.1.0)**: no `User-Agent` in the source or in
    the manifest headers; `getImageHeaders` keeps only Referer/Accept.
  - Live verification: `/series/kingdoms-bloodline/` = `سليل المملكة`, 702
    chapters, status `مستمرة`, year 2016; chapter 310621 = 800 `<p>` / 32871
    chars of clean Arabic. Offline self-check:
    `tools/kolnovel/kolnovel_selfcheck.js`.
- `reanime`
  - English anime site (`https://reanime.cz`, sid 166), `requiresCloudflare:
    false` (the public JSON API is served without a challenge; the app
    fingerprint is used anyway). SvelteKit SSR for pages, JSON for data.
  - **Catalog**: `/api/v1/home/latest-aired?limit=20` returns
    `{data, has_more, next_cursor}`. The endpoint ignores `offset`, so pages
    are an opaque cursor chain; the source caches `{cursor, nextCursor,
    hasMore}` per page and walks/rebuilds the chain when the runtime is
    recreated. Page 1 resets the chain (pull-to-refresh); `has_more: false`
    ends it. Search is `/api/v1/search?q=<term>&limit=20&offset=N` and its
    rows live under `results` (not `data`).
  - **Taxonomy and filters (v1.0.0)**: `/api/v1/search?facets=true&limit=0`
    exposes 33 genre keys and the `format` facets. Formats are canonicalised
    and deduped to `TV, Movie, OVA, ONA, Special, TV Special, TV Short, Music,
    PV, CM`; filters send one `genre=` and/or `format=` with limit/offset.
    The live API is case-insensitive for formats (`Movie`/`MOVIE`), and a
    bogus filter value returns an empty 200 list.
  - **Detail**: `/api/v1/anime/<slug>` is a top-level anime object
    (ids, title, HTML description, genres, format/status/season/year,
    duration, cover, trailer, MAL/rating). Episodes come from
    `/api/v1/anime/<slug>/episodes?limit=1000&offset=N`; page 1 carries
    `total`/`totalPages`, and remaining pages are fetched in parallel (ONE
    PIECE = 1180 episodes over 2 pages). Chapters are sorted descending,
    filler flag/air date/thumbnail/duration kept, and dub-only episodes link
    to `lang=dub`.
  - **Playback is embed-only (v1.0.0)**: `/api/flix/<anilistId>/<ep>` returns
    flixcloud `servers` (HD-1/HD-2 sub+dub, H-SUB hardsub). Flixcloud
    `/e/...` rejects top-level navigation (`Sec-Fetch-Dest: document` → 404)
    but works inside the site's own watch-page iframe, so each flix row is
    emitted as an `EpisodeServer` embed URL:
    `/watch/<slug>?ep=N&lang=sub|dub&server=<name>`. Verified with headless
    Chrome against all six lang/server combinations (sub/dub × HD-1/HD-2/
    H-SUB); `resolveServer` returns null and `getChapterContent` reports
    `kind: "video"`.
  - **No hardcoded fingerprint (v1.0.0)**: no `User-Agent` in the source or
    the manifest headers; the app profile identity flows. `getImageHeaders`
    keeps Referer/Accept/Accept-Language, `getVideoHeaders` Referer/Accept.
  - Live verification: home pages 20 rows each, `naruto` search = 20 + 17,
    facets = 33 genres / 10 formats, Solo Leveling = 12 episodes with 5
    servers, Attack on Titan = 25 episodes, ONE PIECE = 1180. Offline
    self-check: `tools/reanime/reanime_selfcheck.js`.
