/**
 * Fails fast if public/index.html was truncated (common symptom: no app.js → nothing works).
 */
const fs = require("fs");
const path = require("path");

const p = path.join(__dirname, "..", "public", "index.html");
let s;
try {
  s = fs.readFileSync(p, "utf8");
} catch (e) {
  console.error("[verify-index-html] Cannot read", p, e.message);
  process.exit(1);
}

const issues = [];
if (!s.includes('<script type="module" src="./app.js"></script>')) {
  issues.push('missing <script type="module" src="./app.js"></script>');
}
const t = s.trimEnd();
if (!t.endsWith("</html>")) {
  issues.push("file must end with </html>");
}

if (issues.length) {
  console.error("[verify-index-html] public/index.html is invalid:", issues.join("; "));
  process.exit(1);
}
