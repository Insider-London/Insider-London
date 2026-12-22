import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../js/enquiry-preview.js', import.meta.url), 'utf8');
const receipt = 'We have received your enquiry and we will get back to you shortly.';

// Only the form controls and browser APIs used by the real script are simulated.
function openContact({ mode = 'live', previewOnly = false, dialogSupport = 'native', intercept,
  result = { ok: true, mode, delivered: true } } = {}) {
  const scripts = [];
  const requests = [];
  const fetchOptions = [];
  const widgets = [];
  const status = { textContent: '' };
  const help = { hidden: true };
  const challenge = { hidden: true, clientWidth: 360 };
  const button = { disabled: false, focused: false, focus() { this.focused = true; } };
  const dialog = Object.assign(new EventTarget(), {
    open: false, shown: 0, querySelector: selector => selector === 'p' ? { textContent: receipt } : null,
    showModal() {
      if (dialogSupport === 'throws') throw new Error('Dialog unavailable');
      this.open = true;
      this.shown++;
    },
    close() { this.open = false; this.dispatchEvent(new Event('close')); }
  });
  if (dialogSupport === 'unsupported') delete dialog.showModal;
  const message = Object.assign(new EventTarget(), {
    value: 'A group visit', maxLength: 1000, setCustomValidity() {}
  });
  const elements = { name: { value: '' }, email: { value: 'test@example.org' },
    subject: { value: 'Company visits' }, message, website: { value: '' },
    namedItem(name) { return this[name]; } };
  const controls = { '.enquiry-form__limit': {}, '[role="status"]': status,
    '.enquiry-form__help': help, '.enquiry-form__challenge': challenge,
    'button[type="submit"]': button, fieldset: { disabled: true } };
  const form = Object.assign(new EventTarget(), { elements, resets: 0, reset() { this.resets++; },
    reportValidity: () => true, querySelector: selector => controls[selector] });
  const section = {
    querySelector(selector) {
      if (selector === 'form') return form;
      if (selector === '.enquiry-form__confirmation' && dialogSupport !== 'missing') return dialog;
      return null;
    },
    getAttribute(key) {
      if (!previewOnly) return null;
      return { 'data-enquiry-preview': 'true', 'data-enquiry-endpoint': '/api/enquiry-check' }[key];
    }
  };
  const document = {
    querySelector: () => section, querySelectorAll: () => [],
    createElement(tag) { assert.equal(tag, 'script'); return { remove() { this.removed = true; } }; },
    head: { appendChild(script) { scripts.push(script); } }
  };
  async function fetch(url, options) {
    const method = options.method || 'GET';
    requests.push({ method, url });
    fetchOptions.push(options);
    const intercepted = intercept && intercept(method, requests.length);
    if (intercepted) return intercepted;
    const data = method === 'GET' ? { ok: true, mode, sitekey: 'synthetic-site' } : result;
    return Response.json(data, {status: data.ok ? 200 : 503});
  }
  const provider = {
    ready(callback) { callback(); },
    render(target, options) { assert.equal(target, challenge); widgets.push(options); return widgets.length; },
    remove() {}
  };
  const window = { fetch, AbortController };
  runInNewContext(source, { window, document, fetch, AbortController, setTimeout() {}, clearTimeout() {} });
  return { scripts, requests, fetchOptions, widgets, status, help, challenge, button, form, dialog,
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
    assert.equal(page.form.resets, 1);
    assert.equal(page.dialog.shown, 1);
    assert.equal(page.status.textContent, '');
    page.dialog.close();
    assert.equal(page.dialog.open, false);
    assert.equal(page.button.focused, true);
    assert.equal(page.requests.length, 2);
  });
}

async function submitWith(options) {
  const page = openContact(options);
  await nextTurn();
  page.load(page.scripts[0]);
  page.send();
  await nextTurn();
  page.widgets[0].callback('synthetic-token');
  await nextTurn();
  page.widgets[0].callback('stale-token');
  await nextTurn();
  assert.deepEqual(page.requests.map(req => req.method), ['GET', 'POST']);
  return page;
}

