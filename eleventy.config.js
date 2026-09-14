import {
  haverstack,
  renderBody,
  load as loadStack,
  resolve as resolveStack,
  collectAssets
} from '@haverstack/eleventy';
import { openStack, site } from './scripts/open-stack.mjs';

const DATE_FORMAT = {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'America/New_York'
};
const DATE_TIME_FORMAT = { ...DATE_FORMAT, hour: 'numeric', minute: 'numeric', second: 'numeric' };
const ASSET_DIR = '_stack-assets';
const SLUG_STRATEGY = 'title';

export default async function (eleventyConfig) {
  // Object form so static/'s *contents* land at the output root
  // (build/tailwind.min.css) — every template references assets there
  // (/tailwind.min.css, /prism.js, /favicon.ico, ...). The bare-string form
  // `addPassthroughCopy('static')` preserves the folder name instead
  // (build/static/tailwind.min.css), which every such link 404s against.
  eleventyConfig.addPassthroughCopy({ static: '/' });

  const stack = await openStack();

  // The plugin resolves body-embedded filenames (images, and video/audio —
  // see the transform below) to their staged asset path internally, per
  // page, during its own render — that map isn't exposed to the host
  // config. `haverstackMarkdown` renders a record's body *outside* its own
  // page (for the ephemera index's inline listing), so it needs the same
  // filename → asset-path map itself. Re-running load/resolve/collectAssets
  // here builds it — cheap (metadata queries, no re-fetching bytes) and
  // reads the same stack snapshot the plugin's own call below will.
  const index = await loadStack(stack, { site });
  const resolvedSite = resolveStack(index, { slugStrategy: SLUG_STRATEGY });
  const { embedsByRecord } = collectAssets(resolvedSite, index, ASSET_DIR);

  eleventyConfig.addFilter('isoDate', (d) => new Date(d).toISOString());
  eleventyConfig.addFilter('dateDisplay', (d) =>
    new Date(d).toLocaleDateString('en-US', DATE_FORMAT)
  );
  eleventyConfig.addFilter('dateTimeDisplay', (d) =>
    new Date(d).toLocaleDateString('en-US', DATE_TIME_FORMAT)
  );
  eleventyConfig.addFilter('haverstackTags', (associations) =>
    (associations ?? []).filter((a) => a.kind === 'tag').map((a) => a.label)
  );
  // Renders a record's raw markdown/plain text outside of its own page —
  // used for the ephemera index, which shows each note's full body inline.
  eleventyConfig.addFilter('haverstackMarkdown', (text, format, recordId) =>
    renderBody(text ?? '', format, embedsByRecord.get(recordId))
  );

  // The plugin's markdown sanitizer has no <video>/<audio> in its tag
  // allowlist, so a video embed is migrated as `![](filename)` (see
  // scripts/migrate.ts's rewriteVideoEmbeds) and rendered as a plain
  // <img> pointing at the staged asset. Swap it back to a real <video>
  // here, after the plugin's own render, based on the file extension.
  const VIDEO_IMG = /<img src="([^"]+\.(?:mp4|webm|mov))" alt="[^"]*"\s*\/?>/g;
  eleventyConfig.addTransform('video-embeds', (content, outputPath) => {
    if (!outputPath || !outputPath.endsWith('.html')) return content;
    return content.replace(
      VIDEO_IMG,
      (_match, src) =>
        `<video controls loop preload="metadata" src="${src}">Your browser does not support the HTML5 video tag.</video>`
    );
  });

  eleventyConfig.addPlugin(haverstack, {
    stack,
    site,
    assetDir: ASSET_DIR,
    slugStrategy: SLUG_STRATEGY,
    templates: {
      base: 'cuibonobo-base',
      listing: 'cuibonobo-listing',
      'listing-inline': 'cuibonobo-listing-inline',
      article: 'cuibonobo-article',
      post: 'cuibonobo-post',
      home: 'cuibonobo-home'
    }
  });

  return {
    dir: { input: 'src', output: 'build', includes: '_includes' }
  };
}
