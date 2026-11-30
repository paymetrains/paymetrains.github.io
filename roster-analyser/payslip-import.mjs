import { readPdf } from "./pdf-reader.mjs";

const numeric = String.raw`\(?-?\$?\d[\d,]*(?:\.\d+)?-?\)?`;
const earningsRow = new RegExp(`^(\\d{4})\\s+(.+?)\\s+(${numeric})\\s+(${numeric})\\s+(${numeric})$`);
const datePattern = /\b(\d{2})\.(\d{2})\.(\d{4})\b/g;
const cents = value => Math.round((value + Number.EPSILON) * 100);

function number(text) {
  const negative = /^\(|^-|-$/.test(text);
  const value = Number(text.replace(/[$,()\-]/g, ""));
  if (!Number.isFinite(value)) throw new Error("Invalid earnings number.");
  return negative ? -value : value;
}

function date(text) {
  const [day, month, year] = text.split(".").map(Number);
  const parsed = new Date(year, month - 1, day, 12);
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day)
    throw new Error("Invalid earnings date.");
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function pageRows(items) {
  const rows = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    let row = rows.find(row => Math.abs(row.y - item.y) <= 1.5);
    if (!row) { row = { y: item.y, items: [] }; rows.push(row); }
    row.items.push(item);
  }
  return rows.map(row => row.items.sort((a, b) => a.x - b.x).map(item => item.str).join(" ").replace(/\s+/g, " ").trim());
}

// Only the bounded earnings table leaves this function. No filename, full PDF
// text, identity, tax, bank, deductions or superannuation fields are retained.
export function parsePayslip(pdf) {
  const earnings = [];
  let totalGross = null;
  let found = false;
  for (const page of pdf.pages) {
    let inEarnings = false;
    for (const text of pageRows(page.items)) {
      if (/^Earnings Detail\b/i.test(text)) { inEarnings = true; found = true; continue; }
      if (!inEarnings) continue;
      if (/^Total Gross Earnings\s*:/i.test(text)) {
        const amount = text.match(new RegExp(`(${numeric})\\s*$`));
        if (!amount) throw new Error("Could not read the gross earnings total.");
        const value = number(amount[1]);
        if (totalGross !== null && cents(totalGross) !== cents(value)) throw new Error("Conflicting gross earnings totals.");
        totalGross = value;
        inEarnings = false;
        continue;
      }
      if (/^(?:Pre Tax Deductions|Post Tax Deductions|Taxes|Net Pay|Earnings Summary|Pay Advice)\b/i.test(text)) { inEarnings = false; continue; }
      if (!/^\d{4}\b/.test(text)) continue;
      const match = text.match(earningsRow);
      if (!match) throw new Error("An earnings row could not be read completely.");
      const dates = [...match[2].matchAll(datePattern)].map(value => date(value[0]));
      const description = match[2].replace(datePattern, "").replace(/\s+/g, " ").trim();
      earnings.push({ code: match[1], description, date: dates[0] || null, toDate: dates[1] || null,
        units: number(match[3]), rate: number(match[4]), amount: number(match[5]) });
    }
  }
  if (!found || !earnings.length) throw new Error("No readable earnings table found. Use a text-based payroll PDF.");
  const extractedTotal = earnings.reduce((sum, item) => sum + cents(item.amount), 0) / 100;
  const balanced = totalGross !== null && Math.abs(cents(extractedTotal) - cents(totalGross)) <= 2;
  return { schemaVersion: 1, earnings, totalGross, extractedTotal, balanced,
    warnings: balanced ? [] : [totalGross === null ? "Gross earnings total not found; extraction completeness is unverified." : "Extracted earnings do not reconcile to the payslip gross. Check the extracted rows before using the comparison."] };
}

export async function readPayslip(file) {
  const pdf = await readPdf(file);
  try { return parsePayslip(pdf); }
  finally { pdf.pages.length = 0; pdf.fileName = ""; }
}
