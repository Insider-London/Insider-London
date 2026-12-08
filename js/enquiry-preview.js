(function () {
  'use strict';

  var review = document.querySelector('.enquiry-review');
  if (!review) return;

  var section = review.querySelector('[data-enquiry-form]');
  var form = section.querySelector('form');
  var message = form.querySelector('textarea');
  var limit = form.querySelector('.enquiry-form__limit');
  var status = form.querySelector('[role="status"]');
  var choices = review.querySelectorAll('nav a');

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
    status.textContent = '';
    message.setCustomValidity(message.value && !message.value.trim() ? 'Please enter your enquiry.' : '');
    limit.textContent = (message.maxLength - message.value.length).toLocaleString('en-GB') + ' characters remaining';
  }

  form.addEventListener('input', function () { status.textContent = ''; });
  message.addEventListener('input', updateMessage);
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    updateMessage();
    if (form.reportValidity()) {
      status.textContent = 'Your enquiry is ready. This preview has kept it on this device.';
    }
  });
  window.addEventListener('hashchange', showLayout);
  form.querySelector('button').disabled = false;
  updateMessage();
  showLayout();
}());
