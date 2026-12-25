import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCoverAttempts, loadCoverImage, loadGameCovers } from './tier-list-cover-loader.util';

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

  it('recovers a blocked cover when both direct requests and the proxy fail', async () => {
    const game = { name: 'Pokémon Legends: Z-A', image_url: 'https://images8.alphacoders.com/139/1396965.png' };
    const igdb = 'https://images.igdb.com/igdb/image/upload/t_cover_big/co9wzc.jpg';
    const image = new Image();
    const fetchMock = vi.fn(async (url: string) => {
      if (url === game.image_url) throw new TypeError('Failed to fetch');
      if (url.startsWith('https://wsrv.nl/')) return new Response(null, { status: 400 });
      return okResponse();
    });
    vi.stubGlobal('fetch', fetchMock);
    const lookup = vi.fn(async () => igdb);
    const covers = await loadGameCovers([game], lookup, url => loadCoverImage(url, async () => image));

    expect(lookup).toHaveBeenCalledWith(game.name);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      game.image_url, game.image_url, expect.stringContaining('wsrv.nl'), igdb.replace('big/', 'big_2x/')
    ]);
    expect(covers.get(game)).toBe(image);
  });

  it('isolates failed lookups and resolves shared broken URLs by title without retrying a failed URL', async () => {
    const games = ['Offline', 'Same URL', 'Unknown', 'Found', 'Found'].map(name => ({ name, image_url: COVER }));
    const image = new Image();
    const lookup = vi.fn(async (title: string) => {
      if (title === 'Offline') throw new Error('IGDB unavailable');
      if (title === 'Same URL') return COVER;
      return title === 'Found' ? 'https://covers.example/found.jpg' : null;
    });
    const load = vi.fn(async (url: string) => url === COVER ? null : image);
    const covers = await loadGameCovers(games, lookup, load);

    expect(games.map(game => covers.get(game))).toEqual([null, null, null, image, image]);
    expect(load).toHaveBeenCalledTimes(2);
    expect(lookup).toHaveBeenCalledTimes(4);
  });

  it('loads each working URL once with bounded parallelism and skips title searches', async () => {
    let active = 0;
    let peak = 0;
    const urls = Array.from({ length: 30 }, (_, i) => `https://covers.example/${i}.jpg`);
    const games = [...urls, urls[0]].map(image_url => ({ name: 'Game', image_url }));
    const lookup = vi.fn();
    const load = vi.fn(async () => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return new Image();
    });
    const covers = await loadGameCovers(games, lookup, load);

    expect(covers.size).toBe(31);
    expect(load).toHaveBeenCalledTimes(30);
    expect(lookup).not.toHaveBeenCalled();
    expect(peak).toBeLessThanOrEqual(8);
  });
});
