// Reads and creates Confluence pages as the signed-in user.
import { AppError } from "../errors.js";
import { expectOk, path } from "../http.js";
import { freeze, parseContractTable } from "../engine/index.js";
import { contractRowsIn, withoutLocalIds } from "./adf.js";

const NOT_FOUND = "This Confluence page could not be opened. Check that Confluence is connected to Recourse and that you can see the page.";
const denied = (status) => [401, 403, 404].includes(status);
const pageId = (id) => (/^\d+$/.test(String(id)) ? String(id) : (() => { throw new AppError("BAD_INPUT", "That is not a Confluence page."); })());

/** Pages whose title has the words of the search, or the latest pages when it is empty. */
export async function findPages(app, query) {
  // Only letters and digits reach the query, so a search cannot change what is asked.
  const words = String(query ?? "").slice(0, 200).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const cql = words ? `type = page and title ~ "${words}*" order by lastmodified desc` : "type = page order by lastmodified desc";
  const answer = await app.confluence("GET", path`/wiki/rest/api/content/search?cql=${cql}&limit=20&expand=${"space,version"}`);
  if (denied(answer.status)) throw new AppError("NO_CONFLUENCE", "Confluence could not be searched. Ask a site administrator to connect Confluence to Recourse.");
  return (expectOk(answer, "The Confluence pages").results ?? []).map((p) => ({
    id: String(p.id), title: p.title, space: p.space?.name ?? "", version: p.version?.number ?? null, updatedAt: p.version?.when ?? null,
  }));
}

function readBody(page) {
  let doc = null;
  try { doc = JSON.parse(page.body?.atlas_doc_format?.value); } catch { /* reported below */ }
  if (!doc) throw new AppError("BAD_PAGE", "The content of this Confluence page could not be read.");
  return doc;
}

/** The contract on a page exactly as the server reads it, with its version and hash. */
export async function readContractPage(app, id) {
  const answer = await app.confluence("GET", path`/wiki/api/v2/pages/${pageId(id)}?body-format=${"atlas_doc_format"}`);
  if (denied(answer.status)) throw new AppError("NO_PAGE", NOT_FOUND);
  const data = expectOk(answer, "The Confluence page");
  return parsePage(data);
}

export function parsePage(data) {
  const page = { id: String(data.id), title: data.title, version: data.version.number };
  const doc = readBody(data);
  const { sha256 } = freeze(withoutLocalIds(doc));
  const { rows, errors } = contractRowsIn(doc);
  let versions = [];
  if (!rows.length) errors.push("No contract table was found on this page.");
  else if (!errors.length) {
    try {
      versions = parseContractTable(rows, { pageId: page.id, pageVersion: page.version, sha256 });
    } catch (error) {
      if (error.name !== "EngineError") throw error;
      errors.push(error.message);
    }
  }
  return { page, sha256, versions, errors, rows };
}

/** The page's current version number, or null when the user cannot open it. */
export async function pageVersion(app, id) {
  const { ok, data } = await app.confluence("GET", path`/wiki/api/v2/pages/${pageId(id)}`);
  return ok ? data?.version?.number ?? null : null;
}

/** Pages with exactly this title that the user can see, read as contracts. */
export async function pagesTitled(app, title) {
  const answer = await app.confluence("GET", path`/wiki/api/v2/pages?title=${title}&status=current&body-format=${"atlas_doc_format"}&limit=25`);
  if (denied(answer.status)) throw new AppError("NO_CONFLUENCE", "Confluence could not be opened. Ask a site administrator to connect Confluence to Recourse.");
  return (expectOk(answer, "The Confluence pages").results ?? []).filter((p) => p.title === title).map(parsePage);
}

/** Creates a page in the first space that accepts it: the user's own space, then shared ones. */
export async function createPage(app, who, title, doc) {
  const answer = await app.confluence("GET", "/wiki/api/v2/spaces?status=current&limit=250");
  if (denied(answer.status)) throw new AppError("NO_CONFLUENCE", "Confluence could not be opened. Ask a site administrator to connect Confluence to Recourse.");
  const spaces = expectOk(answer, "The Confluence spaces").results ?? [];
  const own = spaces.filter((s) => s.type === "personal" && [s.spaceOwnerId, s.authorId].includes(who.accountId));
  const shared = spaces.filter((s) => s.type !== "personal");
  for (const space of [...own, ...shared].slice(0, 10)) {
    const made = await app.confluence("POST", "/wiki/api/v2/pages", {
      body: { spaceId: String(space.id), status: "current", title, body: { representation: "atlas_doc_format", value: JSON.stringify(doc) } },
    });
    if (made.ok) return String(made.data.id);
    if (!denied(made.status)) throw new AppError("UPSTREAM", `Confluence did not accept the sample contract page (status ${made.status}). Try again.`);
  }
  throw new AppError("NO_SPACE", "Recourse needs a Confluence space for the contract page. Create a space in Confluence, or ask for access to one, then try again.");
}
