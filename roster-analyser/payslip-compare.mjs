const cents = value => Math.round((value + Number.EPSILON) * 100);
const known = { "1001": "ordinary", "1026": "scheduled-150", "1027": "scheduled-200", "1059": "wobod",
  "1064": "saturday", "1076": "sunday", "1100": "standalone-150", "1110": "standalone-250",
  "1483": "early", "1487": "night", "1470": "special", "1462": "ado", "5003": "sick" };

function category(label, code = "") {
  if (known[code]) return known[code];
  const text = label.toLowerCase();
  if (/ordinary hours|public holiday worked/.test(text)) return "ordinary";
  if (/wobod/.test(text)) return "wobod";
  if (/sched(?:uled)?\s*(?:ot|overtime)/.test(text)) return `scheduled-${text.match(/(150|200|250)%/)?.[1] || "unknown"}`;
  if (/overtime|^ot\b/.test(text)) return `standalone-${text.match(/(150|200|250)%/)?.[1] || "unknown"}`;
  if (/saturday/.test(text)) return "saturday";
  if (/sunday/.test(text)) return "sunday";
  if (/special.*load/.test(text)) return "special";
  if (/early morning|morning shift/.test(text)) return "early";
  if (/night shift/.test(text)) return "night";
  if (/afternoon shift/.test(text)) return "afternoon";
  if (/sick leave/.test(text)) return "sick";
  if (/annual leave loading/.test(text)) return "annual-loading";
  if (/annual leave/.test(text)) return "annual";
  if (/long service/.test(text)) return "lsl";
  if (/ado adjustment|accrued day off.*adjust/.test(text)) return "ado";
  if (/guarantee/.test(text)) return "guarantee";
  if (/jury/.test(text)) return "jury";
  return `unmapped:${code || label}`;
}

export function comparePayslip(imported, expected) {
  const groups = new Map();
  const warnings = [...imported.warnings];
  const dates = expected.days.map(day => day.date);
  let outside = false;
  function add(side, item, date) {
    const kind = category(item.label || item.description, item.code);
    const groupedDate = ["ordinary", "ado", "guarantee"].includes(kind) ? null : date;
    const key = `${kind}|${groupedDate || ""}${groupedDate && item.toDate && item.toDate !== date ? `..${item.toDate}` : ""}`;
    if (!groups.has(key)) groups.set(key, { kind, date: groupedDate, toDate: groupedDate ? item.toDate || null : null, codes: [], label: item.label || item.description, paid: null, calculated: null });
    const row = groups.get(key);
    if (item.code && !row.codes.includes(item.code)) row.codes.push(item.code);
    if (!row[side]) row[side] = { units: null, amount: 0, rates: [] };
    const entry = row[side];
    entry.amount += cents(item.amount || 0);
    const units = item.units ?? item.hours;
    if (units !== null && units !== undefined && Number.isFinite(units)) entry.units = (entry.units ?? 0) + units;
    if (Number.isFinite(item.rate) && !entry.rates.includes(item.rate)) entry.rates.push(item.rate);
  }
  for (const item of imported.earnings) {
    if ([item.date, item.toDate].some(date => date && (date < dates[0] || date > dates.at(-1)))) outside = true;
    add("paid", item, item.date);
  }
  for (const day of expected.days) for (const item of day.claims) if (item.amount) add("calculated", item, day.date);
  for (const item of expected.adjustments) if (item.amount) add("calculated", item, null);
  if (expected.normalWorking.amount) add("calculated", { label: "Ordinary hours", ...expected.normalWorking }, null);
  if (outside) warnings.push("Some payslip earnings are outside the calculated fortnight. They may be back-pay or a different pay period; check dates before interpreting differences.");
  const rows = [...groups.values()].map(row => {
    for (const side of ["paid", "calculated"]) if (row[side]) {
      row[side].amount /= 100;
      if (row[side].units !== null) row[side].units = Math.round(row[side].units * 100) / 100;
    }
    const difference = (cents(row.calculated?.amount || 0) - cents(row.paid?.amount || 0)) / 100;
    const unitsDiffer = row.paid?.units != null && row.calculated?.units != null && Math.abs(row.paid.units - row.calculated.units) > 0.010001;
    const ratesDiffer = row.paid && row.calculated && row.paid.rates.length && row.calculated.rates.length &&
      row.paid.rates.some(rate => !row.calculated.rates.some(value => Math.abs(value - rate) <= 0.005001));
    const status = !row.paid ? "Calculator only" : !row.calculated ? "Payslip only" : unitsDiffer || ratesDiffer ? "Check units / rate" : difference === 0 ? "Matches" : Math.abs(difference) <= 0.02 ? "Rounding difference" : "Amount differs";
    return { ...row, difference, status };
  }).sort((a, b) => Number(a.kind === "ordinary") - Number(b.kind === "ordinary") || (a.date || "9999").localeCompare(b.date || "9999") || a.label.localeCompare(b.label));
  return { rows, warnings, comparable: imported.balanced && !outside, paidGross: imported.totalGross ?? imported.extractedTotal,
    calculatedGross: expected.grossPay, difference: (cents(expected.grossPay) - cents(imported.totalGross ?? imported.extractedTotal)) / 100 };
}
