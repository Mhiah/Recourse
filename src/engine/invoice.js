import { EngineError } from "./errors.js";
import { parseMoney } from "./money.js";

const HEADER = ["invoice_id", "month", "line_id", "type", "clause", "description", "amount", "currency"];

const fail = (row, message) => { throw new EngineError("BAD_INVOICE_CSV", `Row ${row}: ${message}`); };

// Splits CSV text into records. Quoted fields may hold commas, line breaks and
// doubled quotes. Rows are numbered from 1, the header, blank lines included.
function readCsv(text) {
  const records = [];
  let fields = [];
  let row = 1;
  let i = 0;
  const endRow = () => {
    if (fields.length > 1 || fields[0].trim() !== "") records.push({ row, fields });
    fields = [];
    row++;
  };
  while (i < text.length || fields.length) {
    let value = "";
    if (text[i] === '"') {
      for (i++; ; i++) {
        if (i >= text.length) fail(row, "a quoted field is never closed");
        if (text[i] !== '"') value += text[i];
        else if (text[i + 1] === '"') { value += '"'; i++; } else break;
      }
      i++;
      if (i < text.length && !",\r\n".includes(text[i])) fail(row, "there is text after a closing quote");
    } else {
      const start = i;
      while (i < text.length && !",\r\n".includes(text[i])) i++;
      value = text.slice(start, i);
      if (value.includes('"')) fail(row, "a quote appears inside a field that is not quoted");
    }
    fields.push(value);
    if (text[i] === ",") { i++; continue; }
    if (text[i] === "\r" && text[i + 1] === "\n") i++;
    i++;
    endRow();
  }
  return records;
}

/**
 * Reads an invoice export into the engine's invoice shape.
 * A file may hold several invoices (credits often arrive a month late); their
 * ids are then joined, and line ids must be unique across the whole file.
 */
export function parseInvoiceCsv(text) {
  const [header, ...records] = readCsv(String(text ?? "").replace(/^\uFEFF/, ""));
  if (!header || header.fields.map((h) => h.trim().toLowerCase()).join() !== HEADER.join()) {
    fail(header?.row ?? 1, `the header must be ${HEADER.join(",")}`);
  }
  if (!records.length) throw new EngineError("BAD_INVOICE_CSV", "The invoice file has no lines");
  const invoiceIds = new Set();
  const lineIds = new Set();
  let currency = null;
  const lines = records.map(({ row, fields }) => {
    if (fields.length !== HEADER.length) fail(row, `expected ${HEADER.length} fields but found ${fields.length}`);
    const [invoiceId, month, id, typeText, clause, description, amount, money] = fields.map((f) => f.trim());
    const type = typeText.toLowerCase();
    if (!invoiceId) fail(row, "invoice_id is empty");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail(row, `month "${month}" is not in the form YYYY-MM`);
    if (!id) fail(row, "line_id is empty");
    if (lineIds.has(id)) fail(row, `line_id "${id}" was already used`);
    if (!["fee", "credit", "other"].includes(type)) fail(row, `type "${typeText}" must be fee, credit or other`);
    if (!/^[A-Z]{3}$/.test(money)) fail(row, `currency "${money}" must be a three-letter code`);
    if (currency !== null && money !== currency) fail(row, `currency ${money} differs from ${currency} above`);
    let amountCents;
    try {
      amountCents = parseMoney(amount);
    } catch (error) {
      fail(row, error.message);
    }
    currency = money;
    invoiceIds.add(invoiceId);
    lineIds.add(id);
    return { id, month, type, clause: clause || null, description, amountCents };
  });
  return { id: [...invoiceIds].join(", "), currency, lines };
}
