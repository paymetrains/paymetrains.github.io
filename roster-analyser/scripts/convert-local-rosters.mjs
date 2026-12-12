import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { convertRoster, toReferenceMaster } from "../roster-format.mjs";
import { hydrateReferenceMaster } from "../master-store.mjs";
import { matchingDiagram, matchingKilometres } from "../scenario-model.mjs";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(project, process.argv[2] || "tmp/structured-rosters");
if (relative(project, output).startsWith("..")) throw new Error("Choose an ignored local output directory within this project.");
try { execFileSync("git", ["check-ignore", "-q", "--", output], { cwd: project }); }
catch { throw new Error("Converted data must remain in a Git-ignored local folder."); }
const files = [];
for (const [directory, roster, pattern] of [
  ["roster-analyser/data/masters/bundled", "current", /\.json$/],
  ["roster-analyser/data/scenarios", "defunct", /-defunct\.json$/],
]) {
  for (const name of (await readdir(join(project, directory))).filter(name => pattern.test(name)).sort())
    files.push({ input: join(directory, name), roster });
}
await mkdir(output, { recursive: true });
const audit = [];
for (const { input, roster } of files) {
  const original = await readFile(join(project, input));
  const legacy = JSON.parse(original);
  const converted = convertRoster(legacy, { roster });
  const restored = toReferenceMaster(converted);
  const expected = Object.fromEntries(Object.entries(legacy.masterRoster).map(([line, cells]) => [line,
    cells.map(cell => ({ job:String(cell.job ?? "").trim(), start:cell.start || null, finish:cell.finish || null }))]));
  for (const [line, source] of Object.entries(legacy.lineAliases || {})) expected[line] = expected[source];
  assert.deepEqual(restored.masterRoster, expected, `${input}: changed a line/day assignment`);
  const before = hydrateReferenceMaster(legacy), after = hydrateReferenceMaster(restored);
  let diagramChecks = 0, kilometreChecks = 0;
  const basic = item => !item ? null : { start:item.start || null,finish:item.finish || null, kilometres:item.rosteredKm ?? null };
  for (const job of Object.keys(legacy.diagramData || {})) for (let day = 0; day < 7; day++) {
    assert.deepEqual(basic(matchingDiagram(after, job, day)), basic(matchingDiagram(before, job, day)), `${input}: diagram ${job}, day ${day}`);
    diagramChecks++;
  }
  for (const job of new Set([...Object.keys(legacy.diagramData || {}), ...Object.keys(legacy.kilometreData || {})])) for (let day = 0; day < 7; day++) {
    assert.deepEqual(basic(matchingKilometres(after, job, day)), basic(matchingKilometres(before, job, day)), `${input}: kilometres ${job}, day ${day}`);
    kilometreChecks++;
  }
  const name = `${legacy.depot}-${legacy.role}-${roster}.json`;
  const bytes = JSON.stringify(converted, null, 2) + "\n";
  await writeFile(join(output, name), bytes);
  audit.push({ input, output:name, inputSha256:createHash("sha256").update(original).digest("hex"),
    outputSha256:createHash("sha256").update(bytes).digest("hex"), lines:converted.lines.length,
    assignments:converted.lines.length*14, shifts:converted.shifts.length, diagramChecks, kilometreChecks });
}
// Separate private audit: converting a reference does not make it an original-document extraction.
await writeFile(join(output, "conversion-audit.json"), JSON.stringify({operation:"converted-existing-local-references", entries:audit}, null, 2)+"\n");
console.log(JSON.stringify({directory:output,files:audit.length,lines:audit.reduce((n,a)=>n+a.lines,0),
  assignments:audit.reduce((n,a)=>n+a.assignments,0),shifts:audit.reduce((n,a)=>n+a.shifts,0),
  diagramChecks:audit.reduce((n,a)=>n+a.diagramChecks,0),kilometreChecks:audit.reduce((n,a)=>n+a.kilometreChecks,0)}));
