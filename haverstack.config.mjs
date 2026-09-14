import { openStack, site } from './scripts/open-stack.mjs';

// What `haverstack-eleventy check` / `publish` read. Same stack and site the
// Eleventy build uses. `--site <handle>` on the CLI overrides `site`.
export default async () => ({ stack: await openStack(), site });
