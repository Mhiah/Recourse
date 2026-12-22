// Forge storage reduced to the few operations the app needs.
import { AppError } from "./errors.js";

const MAX_BYTES = 200 * 1024;

function checkSize(value) {
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_BYTES) {
    throw new AppError("TOO_LARGE", "There is too much data to save in one piece. Use a smaller file or contract table.");
  }
}

/** @param kvs from @forge/kvs  @param beginsWith WhereConditions.beginsWith */
export function storageFrom(kvs, beginsWith) {
  return {
    get: async (key) => (await kvs.get(key)) ?? null,
    async set(key, value) {
      checkSize(value);
      await kvs.set(key, value);
    },
    delete: (key) => kvs.delete(key),
    /** Writes only if the key is free. True when this call wrote it, false when it was taken. */
    async create(key, value) {
      checkSize(value);
      try {
        await kvs.set(key, value, { keyPolicy: "FAIL_IF_EXISTS" });
        return true;
      } catch (error) {
        const found = await kvs.get(key);
        if (found === undefined || found === null) throw error;
        return false;
      }
    },
    async list(prefix) {
      const out = [];
      let cursor;
      do {
        let query = kvs.query().where("key", beginsWith(prefix)).limit(100);
        if (cursor) query = query.cursor(cursor);
        const page = await query.getMany();
        out.push(...page.results);
        cursor = page.nextCursor;
      } while (cursor);
      return out;
    },
    /** All of the changes or none of them. At most 25. */
    async together({ set = [], remove = [] }) {
      set.forEach(([, value]) => checkSize(value));
      let work = kvs.transact();
      for (const [key, value] of set) work = work.set(key, value);
      for (const key of remove) work = work.delete(key);
      if (set.length + remove.length) await work.execute();
    },
  };
}
