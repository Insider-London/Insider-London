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
  var choices = document.querySelectorAll('.enquiry-review nav a');
  var endpoint = '/api/enquiry-check';
  var active = null;
  var turnstileScript;

  function showLayout() {
    var panel = window.location.hash === '#panel';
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
    submit.disabled = false;
    status.textContent = text;
    help.hidden = !showHelp;
  }

  function deadline(check, milliseconds) {
    clearTimeout(check.timer);
    check.timer = setTimeout(function () {
      finish(check, 'The security check timed out.', true);
    }, milliseconds);
  }

  async function verifyToken(check, token) {
    if (active !== check || check.verifying) return;
    check.verifying = true;
    status.textContent = 'Verifying the security check…';
    deadline(check, 20000);
    try {
      // The preview verifies the challenge only. Visitor contact details stay in the form.
      var response = await fetch(endpoint, {
        method: 'POST',
        mode: 'same-origin',
        credentials: 'omit',
        redirect: 'error',
        signal: check.controller.signal,
        headers: {'Content-Type': 'application/json', 'Accept': 'application/json'},
        body: JSON.stringify({token: token, website: form.elements.website.value})
      });
      var result = response.ok && await response.json();
      if (!result || result.ok !== true || result.mode !== check.mode) throw new Error('Check failed');
      finish(check, 'This is a preview. Your enquiry hasn’t been sent.', false);
    } catch (error) {
      finish(check, 'We couldn’t verify the security check.', true);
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
      var response = await fetch(endpoint, {
        mode: 'same-origin',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        signal: check.controller.signal,
        headers: {'Accept': 'application/json'}
      });
      var config = response.ok && await response.json();
      if (!config || config.ok !== true || !config.sitekey || (config.mode !== 'test' && config.mode !== 'live')) {
        throw new Error('Security check unavailable');
      }
      if (active !== check) return;
      check.mode = config.mode;
      var provider = await loadTurnstile();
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
      finish(check, 'The security check is unavailable.', true);
    }
  }

  form.addEventListener('input', function () {
    if (!active) {
      status.textContent = '';
      help.hidden = true;
    }
  });
  message.addEventListener('input', updateMessage);
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    updateMessage();
    if (active || !form.reportValidity()) return;
    if (!window.fetch || !window.AbortController) {
      status.textContent = 'The security check is unavailable in this browser.';
      help.hidden = false;
      return;
    }
    startCheck();
  });
  form.querySelector('fieldset').disabled = false;
  updateMessage();
  if (choices.length) {
    window.addEventListener('hashchange', showLayout);
    showLayout();
  }
}());
