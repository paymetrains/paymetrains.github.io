import assert from "node:assert/strict";
import { parsePayslip } from "../payslip-import.mjs";
import { comparePayslip } from "../payslip-compare.mjs";

const item = (str, y, x = 34) => ({ str, y, x, width: 40, height: 8 });
function page(lines) { return { items: lines.map((text, i) => item(text, 700 - i * 12)) }; }
const prefix = ["Personnel Number: PRIVATE_ID", "Bank: PRIVATE_BANK", "Gross Earnings 99,999.99 100,000.00", "Earnings Detail From To Units Rate Amount", "Taxable Gross:"];
const suffix = ["Pre Tax Deductions:", "3014 Private deduction 1.00 999.00 999.00-", "Net Pay Transfers: PRIVATE_BANK", "Taxes: PRIVATE_TAX"];
const rows = [
  "1026 Sched OT 150% 02.11.2026 0.50 75.00000 37.50",
  "1059 WOBOD - Loading @ 50% 06.11.2026 8.50 25.00000 212.50",
  "1100 Overtime @ 150% 06.11.2026 8.50 75.00000 637.50",
  "1470 Special Loading Drvs/Grds 09.11.2026 1.00 5.92000 5.92",
  "1462 Accrued Day Off - Adjustm 13.11.2026 4.00 50.00000 200.00",
  "1001 Ordinary Hours 64.00 50.00000 3,200.00",
];
const imported = parsePayslip({ fileName: "PRIVATE_FILENAME.pdf", pages: [page([...prefix, ...rows, "Total Gross Earnings: 4,293.42", ...suffix])] });
assert.equal(imported.earnings.length, 6);
assert.equal(imported.balanced, true);
assert.equal(imported.totalGross, 4293.42);
assert.equal(imported.earnings[1].units, 8.5); // Decimal hours, not HHMM.
assert.equal(imported.earnings[1].date, "2026-11-06");
assert.equal(imported.earnings.at(-1).date, null);
assert.equal(JSON.stringify(imported).includes("PRIVATE_"), false);
assert.equal(JSON.stringify(imported).includes("deduction"), false);
assert.deepEqual(Object.keys(imported).sort(), ["balanced", "earnings", "extractedTotal", "schemaVersion", "totalGross", "warnings"]);
console.log("PASS only the bounded earnings table and gross total are retained; identity, bank, tax, deductions, filename and YTD are discarded");

const expected = { days: Array.from({ length: 14 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, "0")}`, claims: [] })),
  normalWorking: { hours: 64, rate: 50, amount: 3200 }, adjustments: [{ label: "ADO Adjustment", hours: 4, rate: 50, amount: 200 }], grossPay: 4293.42 };
expected.days[1].claims = [{ label: "Scheduled OT @ 150%", hours: 0.5, rate: 75, amount: 37.5 }];
expected.days[5].claims = [{ label: "WOBOD @ 50%", hours: 8.5, rate: 25, amount: 212.5 }, { label: "Standalone overtime @ 150%", hours: 8.5, rate: 75, amount: 637.5 }];
expected.days[8].claims = [{ label: "Special sign-on/off loading", hours: null, rate: null, amount: 5.92 }, { label: "Lift-up included in shift pay", hours: 2, rate: null, amount: 0 }];
const same = comparePayslip(imported, expected);
assert.equal(same.comparable, true);
assert.equal(same.difference, 0);
assert.equal(same.rows.length, 6);
assert.ok(same.rows.every(row => row.status === "Matches"));
assert.equal(same.rows.at(-1).kind, "ordinary");
const changed = structuredClone(imported);
changed.earnings[0].amount = 30;
changed.earnings[0].units = 0.4;
const difference = comparePayslip(changed, expected).rows.find(row => row.kind === "scheduled-150");
assert.equal(difference.difference, 7.5);
assert.equal(difference.status, "Check units / rate");
const unmatched = structuredClone(imported);
unmatched.earnings.push({ code: "1999", description: "Unmapped allowance", date: "2026-11-03", toDate: null, units: 1, rate: 20, amount: 20 });
assert.equal(comparePayslip(unmatched, expected).rows.find(row => row.kind === "unmapped:1999").status, "Payslip only");
const outside = structuredClone(imported); outside.earnings[0].date = "2026-10-30";
assert.equal(comparePayslip(outside, expected).comparable, false);
console.log("PASS matching uses claim type and date, collates ordinary hours/ADO, and exposes units, rates, unmatched items and out-of-period entries");

const multiple = parsePayslip({ pages: [page([...prefix, rows[0]]), page(["Earnings Detail From To Units Rate Amount", ...rows.slice(1), "Total Gross Earnings: 4,293.42", ...suffix])] });
assert.deepEqual(multiple, imported);
const partial = parsePayslip({ pages: [page([...prefix, rows[0], "Total Gross Earnings: 4,293.42", ...suffix])] });
assert.equal(partial.balanced, false);
assert.equal(comparePayslip(partial, expected).comparable, false);
assert.throws(() => parsePayslip({ pages: [page(["PRIVATE_ID", "Bank details", "Gross Earnings 100.00"])] }), /No readable earnings/);
assert.throws(() => parsePayslip({ pages: [page([...prefix, "1026 Broken earnings 02.11.2026 1.00", ...suffix])] }), /could not be read completely/);
const negative = parsePayslip({ pages: [page([...prefix, "1026 Sched OT 150% 02.11.2026 0.50- 75.00000 37.50-", "Total Gross Earnings: 37.50-", ...suffix])] });
assert.equal(negative.earnings[0].amount, -37.5);
assert.equal(negative.balanced, true);
console.log("PASS repeated page headers, incomplete extraction, malformed tables and negative payroll corrections are handled explicitly");
