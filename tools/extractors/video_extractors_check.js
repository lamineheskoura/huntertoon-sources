// Offline contract check for remote video extractors + anime resolveServer fixes.
//   node tools/extractors/video_extractors_check.js
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..", "..");
function assert(cond, msg) {
  console.log((cond ? "ok  : " : "FAIL: ") + msg);
  if (!cond) process.exitCode = 1;
}

(async () => {
  // 1. Validate config/video_extractors_config.json hashes (LF-only)
  const extCfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config/video_extractors_config.json"), "utf8"));
  assert(Array.isArray(extCfg.extractors) && extCfg.extractors.length >= 3, "manifest lists >= 3 extractors");
  for (const e of extCfg.extractors) {
    const raw = fs.readFileSync(path.join(ROOT, e.script), "utf8");
    assert(!raw.includes("\r\n"), `${e.id} script is LF-only`);
    const hash = crypto.createHash("sha256").update(Buffer.from(raw, "utf8")).digest("hex");
    assert(hash === e.sha256, `${e.id} sha256 matches manifest`);
  }

  // 2. streamwish_family.js
  const sw = require(path.join(ROOT, "extractors/streamwish_family.js"));
  const swHtml = "eval(function(p,a,c,k,e,d){return p}('var links={\"hls4\":\"0://1.2/3.4\"};',10,5,'https|cdn|vidhide|master|m3u8'.split('|'),0,{}))";
  const swOut = sw.extract(swHtml, { url: "https://vidhide.example/e/1", host: "vidhide.example", userAgent: "UA" });
  assert(swOut && swOut.url === "https://cdn.vidhide/master.m3u8" && swOut.type === "m3u8", "streamwish_family 6-arg packer HLS");

  // 3. okru.js
  const ok = require(path.join(ROOT, "extractors/okru.js"));
  const okHtml = '<div data-options="{&quot;flashvars&quot;:{&quot;metadata&quot;:&quot;{\\&quot;videos\\&quot;:[{\\&quot;name\\&quot;:\\&quot;sd\\&quot;,\\&quot;url\\&quot;:\\&quot;https://okcdn.example/480.mp4\\&quot;},{\\&quot;name\\&quot;:\\&quot;full\\&quot;,\\&quot;url\\&quot;:\\&quot;https://okcdn.example/1080.mp4\\&quot;}]}&quot;}}"></div>';
  const okOut = ok.extract(okHtml, { url: "https://ok.ru/videoembed/123", host: "ok.ru", userAgent: "UA" });
  assert(okOut && okOut.url === "https://okcdn.example/1080.mp4" && okOut.quality === "1080p", "okru picks highest mp4");

  // 4. vidmoly_uqload.js
  const vu = require(path.join(ROOT, "extractors/vidmoly_uqload.js"));
  const vuOut = vu.extract('sources: [{file:"https://cdn.vm.example/hls/master.m3u8?t=abc"}]', { url: "https://vidmoly.biz/embed-1.html", host: "vidmoly.biz", userAgent: "UA" });
  assert(vuOut && vuOut.url === "https://cdn.vm.example/hls/master.m3u8?t=abc" && vuOut.type === "m3u8", "vidmoly_uqload HLS");

  // 5. Source resolveServer contracts (animeslayer, animerco, anime3rb)
  const stubApi = {
    http: async (u) => ({ ok: true, status: 200, headers: {}, body: okHtml, url: u }),
    fetchText: async () => okHtml,
    cssAll: async () => [], cssText: async () => "", cssAttr: async () => "", cssList: async () => []
  };
  const sl = require(path.join(ROOT, "sources/animeslayer/source.js")).createSource(stubApi, { base_url: "https://anslayer.com/anime/public" });
  const slRes = await sl.resolveServer({ serverUrl: "https://ok.ru/videoembed/123456" });
  assert(slRes && slRes.directUrl === "https://okcdn.example/1080.mp4" && slRes.type === "mp4", "animeslayer resolveOk wired");

  const am = require(path.join(ROOT, "sources/animerco/source.js")).createSource(stubApi, { base_url: "https://det.animerco.org" });
  const amRes = await am.resolveServer({ serverUrl: "https://uqload.vc/e/abc", directUrl: "https://strm.uqload.vc/master.m3u8?t=1" });
  assert(amRes && amRes.type === "m3u8" && amRes.headers.Referer === "https://uqload.vc/", "animerco m3u8 + embed Referer");

  const a3 = require(path.join(ROOT, "sources/anime3rb/source.js")).createSource(stubApi, { base_url: "https://anime3rb.com" });
  const a3Res = await a3.resolveServer({ serverUrl: "https://vid3rb.com/player/1", directUrl: "https://files.vid3rb.com/master.m3u8" });
  assert(a3Res && a3Res.type === "m3u8" && a3Res.headers.Referer === "https://anime3rb.com/", "anime3rb m3u8 + first-party Referer");

  // 6. Verify js_sources_config.json hashes for bumped sources
  const srcCfg = JSON.parse(fs.readFileSync(path.join(ROOT, "config/js_sources_config.json"), "utf8"));
  for (const id of ["animeslayer", "animerco", "anime3rb"]) {
    const entry = srcCfg.sources[id];
    const raw = fs.readFileSync(path.join(ROOT, entry.script.url), "utf8");
    const hash = crypto.createHash("sha256").update(Buffer.from(raw, "utf8")).digest("hex");
    assert(hash === entry.script.sha256, `${id} js_sources_config sha256 matches LF bytes`);
  }

  console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
