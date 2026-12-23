// Live test: real AnimeSlayer source against the public API.
const path = require("path");
const { createSource } = require(path.join(__dirname, "..", "..", "sources", "animeslayer", "source.js"));

const TEST_UA = process.env.ANS_TEST_UA ||
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36";

const api = {
  http: async (url, opts) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch(url, {
        method: (opts && opts.method) || "GET",
        headers: (opts && opts.headers) || {},
        body: opts && opts.body,
        signal: ctrl.signal,
      });
      return {
        ok: res.ok,
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: await res.text(),
      };
    } finally {
      clearTimeout(timer);
    }
  },
};
const src = createSource(api, {
  base_url: "https://anslayer.com/anime/public",
  user_agent: TEST_UA,
});

function assert(ok, message) {
  console.log(ok ? "ok  :" : "FAIL:", message);
  if (!ok) process.exitCode = 1;
}

(async () => {
  const details = await src.getMangaDetails({ url: "https://anslayer.com/anime/14174" });
  console.log("detail:", details.title, "chapters:", details.chapters.length);
  assert(details.title === "Black Clover 2nd Season", "details load");
  assert(details.chapters.length > 0, "episodes load");

  const episodeUrl = details.chapters[details.chapters.length - 1].url;
  const t0 = Date.now();
  const servers = await src.getEpisodeServers({ url: episodeUrl });
  const epMs = Date.now() - t0;
  console.log("servers:", servers.map((s) => s.name).join(" | "), `(${epMs}ms)`);
  assert(epMs < 10000, "episode servers answer within the app's 10s sheet budget");
  const names = servers.map((s) => s.name);
  assert(["vinovo", "firestream", "streamtape", "mediafire"].every((n) => names.includes(n)),
    "vinovo, firestream, streamtape and mediafire are listed");

  const streamtape = servers.find((s) => s.name === "streamtape");
  const resolved = await src.resolveServer({ episodeUrl, serverUrl: streamtape.embedUrl });
  assert(resolved && (resolved.type === "embed"
    ? resolved.url === streamtape.embedUrl
    : /^https?:/.test(resolved.url)),
  "streamtape resolves lazily without dropping its embed");

  const firestream = servers.find((s) => s.name === "firestream");
  const fsResolved = await src.resolveServer({ episodeUrl, serverUrl: firestream.embedUrl });
  assert(fsResolved && fsResolved.type === "embed" && fsResolved.url === firestream.embedUrl,
    "firestream passes through as an honest embed");
  const vh = src.getVideoHeaders({ url: firestream.embedUrl });
  assert(vh["User-Agent"] === TEST_UA, "video headers use the app-provided UA");
  assert(vh.Referer === "https://firestream.to/", "video headers carry the host origin referer");

  // Regression: legacy a-reslayer muilt entries used to stall 2x10s before
  // the official f2 mirror answered (sheet times out at 10s -> empty list).
  const slowUrl = "https://anslayer.com/anime/485/episode/2";
  const t1 = Date.now();
  const slowServers = await src.getEpisodeServers({ url: slowUrl });
  const slowMs = Date.now() - t1;
  console.log("death-note ep2 servers:", slowServers.map((s) => s.name).join(" | "), `(${slowMs}ms)`);
  assert(slowMs < 10000, "legacy muilt episode answers within the app's 10s sheet budget");
  const slowNames = slowServers.map((s) => s.name);
  assert(["ok", "mixdrop", "mediafire"].every((n) => slowNames.includes(n)),
    "legacy muilt episode lists ok, mixdrop and mediafire");

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
