# cuibonobo.com

I want an SSG that routes to real HTML pages and doesn't load JavaScript unless it's necessary. Is that so much to ask?

The site is built with [Eleventy](https://www.11ty.dev/) and [`@haverstack/eleventy`](https://github.com/haverstack/eleventy): there are no content files on disk — articles, notes ("ephemera"), and pages live as records in a local [Haverstack](https://github.com/haverstack/core) stack at `.stack/stack.db`, and the plugin turns that stack directly into pages, feeds, and a sitemap.

## Running locally

```bash
npm install
npm run build
npm run dev
```

`npm run dev` runs `eleventy --serve` against `.stack/stack.db`. If that file doesn't exist yet, either run `npm run migrate` (see below) or create it directly with the Haverstack CLI (see "Editing content").

## Development

```bash
# Run formatting and linting
npm run check

# Fix lint errors
npm run lint:fix

# Run tests
npm run test
```

## Editing content

Content is edited with [`@haverstack/cli`](https://github.com/haverstack/cli) (`hstack`), not a project-specific command:

```bash
npm install -g @haverstack/cli
hstack stack add cuibonobo --path ./.stack/stack.db
hstack stack use cuibonobo

hstack types                                  # what's registered
hstack new org.haverstack/article@1           # scaffolds record.md and opens your editor
hstack commit                                 # validates and writes back
hstack ls org.haverstack/article@1
```

`haverstack-eleventy check` (reads `haverstack.config.mjs`) reports structural problems — slug collisions, misdirected sidecars — without writing anything.

## One-time migration

`scripts/migrate.ts` pulls every resource from the old Cloudflare-based stack (D1 + R2, still served by `main`'s `/stack` and `/media` Pages Functions) into `.stack/stack.db`, converting the old ad-hoc resource types into the Schema Commons types `@haverstack/eleventy` reads. It's idempotent — safe to re-run against a partially-migrated stack.

```bash
OLD_API_TOKEN=<the old deployment's API_TOKEN secret> npm run migrate
```

See the comment at the top of `scripts/migrate.ts` for the full field mapping.

## Building on Cloudflare Pages

### Build Configuration

- Build command: `npm run build`
- Build output directory: `build`

### Environment Variables

- `NODE_VERSION`: `22`
- `TZ`: `America/New_York`

The build reads `.stack/stack.db` directly (via `LocalAdapter`) — no server process or D1/R2 bindings are needed at build time. That file isn't in git; how it reaches the CI build environment (a persisted volume, a synced artifact, etc.) is a deployment detail still to be settled — for now, build locally and push the generated `build/` output.
