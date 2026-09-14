/**
 * One-time migration: pulls every resource from the old Cloudflare-based
 * stack (D1 + R2, served by the `/stack` and `/media` Pages Functions still
 * live on `main`) and writes it into this project's local Haverstack stack
 * (`.stack/stack.db`) using the current Schema Commons types consumed by
 * `@haverstack/eleventy`.
 *
 * Old shape (from the live Cloudflare API):
 *   - GET <OLD_STACK_URL>/resources  (authenticated)      → { id, type, created_date,
 *     updated_date, is_public, attachments, content }, dates as ISO strings,
 *     attachments as [{ id, name, tag }], article slug at content.slug.
 *   - GET <OLD_MEDIA_URL>/<attachment.id>  (public)        → attachment bytes.
 *
 * New shape:
 *   - note      → org.haverstack/post@1
 *   - article   → org.haverstack/article@1 (+ tag associations, + a
 *                 org.haverstack.eleventy/page-meta@1 child carrying the slug)
 *   - page      → org.haverstack/page@1
 *   - attachments embedded in body text (matched by filename) become
 *     `embed`-labeled AttachmentAssociations.
 *   - one org.haverstack/site@1 record, two synthetic listing pages
 *     (articles/ephemera) that don't exist in the old data, and top-nav /
 *     footer-nav / social menus.
 *
 * Original resource IDs are preserved (written directly via
 * `adapter.createRecord`) so ephemera permalinks — which fall back to the
 * record id — don't move. Safe to re-run: existing records and sidecars are
 * left alone.
 *
 * Usage:
 *   OLD_API_TOKEN=... npm run migrate
 *   OLD_STACK_URL / OLD_MEDIA_URL override the defaults (https://cuibonobo.com/stack, /media).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import dotenv from 'dotenv';
import mime from 'mime';
import { Stack, type StackRecord, type Association } from '@haverstack/core';
import { generateDidKeypair, exportDidPrivateKeyJwk } from '@haverstack/core/did';
import { LocalAdapter } from '@haverstack/adapter-local';
import { SITE, PAGE, ARTICLE, POST } from '@haverstack/commons';
import {
  defineEleventyTypes,
  PAGE_META,
  MENU,
  EMBED_LABEL,
  SITE_MEMBERSHIP_LABEL
} from '@haverstack/eleventy';
import { STACK_DIR, STACK_DB, STACK_KEY } from './paths.mjs';

dotenv.config();

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const OLD_STACK_URL = (process.env.OLD_STACK_URL ?? 'https://cuibonobo.com/stack').replace(
  /\/$/,
  ''
);
const OLD_MEDIA_URL = (process.env.OLD_MEDIA_URL ?? 'https://cuibonobo.com/media').replace(
  /\/$/,
  ''
);
const OLD_API_TOKEN = process.env.OLD_API_TOKEN;

if (!OLD_API_TOKEN) {
  console.error('OLD_API_TOKEN is required (the old Cloudflare Pages Functions API_TOKEN secret).');
  process.exit(1);
}

const SITE_HANDLE = 'personal';
const SITE_ID = 'legacy-site-personal';

// ---------------------------------------------------------------------------
// Old API types
// ---------------------------------------------------------------------------

interface OldAttachment {
  id: string;
  name: string;
  tag: string;
}

interface OldResource {
  id: string;
  type: 'note' | 'article' | 'page';
  created_date: string;
  updated_date: string;
  is_public: boolean;
  attachments: OldAttachment[] | string;
  content: Record<string, unknown> | string;
}

const oldHeaders: Record<string, string> = { Authorization: `Bearer ${OLD_API_TOKEN}` };

const parseIfString = <T>(value: T | string): T =>
  typeof value === 'string' ? (JSON.parse(value) as T) : value;

async function fetchOldResources(): Promise<OldResource[]> {
  const url = `${OLD_STACK_URL}/resources`;
  console.info(`Fetching resources from ${url} ...`);
  const res = await fetch(url, { headers: oldHeaders });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}: ${await res.text()}`);
  return res.json() as Promise<OldResource[]>;
}

async function downloadOldAttachment(attachmentId: string): Promise<Uint8Array> {
  const url = `${OLD_MEDIA_URL}/${attachmentId}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * The old hand-rolled markdown pipeline substituted attachment filenames
 * inside raw HTML `src="..."` attributes as well as markdown link syntax
 * (see the old parser.ts's `getAbsoluteMediaLinks`). @haverstack/eleventy's
 * embed substitution only rewrites markdown-link-style `](filename)`
 * targets, and its sanitizer's tag allowlist has no `<video>`/`<audio>` —
 * so a raw `<video src="foo.mp4">` survives migration as literal
 * (unresolvable) text and then gets stripped entirely on render. Rewriting
 * it to `![](foo.mp4)` here lets the plugin's own asset pipeline resolve
 * the filename to a staged path; `eleventy.config.js`'s transform turns
 * the resulting `<img>` back into a real `<video>` element.
 */
