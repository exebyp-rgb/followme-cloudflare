// texts/uk.md → src/texts.gen.ts (запускається перед тестами й деплоєм)
import { readFileSync, writeFileSync } from "node:fs";
const md = readFileSync(new URL("../texts/uk.md", import.meta.url), "utf8").replace(/\r/g, "");
const out = {};
let key = null, buf = [];
const flush = () => { if (key) { if (key in out) throw new Error(`duplicate text key: ${key}`); out[key] = buf.join("\n").trim(); } };
for (const line of md.split("\n")) {
  const m = line.match(/^###\s+([a-z0-9_.]+)\s*$/);
  if (m) { flush(); key = m[1]; buf = []; continue; }
  if (/^#{1,2}\s/.test(line)) { flush(); key = null; buf = []; continue; }
  if (key) buf.push(line);
}
flush();
for (const [k, v] of Object.entries(out)) if (!v) throw new Error(`empty text: ${k}`);
writeFileSync(new URL("../src/texts.gen.ts", import.meta.url),
  "// Згенеровано з texts/uk.md — не редагуйте тут.\nexport const TEXTS: Record<string, string> = " + JSON.stringify(out, null, 2) + ";\n");
console.log(`texts: ${Object.keys(out).length}`);
