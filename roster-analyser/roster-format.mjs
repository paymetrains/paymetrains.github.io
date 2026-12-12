const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const compare = (a, b) => a.localeCompare(b, "en", { numeric: true });
const cleanJob = value => String(value ?? "").trim();
const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const validTime = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || "");
const offset = (start, finish) => Number(finish <= start);
const distance = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1000 ? value : null;
const key = shift => JSON.stringify([shift.jobNumber, shift.startTime, shift.finishTime, shift.finishDayOffset, shift.kilometres]);

export function operatingDays(pattern) {
  const result = new Set();
  for (const part of String(pattern || "").split(",")) {
    const names = part.trim().split("-");
    const first = WEEKDAYS.indexOf(names[0]?.trim());
    const last = WEEKDAYS.indexOf((names[1] || names[0])?.trim());
    if (first < 0 || last < first || names.length > 2) throw new Error("Invalid operating-day pattern.");
    for (let day = first; day <= last; day++) result.add(day);
  }
  return [...result].sort((a, b) => a - b);
}

function shiftFields(job, start, finish, kilometres) {
  if (!validTime(start) || !validTime(finish)) throw new Error(`Invalid shift times for job ${job}.`);
  return { jobNumber: cleanJob(job), startTime: start, finishTime: finish,
    finishDayOffset: offset(start, finish), kilometres: distance(kilometres) };
}

// Converts existing local references. It does not assert a new origin or fetch data.
export function convertRoster(value, { roster = "current" } = {}) {
  if (!value?.masterRoster || !value.depot || !["guard", "driver"].includes(value.role))
    throw new Error("A depot, role and master roster are required.");
  const shifts = [], used = new Set(), published = new Map(), lineGroups = new Map();
  const allocate = preferred => {
    let id = preferred, index = 2;
    while (used.has(id)) id = `${preferred}-${index++}`;
    used.add(id); return id;
  };
  for (const [job, diagram] of Object.entries(value.diagramData || {}).sort(([a], [b]) => compare(a, b))) {
    const days = new Set(operatingDays(diagram.dayPattern));
    for (const day of Object.keys(diagram.kmByDay || {})) {
      if (!WEEKDAYS.includes(day)) throw new Error("Invalid kilometre operating day.");
      days.add(WEEKDAYS.indexOf(day));
    }
    const groups = new Map();
    for (const day of [...days].sort((a, b) => a - b)) {
      const km = diagram.kilometresStatus === "not-counted" ? null : diagram.kmByDay?.[WEEKDAYS[day]] ?? diagram.rosteredKm;
      const shift = shiftFields(job, diagram.signOn, diagram.offDuty, km);
      const group = groups.get(key(shift)) || { ...shift, days: [] };
      group.days.push(day); groups.set(key(shift), group);
    }
    const definitions = [...groups.values()].map(shift => {
      const suffix = shift.days.map(day => WEEKDAYS[day].toUpperCase()).join("-");
      const result = { id: allocate(groups.size === 1 ? job : `${job}-${suffix}`), ...shift };
      shifts.push(result); return result;
    });
    published.set(job, definitions);
  }
  const legacyRows = new Map(Object.entries(value.masterRoster).map(([line, cells]) => [Number(line), cells]));
  for (const [line, source] of Object.entries(value.lineAliases || {})) {
    if (legacyRows.has(Number(line)) || !legacyRows.has(Number(source))) throw new Error("Invalid roster line alias.");
    legacyRows.set(Number(line), legacyRows.get(Number(source)));
  }
  const lines = [...legacyRows].sort(([a], [b]) => a - b).map(([lineNumber, cells]) => {
    if (!Array.isArray(cells) || cells.length !== 14) throw new Error(`Line ${lineNumber} needs 14 days.`);
    const days = cells.map((cell, dayIndex) => {
      const job = cleanJob(cell.job);
      if (!cell.start && !cell.finish) {
        const status = { OFF: "off", ADO: "ado", NTA: "nta", "": "blank" }[job];
        return status ? { dayIndex, status } : { dayIndex, status: "unassigned", jobNumber: job };
      }
      const matches = (published.get(job) || []).filter(shift => shift.startTime === cell.start &&
        shift.finishTime === cell.finish && shift.days.includes(dayIndex % 7));
      if (matches.length === 1) return { dayIndex, shiftId: matches[0].id };
      const manual = value.kilometreData?.[job];
      const shift = shiftFields(job, cell.start, cell.finish, manual?.kilometresStatus === "not-counted" ? null : manual?.rosteredKm);
      const groupKey = key(shift);
      if (!lineGroups.has(groupKey)) lineGroups.set(groupKey, { ...shift, observedDays: new Set() });
      lineGroups.get(groupKey).observedDays.add(dayIndex % 7);
      return { dayIndex, groupKey };
    });
    return { lineNumber, days };
  });
  const byJob = new Map();
  for (const group of lineGroups.values()) byJob.set(group.jobNumber, [...(byJob.get(group.jobNumber) || []), group]);
  const ids = new Map();
  for (const [groupKey, group] of [...lineGroups].sort(([, a], [, b]) => compare(a.jobNumber, b.jobNumber) || compare(a.startTime, b.startTime))) {
    const siblings = byJob.get(group.jobNumber);
    const distinctDays = siblings.every(other => other === group || [...group.observedDays].every(day => !other.observedDays.has(day)));
    const suffix = distinctDays ? [...group.observedDays].sort((a,b) => a-b).map(day => WEEKDAYS[day].toUpperCase()).join("-")
      : `${group.startTime.replace(":", "")}-${group.finishTime.replace(":", "")}`;
    const preferred = siblings.length === 1 && !used.has(group.jobNumber) ? group.jobNumber : `${group.jobNumber}-${suffix}`;
    const { observedDays, ...fields } = group;
    const id = allocate(preferred); ids.set(groupKey, id); shifts.push({ id, ...fields });
  }
  for (const line of lines) for (const day of line.days) {
    if (day.groupKey) { day.shiftId = ids.get(day.groupKey); delete day.groupKey; }
  }
  // Keep known distance-only references even where no schedule is available.
  for (const [job, item] of Object.entries(value.kilometreData || {})) {
    const km = item.kilometresStatus === "not-counted" ? null : distance(item.rosteredKm);
    if (km !== null)
      shifts.push({ id: allocate(`${job}-KM`), jobNumber: job, startTime: null, finishTime: null, finishDayOffset: null, kilometres: km });
  }
  shifts.sort((a,b) => compare(a.jobNumber, b.jobNumber) || compare(a.id, b.id));
  return validateRoster({ schemaVersion: 2, depot: value.depot, role: value.role, roster, shifts, lines });
}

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
