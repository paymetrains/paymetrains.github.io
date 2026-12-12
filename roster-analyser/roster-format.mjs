const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const validTime = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || "");
const offset = (start, finish) => Number(finish <= start);
const distance = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1000 ? value : null;

export function validateRoster(value) {
  if (value?.schemaVersion !== 2 || typeof value.depot !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.depot) ||
      !["guard", "driver"].includes(value.role) || !["current", "defunct"].includes(value.roster) ||
      !Array.isArray(value.shifts) || !Array.isArray(value.lines) || !value.lines.length)
    throw new Error("Unsupported two-array roster format.");
  const allowed = (object, keys) => {
    if (Object.keys(object).some(key => !keys.includes(key))) throw new Error("Unexpected roster metadata.");
  };
  allowed(value, ["schemaVersion", "depot", "role", "roster", "shifts", "lines"]);
  const definitions = new Map(), running = new Set();
  for (const shift of value.shifts) {
    allowed(shift, ["id", "jobNumber", "startTime", "finishTime", "finishDayOffset", "kilometres", "days"]);
    if (typeof shift.id !== "string" || !shift.id || shift.id.length > 160 || definitions.has(shift.id) || typeof shift.jobNumber !== "string" || !shift.jobNumber || shift.jobNumber.length > 60 || ["__proto__", "constructor", "prototype"].includes(shift.jobNumber.toLowerCase()) ||
        shift.kilometres !== null && distance(shift.kilometres) !== shift.kilometres)
      throw new Error("Invalid or duplicate shift definition.");
    if (shift.startTime === null && shift.finishTime === null) {
      if (shift.finishDayOffset !== null || shift.kilometres === null || shift.days) throw new Error("Invalid distance-only reference.");
    } else if (!validTime(shift.startTime) || !validTime(shift.finishTime) || shift.finishDayOffset !== offset(shift.startTime, shift.finishTime))
      throw new Error("Invalid shift clocks or overnight finish.");
    if (shift.days && (!Array.isArray(shift.days) || !shift.days.length || new Set(shift.days).size !== shift.days.length ||
        shift.days.some(day => !Number.isInteger(day) || day < 0 || day > 6))) throw new Error("Invalid operating days.");
    for (const day of shift.days || []) {
      const identity = `${shift.jobNumber}:${day}`;
      if (running.has(identity)) throw new Error("Conflicting job diagrams on the same weekday.");
      running.add(identity);
    }
    definitions.set(shift.id, shift);
  }
  const lineNumbers = new Set();
  for (const line of value.lines) {
    allowed(line, ["lineNumber", "days"]);
    if (!Number.isInteger(line.lineNumber) || line.lineNumber < 1 || lineNumbers.has(line.lineNumber) || !Array.isArray(line.days) || line.days.length !== 14)
      throw new Error("Each roster line needs a unique number and 14 days.");
    lineNumbers.add(line.lineNumber);
    const indices = new Set();
    for (const day of line.days) {
      allowed(day, ["dayIndex", "shiftId", "status", "jobNumber"]);
      if (!Number.isInteger(day.dayIndex) || day.dayIndex < 0 || day.dayIndex > 13 || indices.has(day.dayIndex)) throw new Error("Invalid or duplicate fortnight day.");
      indices.add(day.dayIndex);
      if (day.shiftId) {
        const shift = definitions.get(day.shiftId);
        if (!shift?.startTime || day.status || shift.days && !shift.days.includes(day.dayIndex % 7)) throw new Error("Invalid shift assignment.");
      } else if (!["off", "ado", "nta", "blank", "unassigned"].includes(day.status) || day.status === "unassigned" && !day.jobNumber)
        throw new Error("Invalid non-working day.");
    }
  }
  return value;
}

export function rosterReader(value) {
  validateRoster(value);
  const shifts = new Map(value.shifts.map(shift => [shift.id, shift]));
  const lines = new Map(value.lines.map(line => [line.lineNumber, new Map(line.days.map(day => [day.dayIndex, day]))]));
  return { day(lineNumber, dayIndex) {
    const day = lines.get(Number(lineNumber))?.get(dayIndex);
    return !day ? null : day.shiftId ? { ...day, shift: shifts.get(day.shiftId) } : { ...day };
  }, shift(id) { return shifts.get(id) || null; } };
}

export function toReferenceMaster(value) {
  const reader = rosterReader(value), masterRoster = {}, diagramData = {}, kilometreData = {};
  for (const line of value.lines) masterRoster[line.lineNumber] = Array.from({length:14}, (_,index) => {
    const day = reader.day(line.lineNumber, index);
    return day.shift ? { job: day.shift.jobNumber, start: day.shift.startTime, finish: day.shift.finishTime }
      : { job: day.status === "unassigned" ? day.jobNumber : { off:"OFF",ado:"ADO",nta:"NTA",blank:"" }[day.status], start:null,finish:null };
  });
  for (const shift of value.shifts) {
    if (shift.days) {
      const diagram = { dayPattern: shift.days.map(day => WEEKDAYS[day]).join(","), signOn:shift.startTime,offDuty:shift.finishTime,
        rosteredHrs:(minutes(shift.finishTime)-minutes(shift.startTime)+shift.finishDayOffset*1440)/60,
        ...(shift.kilometres === null ? {kilometresStatus:"unknown"} : {rosteredKm:shift.kilometres,kilometresStatus:"known"}) };
      if (!diagramData[shift.jobNumber]) diagramData[shift.jobNumber] = diagram;
      else {
        const existing = diagramData[shift.jobNumber];
        diagramData[shift.jobNumber] = { variants:[...(existing.variants || [existing]),diagram] };
      }
    } else if (shift.kilometres !== null && (!shift.startTime || !value.shifts.some(other => other.jobNumber === shift.jobNumber && other.days))) {
      if (kilometreData[shift.jobNumber] && kilometreData[shift.jobNumber].rosteredKm !== shift.kilometres)
        throw new Error("Conflicting distance-only references.");
      kilometreData[shift.jobNumber] = {rosteredKm:shift.kilometres,kilometresStatus:"known"};
    }
  }
  return {schemaVersion:1,depot:value.depot,role:value.role,masterRoster,diagramData,kilometreData};
}
