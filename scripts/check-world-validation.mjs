// Runs the REAL lib/world/validate.ts (transpiled on the fly) against accept/reject cases.
// Usage (after npm install):  node scripts/check-world-validation.mjs
import { createRequire } from "node:module";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const require = createRequire(import.meta.url);
const ts = require("typescript");
const out = ts.transpileModule(readFileSync(new URL("../lib/world/validate.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const dir = mkdtempSync(join(tmpdir(), "worldval-")); const file = join(dir, "validate.cjs"); writeFileSync(file, out);
const { checkDisplayName, checkWorldName, checkRelationshipDate } = require(file);
let pass = 0, fail = 0; const t = (n, c) => (c ? pass++ : (fail++, console.log("FAIL:", n)));
// display name 1..60 (code points), trimmed, single line
t("name ok", checkDisplayName("Yashu").ok); t("name trimmed", checkDisplayName("  Chandana  ").value === "Chandana");
t("name 60 ok", checkDisplayName("a".repeat(60)).ok); t("name 61 rejected", !checkDisplayName("a".repeat(61)).ok);
t("name 60 emoji (code points) ok", checkDisplayName("😀".repeat(60)).ok); t("name 61 emoji rejected", !checkDisplayName("😀".repeat(61)).ok);
t("empty rejected", !checkDisplayName("").ok); t("spaces only rejected", !checkDisplayName("   ").ok); t("nbsp only rejected", !checkDisplayName("\u00a0\u00a0").ok);
t("newline rejected", !checkDisplayName("a\nb").ok); t("tab rejected", !checkDisplayName("a\tb").ok); t("NUL rejected", !checkDisplayName("a\u0000b").ok);
t("unicode name ok", checkDisplayName("చందన").ok);
// world name 1..80
t("world ok", checkWorldName("Our Little World").ok); t("world 80 ok", checkWorldName("a".repeat(80)).ok); t("world 81 rejected", !checkWorldName("a".repeat(81)).ok);
t("world empty rejected", !checkWorldName(" ").ok);
// relationship date: real calendar dates, future allowed, empty = clear
const d = (s) => checkRelationshipDate(s);
t("date past ok", d("2026-08-14").ok && d("2026-08-14").value === "2026-08-14"); t("date today-ish ok", d("2026-11-29").ok);
t("future ok (2027)", d("2027-02-14").ok); t("far future ok (9999-12-31)", d("9999-12-31").ok); t("year 0001 ok", d("0001-01-01").ok);
t("leap day ok", d("2028-02-29").ok); t("non-leap 29 Feb rejected", !d("2027-02-29").ok); t("1900 not leap", !d("1900-02-29").ok); t("2000 leap ok", d("2000-02-29").ok);
t("month 13 rejected", !d("2026-13-01").ok); t("month 00 rejected", !d("2026-00-10").ok); t("day 00 rejected", !d("2026-05-00").ok); t("day 31 in april rejected", !d("2026-04-31").ok);
t("year 0000 rejected", !d("0000-01-01").ok); t("garbage rejected", !d("not-a-date").ok); t("slashes rejected", !d("2026/08/14").ok);
t("5-digit year rejected", !d("12026-01-01").ok); t("datetime rejected", !d("2026-08-14T00:00").ok);
t("empty clears (null)", d("").ok && d("").value === null); t("whitespace clears (null)", d("  ").value === null);
console.log(`world validation: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
