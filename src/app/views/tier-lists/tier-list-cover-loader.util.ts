import type { Videogame } from '../../services/supabase/supabase.service';

export interface CoverAttempt {
  readonly url: string;
  readonly cache: RequestCache;
}

type CoverDecoder = (blob: Blob) => Promise<HTMLImageElement>;
export type CoverLookup = (title: string) => Promise<string | null>;

const ATTEMPT_TIMEOUT_MS = 8000;
const MAX_PARALLEL_COVERS = 8;
const MAX_PARALLEL_LOOKUPS = 2;
const PROXY_BASE_URL = 'https://wsrv.nl/';
const IGDB_COVER_SEGMENT = '/t_cover_big/';

/**
 * Covers already shown in the page may be cached without CORS headers, which makes a
 * later CORS read fail. The 'reload' attempt bypasses that entry, and the proxy covers
 * hosts that never send CORS headers.
 */
export function buildCoverAttempts(rawUrl: string): readonly CoverAttempt[] {
  const url = rawUrl.trim();
  if (!url) return [];

  let parsed: URL;
  try {
    parsed = new URL(url, document.baseURI);
  } catch {
    return [];
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return [{ url: parsed.href, cache: 'default' }];
  }

  const attempts: CoverAttempt[] = [];
  if (parsed.hostname === 'images.igdb.com' && parsed.pathname.includes(IGDB_COVER_SEGMENT)) {
    attempts.push({
      url: parsed.href.replace(IGDB_COVER_SEGMENT, '/t_cover_big_2x/'),
      cache: 'default'
    });
  }

  attempts.push({ url: parsed.href, cache: 'default' }, { url: parsed.href, cache: 'reload' });

  if (parsed.origin !== window.location.origin) {
    const params = new URLSearchParams({ url: parsed.href, w: '720', output: 'webp' });
    attempts.push({ url: `${PROXY_BASE_URL}?${params.toString()}`, cache: 'default' });
  }

  return attempts;
}

export async function loadCoverImage(
  url: string,
  decode: CoverDecoder = decodeCover
): Promise<HTMLImageElement | null> {
  for (const attempt of buildCoverAttempts(url)) {
    try {
      return await decode(await fetchCover(attempt));
    } catch {
      continue;
    }
  }
  return null;
}

export async function loadGameCovers(
  games: readonly Videogame[],
  findCoverUrl: CoverLookup,
  load: (url: string) => Promise<HTMLImageElement | null> = loadCoverImage
): Promise<ReadonlyMap<Videogame, HTMLImageElement | null>> {
  const urls = games.map(game => game.image_url?.trim()).filter((url): url is string => !!url);
  const originals = await loadCoverImages(urls, load);
  const covers = new Map<Videogame, HTMLImageElement | null>();
  const missing = new Map<Videogame, string>();
  for (const game of games) {
    const url = game.image_url?.trim();
    const image = url ? originals.get(url) : null;
    covers.set(game, image ?? null);
    const title = game.name?.trim();
    if (!image && title && url && /^(https?:)?\/\//i.test(url)) {
      missing.set(game, title);
    }
  }

  if (!missing.size) return covers;

  // Games sharing a broken URL may need different replacements.
  const replacements = await loadCoverImages(missing.values(), async title => {
    try {
      const url = await findCoverUrl(title);
      if (!url) return null;
      if (originals.has(url)) return originals.get(url) ?? null;
      return await load(url);
    } catch {
      return null;
    }
  }, MAX_PARALLEL_LOOKUPS);
  for (const [game, title] of missing) {
    covers.set(game, replacements.get(title) ?? null);
  }
  return covers;
}

export async function loadCoverImages(
  keys: Iterable<string>,
  load: (key: string) => Promise<HTMLImageElement | null> = loadCoverImage,
  limit = MAX_PARALLEL_COVERS
): Promise<ReadonlyMap<string, HTMLImageElement | null>> {
  const pending = Array.from(new Set(keys));
  const covers = new Map<string, HTMLImageElement | null>();

  const worker = async (): Promise<void> => {
    for (let key = pending.shift(); key !== undefined; key = pending.shift()) {
      covers.set(key, await load(key));
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, pending.length) }, worker));
  return covers;
}

async function fetchCover(attempt: CoverAttempt): Promise<Blob> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);
  try {
    const response = await fetch(attempt.url, {
      mode: 'cors',
      credentials: 'omit',
      cache: attempt.cache,
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`Cover request failed: ${response.status}`);
    return await response.blob();
  } finally {
    clearTimeout(timer);
  }
}

function decodeCover(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new Error('Cover has no intrinsic size'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Cover could not be decoded'));
    };
    img.src = objectUrl;
  });
}
