import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCoverAttempts, loadCoverImage, loadCoverImages } from './tier-list-cover-loader.util';

const COVER = 'https://covers.example/game.jpg?size=big&v=2';
const okResponse = (): Response => new Response(new Blob(['image']));

describe('tier list cover loader', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('bypasses the cache and then falls back to an encoded proxy URL', () => {
    const attempts = buildCoverAttempts(COVER);

    expect(attempts.map(a => a.cache)).toEqual(['default', 'reload', 'default']);
    expect(new URL(attempts[2].url).searchParams.get('url')).toBe(COVER);
  });

  it('tries the high resolution IGDB cover first and keeps the original as fallback', () => {
    const url = 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg';
    const attempts = buildCoverAttempts(url);

    expect(attempts[0].url).toContain('/t_cover_big_2x/co1.jpg');
    expect(attempts[1].url).toBe(url);
  });

  it('never sends inline or same-origin images to the proxy', () => {
    expect(buildCoverAttempts('data:image/png;base64,AAAA')).toHaveLength(1);
    expect(buildCoverAttempts('/assets/cover.png').some(a => a.url.includes('wsrv.nl'))).toBe(false);
    expect(buildCoverAttempts('  ')).toEqual([]);
  });

  it('recovers when the cached response is blocked by CORS', async () => {
    const image = new Image();
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.cache !== 'reload') throw new TypeError('Failed to fetch');
      return okResponse();
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(await loadCoverImage(COVER, async () => image)).toBe(image);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('continues when a response is not a valid image and returns null once exhausted', async () => {
    const fetchMock = vi.fn(async () => okResponse());
    vi.stubGlobal('fetch', fetchMock);

    const result = await loadCoverImage(COVER, async () => {
      throw new Error('not an image');
    });

    expect(result).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('loads every unique cover with bounded parallelism', async () => {
    let active = 0;
    let peak = 0;
    const urls = Array.from({ length: 30 }, (_, i) => `https://covers.example/${i}.jpg`);

    const covers = await loadCoverImages([...urls, urls[0]], async () => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return null;
    });

    expect(covers.size).toBe(30);
    expect(peak).toBeLessThanOrEqual(8);
  });
});
