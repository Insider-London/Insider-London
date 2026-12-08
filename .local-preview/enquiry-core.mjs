const TEST_SITE_KEY = "1x00000000000000000000AA";
const TEST_SECRET_KEY = "1x0000000000000000000000000000000AA";
const REVIEW_HOST = "enquiry-form--insider-london-review.netlify.app";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MAX_BODY_BYTES = 4096;
const TOO_LARGE = Symbol("request body too large");

export function json(status, data, headers = {}) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers }
  });
}

function settings(hostname, env, allowLoopback) {
  if (env.ENQUIRY_TEST_MODE === "1" &&
      (hostname === REVIEW_HOST || (allowLoopback && LOOPBACK.has(hostname)))) {
    return { mode: "test", sitekey: TEST_SITE_KEY, secret: TEST_SECRET_KEY };
  }
  const { ENQUIRY_HOSTNAME: host, TURNSTILE_SITE_KEY: sitekey, TURNSTILE_SECRET_KEY: secret } = env;
  const dummyKey = /^[123]x0{15,}[A-Z]{2}$/i;
  if (host !== hostname || !sitekey || !secret || dummyKey.test(sitekey) || dummyKey.test(secret)) {
    return null;
  }
  return { mode: "live", sitekey, secret };
}

async function readFields(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  let bytes = 0;
  let text = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) return TOO_LARGE;
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

// This preview verifies an interaction only. It does not receive or deliver an enquiry.
export async function verifyEnquiry(request, env, { allowLoopback = false, fetchImpl = fetch } = {}) {
  const url = new URL(request.url);
  const fail = (status, error, headers) => json(status, { ok: false, error }, headers);
  if (url.pathname !== "/api/enquiry-check" || url.search) return fail(404, "not_found");
  if (request.method !== "GET" && request.method !== "POST") {
    return fail(405, "method", { Allow: "GET, POST" });
  }
  const config = settings(url.hostname, env, allowLoopback);
  if (!config) return fail(503, "unavailable");
  if (request.method === "GET") return json(200, { ok: true, mode: config.mode, sitekey: config.sitekey });
  if (request.headers.get("Origin") !== url.origin) return fail(403, "invalid");
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return fail(415, "invalid");
  }
  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) return fail(413, "invalid");
  const fields = await readFields(request);
  if (fields === TOO_LARGE) return fail(413, "invalid");
  if (!fields || typeof fields !== "object" || Array.isArray(fields) ||
      Object.keys(fields).length !== 2 || fields.website !== "" ||
      typeof fields.token !== "string" || !fields.token.trim() || fields.token.length > 2048) {
    return fail(400, "invalid");
  }
  try {
    const verification = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret: config.secret, response: fields.token }),
      redirect: "error",
      signal: AbortSignal.timeout(7000)
    });
    if (!verification.ok) return fail(503, "unavailable");
    const verdict = await verification.json();
    if (verdict.success !== true) return fail(403, "invalid");
    if (config.mode === "test") {
      // Cloudflare's documented test keys yield example.com and omit the action.
      if (verdict.hostname !== "example.com") return fail(403, "invalid");
    } else if (verdict.hostname !== url.hostname || verdict.action !== "enquiry") {
      return fail(403, "invalid");
    }
    return json(200, { ok: true, mode: config.mode });
  } catch {
    return fail(503, "unavailable");
  }
}
