import { readFile, mkdir } from "node:fs/promises";
import { resolve, dirname, basename } from "node:path";
import { createHash } from "node:crypto";
import { extractMasterPdf } from "../master-pdf.mjs";

const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log('node roster-analyser/scripts/extract-master.mjs --input "master.pdf" --depot auburn --role guard --roster current [--output "tmp/pdf-rosters/auburn-guard-current.json"] [--report "tmp/pdf-rosters/extraction.json"]');
  console.log("Reads a text-based PDF directly. Outputs a new JSON and extraction report; does not publish, change defaults, or overwrite existing files. Kilometres absent from the PDF remain null.");
  process.exit(0);
}
const options = {};
for (let i = 0; i < args.length; i += 2) {
  const key = args[i]?.replace(/^--/, "");
  if (!args[i]?.startsWith("--") || !["input","depot","role","roster","output","report"].includes(key) ||
      !args[i + 1] || args[i + 1].startsWith("--") || Object.hasOwn(options,key))
    throw new Error("Use --name value arguments. See --help.");
  options[key] = args[i + 1];
}
if (!options.input || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(options.depot || "") ||
    !["guard","driver"].includes(options.role) || !["current","defunct"].includes(options.roster))
  throw new Error("Supply --input, --depot, --role guard|driver and --roster current|defunct.");
const input = resolve(options.input);
const output = resolve(options.output || `tmp/pdf-rosters/${options.depot}-${options.role}-${options.roster}.json`);
const reportPath = resolve(options.report || output.replace(/\.json$/i, "") + ".extraction.json");
if (new Set([input,output,reportPath]).size !== 3) throw new Error("Input, output and report must use different paths.");
const bytes = await readFile(input);
if (bytes.subarray(0,5).toString() !== "%PDF-") throw new Error("Input is not a PDF file.");
const startedAt = new Date().toISOString();
const result = await extractMasterPdf({ name:basename(input), arrayBuffer:async () =>
  bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset + bytes.byteLength) }, options);
const json = JSON.stringify(result.data,null,2) + "\n";
const sha256 = value => createHash("sha256").update(value).digest("hex");
const parserFiles = ["./extract-master.mjs","../master-pdf.mjs","../master-input.mjs","../pdf-reader.mjs","../roster-core.mjs","../roster-format.mjs","../vendor/pdfjs/pdf.mjs","../vendor/pdfjs/pdf.worker.mjs"];
const parserHashes = {};
for (const path of parserFiles) parserHashes[path.startsWith("../") ? path.slice(3) : `scripts/${path.slice(2)}`] = sha256(await readFile(new URL(path,import.meta.url)));
const report = {
  operation:"extract-master-pdf", startedAt, completedAt:new Date().toISOString(),
  input:{ sha256:sha256(bytes), bytes:bytes.length, pages:result.pages },
  output:{ sha256:sha256(json), schemaVersion:2, depot:options.depot, role:options.role, roster:options.roster },
  parserHashes, counts:{ lines:result.data.lines.length, assignments:result.sources.length, shifts:result.data.shifts.length },
  warnings:result.warnings, sources:result.sources,
};
await mkdir(dirname(output),{recursive:true});
await mkdir(dirname(reportPath),{recursive:true});
// Reserve both destinations without replacing any existing file.
const { open, unlink } = await import("node:fs/promises");
const destinations = [];
try {
  destinations.push([output,await open(output,"wx")]);
  destinations.push([reportPath,await open(reportPath,"wx")]);
  await destinations[0][1].writeFile(json);
  await destinations[1][1].writeFile(JSON.stringify(report,null,2) + "\n");
} catch (error) {
  for (const [path,handle] of destinations) { await handle.close(); await unlink(path); }
  throw error;
} finally {
  for (const [,handle] of destinations) await handle.close();
}
console.log(JSON.stringify({output,report:reportPath,...report.counts,warnings:result.warnings.length}));
