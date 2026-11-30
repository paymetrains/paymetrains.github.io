import { editedJobReference, workedJobReference, rosterTimeClaim } from "./roster-core.mjs";
import { toEngineTable, withAutomaticTimeClaim, validateShift } from "./fortnight-model.mjs";

function masterCell(master, row) {
  if (row.swapLines?.length || row.workSwap || row.timedRelinquishment) return null;
  const cell = master?.lines.get(Number(row.line))?.cells[row.dayIndex];
  return cell?.status === "WORK" && cell.start && cell.finish && !cell.crossedOut ? cell : null;
}

// Keep custom duties' actual-time policy, leave and swap references intact.
export function defaultNormalReference(master, row) {
  const cell = row.status === "work" && row.changeType !== "custom_duty" ? masterCell(master, row) : null;
  return cell ? withAutomaticTimeClaim({ ...row, rosteredStart: cell.start, rosteredFinish: cell.finish,
    originalStart: cell.start, originalFinish: cell.finish }) : row;
}

export function normalEditedJobReference(master, row, job) {
  const reference = editedJobReference(master, row, job);
  const cell = reference && masterCell(master, row);
  return cell ? { ...reference, start: cell.start, finish: cell.finish } : reference;
}

// Price one changed reference at a time, including the full fortnight guarantee.
// Distances and all other user inputs stay the same in this time-claim comparison.
export function diagramOpportunities(master, rows, payrate, rosterType, settings, engine) {
  if (!master || rows.some(row => !row.reviewed)) return [];
  let baseline;
  try { baseline = engine.calculateWithBreakdown(toEngineTable(rows, payrate, rosterType, settings)); }
  catch { return []; } // Finish incomplete entries before showing a monetary estimate.
  return rows.flatMap((row, index) => {
    if (row.status !== "work" || row.swapLines?.length || row.workSwap || row.timedRelinquishment ||
        row.changeType === "custom_duty") return [];
    const reference = workedJobReference(master, row);
    if (!reference || reference.start === row.rosteredStart && reference.finish === row.rosteredFinish) return [];
    const alternative = withAutomaticTimeClaim({ ...row, rosteredStart: reference.start,
      rosteredFinish: reference.finish, originalStart: reference.start, originalFinish: reference.finish });
    if (validateShift(alternative).length) return [];
    const changed = rows.map((item, i) => i === index ? alternative : item);
    const result = engine.calculateWithBreakdown(toEngineTable(changed, payrate, rosterType, settings));
    const extra = Math.round((result.grossPay - baseline.grossPay) * 100) / 100;
    return extra > 0 ? [{ dayIndex: row.dayIndex, date: row.date, jobNumber: row.jobNumber,
      selectedStart: row.rosteredStart, selectedFinish: row.rosteredFinish,
      reference, extra, claim: rosterTimeClaim(alternative), grossPay: result.grossPay }] : [];
  });
}
