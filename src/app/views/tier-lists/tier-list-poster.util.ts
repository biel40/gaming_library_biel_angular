import { Videogame } from '../../services/supabase/supabase.service';
import { AnnualTierList, TierId, TierRow } from './tier-list.models';
import { CoverLookup, loadGameCovers } from './tier-list-cover-loader.util';

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const MAX_CANVAS_PIXELS = 16_000_000;
export const WIDE_COVER_RATIO = 1.2;

export interface TierListPoster {
  readonly blob: Blob;
  readonly missingCovers: readonly string[];
}

const GOLD = '#ffca70';
export const TIER_COLORS: Readonly<Record<TierId, string>> = {
  S: '#ffc460',
  A: '#ff878f',
  B: '#bb98ff',
  C: '#6cc1ff',
  D: '#a5b4ca'
};

export function buildPosterFilename(list: AnnualTierList): string {
  const slug = list.title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || `tier-list-${list.year}`}.png`;
}

export function getPosterRows(list: AnnualTierList, gamesById: ReadonlyMap<string, Videogame>) {
  return list.tiers
    .map(row => ({
      row,
      games: row.gameIds
        .map(id => gamesById.get(id))
        .filter((g): g is Videogame => Boolean(g))
    }))
    .filter(entry => entry.games.length > 0);
}

export async function generateTierListPoster(
  list: AnnualTierList,
  gamesById: ReadonlyMap<string, Videogame>,
  options: { readonly ownerName?: string | null; readonly findCoverUrl: CoverLookup }
): Promise<TierListPoster> {
  const activeRows = getPosterRows(list, gamesById);

  if (activeRows.length === 0) {
    throw new Error('No hay juegos en la Tier List para exportar');
  }

  const width = 1200;
  const padX = 48;
  const headerHeight = 148;
  const rowGap = 18;
  const crestWidth = 152;
  const stagePad = 18;
  const tileW = 140;
  const tileH = 187;
  const tileGap = 14;
  const stageInnerWidth = width - padX * 2 - crestWidth - stagePad * 2;
  const colsPerRow = Math.max(1, Math.floor((stageInnerWidth + tileGap) / (tileW + tileGap)));

  const rowLayouts = activeRows.map(entry => {
    const lines = Math.max(1, Math.ceil(entry.games.length / colsPerRow));
    const height = Math.max(150, stagePad * 2 + lines * tileH + (lines - 1) * tileGap);
    return { ...entry, height };
  });

  const boardHeight =
    rowLayouts.reduce((sum, item) => sum + item.height, 0) +
    Math.max(0, rowLayouts.length - 1) * rowGap;
  const totalHeight = headerHeight + boardHeight + 40;

  const canvas = document.createElement('canvas');
  const scale = Math.min(2, Math.sqrt(MAX_CANVAS_PIXELS / (width * totalHeight)));
  canvas.width = Math.floor(width * scale);
  canvas.height = Math.floor(totalHeight * scale);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo para la imagen');
  }
  ctx.scale(scale, scale);

  const games = rowLayouts.flatMap(item => item.games);
  const imageCache = await loadGameCovers(games, options.findCoverUrl);
  const missingCovers = games
    .filter(game => !imageCache.get(game))
    .map(game => game.name || 'Juego');

  ctx.fillStyle = '#101218';
  ctx.fillRect(0, 0, width, totalHeight);

  const gotyGame = rowLayouts.find(r => r.row.id === 'S')?.games[0];
  drawHeader(ctx, {
    width,
    padX,
    list,
    gotyGame,
    ownerName: options.ownerName ?? null,
    totalGames: games.length
  });

  let cursorY = headerHeight;
  for (const item of rowLayouts) {
    drawTierRow(ctx, {
      x: padX,
      y: cursorY,
      width: width - padX * 2,
      height: item.height,
      crestWidth,
      stagePad,
      tileW,
      tileH,
      tileGap,
      colsPerRow,
      row: item.row,
      games: item.games,
      imageCache
    });
    cursorY += item.height + rowGap;
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('No se pudo generar el archivo PNG'));
      }
    }, 'image/png');
  });
  return { blob, missingCovers };
}

export function formatPosterSummary(
  title: string,
  year: number,
  totalGames: number,
  ownerName: string | null
): string {
  const summary = [totalGames === 1 ? '1 juego' : `${totalGames} juegos`];
  if (!title.includes(String(year))) summary.push(String(year));
  if (ownerName && !title.toLowerCase().includes(ownerName.toLowerCase())) summary.push(ownerName);
  return summary.join('  ·  ');
}

function drawHeader(
  ctx: CanvasRenderingContext2D,
  params: {
    readonly width: number;
    readonly padX: number;
    readonly list: AnnualTierList;
    readonly gotyGame?: Videogame;
    readonly ownerName: string | null;
    readonly totalGames: number;
  }
): void {
  const { width, padX, list, gotyGame, ownerName, totalGames } = params;
  const innerWidth = width - padX * 2;
  const awardWidth = 340;
  const titleWidth = gotyGame ? innerWidth - awardWidth - 32 : innerWidth;

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `800 46px ${FONT_STACK}`;
  ctx.fillStyle = '#f5f6fa';
  const title = truncateText(ctx, list.title, titleWidth);
  ctx.fillText(title, padX, 62);

  const summary = formatPosterSummary(title, list.year, totalGames, ownerName);
  ctx.font = `500 18px ${FONT_STACK}`;
  ctx.fillStyle = '#a9b1c0';
  ctx.fillText(truncateText(ctx, summary, titleWidth), padX, 104);

  if (gotyGame) {
    ctx.textAlign = 'right';
    ctx.font = `700 15px ${FONT_STACK}`;
    ctx.fillStyle = GOLD;
    ctx.fillText('★  JUEGO DEL AÑO', width - padX, 58);

    ctx.font = `700 23px ${FONT_STACK}`;
    ctx.fillStyle = '#f5f6fa';
    const lines = wrapText(ctx, gotyGame.name || 'Juego', awardWidth, 2);
    lines.forEach((line, index) => ctx.fillText(line, width - padX, 92 + index * 26));
  }
  ctx.restore();
}

function drawTierRow(
  ctx: CanvasRenderingContext2D,
  params: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly crestWidth: number;
    readonly stagePad: number;
    readonly tileW: number;
    readonly tileH: number;
    readonly tileGap: number;
    readonly colsPerRow: number;
    readonly row: TierRow;
    readonly games: readonly Videogame[];
    readonly imageCache: ReadonlyMap<Videogame, HTMLImageElement | null>;
  }
): void {
  const { x, y, width, height, crestWidth, stagePad, tileW, tileH, tileGap, colsPerRow, row, games, imageCache } =
    params;
  const color = TIER_COLORS[row.id];

  ctx.save();
  roundedRect(ctx, x, y, width, height, 18);
  ctx.fillStyle = '#191c24';
  ctx.fill();

  // Match the subtle tint behind the tier label on the web board.
  const tint = ctx.createLinearGradient(x, y, x + 224, y);
  tint.addColorStop(0, color);
  tint.addColorStop(1, '#191c24');
  ctx.globalAlpha = 0.1;
  ctx.fillStyle = tint;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#2c303a';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x + crestWidth, y + stagePad);
  ctx.lineTo(x + crestWidth, y + height - stagePad);
  ctx.stroke();

  const badgeSize = 62;
  const badgeX = x + (crestWidth - badgeSize) / 2;
  const badgeY = y + (height - 92) / 2;

  roundedRect(ctx, badgeX, badgeY, badgeSize, badgeSize, 16);
  ctx.fillStyle = color;
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 34px ${FONT_STACK}`;
  ctx.fillStyle = '#191923';
  ctx.fillText(row.id, badgeX + badgeSize / 2, badgeY + badgeSize / 2 + 1);

  // Tier label below badge
  ctx.font = `600 14px ${FONT_STACK}`;
  ctx.fillStyle = '#c9ced8';
  ctx.fillText(truncateText(ctx, row.label, crestWidth - 20), x + crestWidth / 2, badgeY + badgeSize + 22);

  ctx.restore();

  // Game tiles
  const startX = x + crestWidth + stagePad;
  const startY = y + stagePad;

  games.forEach((game, idx) => {
    const col = idx % colsPerRow;
    const line = Math.floor(idx / colsPerRow);
    const tileX = startX + col * (tileW + tileGap);
    const tileY = startY + line * (tileH + tileGap);
    const isGoty = row.id === 'S' && idx === 0;
    const img = imageCache.get(game) ?? null;

    drawGameTile(ctx, {
      x: tileX,
      y: tileY,
      w: tileW,
      h: tileH,
      game,
      img,
      isGoty
    });
  });
}

