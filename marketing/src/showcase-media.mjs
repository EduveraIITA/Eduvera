import digests from './showcase-media.json' with { type: 'json' };

/** @param {string} path */
export function showcaseUrl(path) {
  const hash = digests[path];
  if (!hash) throw new Error(`Missing showcase media digest for ${path}`);
  return `${path}?v=${hash.slice(0, 12)}`;
}
