// Offline self-check for the comix source: the BigInt-literal rewrite used
// when the app's QuickJS build rejects `0x1n` must only touch numeric
// literals, never the encoded payload strings inside the secure module.
const fs = require("fs");
const path = require("path");

const sourcePath = path.join(__dirname, "..", "..", "sources", "comix", "source.js");
const source = fs.readFileSync(sourcePath, "utf8");
const match = source.match(/function stripBigIntLiterals\(code\) \{[\s\S]*?\n  \}/);
if (!match) throw new Error("stripBigIntLiterals not found in source.js");
const stripBigIntLiterals = new Function("return (" + match[0] + ")")();

function check(input, expected, label) {
  const actual = stripBigIntLiterals(input);
  if (actual !== expected) {
    console.error("FAIL:", label);
    console.error("  expected:", JSON.stringify(expected));
    console.error("  actual  :", JSON.stringify(actual));
    process.exitCode = 1;
  } else {
    console.log("ok  :", label);
  }
}

check("var a = 0x1n + 1n;", "var a = 0x1 + 1;", "hex and decimal bigint suffixes are dropped");
check('var s = "45n==", t = "0006n";', 'var s = "45n==", t = "0006n";', "digit+n inside strings is preserved");
check("var s = '0x1n';", "var s = '0x1n';", "single-quoted strings are preserved");
check('var s = "a\\"45n"; var b = 2n;', 'var s = "a\\"45n"; var b = 2;', "escaped quotes do not end the string");
check("// 0x1n\nvar b = 2n;", "// 0x1n\nvar b = 2;", "line comments are preserved");
check("/* 0x1n */ var b = 2n;", "/* 0x1n */ var b = 2;", "block comments are preserved");
check("var x = a0.n + b1n;", "var x = a0.n + b1n;", "identifier digits are not numeric literals");
check("var x = 1.5 + 1e3 + .5;", "var x = 1.5 + 1e3 + .5;", "plain number forms are untouched");
check("var b = 0x1n\nvar c = 7n;", "var b = 0x1\nvar c = 7;", "suffix at end of statement is dropped");

const manifest = JSON.parse(fs.readFileSync(
  path.join(__dirname, "..", "..", "config", "js_sources_config.json"), "utf8"));
const comix = manifest.sources.comix;
const headers = comix.headers || {};
if (/Mozilla\/5\.0/.test(source)) {
  console.error("FAIL: hardcoded UA in source.js");
  process.exitCode = 1;
} else {
  console.log("ok  : no hardcoded UA in source.js");
}
if (headers["User-Agent"] || headers["user-agent"]) {
  console.error("FAIL: User-Agent in comix manifest headers");
  process.exitCode = 1;
} else {
  console.log("ok  : no User-Agent in comix manifest headers");
}

console.log(process.exitCode ? "\nRESULT: FAIL" : "\nRESULT: PASS");
