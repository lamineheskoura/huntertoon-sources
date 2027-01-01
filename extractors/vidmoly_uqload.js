// Pure JS video extractor for Vidmoly and Uqload embed pages.
// Contract: extract(html, ctx) -> { url, type, quality, headers, needsProxy } | null
function extract(html, ctx) {
  if (!html) return null;
  ctx = ctx || {};
  var blob = String(html).replace(/\\\//g, "/");
  var host = ctx.host || "";
  var referer = host ? ("https://" + host + "/") : (ctx.url || "");
  var patterns = [
    /sources\s*:\s*\[\s*\{[^}]*["']?(?:file|src)["']?\s*:\s*["'](https?:\/\/[^"']+\.(?:m3u8|mp4)[^"']*)["']/i,
    /sources\s*:\s*\[\s*["'](https?:\/\/[^"']+\.(?:m3u8|mp4)[^"']*)["']/i,
    /["']?(?:file|src)["']?\s*:\s*["'](https?:\/\/[^"']+\.(?:m3u8|mp4)[^"']*)["']/i,
    /(https?:\/\/[^"'\s<>]+\/master\.m3u8(?:\?[^"'\s<>]*)?)/i,
    /(https?:\/\/[^"'\s<>]+\.mp4(?:\?[^"'\s<>]*)?)/i
  ];
  for (var i = 0; i < patterns.length; i++) {
    var m = blob.match(patterns[i]);
    if (m && m[1]) {
      var u = String(m[1]).trim().replace(/&amp;/g, "&");
      if (u.toLowerCase().indexOf("sample") !== -1) continue;
      var isM3u8 = u.toLowerCase().indexOf(".m3u8") !== -1;
      return {
        url: u,
        type: isM3u8 ? "m3u8" : "mp4",
        headers: {
          "Referer": referer,
          "User-Agent": ctx.userAgent || ""
        },
        needsProxy: isM3u8
      };
    }
  }
  return null;
}
if (typeof module !== "undefined") module.exports = { extract: extract };
