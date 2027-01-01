// Pure JS video extractor for MediaFire file pages.
// Contract: extract(html, ctx) -> { url, type, quality, headers, needsProxy } | null
function decodeEntities(s) {
  return String(s || "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function extract(html, ctx) {
  if (!html) return null;
  ctx = ctx || {};
  var body = String(html);
  var low = body.toLowerCase();
  if (low.indexOf("invalid or deleted file") !== -1 ||
      low.indexOf("errno=320") !== -1 ||
      low.indexOf("this file is no longer available") !== -1) {
    return null;
  }
  var patterns = [
    /kDownloadUrl\s*=\s*"([^"]+)"/i,
    /aria-label="Download file"[\s\S]{0,600}?href="([^"]+)"/i,
    /id="downloadButton"[\s\S]{0,400}?href="([^"]+)"/i,
    /(https?:\/\/download\d*\.mediafire\.com[^"'\s<>]+)/i
  ];
  for (var i = 0; i < patterns.length; i++) {
    var m = body.match(patterns[i]);
    if (m && m[1]) {
      var u = decodeEntities(m[1]).trim();
      if (u.indexOf("//") === 0) u = "https:" + u;
      if (u.indexOf("http") !== 0) continue;
      if (u.indexOf("/file/") !== -1 || u.indexOf("/file_premium/") !== -1) continue;
      return {
        url: u,
        type: "mp4",
        headers: {
          "Referer": ctx.url || "https://www.mediafire.com/",
          "User-Agent": ctx.userAgent || ""
        },
        needsProxy: false
      };
    }
  }
  return null;
}
if (typeof module !== "undefined") module.exports = { extract: extract };