test('the PHP endpoint uses first-party cookies only, while the shared preview omits them and visitor details', async () => {
  for (const previewOnly of [true, false]) {
    const page = await submitWith({previewOnly});
    for (const opts of page.fetchOptions) {
      assert.equal(opts.credentials, previewOnly ? 'omit' : 'same-origin');
      assert.equal(opts.mode, 'same-origin');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.cache, 'no-store');
    }
    const body = JSON.parse(page.fetchOptions[1].body);
    assert.equal(body.email, previewOnly ? undefined : 'test@example.org');
    if (previewOnly) assert.deepEqual(Object.keys(body).sort(), ['token', 'website']);
  }
});

test('a challenge page, bad JSON or failed redirect before verification allows a clean retry', async () => {
  for (const failure of [
    () => new Response('<html>Challenge</html>', {headers: {'Content-Type': 'text/html'}}),
    () => new Response('{', {headers: {'Content-Type': 'application/json'}}),
    () => { throw new TypeError('Redirect blocked'); }
  ]) {
    const page = openContact({intercept: (_, n) => n === 1 && failure()});
    page.load(page.scripts[0]);
    page.send();
    await nextTurn();
    assert.equal(page.button.disabled, false);
    assert.equal(page.help.hidden, false);
    assert.equal(page.widgets.length, 0);
    assert.equal(page.form.resets, 0);
    assert.equal(page.dialog.shown, 0);
    assert.equal(page.form.elements.message.value, 'A group visit');
    page.send();
    await nextTurn();
    assert.equal(page.widgets.length, 1);
    page.widgets[0].callback('token');
    await nextTurn();
    assert.deepEqual(page.requests.map(req => req.method), ['GET', 'GET', 'POST']);
    assert.equal(page.dialog.shown, 1);
  }
});

test('a non-JSON submission response cannot confirm delivery or trigger an automatic resend', async () => {
  const page = await submitWith({intercept: method => method === 'POST' &&
    new Response('{"ok":true,"mode":"live","delivered":true}', {headers: {'Content-Type': 'text/html'}})});
  assert.match(page.status.textContent, /couldn’t confirm/);
  assert.equal(page.dialog.shown, 0);
  assert.equal(page.form.resets, 0);
  assert.equal(page.form.elements.message.readOnly, false);
  assert.equal(page.form.elements.message.value, 'A group visit');
  assert.equal(page.button.disabled, false);
});

test('confirmed live delivery falls back inline when the dialog is missing or cannot open', async () => {
  for (const dialogSupport of ['missing', 'unsupported', 'throws']) {
    const page = await submitWith({ dialogSupport });
    assert.equal(page.dialog.shown, 0);
    assert.ok(page.status.textContent.includes(receipt));
    assert.equal(page.form.resets, 1);
  }
});

test('rejected and unconfirmed deliveries preserve the form without a success receipt', async () => {
  for (const result of [{ ok: false, error: 'delivery' }, { ok: true, mode: 'live', delivered: false }]) {
    const page = await submitWith({ result });
    assert.equal(page.dialog.shown, 0);
    assert.equal(page.form.resets, 0);
    assert.equal(page.help.hidden, false);
    assert.ok(!page.status.textContent.includes(receipt));
  }
});

test('local test delivery and public verification-only preview never show the live receipt', async () => {
  for (const previewOnly of [false, true]) {
    const page = await submitWith({ mode: 'test', previewOnly,
      result: { ok: true, mode: 'test', delivered: !previewOnly } });
    assert.equal(page.dialog.shown, 0);
    assert.ok(page.status.textContent && !page.status.textContent.includes(receipt));
    assert.equal(page.form.resets, previewOnly ? 0 : 1);
  }
});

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
