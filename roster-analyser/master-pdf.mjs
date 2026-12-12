import { readMaster } from "./master-input.mjs";
import { validateRoster } from "./roster-format.mjs";

const clock = value => /^\d{4}$/.test(value || "") ? `${value.slice(0, 2)}:${value.slice(2)}` : null;
const sortText = (a, b) => a.localeCompare(b, "en", { numeric: true });

// Takes parsed PDF cells only. No saved roster or diagram data is consulted.
export function masterToArrays(master, { depot, role, roster }) {
  const shifts = [], lines = [], sources = [], warnings = [];
  const definitions = new Map(), observed = new Map(), usedLines = new Set();
  const pageByRow = new Map((master.pages || []).flatMap(page =>
    page.rows.map(row => [row, page.pageNumber])));
  for (const row of [...master.rows].sort((a, b) => a.line - b.line)) {
    if (usedLines.has(row.line)) throw new Error(`Duplicate line ${row.line} in the PDF.`);
    usedLines.add(row.line);
    if (row.cells.length !== 14) throw new Error(`Line ${row.line} does not contain 14 days.`);
    const days = row.cells.map((cell, dayIndex) => {
      if (cell.dayIndex !== dayIndex) throw new Error(`Invalid day order on line ${row.line}.`);
      if (cell.crossedOut) throw new Error(`Crossed-out master entry on line ${row.line}, day ${dayIndex + 1}.`);
      const source = { lineNumber: row.line, dayIndex, page: pageByRow.get(row) ?? null };
      sources.push(source);
      if (cell.status !== "WORK") {
        const status = { OFF:"off", ADO:"ado", NTA:"nta", BLANK:"blank" }[cell.status];
        if (status && !(status === "blank" && cell.rawText?.trim())) return { dayIndex, status };
        const jobNumber = String(cell.rawText || cell.jobNumber || cell.status).trim();
        warnings.push({ ...source, code:"unassigned-entry", label:jobNumber });
        return { dayIndex, status:"unassigned", jobNumber };
      }
      let jobNumber = String(cell.jobNumber || cell.jobLabel || "").trim();
      const training = jobNumber.match(/^T\s+\d{1,2}:\d{2}W\s+(\d+[A-Z]*)(?:\s|$)/i);
      if (training) jobNumber = `${training[1]}T`;
      jobNumber = jobNumber.replace(/\.(?=RR$)/i, "");
      if (!jobNumber) throw new Error(`Missing job label on line ${row.line}, day ${dayIndex + 1}.`);
      const startTime = clock(cell.start), finishTime = clock(cell.finish);
      if (!startTime || !finishTime) throw new Error(`Invalid times on line ${row.line}, day ${dayIndex + 1}.`);
      // A roster time range does not establish a distance driven.
      const key = JSON.stringify([jobNumber, startTime, finishTime]);
      let shift = definitions.get(key);
      if (!shift) {
        shift = { id:`shift-${String(shifts.length + 1).padStart(4, "0")}`, jobNumber,
          startTime, finishTime, finishDayOffset:Number(finishTime <= startTime), kilometres:null };
        definitions.set(key, shift);
        shifts.push(shift);
      }
      source.shiftId = shift.id;
      const weekday = dayIndex % 7;
      const jobDays = observed.get(jobNumber) || new Map();
      const ids = jobDays.get(weekday) || new Set();
      ids.add(shift.id);
      jobDays.set(weekday, ids);
      observed.set(jobNumber, jobDays);
      return { dayIndex, shiftId:shift.id };
    });
    lines.push({ lineNumber:row.line, days });
  }
  // Only unambiguous job/day schedules become diagram lookup references.
  // Conflicting line-specific times stay as separate assignment definitions.
  for (const [jobNumber, days] of observed) {
    const conflicts = [...days].filter(([, ids]) => ids.size > 1).map(([day]) => day);
    if (conflicts.length) {
      warnings.push({ code:"line-specific-times", jobNumber, weekdays:conflicts.sort() });
      continue;
    }
    for (const shift of shifts.filter(item => item.jobNumber === jobNumber))
      shift.days = [...days].filter(([, ids]) => ids.has(shift.id)).map(([day]) => day).sort();
  }
  shifts.sort((a, b) => sortText(a.jobNumber, b.jobNumber) || sortText(a.startTime, b.startTime) || sortText(a.finishTime, b.finishTime));
  const data = validateRoster({ schemaVersion:2, depot, role, roster, shifts, lines });
  return { data, sources, warnings };
}

export async function extractMasterPdf(file, metadata) {
  if (!/\.pdf$/i.test(file.name || "")) throw new Error("Choose a master roster PDF.");
  const master = await readMaster(file, metadata.role, metadata.depot);
  if (master.dates.length !== 14 || master.dates[0].getDay() !== 0)
    throw new Error("The master must have 14 date columns starting on Sunday.");
  const dates = master.dates.map(date => +date);
  if (master.pages.some(page => page.dates.length !== 14 || page.dates.some((date, i) => +date !== dates[i])))
    throw new Error("Master pages contain different fortnight date headings.");
  const result = masterToArrays(master, metadata);
  return { ...result, pages:master.pages.length };
}
