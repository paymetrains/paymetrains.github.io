import { readFile, mkdir, open, unlink } from "node:fs/promises";
import { resolve, dirname, basename } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { extractDiagramPdf, mergeMasterDiagrams } from "../diagram-pdf.mjs";
import { toReferenceMaster } from "../roster-format.mjs";

const args=process.argv.slice(2),options={};
if(args.includes("--help")) {
  console.log('node roster-analyser/scripts/extract-diagrams.mjs --input "driver-schedules.pdf" --master "current-driver.json" --output "combined-driver.json"');
  console.log("Extracts PDF diagrams and combines them with a PDF-derived current master. Preserves line times; records missing jobs and time differences in a separate report. Does not change app defaults or overwrite files.");
  process.exit(0);
}
for(let i=0;i<args.length;i+=2) {
  const key=args[i]?.replace(/^--/,"");
  if(!args[i]?.startsWith("--") || !["input","master","output"].includes(key) || !args[i+1] || args[i+1].startsWith("--") || Object.hasOwn(options,key))
    throw new Error("Use --input, --master and --output. See --help.");
  options[key]=args[i+1];
}
if(!options.input || !options.master || !options.output) throw new Error("Supply --input, --master and --output.");
const input=resolve(options.input),masterPath=resolve(options.master),output=resolve(options.output);
const reportPath=output.replace(/\.json$/i,"")+".extraction.json";
if(new Set([input,masterPath,output,reportPath]).size!==4) throw new Error("Input and output paths must be different.");
const startedAt=new Date().toISOString();
const bytes=await readFile(input),masterBytes=await readFile(masterPath);
if(bytes.subarray(0,5).toString()!=="%PDF-") throw new Error("Input is not a PDF.");
const master=JSON.parse(masterBytes);
const diagrams=await extractDiagramPdf({name:basename(input),arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
const merged=mergeMasterDiagrams(master,diagrams);
assert.deepEqual(toReferenceMaster(merged.data).masterRoster,toReferenceMaster(master).masterRoster,"Master line/day times changed.");
const json=JSON.stringify(merged.data,null,2)+"\n";
const hash=value=>createHash("sha256").update(value).digest("hex");
const parserHashes={};
for(const name of ["diagram-pdf.mjs","pdf-reader.mjs","roster-format.mjs","vendor/pdfjs/pdf.mjs","vendor/pdfjs/pdf.worker.mjs","scripts/extract-diagrams.mjs"])
  parserHashes[name]=hash(await readFile(new URL("../"+name,import.meta.url)));
const report={operation:"extract-driver-diagrams-pdf",startedAt,completedAt:new Date().toISOString(),
  input:{sha256:hash(bytes),bytes:bytes.length,pages:diagrams.pages},master:{sha256:hash(masterBytes)},
  output:{sha256:hash(json),depot:master.depot,role:master.role,roster:master.roster},parserHashes,
  counts:{diagrams:diagrams.shifts.length,diagramDayReferences:diagrams.shifts.reduce((n,s)=>n+s.days.length,0),lines:master.lines.length},
  sources:diagrams.sources,masterTimeDifferences:merged.mismatches,missingDiagramAssignments:merged.missing};
await mkdir(dirname(output),{recursive:true});
const destinations=[];
try {
  destinations.push([output,await open(output,"wx")]);
  destinations.push([reportPath,await open(reportPath,"wx")]);
  await destinations[0][1].writeFile(json);
  await destinations[1][1].writeFile(JSON.stringify(report,null,2)+"\n");
} catch(error) {
  for(const [path,handle] of destinations) {await handle.close();await unlink(path);}
  throw error;
} finally {for(const [,handle] of destinations) await handle.close();}
console.log(JSON.stringify({output,report:reportPath,...report.counts,timeDifferences:merged.mismatches.length,missingDiagramAssignments:merged.missing.length}));
