// Offline self-check for anime4up/source.js
//   node tools/anime4up/anime4up_selfcheck.js
const path = require("path");
const SRC = path.join(__dirname, "..", "..", "sources", "anime4up", "source.js");
const { createSource } = require(SRC);

function assert(cond, msg) {
  console.log((cond ? "ok  : " : "FAIL: ") + msg);
  if (!cond) process.exitCode = 1;
}

(async () => {
  const calls = [];
  const api = {
    http: async (url, opts) => {
      opts = opts || {};
      calls.push({ url, method: opts.method || "GET", headers: opts.headers || {} });
      if (url.includes("a4sl_media=1")) {
        if (url.includes("rate429")) {
          return { ok: false, status: 429, headers: { "retry-after": "30" }, body: "" };
        }
        return {
          ok: true,
          status: 200,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ play: "https://vidhide.example/e/abc" }),
        };
      }
      if (url.includes("vidhide.example/e/abc")) {
        return {
          ok: true,
          status: 200,
          headers: { "content-type": "text/html" },
          body: "eval(function(p,a,c,k,e,d){return p}('var links={\"hls4\":\"0://1.2/3.4\"};',10,5,'https|cdn|vidhide|master|m3u8'.split('|'),0,{}))",
        };
      }
      if (url.includes("/episode/rate-limit-ep")) {
        return {
          ok: true,
          status: 200,
          headers: { "content-type": "text/html" },
          body: `<script>const episodeId = 777;</script><ul id="episode-servers"><li data-watch="${"a".repeat(64)}"><span class="watch-server-name">S1</span></li></ul>`,
        };
      }
      if (url.includes("/episode/")) {
        return {
          ok: true,
          status: 200,
          headers: { "content-type": "text/html" },
          body: `<script>const episodeId = 123;</script><ul id="episode-servers"><li data-watch="${"b".repeat(64)}"><span class="watch-server-name">vidhide</span><span class="quality">1080p</span></li></ul>`,
        };
      }
      if (url.includes("dood.example/e/1")) {
        return {
          ok: true,
          status: 200,
          headers: { "content-type": "text/html" },
          body: `<script>$.get('/pass_md5/12345/abcd?token=MY_TOKEN-99')</script>`,
        };
      }
      if (url.includes("dood.example/pass_md5/")) {
        return { ok: true, status: 200, headers: {}, body: "https://doodcdn.example/video/" };
      }
      return { ok: false, status: 404, headers: {}, body: "" };
    },
    cssAll: async (html, sel) => {
      if (sel.includes("data-watch") && html.includes("data-watch")) {
        const m = html.match(/data-watch="([a-f0-9]{64})"/);
        return m ? [{ attrs: { "data-watch": m[1] }, html }] : [];
      }
      return [];
    },
    cssText: async (html, sel) => {
      if (sel === ".watch-server-name") {
        const m = html.match(/class="watch-server-name">([^<]+)</);
        return m ? m[1] : "";
      }
      if (sel === ".quality") {
        const m = html.match(/class="quality">([^<]+)</);
        return m ? m[1] : "";
      }
      return "";
    },
    fetchText: async () => "",
  };

  const src = createSource(api, {
    base_url: "https://w1.anime4up.rest",
    user_agent: "Mozilla/5.0 (Linux; Android 15) Chrome/133.0.0.0 Mobile Safari/537.36",
  });

  // 1. Episode servers + origin check
  const servers = await src.getEpisodeServers({ url: "https://w1.anime4up.rest/episode/test-1/" });
  assert(servers.length === 1, "one server resolved from episode page");
  assert(servers[0].embedUrl === "https://vidhide.example/e/abc", "embedUrl parsed");

  // 2. Third-party embed fetch must NOT carry anime4up Origin or same-origin Sec-Fetch-Site
  const resolved = await src.resolveServer({
    episodeUrl: "https://w1.anime4up.rest/episode/test-1/",
    serverId: servers[0].id,
    serverUrl: "https://vidhide.example/e/abc",
    server: servers[0],
  });
  const extCall = calls.find((c) => c.url === "https://vidhide.example/e/abc");
  assert(!!extCall, "resolveServer fetched external embed");
  assert(!extCall.headers.Origin && !extCall.headers.origin, "external embed does NOT send anime4up Origin");
  assert(extCall.headers["Sec-Fetch-Site"] !== "same-origin", "external embed does NOT claim same-origin");
  assert(resolved && resolved.url === "https://cdn.vidhide/master.m3u8", "6-arg packer extracted HLS master");

  // 3. 429 must propagate instead of returning []
  let threw429 = false;
  try {
    await src.getEpisodeServers({ url: "https://w1.anime4up.rest/episode/rate429-ep/" });
  } catch (e) {
    threw429 = String(e.message || e).includes("429");
  }
  assert(threw429, "HTTP 429 propagates loudly instead of returning []");

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error("THROW:", e.stack || e.message);
  process.exit(1);
});
