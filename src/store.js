// Every storage key and what sits behind it. Storage has no permissions of its own, so
// callers check the user's project permission first; see access.js.
import { randomUUID } from "node:crypto";
import { AppError } from "./errors.js";
import { canonicalJson, verifySnapshot } from "./engine/index.js";

const CLAIM_ID = /^([cs]-\d{4}-(?:0[1-9]|1[0-2]))-[0-9a-f]{16}$/;
const LOCK_MS = 30000; // longer than the 25 seconds Forge gives a function called from a page
const PART_CHARS = 60000; // at most 180 KB once encoded

/** The month slot of a claim id, such as "c-2026-01", or null if it is not a claim id. */
export const slotOf = (claimId) => CLAIM_ID.exec(String(claimId))?.[1] ?? null;

export function createStore(storage) {
  const keys = {
    config: (p) => `config:${p}`,
    lock: (p) => `lock:${p}`,
    taken: (p, token) => `lock:${p}:taken:${token}`,
    invoice: (p, month) => `invoice:${p}:${month}`,
    claim: (p, id) => `claim:${p}:${id}`,
    current: (p, slot) => `current:${p}:${slot}`,
    move: (p, slot, step) => `move:${p}:${slot}:${step}`,
    snapshot: (id, part) => `snapshot:${id}:${part}`,
  };

  return {
    config: async (p) => (await storage.get(keys.config(p))) ?? {},
    saveConfig: (p, config) => storage.set(keys.config(p), config),

    /** A token when the lock is ours, null when someone else has it. */
    async lock(p, now) {
      const token = randomUUID();
      if (await storage.create(keys.lock(p), { at: now, token })) return token;
      const held = await storage.get(keys.lock(p));
      if (!held || now - held.at < LOCK_MS) return null;
      // Left behind by a run that was cut off. Only one caller can take over a given lock.
      if (!(await storage.create(keys.taken(p, held.token), { at: now }))) return null;
      await storage.set(keys.lock(p), { at: now, token });
      return token;
    },
    async unlock(p, token) {
      if ((await storage.get(keys.lock(p)))?.token === token) await storage.delete(keys.lock(p));
    },

    async invoices(p) {
      const prefix = keys.invoice(p, "");
      return (await storage.list(prefix)).map(({ key, value }) => ({ month: key.slice(prefix.length), sources: value.sources }));
    },
    invoice: async (p, month) => (await storage.get(keys.invoice(p, month)))?.sources ?? [],
    /** @param {Map<string, object[]>} byMonth the new sources of each changed month */
    saveInvoices: (p, byMonth) => storage.together({
      set: [...byMonth].filter(([, s]) => s.length).map(([m, sources]) => [keys.invoice(p, m), { sources }]),
      remove: [...byMonth].filter(([, s]) => !s.length).map(([m]) => keys.invoice(p, m)),
    }),

    // A claim record is the draft as first written. It never changes: its state comes from the moves.
    claim: async (p, id) => (slotOf(id) ? storage.get(keys.claim(p, id)) : null),
    async addDraft(p, claim) {
      await storage.create(keys.claim(p, claim.id), claim);
      await storage.set(keys.current(p, slotOf(claim.id)), claim.id);
    },
    /** Every draft ever made for a month. */
    drafts: async (p, slot) => (await storage.list(`${keys.claim(p, slot)}-`)).map(({ value }) => value),
    async currentDrafts(p) {
      const prefix = keys.current(p, "");
      return (await storage.list(prefix)).map(({ key, value }) => ({ slot: key.slice(prefix.length), id: value }));
    },

    moves: (p, slot) => Promise.all(["Approved", "Sent", "Closed"].map((step) => storage.get(keys.move(p, slot, step)))),
    /** False if someone already made this step for the month. */
    addMove: (p, slot, step, move) => storage.create(keys.move(p, slot, step), move),

    /** Writes frozen evidence once. Writing the same evidence again is harmless. */
    async saveSnapshot(claimId, { json, sha256 }) {
      const parts = [];
      for (let at = 0; at < json.length;) {
        let end = Math.min(at + PART_CHARS, json.length);
        if (/[\uD800-\uDBFF]/.test(json[end - 1]) && end < json.length) end--; // keep pairs whole
        parts.push(json.slice(at, end));
        at = end;
      }
      const write = async (part, value) => {
        const key = keys.snapshot(claimId, part);
        if (await storage.create(key, value)) return;
        if (canonicalJson(await storage.get(key)) !== canonicalJson(value)) {
          throw new AppError("SNAPSHOT_CONFLICT", "Different evidence is already stored for this claim. Prepare a new draft.");
        }
      };
      for (const [i, text] of parts.entries()) await write(i + 1, { text });
      await write(0, { parts: parts.length, sha256 });
    },
    /** The frozen evidence, or null if there is none. Refuses evidence that no longer matches its hash. */
    async snapshot(claimId) {
      const head = await storage.get(keys.snapshot(claimId, 0));
      if (!head) return null;
      const parts = await Promise.all(Array.from({ length: head.parts }, (_, i) => storage.get(keys.snapshot(claimId, i + 1))));
      const snapshot = { json: parts.map((x) => x?.text ?? "").join(""), sha256: head.sha256 };
      if (!verifySnapshot(snapshot)) throw new AppError("SNAPSHOT_DAMAGED", "The stored evidence no longer matches its fingerprint.");
      return snapshot;
    },
  };
}
