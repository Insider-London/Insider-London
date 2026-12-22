# Preview Insider London

Use the `preview/modernisation` branch to review website changes alongside the latest Siteleaf content. From this checkout in VS Code, start Docker and run the following command in the terminal.

```sh
docker compose -p insider-london-modernisation -f .local-preview/compose.yml up --build -d
```

Open <http://127.0.0.1:4000/blog/> on your computer. Review [Engineering](http://127.0.0.1:4000/blog/category/engineering/), [Innovation](http://127.0.0.1:4000/blog/category/innovation/) and [Technology](http://127.0.0.1:4000/blog/category/technology/). To rebuild the pages after editing, restart the preview service.

```sh
docker compose -p insider-london-modernisation -f .local-preview/compose.yml restart preview
```

To stop the preview, run the following command.

```sh
docker compose -p insider-london-modernisation -f .local-preview/compose.yml down
```

The preview uses Jekyll 3.9.4, development CSS and a read-only source mount. Siteleaf build compatibility, Apache redirects and PHP forms require separate checks. Production continues to use `master`. Incorporate the latest Siteleaf edits from `origin/master` before reviewing each future batch.

## Contact form preview

On `preview/enquiry-form`, run this from the checkout to rebuild the site and serve the form and its verification endpoint together:

```sh
docker compose -p insider-london-enquiry -f .local-preview/enquiry.compose.yml up --build --force-recreate -d
```

Open <http://127.0.0.1:4012/contact-us/>. Docker runs the same PHP handler as the website. A successful test enquiry is captured as an `.eml` in `/tmp/enquiry-preview-mail` inside the `web` container. Recreating that container clears the test inbox. The Compose configuration enables Cloudflare's test challenge only for this local setup.

The shareable Netlify preview uses the separate `.local-preview/netlify-functions` adapter. Its packaged HTML marks the form with `data-enquiry-preview="true"` and `data-enquiry-endpoint="/api/enquiry-check"`. It checks the CAPTCHA and spam trap and keeps the visitor's name, email, subject and message in their browser.

## Enable enquiries on the website host

Siteleaf publishes the form and `enquiry/submit.php` together. The visitor submits to that PHP file on the website's own domain. The host needs PHP 8.1 or later with cURL, HTTPS, and a working PHP mail transport. Use Insider London's own Turnstile widget, registered to the exact public website hostname.

Configure these settings on the host, either as environment variables or in `insider-enquiry.php` one directory **above** the website's document root. If using a PHP settings file, return an associative array with the following keys. Keep it outside the Siteleaf repository and public files.

| Setting | Value |
| --- | --- |
| `ENQUIRY_HOSTNAME` | The canonical website hostname visitors use, without a scheme or path. |
| `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` | The company's live Turnstile key pair. Only the site key goes to the browser. |
| `ENQUIRY_STATE_DIR` | An absolute path outside the public website for rate-limit counters. Give the PHP user ownership and owner-only permissions (`0700`), or let PHP create it under a writable private parent. |
| `ENQUIRY_FROM` | An authorised email address only. The form adds the display name “Insider London” and uses `website@insiderlondon.com` by default. |
| `ENQUIRY_RECIPIENT` | The team inbox for enquiries. The default is the site's published address, `contact@insiderlondon.com`. |

After publishing with approval, submit one agreed test enquiry, confirm it reaches the team inbox and check that **Reply** addresses the visitor. PHP reports when the mail service accepts the message. Inbox receipt needs that final check.