function rewriteVideoEmbeds(text: string): string {
  return text.replace(
    /<video\b[^>]*\ssrc="([^"]+)"[^>]*>[\s\S]*?<\/video>/gi,
    (_match, src: string) => `![](${src})`
  );
}

// ---------------------------------------------------------------------------
// Local stack
// ---------------------------------------------------------------------------

async function openLocalStack() {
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
  const stack = await Stack.create(adapter, { ownerProfile: { name: 'Jen García' } });
  return { adapter, stack };
}

// ---------------------------------------------------------------------------
// Site, pages, menus
// ---------------------------------------------------------------------------

async function ensureSite(adapter: LocalAdapter): Promise<void> {
  if (await adapter.getRecord(SITE_ID)) {
    console.info('[ok] site@1 already exists');
    return;
  }
  const now = new Date();
  await adapter.createRecord({
    id: SITE_ID,
    typeId: SITE.id,
    content: {
      title: 'cuibonobo',
      baseUrl: 'https://cuibonobo.com',
      description: 'Notes, essays, and ephemera.',
      handle: SITE_HANDLE
    },
    createdAt: now,
    updatedAt: now,
    version: 1,
    permissions: [{ access: 'public' }]
  });
  console.info('[created] site@1');
}

/**
 * The old hand-rolled generator synthesized `/articles/` and `/ephemera/`
 * index routes in code; they were never stored as page resources. Create
 * them here, plus the nav menus — the menus need the *real* migrated ids
 * for Home/About, so this runs after the main migration loop, once
 * `pageIdBySlug` is populated.
 */
