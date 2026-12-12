import { readdir, readFile, writeFile, mkdtemp, cp } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, resolve, join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { validateRoster } from "../roster-format.mjs";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entries = await readdir(app, { withFileTypes: true });
const files = entries.filter(entry => entry.isFile() && [".html", ".js", ".mjs", ".css", ".svg"].includes(extname(entry.name))).map(entry => entry.name).sort();
const contents = await Promise.all(files.map(async name => [name, await readFile(join(app, name), "utf8")]));
const hash = createHash("sha256");
for (const [name, text] of contents) hash.update(name).update(text);
const version = hash.digest("hex").slice(0, 16);
const destination = await mkdtemp(join(tmpdir(), "roster-pay-site-"));
for (const [name, text] of contents) {
  const output = [".html", ".js", ".mjs"].includes(extname(name))
    ? text.replace(/(["'])(\.\/[^"'\s]+?\.(?:m?js|css))(?:\?[^"'\s]*)?\1/g, (_, quote, asset) => `${quote}${asset}?v=${version}${quote}`)
    : text;
  await writeFile(join(destination, name), output);
}
await cp(join(app, "data/masters/index.json"), join(destination, "data/masters/index.json"), { recursive: true });
const catalogue = JSON.parse(await readFile(join(app, "data/masters/index.json"), "utf8"));
for (const entry of catalogue.referenceMasters || []) {
  if (!/^rosters\/[a-z0-9-]+\.json$/.test(entry.path || "")) throw new Error("Invalid roster catalogue path.");
  const input = join(app, "data/masters", entry.path);
  const value = validateRoster(JSON.parse(await readFile(input, "utf8")));
  if (value.depot !== entry.depot || value.role !== entry.role || value.roster !== entry.roster)
    throw new Error("Roster catalogue metadata mismatch.");
  await cp(input, join(destination, "data/masters", entry.path), { recursive: true });
}
for (const name of ["vendor", "roster-analyser"]) await cp(join(app, name), join(destination, name), { recursive: true });
// GitHub Actions consumes this output; the directory contains only runtime files.
console.log(`directory=${destination}`);
