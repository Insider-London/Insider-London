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
