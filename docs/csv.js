// A small CSV reader and writer: quoted fields, embedded commas, quotes and line breaks, CRLF or LF.

/** Parses CSV text into rows of strings. Blank lines are skipped. */
export function parseCSV(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  const s = text.replace(/^\uFEFF/, ""); // Excel's byte-order mark
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

/** Reads CSV with a header row into objects keyed by lower-cased, trimmed header names. Returns { header, records }. */
export function readTable(text) {
  const rows = parseCSV(text);
  if (!rows.length) return { header: [], records: [] };
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const records = rows.slice(1).map((r, i) => {
    const o = { _line: i + 2 };
    header.forEach((h, j) => (o[h] = (r[j] ?? "").trim()));
    return o;
  });
  return { header, records };
}

const quote = (v) => (/[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
/** Writes rows (arrays) as CSV text. */
export const toCSV = (rows) => rows.map((r) => r.map(quote).join(",")).join("\n") + "\n";

/** Reads a yes/no style value. */
export function yes(v, fallback = false) {
  const s = String(v ?? "").trim().toLowerCase();
  if (!s) return fallback;
  return ["y", "yes", "true", "1", "x"].includes(s);
}
