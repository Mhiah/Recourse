// Reads and writes the contract table in Confluence's document format (atlas_doc_format).
import { CONTRACT_COLUMNS } from "../engine/index.js";

const HEADER = CONTRACT_COLUMNS.join("|").toLowerCase();
const isTable = (node) => node?.type === "table";

function textOf(node) {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return " ";
  if (node.type === "date") return new Date(Number(node.attrs?.timestamp)).toISOString().slice(0, 10);
  if (["status", "mention", "emoji"].includes(node.type)) return node.attrs?.text ?? "";
  if (node.type === "inlineCard") return node.attrs?.url ?? "";
  const inline = node.type === "paragraph" || node.type === "heading";
  return (node.content ?? []).map(textOf).join(inline ? "" : " ");
}

const isStruck = (node) => (node.marks ?? []).some((m) => m.type === "strike") || (node.content ?? []).some(isStruck);

function* tablesIn(node) {
  if (isTable(node)) yield node;
  else for (const child of node?.content ?? []) yield* tablesIn(child);
}

/** Rows of every table on the page that has the contract header. Merged cells and crossed-out text are reported, not guessed. */
export function contractRowsIn(doc) {
  const rows = [];
  const errors = [];
  for (const table of tablesIn(doc)) {
    const cells = (table.content ?? []).filter((r) => r.type === "tableRow").map((r) => r.content ?? []);
    const text = cells.map((row) => row.map((cell) => textOf(cell).replace(/\s+/g, " ").trim()));
    if ((text[0] ?? []).slice(0, CONTRACT_COLUMNS.length).join("|").toLowerCase() !== HEADER) continue;
    cells.forEach((row, i) => {
      if (row.some((c) => (c.attrs?.colspan ?? 1) > 1 || (c.attrs?.rowspan ?? 1) > 1)) {
        errors.push(`Row ${rows.length + i + 1}: merged cells cannot be read. Split them, then try again.`);
      }
      if (row.some(isStruck)) {
        errors.push(`Row ${rows.length + i + 1}: crossed-out text cannot be read as part of the contract. Delete it, then try again.`);
      }
    });
    rows.push(...text);
  }
  return { rows, errors };
}

/** The document without the ids Confluence makes up when it serves a page, so the same content always hashes the same. */
export function withoutLocalIds(node) {
  if (Array.isArray(node)) return node.map(withoutLocalIds);
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(Object.entries(node).filter(([k]) => k !== "localId").map(([k, v]) => [k, withoutLocalIds(v)]));
}

/** A page body: an opening paragraph, then the contract table. */
export function contractDocument(intro, rows) {
  const paragraph = (text) => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] });
  const row = (cells, type) => ({ type: "tableRow", content: cells.map((c) => ({ type, attrs: {}, content: [paragraph(c)] })) });
  return {
    type: "doc", version: 1,
    content: [
      paragraph(intro),
      { type: "table", attrs: { isNumberColumnEnabled: false, layout: "default" }, content: rows.map((r, i) => row(r, i ? "tableCell" : "tableHeader")) },
    ],
  };
}
