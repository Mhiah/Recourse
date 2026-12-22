import { AppError } from "./errors.js";

/** Builds a path; every value is encoded, so it cannot add a segment or a parameter. */
export function path(parts, ...values) {
  return parts.reduce((out, part, i) => {
    if (i === 0) return part;
    const value = String(values[i - 1]);
    if (/^\.+$/.test(value)) throw new AppError("BAD_INPUT", "That is not a valid id.");
    return out + encodeURIComponent(value) + part;
  }, "");
}

const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

// Forge itself can refuse a call, for example for a product that is not connected. It throws
// then, so this turns the error into the answer it stands for. Any other error goes on,
// including the one that makes Forge ask for consent.
function refusedByForge(error, product) {
  if (error?.name !== "PROXY_ERR") throw error;
  console.error(`Forge refused a call to ${product}: ${error.status} ${error.errorCode}`);
  return { status: Number(error.status) || 502, json: async () => null };
}

/**
 * Wraps a fetcher `(path, { method, headers, body }) => response` for one product.
 * The result is `send(method, path, { body, again })` giving { status, data }.
 * `again` allows one repeat after a rate limit or a server fault, so it is for reads only.
 */
export function client(request, product) {
  return async function send(method, target, { body, again = method === "GET" } = {}) {
    for (let attempt = 1; ; attempt++) {
      const response = await request(target, {
        method,
        headers: { Accept: "application/json", ...(body && { "Content-Type": "application/json" }) },
        ...(body && { body: JSON.stringify(body) }),
      }).catch((error) => refusedByForge(error, product));
      const { status } = response;
      if (again && attempt === 1 && (status === 429 || status >= 500)) {
        const wait = Number(response.headers?.get?.("Retry-After") ?? 1);
        if (wait <= 5) { await pause(wait * 1000); continue; }
      }
      if (status === 429) throw new AppError("BUSY", `${product} is receiving too many requests. Wait a minute, then try again.`);
      if (status >= 500) throw new AppError("UPSTREAM", `${product} did not answer. Try again.`);
      let data = null;
      try { data = await response.json(); } catch { /* an empty body is fine */ }
      return { status, data, ok: status >= 200 && status < 300 };
    }
  };
}

/** Throws a plain error for an answer that is not a success. */
export function expectOk(result, what) {
  if (result.ok) return result.data;
  if ([401, 403, 404].includes(result.status)) {
    throw new AppError("UPSTREAM_DENIED", `${what} could not be read. It may not exist, or you may not have access to it.`);
  }
  throw new AppError("UPSTREAM", `${what} could not be read (status ${result.status}). Try again.`);
}

const SPARE = 4000; // kept back for what comes after the reading, such as saving

/**
 * A time budget shared by many calls. `run(work)` rejects once it is used up. It never runs
 * past the moment Forge would stop the function, so the person gets a proper message.
 */
export function budget(app, message, most = 20000) {
  const until = Date.now() + Math.min(most, app.timeLeft() - SPARE);
  return {
    async run(work) {
      const left = until - Date.now();
      const late = () => new AppError("TOO_SLOW", message);
      if (left <= 0) throw late();
      let timer;
      try {
        return await Promise.race([work(), new Promise((_, stop) => { timer = setTimeout(() => stop(late()), left); })]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
