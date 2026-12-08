import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyEnquiry } from "./enquiry-core.mjs";
import netlify from "./netlify-functions/enquiry-check.mjs";

const review = "https://enquiry-form--insider-london-review.netlify.app";
const live = "https://www.example.org";
const local = "http://127.0.0.1:4012";
const env = { ENQUIRY_TEST_MODE: "1" };
const configured = { ENQUIRY_HOSTNAME: "www.example.org", TURNSTILE_SITE_KEY: "example-site",
  TURNSTILE_SECRET_KEY: "example-server-key" };
const fields = { token: "example-response", website: "" };
function request(origin, body, headers = {}) {
  const init = body === undefined ? {} : {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body)
  };
  return new Request(origin + "/api/enquiry-check", init);
}
function verdict(hostname, action) {
  return () => Promise.resolve(Response.json({ success: true, hostname, action }));
}

test("dummy credentials need the dedicated review host or trusted local adapter, and explicit opt-in", async () => {
  assert.equal((await verifyEnquiry(request(review), {})).status, 503);
  assert.equal((await verifyEnquiry(request(live), env)).status, 503);
  assert.equal((await verifyEnquiry(request(local), env)).status, 503);
  for (const [origin, allowLoopback] of [[review, false], [local, true]]) {
    const r = await verifyEnquiry(request(origin), env, { allowLoopback });
    assert.deepEqual(await r.json(), { ok: true, mode: "test", sitekey: "1x00000000000000000000AA" });
  }
  const invalid = { ...configured, TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA" };
  assert.equal((await verifyEnquiry(request(live), invalid)).status, 503);
});

test("Netlify permits dummy keys only for its named review alias on its exact project", async () => {
  const site = { site: { id: "3ad90a98-b673-489b-b09d-f20c8892ddd0" } };
  assert.equal((await netlify(request(review), site)).status, 200);
  assert.equal((await netlify(request(review), { site: { id: "other" } })).status, 503);
  assert.equal((await netlify(request("https://insider-london-review.netlify.app"), site)).status, 503);
});

test("browser, content and honeypot checks are applied before verification", async () => {
  const rejected = [
    [request(review, fields, { Origin: live }), 403],
    [request(review, fields, { "Content-Type": "text/plain" }), 415],
    [request(review, { ...fields, website: "example.com" }), 400],
    [request(review, { ...fields, message: "extra field" }), 400],
    [request(review, { ...fields, token: "a".repeat(2049) }), 400],
    [request(review, { ...fields, token: "" }), 400],
    [request(review, "a".repeat(4100)), 413],
    [request(review, "invalid JSON"), 400],
    [new Request(review + "/api/enquiry-check", { method: "DELETE" }), 405]
  ];
  let calls = 0;
  for (const [req, expected] of rejected) {
    const res = await verifyEnquiry(req, env, { fetchImpl: () => { calls++; } });
    assert.equal(res.status, expected);
  }
  assert.equal(calls, 0);
});

test("Siteverify receives just secret and response, and real credentials enforce action and host", async () => {
  const fetchImpl = async (url, options) => {
    assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    assert.deepEqual(Object.fromEntries(options.body), { secret: configured.TURNSTILE_SECRET_KEY, response: fields.token });
    return Response.json({ success: true, hostname: "www.example.org", action: "enquiry" });
  };
  const res = await verifyEnquiry(request(live, fields), configured, { fetchImpl });
  assert.deepEqual(await res.json(), { ok: true, mode: "live" });
  for (const [host, action] of [["wrong.example", "enquiry"], ["www.example.org", "other"], ["example.com", undefined]]) {
    const rejected = await verifyEnquiry(request(live, fields), configured, { fetchImpl: verdict(host, action) });
    assert.equal(rejected.status, 403);
  }
  const preview = await verifyEnquiry(request(review, fields), env, { fetchImpl: verdict("example.com") });
  assert.deepEqual(await preview.json(), { ok: true, mode: "test" });
});

test("expired or rejected tokens, service errors and outages fail closed", async () => {
  for (const [expected, fetchImpl] of [
    [403, async () => Response.json({ success: false, "error-codes": ["timeout-or-duplicate"] })],
    [503, async () => new Response(null, { status: 503 })],
    [503, async () => new Response("not-json")],
    [503, async () => { throw new Error("unavailable"); }]
  ]) {
    const res = await verifyEnquiry(request(review, fields), env, { fetchImpl });
    assert.equal(res.status, expected);
    assert.equal((await res.json()).ok, false);
  }
});