function drawGameTile(
  ctx: CanvasRenderingContext2D,
  params: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly game: Videogame;
    readonly img: HTMLImageElement | null;
    readonly isGoty: boolean;
  }
): void {
  const { x, y, w, h, game, img, isGoty } = params;

  ctx.save();
  roundedRect(ctx, x, y, w, h, 12);
  ctx.clip();

  if (img) {
    drawCoverArt(ctx, img, x, y, w, h);
  } else {
    ctx.fillStyle = '#323744';
    ctx.fillRect(x, y, w, h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${Math.round(w * 0.32)}px ${FONT_STACK}`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.fillText(getInitials(game.name), x + w / 2, y + h * 0.4);
  }

  const vignette = ctx.createLinearGradient(x, y + h * 0.42, x, y + h);
  vignette.addColorStop(0, 'rgba(7, 9, 18, 0)');
  vignette.addColorStop(0.6, 'rgba(7, 9, 18, 0.78)');
  vignette.addColorStop(1, 'rgba(7, 9, 18, 0.96)');
  ctx.fillStyle = vignette;
  ctx.fillRect(x, y + h * 0.42, w, h * 0.58);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.font = `700 13px ${FONT_STACK}`;
  ctx.fillStyle = '#ffffff';
  const lines = wrapText(ctx, game.name || 'Juego', w - 16, 2);
  lines.forEach((line, index) => {
    const offsetFromBottom = (lines.length - 1 - index) * 16;
    ctx.fillText(line, x + 8, y + h - 8 - offsetFromBottom);
  });

  if (isGoty) {
    roundedRect(ctx, x + 7, y + 7, 26, 26, 13);
    ctx.fillStyle = 'rgba(16, 18, 24, 0.9)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 16px ${FONT_STACK}`;
    ctx.fillStyle = GOLD;
    ctx.fillText('★', x + 20, y + 20);
  }

  ctx.restore();

  // Tile border
  roundedRect(ctx, x, y, w, h, 12);
  ctx.lineWidth = isGoty || game.hall_of_fame ? 2 : 1;
  ctx.strokeStyle = isGoty || game.hall_of_fame ? GOLD : 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();
}

function drawCoverArt(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const ratio = img.naturalWidth / img.naturalHeight;
  if (ratio <= WIDE_COVER_RATIO) {
    drawImageCover(ctx, img, x, y, w, h);
    return;
  }

  drawBlurredCover(ctx, img, x, y, w, h);
  const artH = Math.max(w / ratio, h * 0.6);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y + (h - artH) * 0.4, w, artH);
  ctx.clip();
  drawImageCover(ctx, img, x, y + (h - artH) * 0.4, w, artH);
  ctx.restore();
}

function drawBlurredCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const thumb = document.createElement('canvas');
  thumb.width = 24;
  thumb.height = Math.max(1, Math.round((24 * h) / w));
  const thumbCtx = thumb.getContext('2d');
  if (!thumbCtx) return;
  thumbCtx.imageSmoothingQuality = 'high';
  drawImageCover(thumbCtx, img, 0, 0, thumb.width, thumb.height);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(thumb, x, y, w, h);
  ctx.restore();
}

export function getInitials(name: string | undefined): string {
  const words = (name ?? '').match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.slice(0, 2).map(word => word.charAt(0).toUpperCase()).join('') || '?';
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const boxRatio = w / h;
  let drawW = w;
  let drawH = h;
  let offsetX = x;
  let offsetY = y;

  if (imgRatio > boxRatio) {
    drawW = h * imgRatio;
    offsetX = x - (drawW - w) / 2;
  } else {
    drawH = w / imgRatio;
    offsetY = y - (drawH - h) / 2;
  }

  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const [index, word] of words.entries()) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length === maxLines - 1) {
          const rest = words.slice(index).join(' ');
          lines.push(truncateText(ctx, rest, maxWidth));
          return lines;
        }
      }
      current = truncateText(ctx, word, maxWidth);
    }
  }

  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}
