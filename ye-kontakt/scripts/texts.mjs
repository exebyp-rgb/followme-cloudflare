// texts/uk.md → src/texts.gen.ts (запускається перед тестами й деплоєм)
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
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
// сторінки сайту: texts/pages/*.md (Про нас, Умови, Конфіденційність, Повернення)
const pages = {};
const dir = new URL("../texts/pages/", import.meta.url);
for (const f of readdirSync(dir).filter((n) => n.endsWith(".md")).sort()) pages[f.slice(0, -3)] = readFileSync(new URL(f, dir), "utf8").replace(/\r/g, "");
writeFileSync(new URL("../src/texts.gen.ts", import.meta.url),
  "// Згенеровано з texts/uk.md і texts/pages — не редагуйте тут.\nexport const TEXTS: Record<string, string> = " + JSON.stringify(out, null, 2) + ";\n"
  + "export const PAGES: Record<string, string> = " + JSON.stringify(pages, null, 2) + ";\n");
console.log(`texts: ${Object.keys(out).length}, pages: ${Object.keys(pages).length}`);