async function ensureListingPagesAndMenus(
  adapter: LocalAdapter,
  stack: Stack,
  pageIdBySlug: Map<string, string>
): Promise<void> {
  const now = new Date();

  if (!(await adapter.getRecord('legacy-page-articles'))) {
    await adapter.createRecord({
      id: 'legacy-page-articles',
      typeId: PAGE.id,
      parentId: SITE_ID,
      content: {
        format: 'markdown',
        slug: 'articles',
        title: 'Articles',
        text: '',
        publishedAt: now.toISOString(),
        collection: { typeId: ARTICLE.id, order: 'newest' }
      },
      createdAt: now,
      updatedAt: now,
      version: 1,
      permissions: [{ access: 'public' }]
    });
    console.info('[created] page: articles (synthetic listing)');
  }

  if (!(await adapter.getRecord('legacy-page-ephemera'))) {
    await adapter.createRecord({
      id: 'legacy-page-ephemera',
      typeId: PAGE.id,
      parentId: SITE_ID,
      content: {
        format: 'markdown',
        slug: 'ephemera',
        title: 'Ephemera',
        text: '',
        publishedAt: now.toISOString(),
        collection: { typeId: POST.id, order: 'newest' }
      },
      createdAt: now,
      updatedAt: now,
      version: 1,
      permissions: [{ access: 'public' }]
    });
    // Ephemera renders its members inline, like the old ephemera index did.
    // adapter.createRecord() (not stack.create()) — 'legacy-page-ephemera' is
    // a synthetic, human-readable id, not a 12-char Crockford32 one, and
    // stack.create() validates parentId against that format.
    await adapter.createRecord({
      id: 'legacy-page-ephemera-meta',
      typeId: PAGE_META.id,
      parentId: 'legacy-page-ephemera',
      content: { template: 'listing-inline' },
      createdAt: now,
      updatedAt: now,
      version: 1,
      permissions: [{ access: 'public' }]
    });
    console.info('[created] page: ephemera (synthetic listing)');
  }

  if (await adapter.getRecord('legacy-menu-top-nav')) {
    console.info('[ok] menus already exist');
    return;
  }

  const homeId = pageIdBySlug.get('index');
  const aboutId = pageIdBySlug.get('about');
  if (!homeId || !aboutId) {
    console.warn(
      `[warn] no old page with slug 'index' or 'about' found (index=${homeId}, about=${aboutId}); menus will be incomplete.`
    );
  }

  const menu = (id: string, content: Record<string, unknown>) =>
    adapter.createRecord({
      id,
      typeId: MENU.id,
      parentId: SITE_ID,
      content,
      createdAt: now,
      updatedAt: now,
      version: 1,
      permissions: [{ access: 'public' }]
    });

  const navItem = (label: string, order: number, recordId: string | undefined) =>
    recordId ? [{ label, order, recordId }] : [];

  await menu('legacy-menu-top-nav', {
    handle: 'top-nav',
    items: [
      ...navItem('Home', 1, homeId),
      { label: 'Ephemera', order: 2, recordId: 'legacy-page-ephemera' },
      { label: 'Articles', order: 3, recordId: 'legacy-page-articles' },
      ...navItem('About', 4, aboutId)
    ]
  });
  await menu('legacy-menu-footer-nav', {
    handle: 'footer-nav',
    items: [
      { label: 'Ephemera', order: 1, recordId: 'legacy-page-ephemera' },
      { label: 'Articles', order: 2, recordId: 'legacy-page-articles' },
      ...navItem('About', 3, aboutId)
    ]
  });
  await menu('legacy-menu-social', {
    handle: 'social',
    items: [
      {
        label: 'Bluesky',
        order: 1,
        url: 'https://bsky.app/profile/cuibonobo.bsky.social',
        rel: 'me noopener noreferrer'
      },
      {
        label: 'Mastodon',
        order: 2,
        url: 'https://mastodon.social/@cuibonobo',
        rel: 'me noopener noreferrer'
      },
      {
        label: 'GitHub',
        order: 3,
        url: 'https://github.com/cuibonobo',
        rel: 'me noopener noreferrer'
      },
      {
        label: 'Instagram',
        order: 4,
        url: 'https://instagram.com/cuibonobo',
        rel: 'me noopener noreferrer'
      }
    ]
  });

  console.info('[created] 3 menus');
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

/**
 * Uploads each attachment's bytes and returns the associations to include
 * on the record's own `createRecord()` call — deliberately not
 * `stack.associate()` after the fact, which always stamps `updatedAt` to
 * the current time (a real mutation, right when it happens). Passing
 * `associations` directly in the initial `adapter.createRecord()` write is
 * how the migrated `updatedAt` from the old data survives.
 */
async function migrateAttachments(
  stack: Stack,
  oldAttachments: OldAttachment[]
): Promise<Association[]> {
  const associations: Association[] = [];
  for (const att of oldAttachments) {
    try {
      const data = await downloadOldAttachment(att.id);
      const mimeType = mime.getType(att.name) ?? 'application/octet-stream';
      const uploaded = await stack.putAttachment(data, mimeType, att.name);
      associations.push({
        kind: 'attachment',
        label: EMBED_LABEL,
        fileId: uploaded.content.fileId as string
      });
      console.info(`  → attachment ${att.name}`);
    } catch (e: unknown) {
      console.error(`  ✗ attachment '${att.name}': ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return associations;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function migrate(): Promise<void> {
  const { adapter, stack } = await openLocalStack();
  await defineEleventyTypes(stack);
  await ensureSite(adapter);

  const oldResources = await fetchOldResources();
  console.info(`Found ${oldResources.length} resources.\n`);

  let created = 0;
  let alreadyExisted = 0;
  let failed = 0;
  const pageIdBySlug = new Map<string, string>();

  for (const old of oldResources) {
    const rawContent = parseIfString<Record<string, unknown>>(old.content);
    const text = rewriteVideoEmbeds(String(rawContent.text ?? ''));
    const oldAttachments = parseIfString<OldAttachment[]>(old.attachments ?? []);
    const createdAt = new Date(old.created_date);
    const updatedAt = new Date(old.updated_date);
    // D1 returns booleans as SQLite's native 0/1, not JS true/false.
    const isPublic = Boolean(old.is_public);
    const permissions = isPublic ? [{ access: 'public' as const }] : [];

    console.info(`[${old.type}] ${old.id}`);

    try {
      const existing = await adapter.getRecord(old.id);
      if (existing) {
        console.info('  [exists] skipping');
        if (old.type === 'page' && typeof existing.content.slug === 'string') {
          pageIdBySlug.set(existing.content.slug, old.id);
        }
        alreadyExisted++;
        continue;
      }

      const siteMembership: Association = {
        kind: 'relationship',
        label: SITE_MEMBERSHIP_LABEL,
        target: { scope: 'record', recordId: SITE_ID }
      };

      if (old.type === 'note') {
        const attachmentAssocs = await migrateAttachments(stack, oldAttachments);
        const record: StackRecord = {
          id: old.id,
          typeId: POST.id,
          content: { format: 'markdown', text },
          createdAt,
          updatedAt,
          version: 1,
          permissions,
          associations: [siteMembership, ...attachmentAssocs]
        };
        await adapter.createRecord(record);
      } else if (old.type === 'article') {
        const slug = typeof rawContent.slug === 'string' ? rawContent.slug : undefined;
        const tags = String(rawContent.tags ?? '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        const tagAssocs: Association[] = tags.map((tag) => ({ kind: 'tag', label: tag }));
        const attachmentAssocs = await migrateAttachments(stack, oldAttachments);

        const record: StackRecord = {
          id: old.id,
          typeId: ARTICLE.id,
          content: {
            format: 'markdown',
            title: String(rawContent.title ?? ''),
            text,
            ...(isPublic ? { publishedAt: createdAt.toISOString() } : {})
          },
          createdAt,
          updatedAt,
          version: 1,
          permissions,
          associations: [siteMembership, ...tagAssocs, ...attachmentAssocs]
        };
        await adapter.createRecord(record);

        if (slug) {
          await adapter.createRecord({
            id: `${old.id}-meta`,
            typeId: PAGE_META.id,
            parentId: old.id,
            content: { slug },
            createdAt: updatedAt,
            updatedAt,
            version: 1,
            permissions: [{ access: 'public' }]
          });
        }
      } else if (old.type === 'page') {
        const slug = String(rawContent.slug ?? old.id);
        const attachmentAssocs = await migrateAttachments(stack, oldAttachments);
        const record: StackRecord = {
          id: old.id,
          typeId: PAGE.id,
          parentId: SITE_ID,
          content: {
            format: 'markdown',
            slug,
            title: String(rawContent.title ?? ''),
            text,
            ...(isPublic ? { publishedAt: createdAt.toISOString() } : {})
          },
          createdAt,
          updatedAt,
          version: 1,
          permissions,
          associations: attachmentAssocs
        };
        await adapter.createRecord(record);
        pageIdBySlug.set(slug, old.id);
      } else {
        console.warn(`  [skip] unknown type '${old.type}'`);
        continue;
      }

      created++;
    } catch (e: unknown) {
      console.error(`  ✗ failed: ${e instanceof Error ? e.message : String(e)}`);
      failed++;
    }
  }

  await ensureListingPagesAndMenus(adapter, stack, pageIdBySlug);

  console.info(`\nDone. ${created} created, ${alreadyExisted} already existed, ${failed} failed.`);
  await stack.close();
}

migrate().catch((e) => {
  console.error('Migration aborted:', e);
  process.exit(1);
});
