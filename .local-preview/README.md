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

Open <http://127.0.0.1:4012/contact-us/>. The preview keeps the enquiry fields in the browser. After the visitor presses **Send enquiry**, the same-origin endpoint at `/api/enquiry-check` checks the Turnstile token and spam-trap field. Cloudflare test keys exercise the verification flow in Docker and on the dedicated review link. No email is sent.

The Netlify review uses the adapter in `.local-preview/netlify-functions`. It must be deployed with the static files for the shared form to work. Before enabling real enquiries on Siteleaf’s publishing host, provide a same-origin submission handler that verifies a live token before delivery, configure the real site and secret keys on the server, and test delivery to the agreed inbox.
