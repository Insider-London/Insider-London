import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyEnquiry } from "./enquiry-core.mjs";
import netlify from "./netlify-functions/enquiry-check.mjs";

const review = "https://enquiry-form--insider-london-review.netlify.app";
const live = "https://www.example.org";
const local = "http://127.0.0.1:4012";
const siteId = "3ad90a98-b673-489b-b09d-f20c8892ddd0";
const fields = { token: "example-response", website: "" };
function request(origin, body, headers = {}) {
  const init = body === undefined ? {} : {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body)
  };
  return new Request(origin + "/api/enquiry-check", init);
}
test("Netlify permits dummy keys only for its named review alias on its exact project", async () => {
  const site = { site: { id: siteId } };
  const config = await netlify(request(review), site);
  assert.deepEqual(await config.json(), { ok: true, mode: "test", sitekey: "1x00000000000000000000AA" });
  for (const context of [undefined, { site: { id: "other" } }]) {
    assert.equal((await netlify(request(review), context)).status, 503);
    assert.equal((await netlify(request(review, fields), context)).status, 503);
  }
  for (const origin of [live, local, "https://insider-london-review.netlify.app", review.replace("https:", "http:")]) {
    assert.equal((await netlify(request(origin), site)).status, 503);
    assert.equal((await netlify(request(origin, fields), site)).status, 503);
  }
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
    const res = await verifyEnquiry(req, siteId, () => { calls++; });
    assert.equal(res.status, expected);
  }
  assert.equal(calls, 0);
});

test("Siteverify receives only the dummy secret and token; the response is a test acknowledgement", async () => {
  const fetchImpl = async (url, options) => {
    assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    assert.deepEqual(Object.fromEntries(options.body), { secret: "1x0000000000000000000000000000000AA", response: fields.token });
    return Response.json({ success: true, hostname: "example.com" });
  };
  const res = await verifyEnquiry(request(review, fields), siteId, fetchImpl);
  assert.deepEqual(await res.json(), { ok: true, mode: "test" });
});

test("expired or rejected tokens, service errors and outages fail closed", async () => {
  for (const [expected, fetchImpl] of [
    [403, async () => Response.json({ success: false, "error-codes": ["timeout-or-duplicate"] })],
    [403, async () => Response.json({ success: true, hostname: "wrong.example" })],
    [503, async () => new Response(null, { status: 503 })],
    [503, async () => new Response("not-json")],
    [503, async () => { throw new Error("unavailable"); }]
  ]) {
    const res = await verifyEnquiry(request(review, fields), siteId, fetchImpl);
    assert.equal(res.status, expected);
    assert.equal((await res.json()).ok, false);
  }
});
