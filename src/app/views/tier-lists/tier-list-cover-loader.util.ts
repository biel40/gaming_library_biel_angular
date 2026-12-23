export interface CoverAttempt {
  readonly url: string;
  readonly cache: RequestCache;
}

type CoverDecoder = (blob: Blob) => Promise<HTMLImageElement>;

const ATTEMPT_TIMEOUT_MS = 8000;
const MAX_PARALLEL_COVERS = 8;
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

export async function loadCoverImages(
  urls: Iterable<string>,
  load: (url: string) => Promise<HTMLImageElement | null> = loadCoverImage
): Promise<ReadonlyMap<string, HTMLImageElement | null>> {
  const pending = Array.from(new Set(urls));
  const covers = new Map<string, HTMLImageElement | null>();

  const worker = async (): Promise<void> => {
    for (let url = pending.shift(); url !== undefined; url = pending.shift()) {
      covers.set(url, await load(url));
    }
  };

  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_COVERS, pending.length) }, worker));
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
