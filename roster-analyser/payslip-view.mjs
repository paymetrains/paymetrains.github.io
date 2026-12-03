const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const money = value => Number(value).toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const hours = value => Number(value).toLocaleString("en-AU", { maximumFractionDigits: 2 });

// Shared by the normal calculator and the selected defunct-scenario result.
export function payslipMarkup(payslip, label = "Fortnight payslip summary") {
  const entry = (item, date = "", className = "") => `<tr${className ? ` class="${className}"` : ""}>
    <th scope="row">${escape(item.label)}</th><td>${escape(date || "—")}</td>
    <td>${item.hours == null ? "—" : hours(item.hours)}</td>
    <td>${item.rate == null ? "—" : money(item.rate)}</td>
    <td>${item.amount == null ? "—" : money(item.amount)}</td></tr>`;
  return `<div class="payslip-scroll" tabindex="0" role="region" aria-label="${escape(label)}, scroll horizontally to see all columns">
    <table class="payslip-table" aria-label="${escape(label)}">
      <thead><tr><th scope="col">Claim</th><th scope="col">Date</th><th scope="col">Units</th><th scope="col">Rate</th><th scope="col">Amount</th></tr></thead>
      <tbody>${payslip.days.map(day => day.claims.map(item => entry(item, day.date.split("-").reverse().join("/"))).join("")).join("")}
        ${payslip.adjustments.map(item => entry(item)).join("")}
        ${entry({ label: "Ordinary hours", ...payslip.normalWorking }, "", "payslip-ordinary")}</tbody>
      <tfoot>${entry({ label: "Gross pay before tax", hours: null, rate: null, amount: payslip.grossPay })}</tfoot>
    </table></div>`;
}
