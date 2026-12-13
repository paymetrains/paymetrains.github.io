import { toReferenceMaster } from "./roster-format.mjs";
import { hydrateReferenceMaster } from "./master-store.mjs";
import { readPdf } from "./pdf-reader.mjs";
import { parseRoster, buildJobDictionary } from "./roster-core.mjs";

export async function readMaster(file, role, depot) {
  if (!file) throw new Error("Upload a master roster PDF or JSON for this run.");
  if (/\.json$/i.test(file.name || "")) {
    if (file.size > 10 * 1024 * 1024) throw new Error("Choose a roster JSON smaller than 10 MB.");
    let value;
    try { value = JSON.parse(await file.text()); } catch { throw new Error("Could not read the roster JSON."); }
    if (value.role !== role || depot && value.depot !== depot) throw new Error("The roster JSON is for a different depot or role.");
    const master = hydrateReferenceMaster(toReferenceMaster(value));
    master.fileName = file.name;
    master.source = "local-upload";
    return master;
  }
  const raw = await readPdf(file);
  for (const page of raw.pages) {
    const header = page.items.find(item => /^Line\s+\d{1,2}\/\d{1,2}\/\d{4}$/.test(item.str));
    const sunday = page.items.find(item => item.str === "SUN");
    if (header && sunday) { header.str = header.str.replace(/^Line\s+/, ""); header.x = sunday.x; }
  }
  const master = parseRoster(raw, "master");
  if (!master.rows.some(row => row.cells.some(cell => cell.status === "WORK")))
    throw new Error("This PDF has no recognised master roster shifts.");
  const headerText = raw.pages[0]?.text || "";
  const detected = /\bGuards?\b/i.test(headerText) ? "guard" : /\bDrivers?\b/i.test(headerText) ? "driver" : null;
  if (detected && detected !== role) throw new Error(`This is a ${detected} master. Check the selected role.`);
  master.jobDictionary = buildJobDictionary(master.rows);
  return master;
}

function printedTime(value) {
  const match = String(value || "").match(/^(\d{1,2}):([0-5]\d)$/);
  if (!match || Number(match[1]) > 47) throw new Error("Diagram JSON contains an invalid clock time.");
  return { clock: `${String(Number(match[1]) % 24).padStart(2, "0")}:${match[2]}`, dayOffset: Math.floor(Number(match[1]) / 24) };
}

// Accept the existing local photo transcription without republishing it.
export function localDiagrams(value, { role, depot } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Choose a diagram JSON object.");
  if (value.role && role && value.role !== role) throw new Error("Diagram JSON is for a different role.");
  if (value.depot && depot && value.depot !== depot) throw new Error("Diagram JSON is for a different depot.");
  if (value.schemaVersion === 2) return toReferenceMaster(value).diagramData;
  const entries = value.diagrams || value.diagramData;
  if (!entries || typeof entries !== "object" || Array.isArray(entries) || !Object.keys(entries).length)
    throw new Error("Diagram JSON needs a diagrams or diagramData object.");
  const diagrams = Object.create(null);
  for (const [job, item] of Object.entries(entries)) {
    if (!item || typeof item !== "object" || !job.trim() || job.length > 60 || ["__proto__", "constructor", "prototype"].includes(job))
      throw new Error("Diagram JSON contains an invalid job entry.");
    const start = printedTime(item.signOn);
    const end = printedTime(item.signOff || item.offDuty);
    if (start.dayOffset) throw new Error("Diagram sign-on must be within the roster date.");
    const dayPattern = item.days || item.dayPattern;
    if (typeof dayPattern !== "string" || !/^(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat)(?:\s*(?:-|,)\s*(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat))*$/.test(dayPattern))
      throw new Error("Diagram JSON contains an invalid operating-day pattern.");
    const minutes = clock => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
    const duration = item.duration ? printedTime(item.duration) : null;
    const rosteredHrs = item.rosteredHrs ?? (duration ? minutes(duration.clock) / 60 : ((minutes(end.clock) - minutes(start.clock) + 1440) % 1440) / 60);
    if (!Number.isFinite(rosteredHrs) || rosteredHrs <= 0 || rosteredHrs > 24) throw new Error("Diagram JSON contains an invalid shift duration.");
    const distance = item.rosteredKm;
    if (distance != null && distance !== "" && (typeof distance !== "number" || !Number.isFinite(distance) || distance < 0 || distance > 1000))
      throw new Error("Diagram kilometres must be a number from 0 to 1000, or left unknown.");
    diagrams[job] = { dayPattern, signOn: start.clock, offDuty: end.clock, rosteredHrs,
      ...(typeof distance === "number" ? { rosteredKm: distance, kilometresStatus: "known" } : { kilometresStatus: "unknown" }),
      printedSignOff: item.signOff || item.printedSignOff || item.offDuty,
      offDutyDayOffset: end.dayOffset || Number(minutes(end.clock) < minutes(start.clock)),
      referenceSource: "local-upload", ...(item.sourcePhoto ? { sourcePhoto: item.sourcePhoto } : {}) };
  }
  return diagrams;
}

export async function withLocalDiagrams(master, file, options) {
  if (!file) return master;
  if (file.size > 10 * 1024 * 1024) throw new Error("Choose a diagram JSON smaller than 10 MB.");
  let value;
  try { value = JSON.parse(await file.text()); } catch { throw new Error("Could not read the diagram JSON."); }
  master.diagramData = localDiagrams(value, options);
  if (value.schemaVersion === 2) master.kilometreData = toReferenceMaster(value).kilometreData;
  master.diagramCoverage = { status: "local-upload", diagramTimes: Object.keys(master.diagramData).length };
  return master;
}

export async function readStoredMaster(file, role, depot, roster = "current") {
  if (file) return readMaster(file, role, depot);
  const catalogueResponse = await fetch(new URL("./data/masters/index.json", import.meta.url), {cache:"no-cache"});
  if (!catalogueResponse.ok) throw new Error("Master catalogue unavailable. Upload a master roster.");
  const catalogue = await catalogueResponse.json();
  const entry = catalogue.referenceMasters?.find(item => item.depot === depot && item.role === role && (item.roster || "current") === roster);
  if (!entry) throw new Error(`No stored ${roster} master for this depot and role. Upload a master roster.`);
  const base = new URL("./data/masters/", import.meta.url);
  const url = new URL(entry.path, base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname) || !url.pathname.endsWith(".json")) throw new Error("Invalid stored master path.");
  const response = await fetch(url, {cache:"no-cache"});
  if (!response.ok) throw new Error("Stored master unavailable. Upload a master roster.");
  const value = await response.json();
  if (value.depot !== depot || value.role !== role || value.roster !== roster) throw new Error("Stored master does not match the selected depot, role or roster.");
  const master = hydrateReferenceMaster(toReferenceMaster(value));
  master.fileName = `${depot}-${role}-${roster}.json`;
  const kilometreEntries = value.shifts.filter(shift=>shift.days && shift.kilometres !== null).length;
  master.diagramCoverage = { status: kilometreEntries ? "included" : "times-only",
    diagramTimes:Object.keys(master.diagramData).length,
    kilometreEntries };
  return master;
}
