import { readPayslip } from "./payslip-import.mjs";
import { comparePayslip } from "./payslip-compare.mjs";

const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const money = value => Number(value).toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const rate = value => Number(value).toLocaleString("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 5 });
const units = value => value == null ? "—" : Number(value).toLocaleString("en-AU", { maximumFractionDigits: 2 });

export function mountPayslipComparison(root, getCalculations) {
  let imported = null;
  let generation = 0;
  root.innerHTML = `<details class="shift-options"><summary>Compare your payslip</summary>
    <p class="hint">Read locally on your device. Only earnings rows and their gross total stay in memory until cleared or refreshed. The PDF, name, bank details, tax and deductions are not saved or uploaded.</p>
    <label data-choice-label hidden>Calculated line<select data-choice></select></label>
    <p class="hint">Use your own line and the matching fortnight. Personal identity is not read or checked.</p>
    <label>Payroll payslip PDF<input data-file type="file" accept=".pdf,application/pdf"></label>
    <button data-clear type="button" class="secondary" hidden>Clear imported earnings</button>
    <p data-status class="hint" role="status" aria-live="polite"></p><div data-results></div></details>`;
  const find = selector => root.querySelector(selector);
  const fileInput = find("[data-file]");
  const choice = find("[data-choice]");
  function render() {
    const options = getCalculations();
    const expected = options.find(option => option.id === choice.value)?.payslip;
    fileInput.disabled = !expected;
    find("[data-clear]").hidden = !imported;
    if (!imported || !expected) { find("[data-results]").innerHTML = ""; return; }
    const result = comparePayslip(imported, expected);
    const side = (row, key) => row[key] ? `${units(row[key].units)} units · ${row[key].rates.length ? row[key].rates.map(rate).join(" / ") + " rate · " : ""}${money(row[key].amount)}` : "—";
    find("[data-results]").innerHTML = `${result.warnings.map(warning => `<p class="scenario-note">${escape(warning)}</p>`).join("")}
      <p><strong>${result.comparable ? "Gross earnings comparison" : "Unverified comparison"}</strong><br>Payslip ${money(result.paidGross)} · Calculator ${money(result.calculatedGross)}<br>Calculator minus payslip: <strong>${money(result.difference)}</strong></p>
      <p class="hint">Positive differences mean the calculator is higher. Compare before-tax earnings only. Units are decimal hours except count-based items. Amounts within 2 cents are labelled rounding differences. Unmatched items need checking; they are not automatically missing pay.</p>
      <div class="payslip-scroll" tabindex="0" role="region" aria-label="Payslip comparison, scroll for all columns"><table class="payslip-table">
        <thead><tr><th scope="col">Claim / date</th><th scope="col">Payslip</th><th scope="col">Calculator</th><th scope="col">Difference</th><th scope="col">Result</th></tr></thead>
        <tbody>${result.rows.map(row => `<tr><th scope="row">${escape(row.codes.length ? row.codes.join(", ") + " · " : "")}${escape(row.label)}${row.date ? `<br>${escape(row.date)}${row.toDate && row.toDate !== row.date ? `–${escape(row.toDate)}` : ""}` : ""}</th><td>${side(row, "paid")}</td><td>${side(row, "calculated")}</td><td>${money(row.difference)}</td><td>${escape(row.status)}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function refresh() {
    const previous = choice.value;
    const options = getCalculations();
    find("[data-choice-label]").hidden = options.length <= 1;
    choice.innerHTML = (options.length > 1 ? '<option value="">Choose a calculated line</option>' : "") + options.map(option => `<option value="${escape(option.id)}">${escape(option.label)}</option>`).join("");
    if (options.some(option => option.id === previous)) choice.value = previous;
    render();
  }
  choice.addEventListener("change", render);
  find("[data-clear]").addEventListener("click", () => {
    generation++; imported = null; fileInput.value = "";
    find("[data-status]").textContent = "Imported earnings cleared."; render();
  });
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    fileInput.value = ""; // Do not retain the PDF in the form after selecting it.
    if (!file) return;
    const currentGeneration = ++generation;
    imported = null;
    render();
    fileInput.disabled = true;
    find("[data-status]").textContent = "Reading earnings table locally…";
    try {
      const extracted = await readPayslip(file);
      if (currentGeneration !== generation) return;
      imported = extracted;
      find("[data-status]").textContent = `${extracted.earnings.length} earnings rows extracted. The PDF is not retained.`;
    } catch {
      if (currentGeneration !== generation) return;
      find("[data-status]").textContent = "Could not read the complete earnings table. Use an original text-based payroll PDF. No payslip data were retained.";
    } finally { if (currentGeneration === generation) render(); }
  });
  refresh();
  return { refresh, select(id) {
    refresh();
    if (!getCalculations().some(option => option.id === String(id))) return;
    choice.value = String(id);
    render();
    root.querySelector("details").open = true;
    root.scrollIntoView({ block: "start" });
    fileInput.focus({ preventScroll: true });
  } };
}
