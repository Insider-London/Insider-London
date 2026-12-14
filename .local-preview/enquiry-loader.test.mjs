import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../js/enquiry-preview.js', import.meta.url), 'utf8');

// Only the form controls and browser APIs used by the real script are simulated.
function openContact() {
  const scripts = [];
  const requests = [];
  const widgets = [];
  const status = { textContent: '' };
  const help = { hidden: true };
  const challenge = { hidden: true, clientWidth: 360 };
  const button = { disabled: false };
  const message = Object.assign(new EventTarget(), {
    value: 'A group visit', maxLength: 1000, setCustomValidity() {}
  });
  const elements = { name: { value: '' }, email: { value: 'test@example.org' },
    subject: { value: 'Company visits' }, message, website: { value: '' },
    namedItem(name) { return this[name]; } };
  const controls = { '.enquiry-form__limit': {}, '[role="status"]': status,
    '.enquiry-form__help': help, '.enquiry-form__challenge': challenge,
    'button[type="submit"]': button, fieldset: { disabled: true } };
  const form = Object.assign(new EventTarget(), { elements, reset() {},
    reportValidity: () => true, querySelector: selector => controls[selector] });
  const section = { querySelector: () => form, getAttribute: () => null };
  const document = {
    querySelector: () => section, querySelectorAll: () => [],
    createElement(tag) { assert.equal(tag, 'script'); return { remove() { this.removed = true; } }; },
    head: { appendChild(script) { scripts.push(script); } }
  };
  async function fetch(url, options) {
    const method = options.method || 'GET';
    requests.push({ method, url });
    const data = method === 'GET' ? { ok: true, mode: 'live', sitekey: 'synthetic-site' }
      : { ok: true, mode: 'live', delivered: true };
    return { ok: true, json: async () => data };
  }
  const provider = {
    ready(callback) { callback(); },
    render(target, options) { assert.equal(target, challenge); widgets.push(options); return widgets.length; },
    remove() {}
  };
  const window = { fetch, AbortController };
  runInNewContext(source, { window, document, fetch, AbortController, setTimeout() {}, clearTimeout() {} });
  return { scripts, requests, widgets, status, help, challenge, button,
    load(script) { window.turnstile = provider; script.onload(); },
    send() { form.dispatchEvent(new Event('submit', { cancelable: true })); } };
}

test('pages without an enquiry form do not initialise the loader', () => {
  // There are deliberately no script, fetch or form APIs on this page.
  runInNewContext(source, { document: { querySelector: () => null } });
});

for (const when of ['ready', 'in flight']) {
  test(`Send reuses the ${when} preload and submits once for one solved challenge`, async () => {
    const page = openContact();
    await nextTurn();
    assert.equal(page.scripts.length, 1);
    const loader = page.scripts[0];
    const src = new URL(loader.src);
    assert.equal(src.origin, 'https://challenges.cloudflare.com');
    assert.equal(src.searchParams.get('render'), 'explicit');
    if (when === 'ready') page.load(loader);
    await nextTurn();
    assert.equal(page.challenge.hidden, true);
    assert.equal(page.widgets.length, 0);
    assert.deepEqual(page.requests, []);

    page.send();
    page.send();
    await nextTurn();
    assert.deepEqual(page.requests, [{ method: 'GET', url: '/enquiry/submit.php' }]);
    assert.equal(page.scripts.length, 1);
    if (when === 'in flight') {
      assert.equal(page.widgets.length, 0);
      page.load(loader);
      await nextTurn();
    }
    assert.equal(page.widgets.length, 1);
    page.widgets[0].callback('synthetic-token');
    page.widgets[0].callback('synthetic-token');
    await nextTurn();
    assert.deepEqual(page.requests.map(req => req.method), ['GET', 'POST']);
    assert.equal(page.button.disabled, false);
  });
}

test('a preload that fails while Send is waiting gets one fresh load for that attempt', async () => {
  const page = openContact();
  await nextTurn();
  page.send();
  await nextTurn();
  page.scripts[0].onerror();
  await nextTurn();
  assert.equal(page.scripts.length, 2);
  assert.equal(page.widgets.length, 0);
  page.scripts[1].onerror();
  await nextTurn();
  assert.equal(page.scripts.length, 2);
  assert.equal(page.button.disabled, false);
  assert.equal(page.help.hidden, false);
  assert.deepEqual(page.requests.map(req => req.method), ['GET']);
});

test('a failed preload is silent; failed interactive loading can be retried successfully', async () => {
  const page = openContact();
  await nextTurn();
  assert.equal(page.scripts.length, 1);
  page.scripts[0].onerror();
  await nextTurn();
  assert.deepEqual(page.requests, []);
  assert.equal(page.widgets.length, 0);
  assert.equal(page.status.textContent, '');
  assert.equal(page.help.hidden, true);
  assert.equal(page.button.disabled, false);

  page.send();
  await nextTurn();
  assert.equal(page.scripts.length, 2);
  page.scripts[1].onerror();
  await nextTurn();
  assert.equal(page.help.hidden, false);
  assert.equal(page.button.disabled, false);
  assert.deepEqual(page.requests.map(req => req.method), ['GET']);

  page.send();
  await nextTurn();
  assert.equal(page.scripts.length, 3);
  page.load(page.scripts[2]);
  await nextTurn();
  assert.equal(page.widgets.length, 1);
  page.widgets[0].callback('synthetic-token');
  await nextTurn();
  assert.deepEqual(page.requests.map(req => req.method), ['GET', 'GET', 'POST']);
});
