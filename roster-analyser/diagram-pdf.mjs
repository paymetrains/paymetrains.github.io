import { readPdf } from "./pdf-reader.mjs";
import { validateRoster } from "./roster-format.mjs";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const normalJob = value => value.toUpperCase().replace(/^0+(?=\d+$)/, "");
const minutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(2));
const clock = value => `${String(Number(value.slice(0, 2)) % 24).padStart(2,"0")}:${value.slice(2)}`;

export function diagramDays(pattern) {
  const days = new Set();
  for (const part of pattern.split(/\s*,\s*/)) {
    const [first, last = first] = part.trim().split(/\s*[-/]\s*/);
    let index = weekdays.indexOf(first);
    const end = weekdays.indexOf(last);
    if (index < 0 || end < 0) throw new Error(`Invalid diagram operating days: ${pattern}`);
    for (;;) { days.add(index); if (index === end) break; index = (index + 1) % 7; }
  }
  return [...days].sort();
}

export function parseDiagramPages(pdf) {
  const definitions = new Map(), references = new Map(), sources = [];
  const header = /((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:\s*[-,/]\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun))*)\s+No\.\s*([A-Za-z0-9.]+)\b(?:(?!\bNo\.).){0,250}?\bSign on\s+(\d{4})/g;
  for (const page of pdf.pages) {
    const text = page.text;
    const matches = [...text.matchAll(header)];
    const allHeaders = [...text.matchAll(/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+No\.\s*[A-Za-z0-9.]+/g)];
    if (matches.length !== allHeaders.length) throw new Error(`Unrecognised diagram heading on page ${page.pageNumber}.`);
    for (let i = 0; i < matches.length; i++) {
      const match = matches[i];
      const block = text.slice(match.index + match[0].length, matches[i+1]?.index ?? text.length);
      const off = block.match(/Time off duty\s*:\s*(\d{4})/);
      const duration = block.match(/Total shift\s*:\s*(\d{4})/);
      const distance = block.match(/Distance\s*:\s*(\d+(?:\.\d+)?)\s*Km\b/i);
      if (!off || !duration || !distance) throw new Error(`Missing diagram fields on page ${page.pageNumber}, job ${match[2]}.`);
      const times = [match[3],off[1],duration[1]];
      if (times.some(value => Number(value.slice(2)) > 59) || minutes(match[3]) >= 1440 || minutes(off[1]) >= 2880 ||
          !minutes(duration[1]) || minutes(duration[1]) > 1440 || (minutes(off[1]) - minutes(match[3]) + 1440) % 1440 !== minutes(duration[1]) % 1440)
        throw new Error(`Invalid diagram times or duration on page ${page.pageNumber}, job ${match[2]}.`);
      const jobNumber = normalJob(match[2]);
      const fields = { jobNumber, startTime:clock(match[3]), finishTime:clock(off[1]),
        finishDayOffset:Number(clock(off[1]) <= clock(match[3])), kilometres:Number(distance[1]) };
      if (fields.kilometres > 1000) throw new Error(`Invalid distance on page ${page.pageNumber}.`);
      const key = JSON.stringify(fields);
      let shift = definitions.get(key);
      if (!shift) {
        shift = { id:`diagram-${String(definitions.size + 1).padStart(4,"0")}`, ...fields, days:[] };
        definitions.set(key,shift);
      }
      const days = diagramDays(match[1]);
      for (const day of days) {
        const ref = `${jobNumber}:${day}`;
        if (references.has(ref) && references.get(ref) !== shift.id)
          throw new Error(`Conflicting diagrams for job ${jobNumber}, weekday ${day}, page ${page.pageNumber}.`);
        references.set(ref,shift.id);
        if (!shift.days.includes(day)) shift.days.push(day);
      }
      shift.days.sort();
      sources.push({page:page.pageNumber,shiftId:shift.id,printedJob:match[2],printedDays:match[1],
        printedSignOn:match[3],printedSignOff:off[1],printedDuration:duration[1],printedKilometres:distance[1]});
    }
  }
  if (!definitions.size) throw new Error("No driver diagrams found in this PDF.");
  return {shifts:[...definitions.values()],sources,pages:pdf.pages.length};
}

export async function extractDiagramPdf(file) {
  return parseDiagramPages(await readPdf(file));
}

export function mergeMasterDiagrams(master, diagrams) {
  validateRoster(master);
  if (master.role !== "driver" || master.roster !== "current") throw new Error("Choose a current driver master.");
  const data = structuredClone(master);
  for (const shift of data.shifts) delete shift.days;
  const originals = new Map(data.shifts.map(shift=>[shift.id,shift]));
  const refs = new Map();
  for (const shift of diagrams.shifts) for (const day of shift.days) refs.set(`${normalJob(shift.jobNumber)}:${day}`,shift);
  const mismatches = [], missing = [];
  for (const line of data.lines) for (const day of line.days) {
    if (!day.shiftId) continue;
    const original = originals.get(day.shiftId);
    const diagram = refs.get(`${normalJob(original.jobNumber)}:${day.dayIndex % 7}`);
    const location = {lineNumber:line.lineNumber,dayIndex:day.dayIndex,jobNumber:original.jobNumber};
    if (!diagram) { missing.push(location); continue; }
    if (original.startTime !== diagram.startTime || original.finishTime !== diagram.finishTime)
      mismatches.push({...location,masterStart:original.startTime,masterFinish:original.finishTime,diagramStart:diagram.startTime,diagramFinish:diagram.finishTime});
    else if (original.jobNumber === diagram.jobNumber) day.shiftId = diagram.id;
  }
  const used = new Set(data.lines.flatMap(line=>line.days.map(day=>day.shiftId).filter(Boolean)));
  const diagramIds = new Set(diagrams.shifts.map(shift=>shift.id));
  if (data.shifts.some(shift=>diagramIds.has(shift.id))) throw new Error("Master shift IDs conflict with diagram IDs.");
  data.shifts = [...data.shifts.filter(shift=>used.has(shift.id)),...structuredClone(diagrams.shifts)]
    .sort((a,b)=>a.jobNumber.localeCompare(b.jobNumber,"en",{numeric:true}) || a.startTime.localeCompare(b.startTime));
  validateRoster(data);
  return {data,mismatches,missing};
}
