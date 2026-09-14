import { mkdirSync, writeFileSync } from 'node:fs';
import { Stack } from '@haverstack/core';
import { generateDidKeypair, exportDidPrivateKeyJwk } from '@haverstack/core/did';
import { LocalAdapter } from '@haverstack/adapter-local';
import { STACK_DIR, STACK_DB, STACK_KEY } from './paths.mjs';

/**
 * Opens the site's stack, creating it (and a persisted identity key) on
 * first run. Used by both `eleventy.config.js` and `haverstack.config.mjs`
 * so a build and `haverstack-eleventy check`/`publish` agree on how the
 * stack is opened.
 */
export async function openStack() {
  mkdirSync(STACK_DIR, { recursive: true });

  const adapter = await LocalAdapter.openOrInitialize({
    path: STACK_DB,
    timezone: 'America/New_York',
    entityId: async () => {
      const { did, privateKey } = await generateDidKeypair();
      writeFileSync(STACK_KEY, JSON.stringify(await exportDidPrivateKeyJwk(privateKey), null, 2));
      return did;
    }
  });

  return Stack.create(adapter, { ownerProfile: { name: 'Jen García' } });
}

/** The site to build: `HAVERSTACK_SITE`, else the personal site. */
export const site = process.env.HAVERSTACK_SITE ?? 'personal';
