import { Videogame } from '../../services/supabase/supabase.service';
import { AnnualTierList, TierId, TierRow } from './tier-list.models';
import { loadCoverImages } from './tier-list-cover-loader.util';
import { computeTierListStats } from './tier-list.utils';

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const MAX_CANVAS_PIXELS = 16_000_000;
const WIDE_COVER_RATIO = 1.2;

export interface TierListPoster {
  readonly blob: Blob;
  readonly missingCovers: readonly string[];
}

interface TierPalette {
  readonly from: string;
  readonly to: string;
  readonly ink: string;
  readonly rgb: string;
}

const TIER_PALETTES: Record<TierId, TierPalette> = {
  S: { from: '#fff1a8', to: '#ff9f1c', ink: '#2c1a00', rgb: '255, 208, 0' },
  A: { from: '#ff4b6e', to: '#ff7b54', ink: '#ffffff', rgb: '255, 82, 119' },
  B: { from: '#a855f7', to: '#ec4899', ink: '#ffffff', rgb: '168, 85, 247' },
  C: { from: '#38bdf8', to: '#2563eb', ink: '#ffffff', rgb: '56, 189, 248' },
  D: { from: '#94a3b8', to: '#475569', ink: '#ffffff', rgb: '148, 163, 184' }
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

export async function generateTierListPoster(
  list: AnnualTierList,
  gamesById: ReadonlyMap<string, Videogame>,
  options?: { readonly ownerName?: string | null }
): Promise<TierListPoster> {
  const activeRows = list.tiers
    .map(row => ({
      row,
      games: row.gameIds
        .map(id => gamesById.get(id))
        .filter((g): g is Videogame => Boolean(g))
    }))
    .filter(entry => entry.games.length > 0);

  if (activeRows.length === 0) {
    throw new Error('No hay juegos en la Tier List para exportar');
  }

  const width = 1200;
  const padX = 48;
  const headerHeight = 292;
  const footerHeight = 68;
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
  const totalHeight = headerHeight + boardHeight + footerHeight;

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
  const imageCache = await loadCoverImages(
    games.map(game => game.image_url).filter((url): url is string => Boolean(url))
  );
  const missingCovers = games
    .filter(game => !game.image_url || !imageCache.get(game.image_url))
    .map(game => game.name || 'Juego');

  drawBackdrop(ctx, width, totalHeight);

  const gotyGame = rowLayouts.find(r => r.row.id === 'S')?.games[0] ?? null;
  const stats = computeTierListStats(list, gamesById);
  drawHeader(ctx, {
    width,
    height: headerHeight,
    padX,
    list,
    gotyGame,
    gotyImage: gotyGame?.image_url ? imageCache.get(gotyGame.image_url) ?? null : null,
    ownerName: options?.ownerName ?? null,
    totalGames: games.length,
    averageScore: stats.averageScore,
    segments: rowLayouts.map(item => ({ id: item.row.id, count: item.games.length }))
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

  drawFooter(ctx, width, totalHeight, list.year);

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

function drawBackdrop(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#13162a');
  bg.addColorStop(0.5, '#181e38');
  bg.addColorStop(1, '#0f1324');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  drawGlowOrb(ctx, 140, 90, 320, 'rgba(255, 208, 0, 0.16)');
  drawGlowOrb(ctx, width - 120, height * 0.4, 300, 'rgba(255, 82, 119, 0.12)');
  drawGlowOrb(ctx, width * 0.35, height - 100, 340, 'rgba(168, 85, 247, 0.12)');
}

function drawGlowOrb(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string
): void {
  const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
  grad.addColorStop(0, color);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function drawHeader(
  ctx: CanvasRenderingContext2D,
  params: {
    readonly width: number;
    readonly height: number;
    readonly padX: number;
    readonly list: AnnualTierList;
    readonly gotyGame: Videogame | null;
    readonly gotyImage: HTMLImageElement | null;
    readonly ownerName: string | null;
    readonly totalGames: number;
    readonly averageScore: number | null;
    readonly segments: readonly { readonly id: TierId; readonly count: number }[];
  }
): void {
  const { width, height, padX, list, gotyGame, gotyImage, ownerName, totalGames, averageScore, segments } = params;
  const coverW = 156;
  const coverH = 208;
  const coverX = width - padX - coverW;
  const coverY = 40;
  const textWidth = gotyGame ? coverX - padX - 44 : width - padX * 2;

  if (gotyImage) {
    drawHeroBackdrop(ctx, gotyImage, width, height);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const kicker = ownerName
    ? `RANKING ANUAL · ${list.year} · ${ownerName.toUpperCase()}`
    : `GAMING LIBRARY · RANKING ANUAL ${list.year}`;
  ctx.font = `800 15px ${FONT_STACK}`;
  ctx.fillStyle = '#ffd700';
  ctx.fillText(truncateText(ctx, kicker, textWidth), padX, 56);

  const titleGrad = ctx.createLinearGradient(padX, 0, padX + textWidth * 0.8, 0);
  titleGrad.addColorStop(0, '#ffffff');
  titleGrad.addColorStop(0.55, '#fff3b0');
  titleGrad.addColorStop(1, '#ff9f1c');
  ctx.font = `900 54px ${FONT_STACK}`;
  ctx.fillStyle = titleGrad;
  ctx.fillText(truncateText(ctx, list.title, textWidth), padX, 102);

  if (gotyGame) {
    ctx.font = `800 13px ${FONT_STACK}`;
    ctx.fillStyle = 'rgba(255, 215, 0, 0.85)';
    ctx.fillText(`JUEGO DEL AÑO ${list.year}`, padX, 152);
    ctx.font = `800 24px ${FONT_STACK}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(truncateText(ctx, gotyGame.name || 'Juego', textWidth), padX, 178);
  }

  const summary = [totalGames === 1 ? '1 juego' : `${totalGames} juegos`];
  if (averageScore !== null) summary.push(`Nota media ${averageScore}`);
  ctx.font = `600 15px ${FONT_STACK}`;
  ctx.fillStyle = 'rgba(226, 232, 240, 0.82)';
  ctx.fillText(summary.join('  ·  '), padX, 212);

  drawDistribution(ctx, padX, 230, textWidth, 18, segments);

  if (gotyGame) {
    drawGameTile(ctx, {
      x: coverX,
      y: coverY,
      w: coverW,
      h: coverH,
      game: gotyGame,
      img: gotyImage,
      isGoty: true,
      palette: TIER_PALETTES.S,
      showTitle: !gotyImage
    });
  }
}

function drawHeroBackdrop(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  width: number,
  height: number
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  ctx.globalAlpha = 0.42;
  drawBlurredCover(ctx, img, 0, 0, width, height);
  ctx.globalAlpha = 1;
  const fade = ctx.createLinearGradient(0, 0, 0, height);
  fade.addColorStop(0, 'rgba(19, 22, 42, 0.35)');
  fade.addColorStop(1, 'rgba(20, 24, 45, 1)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function drawDistribution(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  segments: readonly { readonly id: TierId; readonly count: number }[]
): void {
  const gap = 4;
  const minWidth = 26;
  const total = segments.reduce((sum, segment) => sum + segment.count, 0);
  const flexible = width - gap * (segments.length - 1) - minWidth * segments.length;
  let cursor = x;

  ctx.save();
  ctx.textAlign = 'center';
  ctx.font = `900 11px ${FONT_STACK}`;
  for (const segment of segments) {
    const palette = TIER_PALETTES[segment.id];
    const segmentWidth = minWidth + (flexible * segment.count) / total;
    const fill = ctx.createLinearGradient(cursor, y, cursor + segmentWidth, y);
    fill.addColorStop(0, palette.from);
    fill.addColorStop(1, palette.to);
    roundedRect(ctx, cursor, y, segmentWidth, height, 6);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.fillStyle = palette.ink;
    ctx.fillText(segment.id, cursor + segmentWidth / 2, y + height / 2 + 0.5);
    cursor += segmentWidth + gap;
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
    readonly imageCache: ReadonlyMap<string, HTMLImageElement | null>;
  }
): void {
  const { x, y, width, height, crestWidth, stagePad, tileW, tileH, tileGap, colsPerRow, row, games, imageCache } =
    params;
  const palette = TIER_PALETTES[row.id];

  // Outer row card
  ctx.save();
  roundedRect(ctx, x, y, width, height, 20);
  ctx.fillStyle = row.id === 'S' ? 'rgba(26, 24, 42, 0.92)' : 'rgba(18, 23, 42, 0.86)';
  ctx.fill();
  ctx.lineWidth = row.id === 'S' ? 1.5 : 1;
  ctx.strokeStyle = `rgba(${palette.rgb}, ${row.id === 'S' ? 0.58 : 0.34})`;
  ctx.stroke();

  // Clip interior for crest tint
  ctx.clip();

  const crestGrad = ctx.createLinearGradient(x, y, x + crestWidth, y + height);
  crestGrad.addColorStop(0, `rgba(${palette.rgb}, 0.2)`);
  crestGrad.addColorStop(1, `rgba(${palette.rgb}, 0.04)`);
  ctx.fillStyle = crestGrad;
  ctx.fillRect(x, y, crestWidth, height);

  ctx.beginPath();
  ctx.moveTo(x + crestWidth, y);
  ctx.lineTo(x + crestWidth, y + height);
  ctx.lineWidth = 1;
  ctx.strokeStyle = `rgba(${palette.rgb}, 0.24)`;
  ctx.stroke();

  // Metallic letter emblem
  const badgeSize = 62;
  const badgeX = x + (crestWidth - badgeSize) / 2;
  const badgeY = y + (height - 92) / 2;

  roundedRect(ctx, badgeX, badgeY, badgeSize, badgeSize, 16);
  const badgeGrad = ctx.createLinearGradient(badgeX, badgeY, badgeX + badgeSize, badgeY + badgeSize);
  badgeGrad.addColorStop(0, palette.from);
  badgeGrad.addColorStop(1, palette.to);
  ctx.fillStyle = badgeGrad;
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 34px ${FONT_STACK}`;
  ctx.fillStyle = palette.ink;
  ctx.fillText(row.id, badgeX + badgeSize / 2, badgeY + badgeSize / 2 + 1);

  // Tier label below badge
  ctx.font = `700 13px ${FONT_STACK}`;
  ctx.fillStyle = '#f8fafc';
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
    const img = game.image_url ? imageCache.get(game.image_url) ?? null : null;

    drawGameTile(ctx, {
      x: tileX,
      y: tileY,
      w: tileW,
      h: tileH,
      game,
      img,
      isGoty,
      palette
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
    readonly palette: TierPalette;
    readonly showTitle?: boolean;
  }
): void {
  const { x, y, w, h, game, img, isGoty, palette, showTitle = true } = params;

  ctx.save();
  roundedRect(ctx, x, y, w, h, 12);
  ctx.clip();

  if (img) {
    drawCoverArt(ctx, img, x, y, w, h);
  } else {
    const fallbackGrad = ctx.createLinearGradient(x, y, x + w, y + h);
    fallbackGrad.addColorStop(0, `rgba(${palette.rgb}, 0.34)`);
    fallbackGrad.addColorStop(1, '#15192d');
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(x, y, w, h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${Math.round(w * 0.32)}px ${FONT_STACK}`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.fillText(getInitials(game.name), x + w / 2, y + h * 0.4);
  }

  if (showTitle) {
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
  }

  if (isGoty && showTitle) {
    roundedRect(ctx, x + 7, y + 7, 56, 20, 10);
    const goldGrad = ctx.createLinearGradient(x + 7, y + 7, x + 63, y + 27);
    goldGrad.addColorStop(0, '#fff6c2');
    goldGrad.addColorStop(0.5, '#ffd700');
    goldGrad.addColorStop(1, '#ff8c00');
    ctx.fillStyle = goldGrad;
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 10px ${FONT_STACK}`;
    ctx.fillStyle = '#2b1800';
    ctx.fillText('★ GOTY', x + 35, y + 17.5);
  }

  ctx.restore();

  // Tile border
  roundedRect(ctx, x, y, w, h, 12);
  ctx.lineWidth = isGoty || game.hall_of_fame ? 2 : 1;
  ctx.strokeStyle =
    isGoty || game.hall_of_fame ? 'rgba(255, 215, 0, 0.9)' : 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  year: number
): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 13px ${FONT_STACK}`;
  ctx.fillStyle = 'rgba(203, 213, 225, 0.58)';
  ctx.fillText(`Gaming Library · Tier List ${year}`, width / 2, height - 30);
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

function getInitials(name: string | undefined): string {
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
