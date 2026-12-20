/** Rows as CSV. Cells that a spreadsheet would run as a formula are quoted. */
const cell = (v) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (columns, rows) => `\uFEFF${[columns, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
