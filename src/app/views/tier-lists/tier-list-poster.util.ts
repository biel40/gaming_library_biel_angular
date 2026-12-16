import { Videogame } from '../../services/supabase/supabase.service';
import { AnnualTierList, TierId, TierRow } from './tier-list.models';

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

export async function generateTierListPosterBlob(
  list: AnnualTierList,
  gamesById: ReadonlyMap<string, Videogame>,
  options?: { readonly ownerName?: string | null }
): Promise<Blob> {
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
  const headerHeight = 168;
  const footerHeight = 68;
  const rowGap = 18;
  const crestWidth = 152;
  const stagePad = 18;
  const tileW = 140;
  const tileH = 176;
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
  const scale = 2;
  canvas.width = width * scale;
  canvas.height = totalHeight * scale;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo para la imagen');
  }
  ctx.scale(scale, scale);

  // Load images in parallel with CORS fallback
  const imageCache = new Map<string, HTMLImageElement | null>();
  const uniqueUrls = new Set<string>();
  for (const item of rowLayouts) {
    for (const game of item.games) {
      if (game.image_url) uniqueUrls.add(game.image_url);
    }
  }
  await Promise.all(
    Array.from(uniqueUrls).map(async url => {
      const img = await loadCorsImage(url);
      imageCache.set(url, img);
    })
  );

  drawBackdrop(ctx, width, totalHeight);

  const gotyGame = rowLayouts.find(r => r.row.id === 'S')?.games[0] ?? null;
  const totalGames = rowLayouts.reduce((sum, r) => sum + r.games.length, 0);
  drawHeader(ctx, width, list, gotyGame, options?.ownerName ?? null);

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

  drawFooter(ctx, width, totalHeight, totalGames, list.year);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('No se pudo generar el archivo PNG'));
      }
    }, 'image/png');
  });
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
  width: number,
  list: AnnualTierList,
  gotyGame: Videogame | null,
  ownerName: string | null
): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const kicker = ownerName
    ? `RANKING ANUAL · ${list.year} · ${ownerName.toUpperCase()}`
    : `GAMING LIBRARY · RANKING ANUAL ${list.year}`;
  ctx.font = '800 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = '#ffd700';
  ctx.fillText(kicker, width / 2, 46);

  const titleGrad = ctx.createLinearGradient(width * 0.25, 0, width * 0.75, 0);
  titleGrad.addColorStop(0, '#ffffff');
  titleGrad.addColorStop(0.55, '#fff3b0');
  titleGrad.addColorStop(1, '#ff9f1c');
  ctx.font = '900 42px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = titleGrad;
  ctx.fillText(truncateText(ctx, list.title, width - 140), width / 2, 92);

  if (gotyGame?.name) {
    const label = `🏆 GOTY ${list.year}: ${gotyGame.name}`;
    ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const textW = Math.min(ctx.measureText(label).width, width - 220);
    const pillW = textW + 34;
    const pillH = 30;
    const pillX = (width - pillW) / 2;
    const pillY = 124;

    roundedRect(ctx, pillX, pillY, pillW, pillH, 15);
    ctx.fillStyle = 'rgba(255, 215, 0, 0.14)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255, 215, 0, 0.5)';
    ctx.stroke();

    ctx.fillStyle = '#fff3b0';
    ctx.fillText(truncateText(ctx, label, pillW - 24), width / 2, pillY + pillH / 2 + 0.5);
  }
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
  const badgeY = y + Math.max(22, (height - 96) / 2);

  roundedRect(ctx, badgeX, badgeY, badgeSize, badgeSize, 16);
  const badgeGrad = ctx.createLinearGradient(badgeX, badgeY, badgeX + badgeSize, badgeY + badgeSize);
  badgeGrad.addColorStop(0, palette.from);
  badgeGrad.addColorStop(1, palette.to);
  ctx.fillStyle = badgeGrad;
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 34px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = palette.ink;
  ctx.fillText(row.id, badgeX + badgeSize / 2, badgeY + badgeSize / 2 + 1);

  // Tier label below badge
  ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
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
  }
): void {
  const { x, y, w, h, game, img, isGoty, palette } = params;

  ctx.save();
  roundedRect(ctx, x, y, w, h, 12);
  ctx.clip();

  if (img) {
    drawImageCover(ctx, img, x, y, w, h);
  } else {
    const fallbackGrad = ctx.createLinearGradient(x, y, x + w, y + h);
    fallbackGrad.addColorStop(0, `rgba(${palette.rgb}, 0.34)`);
    fallbackGrad.addColorStop(1, '#15192d');
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(x, y, w, h);
  }

  // Bottom vignette for readable title
  const vignette = ctx.createLinearGradient(x, y + h * 0.42, x, y + h);
  vignette.addColorStop(0, 'rgba(7, 9, 18, 0)');
  vignette.addColorStop(0.6, 'rgba(7, 9, 18, 0.78)');
  vignette.addColorStop(1, 'rgba(7, 9, 18, 0.96)');
  ctx.fillStyle = vignette;
  ctx.fillRect(x, y + h * 0.42, w, h * 0.58);

  // Title (up to 2 lines)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = '#ffffff';
  const lines = wrapText(ctx, game.name || 'Juego', w - 16, 2);
  lines.forEach((line, index) => {
    const offsetFromBottom = (lines.length - 1 - index) * 16;
    ctx.fillText(line, x + 8, y + h - 8 - offsetFromBottom);
  });

  if (isGoty) {
    roundedRect(ctx, x + 7, y + 7, 56, 20, 10);
    const goldGrad = ctx.createLinearGradient(x + 7, y + 7, x + 63, y + 27);
    goldGrad.addColorStop(0, '#fff6c2');
    goldGrad.addColorStop(0.5, '#ffd700');
    goldGrad.addColorStop(1, '#ff8c00');
    ctx.fillStyle = goldGrad;
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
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
  totalGames: number,
  year: number
): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = 'rgba(203, 213, 225, 0.58)';
  const label = totalGames === 1 ? '1 juego clasificado' : `${totalGames} juegos clasificados`;
  ctx.fillText(`Gaming Library · Tier List ${year} · ${label}`, width / 2, height - 30);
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

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length === maxLines - 1) {
          const rest = words.slice(words.indexOf(word)).join(' ');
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

function loadCorsImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => {
      resolve(null);
    }, 4000);

    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}
