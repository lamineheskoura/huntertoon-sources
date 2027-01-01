// Pure JS video extractor for OK.ru / Odnoklassniki embed pages.
// Contract: extract(html, ctx) -> { url, type, quality, headers, needsProxy } | null
function unescapeEntities(s) {
  return String(s || "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function qualityRank(name) {
  var n = String(name || "").toLowerCase();
  if (n.indexOf("full") !== -1 || n.indexOf("1080") !== -1) return 1080;
  if (n.indexOf("hd") !== -1 || n.indexOf("720") !== -1) return 720;
  if (n.indexOf("sd") !== -1 || n.indexOf("480") !== -1) return 480;
  if (n.indexOf("low") !== -1 || n.indexOf("360") !== -1) return 360;
  if (n.indexOf("mobile") !== -1 || n.indexOf("240") !== -1) return 240;
  if (n.indexOf("lowest") !== -1 || n.indexOf("144") !== -1) return 144;
  return 0;
}

function extract(html, ctx) {
  if (!html) return null;
  ctx = ctx || {};
  var re = /data-options\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  var m;
  var best = null;
  var bestRank = -1;
  while ((m = re.exec(String(html))) !== null) {
    var obj = null;
    try { obj = JSON.parse(unescapeEntities(m[1] || m[2] || "")); } catch (e) {}
    if (!obj) continue;
    var meta = (obj.flashvars && obj.flashvars.metadata) || obj.metadata;
    if (typeof meta === "string") {
      try { meta = JSON.parse(meta); } catch (e2) { meta = null; }
    }
    if (!meta) continue;
    var hls = meta.hlsManifestUrl || meta.hlsMasterPlaylistUrl || meta.manifestUrl ||
      (meta.movie && (meta.movie.hlsManifestUrl || meta.movie.hlsMasterPlaylistUrl || meta.movie.manifestUrl)) || "";
    if (hls) {
      var hu = String(hls).trim();
      if (hu.indexOf("//") === 0) hu = "https:" + hu;
      if (hu.indexOf("http") === 0) {
        return {
          url: hu,
          type: "m3u8",
          headers: { "Referer": ctx.url || "https://ok.ru/", "User-Agent": ctx.userAgent || "" },
          needsProxy: true
        };
      }
    }
    var vids = meta.videos || (meta.movie && meta.movie.videos) || [];
    for (var i = 0; i < vids.length; i++) {
      var v = vids[i] || {};
      var vu = String(v.url || "").trim();
      if (vu.indexOf("//") === 0) vu = "https:" + vu;
      if (vu.indexOf("http") !== 0) continue;
      if (vu.indexOf("youtube.com") !== -1 || vu.indexOf("youtu.be") !== -1) continue;
      var rank = qualityRank(v.name || "");
      if (rank > bestRank) {
        bestRank = rank;
        best = {
          url: vu,
          type: vu.toLowerCase().indexOf(".m3u8") !== -1 ? "m3u8" : "mp4",
          quality: rank > 0 ? (rank + "p") : undefined,
          headers: { "Referer": ctx.url || "https://ok.ru/", "User-Agent": ctx.userAgent || "" },
          needsProxy: false
        };
      }
    }
  }
  return best;
}
if (typeof module !== "undefined") module.exports = { extract: extract };
