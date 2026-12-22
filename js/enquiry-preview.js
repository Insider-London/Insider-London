(function () {
  'use strict';

  var section = document.querySelector('[data-enquiry-form]');
  if (!section) return;
  var form = section.querySelector('form');
  var message = form.elements.message;
  var limit = form.querySelector('.enquiry-form__limit');
  var status = form.querySelector('[role="status"]');
  var help = form.querySelector('.enquiry-form__help');
  var challenge = form.querySelector('.enquiry-form__challenge');
  var submit = form.querySelector('button[type="submit"]');
  var confirmation = section.querySelector('.enquiry-form__confirmation');
  var choices = document.querySelectorAll('.enquiry-review nav a');
  var previewOnly = section.getAttribute('data-enquiry-preview') === 'true';
  var endpoint = section.getAttribute('data-enquiry-endpoint') || '/enquiry/submit.php';
  var active = null;
  var turnstileScript;
  var turnstilePreload;

  function showLayout() {
    var panel = window.location.hash !== '#inline';
    section.classList.toggle('enquiry-form--panel', panel);
    for (var i = 0; i < choices.length; i++) {
      if (choices[i].hash === (panel ? '#panel' : '#inline')) {
        choices[i].setAttribute('aria-current', 'true');
      } else {
        choices[i].removeAttribute('aria-current');
      }
    }
  }

  function updateMessage() {
    message.setCustomValidity(message.value && !message.value.trim() ? 'Please enter a message.' : '');
    var remaining = message.maxLength - message.value.length;
    limit.textContent = remaining.toLocaleString('en-GB') + (remaining === 1 ? ' character remaining' : ' characters remaining');
  }

  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (!turnstileScript) {
      turnstileScript = new Promise(function (resolve, reject) {
        var script = document.createElement('script');
        function failed() {
          clearTimeout(timer);
          script.remove();
          reject(new Error('Could not load the security check'));
        }
        var timer = setTimeout(failed, 15000);
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.onerror = failed;
        script.onload = function () {
          if (!window.turnstile) return failed();
          clearTimeout(timer);
          resolve(window.turnstile);
        };
        document.head.appendChild(script);
      }).catch(function (error) {
        turnstileScript = null;
        throw error;
      });
    }
    return turnstileScript;
  }

  function finish(check, text, showHelp) {
    if (active !== check) return;
    active = null;
    clearTimeout(check.timer);
    check.controller.abort();
    if (check.widget != null) window.turnstile.remove(check.widget);
    challenge.hidden = true;
    if (!previewOnly && check.verifying) lockDetails(false);
    submit.disabled = false;
    status.textContent = text;
    help.hidden = !showHelp;
  }

  function deadline(check, milliseconds) {
    clearTimeout(check.timer);
    check.timer = setTimeout(function () {
      var text = check.verifying && !previewOnly
        ? 'We couldn’t confirm whether your enquiry was sent. Your details are still here.'
        : 'The security check timed out.';
      finish(check, text, true);
    }, milliseconds);
  }

  function lockDetails(locked) {
    form.elements.namedItem('name').readOnly = locked;
    form.elements.email.readOnly = locked;
    form.elements.subject.disabled = locked;
    message.readOnly = locked;
  }

  function failureMessage(error) {
    if (error === 'fields') return 'Please check your contact details and message.';
    if (error === 'rate_limited') return 'Too many attempts. Please wait a few minutes before trying again.';
    if (error === 'invalid') return 'We couldn’t verify the security check.';
    if (error === 'delivery') return 'The website couldn’t send your enquiry. Your details are still here.';
    return 'The enquiry service is unavailable. Your details are still here.';
  }

  // SiteGround may require a first-party browser cookie on both requests.
  // Never follow a redirect with a visitor's enquiry or send cookies to the review API.
  async function requestEnquiry(check, payload) {
    var options = {
      mode: 'same-origin',
      credentials: previewOnly ? 'omit' : 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: check.controller.signal,
      headers: {'Accept': 'application/json'}
    };
    if (payload) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(payload);
    }
    var response = await fetch(endpoint, options);
    var type = response.headers.get('Content-Type') || '';
    if (!/^application\/json(?:\s*;|$)/i.test(type)) {
      // An HTML challenge or error page cannot confirm configuration or delivery.
      throw new Error('Expected JSON');
    }
    return {ok: response.ok, data: await response.json()};
  }

  function acknowledgeEnquiry() {
    if (confirmation && typeof confirmation.showModal === 'function') {
      try {
        confirmation.showModal();
        // At large text sizes, focusing Close can scroll the receipt out of view.
        if (confirmation.scrollTop > 0) {
          confirmation.querySelector('h2').focus();
          confirmation.scrollTop = 0;
        }
        return;
      } catch (error) {
        // The enquiry succeeded even if the browser could not open the dialog.
      }
    }
    var receipt = confirmation && confirmation.querySelector('p');
    status.textContent = receipt ? receipt.textContent.trim()
      : 'We have received your enquiry and we will get back to you shortly.';
  }

  async function verifyToken(check, token) {
    if (active !== check || check.verifying) return;
    if (!form.reportValidity()) {
      finish(check, 'Please review the highlighted field.', false);
      return;
    }
    var payload = {token: token, website: form.elements.website.value};
    if (!previewOnly) {
      payload.name = form.elements.namedItem('name').value.trim();
      payload.email = form.elements.email.value.trim();
      payload.subject = form.elements.subject.value;
      payload.message = message.value;
      lockDetails(true);
    }
    check.verifying = true;
    status.textContent = previewOnly ? 'Verifying the security check…' : 'Sending your enquiry…';
    deadline(check, 20000);
    try {
      var response = await requestEnquiry(check, payload);
      var result = response.data;
      if (active !== check) return;
      if (!response.ok || !result || result.ok !== true) {
        finish(check, failureMessage(result && result.error), true);
        return;
      }
      if (result.mode !== check.mode) throw new Error('Unexpected verification mode');
      if (previewOnly) {
        finish(check, 'This is a preview. Your enquiry hasn’t been sent.', false);
        return;
      }
      if (result.delivered !== true) throw new Error('Delivery unconfirmed');
      form.reset();
      updateMessage();
      if (check.mode === 'test') {
        finish(check, 'Thank you. Your test enquiry was captured in the local preview.', false);
        return;
      }
      finish(check, '', false);
      acknowledgeEnquiry();
    } catch (error) {
      var text = previewOnly ? 'We couldn’t verify the security check.' : 'We couldn’t confirm whether your enquiry was sent. Your details are still here.';
      finish(check, text, true);
    }
  }

  async function startCheck() {
    var check = {controller: new AbortController(), widget: null, verifying: false};
    active = check;
    submit.disabled = true;
    help.hidden = true;
    status.textContent = 'Loading the security check…';
    deadline(check, 25000);
    try {
      var response = await requestEnquiry(check);
      var config = response.ok && response.data;
      if (!config || config.ok !== true || !config.sitekey || (config.mode !== 'test' && config.mode !== 'live')) {
        throw new Error('Security check unavailable');
      }
      if (active !== check) return;
      check.mode = config.mode;
      var provider = await turnstilePreload;
      if (active !== check) return;
      if (!provider) provider = await loadTurnstile();
      if (active !== check) return;
      challenge.hidden = false;
      status.textContent = config.mode === 'test' ? 'Preview security check. Follow any instructions above.' : 'Please complete the security check above.';
      deadline(check, 300000);
      check.widget = provider.render(challenge, {
        sitekey: config.sitekey,
        action: 'enquiry',
        size: challenge.clientWidth < 300 ? 'compact' : 'flexible',
        retry: 'never',
        'response-field': false,
        callback: function (token) { verifyToken(check, token); },
        'expired-callback': function () { finish(check, 'The security check expired.', true); },
        'timeout-callback': function () { finish(check, 'The security check timed out.', true); },
        'error-callback': function () {
          finish(check, 'The security check couldn’t open.', true);
          return true;
        }
      });
    } catch (error) {
      finish(check, check.mode
        ? 'The security check couldn’t load in this browser. Your details are still here.'
        : 'The website couldn’t start the security check. Your details are still here.', true);
    }
  }

  if (confirmation) {
    confirmation.addEventListener('close', function () { submit.focus(); });
  }
  form.addEventListener('input', function () {
    if (active && !active.verifying) {
      finish(active, 'Your details have changed. Select Send when you’re ready.', false);
    } else if (!active) {
      status.textContent = '';
      help.hidden = true;
    }
  });
  message.addEventListener('input', updateMessage);
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    updateMessage();
    if (active || !form.reportValidity()) return;
    // The shared review endpoint must never receive the visitor's enquiry.
    if (endpoint !== (previewOnly ? '/api/enquiry-check' : '/enquiry/submit.php')) {
      status.textContent = 'The enquiry service is unavailable.';
      help.hidden = false;
      return;
    }
    if (!window.fetch || !window.AbortController) {
      status.textContent = 'The security check is unavailable in this browser.';
      help.hidden = false;
      return;
    }
    startCheck();
  });
  form.querySelector('fieldset').disabled = false;
  updateMessage();
  // Download the library early. Only Send starts a challenge or requests a token.
  if (window.fetch && window.AbortController) {
    turnstilePreload = loadTurnstile().catch(function () {
      // A failed background load gets one fresh attempt when the visitor submits.
      return null;
    });
  }
  if (choices.length) {
    window.addEventListener('hashchange', showLayout);
    showLayout();
  }
}());
