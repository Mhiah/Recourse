// A project with a real contract confirmed, for the tests that need plain figures.
import { world } from "./fakes.js";
import { contractDocument } from "../../src/confluence/adf.js";

const row = (...cells) => [...cells, ...Array(6 - cells.length).fill("")];
export const TERMS = [
  row("Section", "Item", "Value", "Target", "Credit", "Clause"), row("Version", "Original", "2026-01-01"),
  row("Setting", "Time zone", "UTC"), row("Setting", "Currency", "GBP"), row("Setting", "Business days", "Mon-Fri"),
  row("Setting", "Business hours", "09:00-17:00"), row("Setting", "Monthly fee", "10,000.00"), row("Setting", "Monthly cap", "50%"),
  row("Setting", "Pause for customer", "Yes"), row("Rule", "P1 response", "15 minutes 24x7", "90%", "5%", "4.1"),
  row("Rule", "P1 resolution", "4 hours 24x7", "90%", "10%", "5.1"), row("Rule", "RCA", "5 business days", "100%", "2%", "6.1"),
];

export async function confirmTerms(w, terms = TERMS) {
  const page = w.confluence.add("Real contract", contractDocument("Agreed terms", terms));
  const read = await w.call("readContract", { pageId: page.id });
  await w.call("confirmContract", { pageId: page.id, pageVersion: read.page.version, sha256: read.sha256 });
  return page;
}

/** An imported invoice for January makes credits due instead of unverified. */
export async function realWorld(terms) {
  const w = await world();
  await confirmTerms(w, terms);
  await w.call("importInvoice", { csv: invoice("FEE,2026-01,1,fee,,Fee,10000.00,GBP") });
  return w;
}

export const invoice = (...rows) => ["invoice_id,month,line_id,type,clause,description,amount,currency", ...rows].join("\n");

const step = (at, from, to) => ({ id: String(Date.parse(at)), created: Date.parse(at), items: [{ field: "status", fieldId: "status", from, to, fromString: "", toString: "" }] });
/** To Do, then a status while it is worked on, then Done. */
export const history = (respondedAt, resolvedAt, during = "2") => [step(respondedAt, "1", during), step(resolvedAt, during, "4")];
