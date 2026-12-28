import {
  RECAP_CANVAS_HEIGHT,
  RECAP_CANVAS_WIDTH,
  type PlayerSessionRecap,
  type RecapMatchItem,
  type RecapVibeKey,
  type ShareCardOptions,
} from '$shared/recap/types';

export interface RecapRenderLabels {
  sportPillLabel: string;
  formatLabel: string;
  vibeTitle: string;
  vibeSubtitle: string;
  winRateLabel: string;
  matchesLabel: string;
  recordLabel: string;
  pointsLabel: string;
  americanoPtsLabel: string;
  diffLabel: string;
  avgLabel: string;
  setsRecordLabel: string;
  setDiffLabel: string;
  gamesRecordLabel: string;
  gameDiffLabel: string;
  bestDuoLabel: string;
  clutchLabel: string;
  biggestWinLabel: string;
  ofPlayersLabel: string;
  streakText: string | null;
  officialCardLabel: string;
  matchColLabel: string;
  courtColLabel: string;
  scoreColLabel: string;
  resultColLabel: string;
  winWord: string;
  lossWord: string;
  drawWord: string;
  perGameLabel: string;
  moreMatchesLabel: (n: number) => string;
}

const FONT_FAMILY =
  '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

const W = RECAP_CANVAS_WIDTH;
const H = RECAP_CANVAS_HEIGHT;

export async function ensureRecapFontsReady(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  try {
    await Promise.allSettled([
      document.fonts.load('600 32px "Plus Jakarta Sans"'),
      document.fonts.load('700 48px "Plus Jakarta Sans"'),
      document.fonts.load('800 120px "Plus Jakarta Sans"'),
    ]);
    await document.fonts.ready;
  } catch {
    // Fallback gracefully to system sans-serif
  }
}

function setFont(ctx: CanvasRenderingContext2D, weight: number, size: number) {
  ctx.font = `${weight} ${size}px ${FONT_FAMILY}`;
}

function fitCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = `${text.slice(0, mid).trimEnd()}${ellipsis}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? `${text.slice(0, lo).trimEnd()}${ellipsis}` : ellipsis;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
    } else {
      if (!current) {
        lines.push(fitCanvasText(ctx, word, maxWidth));
      } else {
        lines.push(current);
        current = word;
      }
      if (lines.length === maxLines - 1) {
        const rest = [current, ...words.slice(i + 1)].filter(Boolean).join(' ');
        lines.push(fitCanvasText(ctx, rest, maxWidth));
        return lines;
      }
    }
  }
  if (current) lines.push(fitCanvasText(ctx, current, maxWidth));
  return lines.slice(0, maxLines);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawShuttleIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, size * 0.09);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Feathers fan
  ctx.beginPath();
  ctx.moveTo(0, -size * 0.48);
  ctx.lineTo(size * 0.42, size * 0.16);
  ctx.lineTo(-size * 0.42, size * 0.16);
  ctx.closePath();
  ctx.fill();

  // Cork base
  ctx.beginPath();
  ctx.arc(0, size * 0.34, size * 0.17, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawPadelBallIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.5, size * 0.1);
  const r = size * 0.42;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();

  // Padel/tennis seam arcs
  ctx.beginPath();
  ctx.arc(-r * 0.72, 0, r * 0.65, -Math.PI * 0.36, Math.PI * 0.36);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(r * 0.72, 0, r * 0.65, Math.PI * 0.64, Math.PI * 1.36);
  ctx.stroke();
  ctx.restore();
}

function drawSportMark(
  ctx: CanvasRenderingContext2D,
  sport: PlayerSessionRecap['sport'],
  cx: number,
  cy: number,
  size: number,
  color: string,
) {
  if (sport === 'padel') {
    drawPadelBallIcon(ctx, cx, cy, size, color);
  } else {
    drawShuttleIcon(ctx, cx, cy, size, color);
  }
}

function formatDiff(diff: number): string {
  if (diff > 0) return `+${diff}`;
  if (diff < 0) return `−${Math.abs(diff)}`;
  return '0';
}

function formatShortDate(iso: string, locale: 'id' | 'en'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale === 'id' ? 'id-ID' : 'en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
      .format(d)
      .toUpperCase();
  } catch {
    return iso.slice(0, 10);
  }
}

function formatRecord(recap: PlayerSessionRecap, locale: 'id' | 'en'): string {
  const w = locale === 'id' ? 'M' : 'W';
  const l = locale === 'id' ? 'K' : 'L';
  const d = locale === 'id' ? 'S' : 'D';
  if (recap.draws > 0) {
    return `${recap.wins}${w}–${recap.draws}${d}–${recap.losses}${l}`;
  }
  return `${recap.wins}${w}–${recap.losses}${l}`;
}

function formatCompactRecord(recap: PlayerSessionRecap): string {
  if (recap.draws > 0) {
    return `${recap.wins}–${recap.draws}–${recap.losses}`;
  }
  return `${recap.wins}–${recap.losses}`;
}

function formatMatchChip(m: RecapMatchItem, isTourney: boolean): string {
  const score = m.setScoreLabel ?? `${m.pointsFor}-${m.pointsAgainst}`;
  return isTourney ? `${m.outcome} ${score}` : score;
}

function buildMetaLine(
  recap: PlayerSessionRecap,
  labels: RecapRenderLabels,
  locale: 'id' | 'en',
): string {
  const parts = [
    labels.sportPillLabel,
    formatShortDate(recap.sessionDateIso, locale),
    labels.formatLabel.toUpperCase(),
  ];
  if (recap.durationMinutes !== null) {
    parts.push(`${recap.durationMinutes}M`);
  }
  return parts.filter(Boolean).join(' · ');
}

function getHighlightParts(
  recap: PlayerSessionRecap,
  labels: RecapRenderLabels,
  locale: 'id' | 'en',
): { kicker: string; value: string; isFallback?: boolean } {
  const isTourney = recap.scoringMode === 'padel_tournament';
  if (recap.bestPartner) {
    return {
      kicker: labels.bestDuoLabel,
      value: `${recap.bestPartner.displayName} (${recap.bestPartner.wins}${locale === 'id' ? 'M' : 'W'})`,
    };
  }
  if (recap.clutchestWin) {
    return {
      kicker: labels.clutchLabel,
      value:
        recap.clutchestWin.scoreLabel ??
        `${recap.clutchestWin.pointsFor}–${recap.clutchestWin.pointsAgainst}`,
    };
  }
  if (recap.biggestWin) {
    return {
      kicker: labels.biggestWinLabel,
      value: recap.biggestWin.scoreLabel
        ? `${recap.biggestWin.scoreLabel} (+${recap.biggestWin.margin})`
        : `${recap.biggestWin.pointsFor}–${recap.biggestWin.pointsAgainst} (+${recap.biggestWin.margin})`,
    };
  }
  if (isTourney) {
    const gw = recap.gamesWon ?? 0;
    const gl = recap.gamesLost ?? 0;
    const gd = recap.gameDiff ?? 0;
    return {
      kicker: labels.gamesRecordLabel,
      value: `${gw}–${gl} (${formatDiff(gd)})`,
    };
  }
  return {
    kicker: labels.avgLabel,
    value: `${recap.avgPointsPerMatch.toFixed(1)} ${labels.perGameLabel}`,
    isFallback: true,
  };
}

function buildHighlightLine(
  recap: PlayerSessionRecap,
  labels: RecapRenderLabels,
  locale: 'id' | 'en',
): string {
  const parts = getHighlightParts(recap, labels, locale);
  return parts.isFallback ? parts.value : `${parts.kicker}: ${parts.value}`;
}

function setSoftShadow(
  ctx: CanvasRenderingContext2D,
  enabled: boolean,
  color = 'rgba(0,0,0,0.62)',
  blur = 22,
  offsetY = 6,
) {
  if (enabled) {
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = offsetY;
  } else {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  }
}

/* =========================================================================
   01. NOIR VOLT (Hitam Hijau Neon) — 1080 × 1920 (Poster + Transparent Overlay)
   ========================================================================= */
function renderNoirVolt(
  ctx: CanvasRenderingContext2D,
  recap: PlayerSessionRecap,
  options: ShareCardOptions,
  labels: RecapRenderLabels,
) {
  const isOverlay = options.background === 'overlay';
  const padX = 76;
  const contentW = W - padX * 2;
  const neon = '#CCFF00';
  const isTourney = recap.scoringMode === 'padel_tournament';
  const isAmericano = !isTourney && recap.americanoPoints !== null;

  if (!isOverlay) {
    ctx.fillStyle = '#06080B';
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(W * 0.85, H * 0.16, 40, W * 0.85, H * 0.16, 760);
    glow.addColorStop(0, 'rgba(204,255,0,0.18)');
    glow.addColorStop(1, 'rgba(6,8,11,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Subtle geometric court hairlines
    ctx.save();
    ctx.strokeStyle = 'rgba(204,255,0,0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 560);
    ctx.lineTo(W, 380);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.moveTo(780, 0);
    ctx.lineTo(780, H);
    ctx.stroke();

    roundRectPath(ctx, 44, 150, W - 88, H - 310, 32);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  } else {
    // Corner neon tactical reticles (inside safe area, leaving corners alpha=0!)
    ctx.save();
    ctx.strokeStyle = 'rgba(204,255,0,0.75)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(64, 212);
    ctx.lineTo(64, 174);
    ctx.lineTo(104, 174);
    ctx.moveTo(W - 64, 1664);
    ctx.lineTo(W - 64, 1702);
    ctx.lineTo(W - 104, 1702);
    ctx.stroke();

    // Dashed shuttle flight arc
    ctx.strokeStyle = 'rgba(204,255,0,0.5)';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 14]);
    ctx.beginPath();
    ctx.moveTo(680, 420);
    ctx.quadraticCurveTo(860, 290, 996, 390);
    ctx.stroke();
    ctx.restore();
  }

  // Top Header (y: 224)
  ctx.save();
  setSoftShadow(ctx, isOverlay, 'rgba(0,0,0,0.75)', 18, 4);
  setFont(ctx, 800, 30);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(fitCanvasText(ctx, recap.sessionTitle.toUpperCase(), 620), padX, 224);

  setFont(ctx, 600, 24);
  ctx.fillStyle = isOverlay ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.55)';
  ctx.fillText(buildMetaLine(recap, labels, options.locale), padX, 266);

  // Rank tag top-right
  if (recap.rank !== null) {
    const rankStr = `#${String(recap.rank).padStart(2, '0')} / ${recap.totalRankedPlayers}`;
    setFont(ctx, 800, 30);
    const tw = ctx.measureText(rankStr).width;
    const pillW = tw + 68;
    const pillX = W - padX - pillW;
    setSoftShadow(ctx, false);
    roundRectPath(ctx, pillX, 222, pillW, 64, 12);
    ctx.fillStyle = isOverlay ? 'rgba(5,7,9,0.68)' : 'rgba(204,255,0,0.08)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(204,255,0,0.8)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(pillX + 28, 254, 8, 0, Math.PI * 2);
    ctx.fillStyle = neon;
    ctx.fill();

    ctx.fillStyle = neon;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(rankStr, pillX + 48, 255);
  }
  ctx.restore();

  // Main Telemetry Block (lower half in Overlay so court photo breathes; centered in Poster)
  const blockTop = isOverlay ? 950 : 470;

  // Vibe Badge + Streak pill
  ctx.save();
  const badgeText = labels.streakText
    ? `${labels.vibeTitle.toUpperCase()} · ${labels.streakText.toUpperCase()}`
    : labels.vibeTitle.toUpperCase();
  setFont(ctx, 800, 26);
  const badgeW = Math.min(contentW, ctx.measureText(badgeText).width + 44);
  roundRectPath(ctx, padX, blockTop, badgeW, 54, 8);
  ctx.fillStyle = neon;
  ctx.fill();
  ctx.fillStyle = '#050709';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitCanvasText(ctx, badgeText, badgeW - 36), padX + 22, blockTop + 28);
  ctx.restore();

  if (!isOverlay) {
    // Poster: Bold Name then massive Hero Metric
    ctx.save();
    setFont(ctx, 800, 74);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(fitCanvasText(ctx, recap.displayName, contentW), padX, blockTop + 82);

    // Massive neon number
    const heroNum = isAmericano ? String(recap.americanoPoints) : String(recap.winRatePct);
    const heroUnit = isAmericano ? 'PTS' : '%';
    setFont(ctx, 800, 236);
    ctx.fillStyle = neon;
    ctx.fillText(heroNum, padX - 6, blockTop + 178);
    const numW = ctx.measureText(heroNum).width;
    setFont(ctx, 800, 84);
    ctx.fillText(heroUnit, padX + numW + 8, blockTop + 296);

    setFont(ctx, 700, 26);
    ctx.fillStyle = 'rgba(255,255,255,0.58)';
    const sub = isAmericano
      ? `${labels.americanoPtsLabel.toUpperCase()} · ${formatRecord(recap, options.locale)}`
      : `${labels.winRateLabel.toUpperCase()} · ${formatRecord(recap, options.locale)}`;
    ctx.fillText(sub, padX, blockTop + 422);
    ctx.restore();
  } else {
    // Overlay: Asymmetric giant stat left + Player Name right
    ctx.save();
    setSoftShadow(ctx, true, 'rgba(0,0,0,0.75)', 26, 8);
    const heroNum = isAmericano ? String(recap.americanoPoints) : String(recap.winRatePct);
    const heroUnit = isAmericano ? 'PTS' : '%';
    setFont(ctx, 800, 196);
    ctx.fillStyle = neon;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(heroNum, padX - 4, blockTop + 76);
    const numW = ctx.measureText(heroNum).width;
    setFont(ctx, 800, 72);
    ctx.fillText(heroUnit, padX + numW + 4, blockTop + 174);

    // Right-aligned player name
    const nameMaxW = Math.max(260, contentW - numW - 140);
    setFont(ctx, 800, 56);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'right';
    const nameLines = wrapCanvasText(ctx, recap.displayName, nameMaxW, 2);
    let ny = blockTop + 116;
    for (const line of nameLines) {
      ctx.fillText(line, W - padX, ny);
      ny += 62;
    }
    setFont(ctx, 700, 26);
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fillText(
      isAmericano ? labels.americanoPtsLabel : labels.winRateLabel,
      W - padX,
      ny + 6,
    );
    ctx.restore();
  }

  // Divider rule + 3-column stats + Match momentum bars
  const statsY = isOverlay ? 1272 : 1018;
  ctx.save();
  const ruleGrad = ctx.createLinearGradient(padX, statsY, W - padX, statsY);
  ruleGrad.addColorStop(0, neon);
  ruleGrad.addColorStop(1, 'rgba(204,255,0,0.16)');
  ctx.fillStyle = ruleGrad;
  ctx.fillRect(padX, statsY, contentW, 3);

  const cols = isTourney
    ? [
        { k: labels.setsRecordLabel, v: `${recap.setsWon ?? 0}–${recap.setsLost ?? 0}`, accent: false },
        { k: labels.setDiffLabel, v: formatDiff(recap.setDiff ?? 0), accent: true },
        {
          k: labels.gamesRecordLabel,
          v: `${recap.gamesWon ?? 0}–${recap.gamesLost ?? 0}`,
          accent: false,
        },
      ]
    : isAmericano
      ? [
          { k: labels.recordLabel, v: formatRecord(recap, options.locale), accent: false },
          { k: labels.winRateLabel, v: `${recap.winRatePct}%`, accent: false },
          { k: labels.diffLabel, v: formatDiff(recap.pointDiff), accent: true },
        ]
      : [
          { k: labels.recordLabel, v: formatRecord(recap, options.locale), accent: false },
          { k: labels.pointsLabel, v: String(recap.pointsFor), accent: false },
          { k: labels.diffLabel, v: formatDiff(recap.pointDiff), accent: true },
        ];

  const colW = contentW / 3;
  setSoftShadow(ctx, isOverlay, 'rgba(0,0,0,0.78)', 18, 4);
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i]!;
    const cx = padX + i * colW;
    setFont(ctx, 700, 24);
    ctx.fillStyle = isOverlay ? 'rgba(255,255,255,0.72)' : 'rgba(255,255,255,0.55)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(c.k.toUpperCase(), cx, statsY + 26);

    setFont(ctx, 800, 62);
    ctx.fillStyle = c.accent ? neon : '#FFFFFF';
    ctx.fillText(c.v, cx, statsY + 62);
  }
  ctx.restore();

  // Match Momentum Score Bars (last up to 6 matches)
  const barsY = isOverlay ? 1446 : 1228;
  const maxBarH = isOverlay ? 96 : 140;
  const recentMatches = recap.matches.slice(-6);
  if (recentMatches.length > 0) {
    ctx.save();
    const gap = 18;
    const count = recentMatches.length;
    const barW = Math.min(168, (contentW - gap * (count - 1)) / count);
    const maxScore = Math.max(
      isTourney ? 6 : 21,
      ...recentMatches.map((m) => Math.max(m.pointsFor, m.pointsAgainst)),
    );

    for (let i = 0; i < count; i++) {
      const m = recentMatches[i]!;
      const bx = padX + i * (barW + gap);
      const ratio = Math.max(0.24, Math.min(1, m.pointsFor / maxScore));
      const bh = Math.round(maxBarH * ratio);
      const by = barsY + (maxBarH - bh);

      roundRectPath(ctx, bx, by, barW, bh, 8);
      if (m.outcome === 'W') {
        ctx.fillStyle = neon;
      } else if (m.outcome === 'D') {
        ctx.fillStyle = 'rgba(253,230,138,0.85)';
      } else {
        ctx.fillStyle = isOverlay ? 'rgba(255,255,255,0.34)' : 'rgba(255,255,255,0.20)';
      }
      ctx.fill();

      setSoftShadow(ctx, isOverlay, 'rgba(0,0,0,0.8)', 12, 3);
      setFont(ctx, 700, isTourney ? 22 : 26);
      ctx.fillStyle =
        m.outcome === 'W' ? '#FFFFFF' : 'rgba(255,255,255,0.62)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(formatMatchChip(m, isTourney), bx + barW / 2, barsY + maxBarH + 14);
    }
    ctx.restore();
  }

  // Footer highlight + brand mark
  const footY = isOverlay ? 1624 : 1580;
  ctx.save();
  setSoftShadow(ctx, isOverlay, 'rgba(0,0,0,0.75)', 14, 3);
  if (!isOverlay) {
    setFont(ctx, 600, 28);
    ctx.fillStyle = 'rgba(255,255,255,0.74)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(fitCanvasText(ctx, labels.vibeSubtitle, contentW), padX, footY - 82);
  }
  setFont(ctx, 700, 24);
  ctx.fillStyle = isOverlay ? 'rgba(255,255,255,0.84)' : 'rgba(255,255,255,0.55)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(
    fitCanvasText(ctx, buildHighlightLine(recap, labels, options.locale).toUpperCase(), 580),
    padX,
    footY,
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = isOverlay ? 'rgba(204,255,0,0.9)' : 'rgba(255,255,255,0.45)';
  ctx.fillText('CourtMatch', W - padX, footY);
  ctx.restore();
}

/* =========================================================================
   02. BLAZE HEAT (Merah Oranye Gradient) — Strava Heat Editorial (1080×1920)
   ========================================================================= */
function renderBlazeHeat(
  ctx: CanvasRenderingContext2D,
  recap: PlayerSessionRecap,
  options: ShareCardOptions,
  labels: RecapRenderLabels,
) {
  const isOverlay = options.background === 'overlay';
  const padX = 80;
  const contentW = W - padX * 2;
  const isTourney = recap.scoringMode === 'padel_tournament';
  const isAmericano = !isTourney && recap.americanoPoints !== null;

  if (!isOverlay) {
    const bg = ctx.createLinearGradient(0, 0, W * 0.7, H);
    bg.addColorStop(0, '#D91600');
    bg.addColorStop(0.48, '#FF4500');
    bg.addColorStop(1, '#FF8C00');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const sun = ctx.createRadialGradient(W * 0.18, H * 0.14, 20, W * 0.18, H * 0.14, 720);
    sun.addColorStop(0, 'rgba(255,215,85,0.42)');
    sun.addColorStop(1, 'rgba(255,94,0,0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, W, H);

    // Dynamic diagonal rally lines
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-40, 1240);
    ctx.lineTo(W + 40, 820);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-40, 1290);
    ctx.lineTo(W + 40, 870);
    ctx.stroke();
    ctx.restore();
  }

  // Top Header (y: 224)
  ctx.save();
  setSoftShadow(ctx, isOverlay, 'rgba(0,0,0,0.65)', 16, 4);
  if (isOverlay) {
    // Blaze square icon mark + session title + sport pill
    const markGrad = ctx.createLinearGradient(padX, 224, padX + 52, 276);
    markGrad.addColorStop(0, '#FF1E00');
    markGrad.addColorStop(1, '#FF8C00');
    roundRectPath(ctx, padX, 224, 52, 52, 12);
    ctx.fillStyle = markGrad;
    ctx.fill();
    drawSportMark(ctx, recap.sport, padX + 26, 250, 30, '#FFFFFF');

    setFont(ctx, 800, 26);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitCanvasText(ctx, recap.sessionTitle.toUpperCase(), 500), padX + 70, 240);

    setFont(ctx, 700, 20);
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.fillText(labels.sportPillLabel, padX + 70, 268);

    setFont(ctx, 700, 24);
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.textAlign = 'right';
    ctx.fillText('CourtMatch', W - padX, 251);
  } else {
    setFont(ctx, 800, 28);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitCanvasText(ctx, recap.sessionTitle.toUpperCase(), 620), padX, 242);

    setFont(ctx, 700, 21);
    ctx.fillStyle = 'rgba(255,244,230,0.86)';
    ctx.fillText(labels.sportPillLabel, padX, 274);

    if (recap.rank !== null) {
      const rankStr = `#${String(recap.rank).padStart(2, '0')} / ${recap.totalRankedPlayers}`;
      setFont(ctx, 800, 28);
      const pw = ctx.measureText(rankStr).width + 52;
      roundRectPath(ctx, W - padX - pw, 222, pw, 60, 30);
      ctx.fillStyle = 'rgba(28,6,0,0.3)';
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.fillText(rankStr, W - padX - pw / 2, 253);
    }
  }
  ctx.restore();

  if (isOverlay) {
    // OVERLAY: Strava vertical stack anchored at lower half with #FF5500 left bar
    const baseTop = 920;

    // Fiery gradient ribbon pill
    ctx.save();
    const ribbonText =
      recap.rank !== null
        ? `${labels.vibeTitle.toUpperCase()} · #${recap.rank} ${labels.ofPlayersLabel}`
        : labels.vibeTitle.toUpperCase();
    setFont(ctx, 800, 26);
    const rw = Math.min(contentW, ctx.measureText(ribbonText).width + 56);
    const rGrad = ctx.createLinearGradient(padX, baseTop, padX + rw, baseTop);
    rGrad.addColorStop(0, '#FF1E00');
    rGrad.addColorStop(1, '#FF6B00');
    setSoftShadow(ctx, true, 'rgba(255,46,0,0.45)', 24, 8);
    roundRectPath(ctx, padX, baseTop, rw, 58, 29);
    ctx.fillStyle = rGrad;
    ctx.fill();
    setSoftShadow(ctx, false);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitCanvasText(ctx, ribbonText, rw - 44), padX + 28, baseTop + 30);

    // Player name
    setSoftShadow(ctx, true, 'rgba(0,0,0,0.7)', 22, 6);
    setFont(ctx, 800, 74);
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'top';
    ctx.fillText(fitCanvasText(ctx, recap.displayName, contentW), padX, baseTop + 86);

    // Orange left accent bar + 3 stacked Strava rows
    const stackY = baseTop + 204;
    const stackH = 340;
    const barGrad = ctx.createLinearGradient(padX, stackY, padX, stackY + stackH);
    barGrad.addColorStop(0, '#FFCF70');
    barGrad.addColorStop(0.5, '#FF5500');
    barGrad.addColorStop(1, '#FF1E00');
    setSoftShadow(ctx, false);
    roundRectPath(ctx, padX, stackY, 10, stackH, 5);
    ctx.fillStyle = barGrad;
    ctx.fill();

    const rows = isTourney
      ? [
          { k: labels.winRateLabel, v: `${recap.winRatePct}%`, hot: true },
          { k: labels.setsRecordLabel, v: `${recap.setsWon ?? 0}–${recap.setsLost ?? 0}`, hot: false },
          {
            k: labels.gamesRecordLabel,
            v: `${recap.gamesWon ?? 0}–${recap.gamesLost ?? 0} (${formatDiff(recap.gameDiff ?? 0)})`,
            hot: false,
          },
        ]
      : isAmericano
        ? [
            { k: labels.americanoPtsLabel, v: String(recap.americanoPoints), hot: true },
            { k: labels.matchesLabel, v: formatRecord(recap, options.locale), hot: false },
            { k: labels.diffLabel, v: formatDiff(recap.pointDiff), hot: false },
          ]
        : [
            { k: labels.winRateLabel, v: `${recap.winRatePct}%`, hot: true },
            { k: labels.matchesLabel, v: formatRecord(recap, options.locale), hot: false },
            { k: labels.diffLabel, v: formatDiff(recap.pointDiff), hot: false },
          ];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const ry = stackY + i * 116 + 44;
      setSoftShadow(ctx, true, 'rgba(0,0,0,0.72)', 18, 4);
      setFont(ctx, 700, 28);
      ctx.fillStyle = 'rgba(255,232,214,0.92)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(row.k.toUpperCase(), padX + 42, ry);

      setFont(ctx, 800, row.v.length > 9 ? 54 : 88);
      ctx.textAlign = 'right';
      if (row.hot) {
        const hotGrad = ctx.createLinearGradient(W - padX - 240, ry, W - padX, ry);
        hotGrad.addColorStop(0, '#FFE08A');
        hotGrad.addColorStop(1, '#FF6B00');
        ctx.fillStyle = hotGrad;
      } else {
        ctx.fillStyle = '#FFFFFF';
      }
      ctx.fillText(row.v, W - padX, ry);
    }

    // Footer rule + Best Duo + glowing dots
    const footY = 1588;
    setSoftShadow(ctx, false);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(padX, footY - 28, contentW, 2);

    setSoftShadow(ctx, true, 'rgba(0,0,0,0.72)', 14, 3);
    setFont(ctx, 700, 28);
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      fitCanvasText(ctx, buildHighlightLine(recap, labels, options.locale), 580),
      padX,
      footY + 18,
    );

    drawBlazeDots(ctx, recap.matches.slice(-8), W - padX, footY + 18, true);
    ctx.restore();
  } else {
    // POSTER: Full crimson-orange Strava editorial
    ctx.save();
    const kicker = labels.streakText
      ? `${labels.vibeTitle.toUpperCase()} · ${labels.streakText.toUpperCase()}`
      : labels.vibeTitle.toUpperCase();
    setFont(ctx, 800, 30);
    ctx.fillStyle = '#FEF08A';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(fitCanvasText(ctx, kicker, contentW), padX, 410);

    setFont(ctx, 800, 84);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(fitCanvasText(ctx, recap.displayName, contentW), padX, 458);

    // Massive hero metric
    const heroVal = isAmericano ? `${recap.americanoPoints}` : `${recap.winRatePct}%`;
    setFont(ctx, 800, 232);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(heroVal, padX - 6, 590);

    setFont(ctx, 700, 30);
    ctx.fillStyle = 'rgba(255,244,230,0.9)';
    const subLine = isTourney
      ? `${labels.winRateLabel.toUpperCase()} · ${formatRecord(recap, options.locale)} · ${labels.setsRecordLabel.toUpperCase()} ${recap.setsWon ?? 0}–${recap.setsLost ?? 0}`
      : isAmericano
        ? `${labels.americanoPtsLabel.toUpperCase()} · ${formatRecord(recap, options.locale)} · ${recap.winRatePct}%`
        : `${labels.winRateLabel.toUpperCase()} · ${formatRecord(recap, options.locale)} · ${recap.pointsFor} PTS`;
    ctx.fillText(fitCanvasText(ctx, subLine, contentW), padX, 858);

    // Hairline + 3-col grid
    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    ctx.fillRect(padX, 984, contentW, 2.5);

    const grid = isTourney
      ? [
          { k: labels.setsRecordLabel, v: `${recap.setsWon ?? 0}–${recap.setsLost ?? 0}` },
          { k: labels.setDiffLabel, v: formatDiff(recap.setDiff ?? 0) },
          {
            k: labels.gamesRecordLabel,
            v: `${recap.gamesWon ?? 0}–${recap.gamesLost ?? 0}`,
          },
        ]
      : [
          { k: labels.matchesLabel, v: String(recap.gamesPlayed) },
          { k: labels.diffLabel, v: formatDiff(recap.pointDiff) },
          { k: labels.avgLabel, v: recap.avgPointsPerMatch.toFixed(1) },
        ];
    const colW = contentW / 3;
    for (let i = 0; i < grid.length; i++) {
      const g = grid[i]!;
      const gx = padX + i * colW;
      setFont(ctx, 700, 24);
      ctx.fillStyle = 'rgba(255,240,225,0.84)';
      ctx.fillText(g.k.toUpperCase(), gx, 1030);

      setFont(ctx, 800, 74);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(g.v, gx, 1068);
    }

    // Translucent warm highlight strip
    const stripY = 1244;
    roundRectPath(ctx, padX, stripY, contentW, 152, 28);
    ctx.fillStyle = 'rgba(28,6,0,0.24)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.24)';
    ctx.lineWidth = 2;
    ctx.stroke();

    const highlightParts = getHighlightParts(recap, labels, options.locale);
    setFont(ctx, 700, 22);
    ctx.fillStyle = 'rgba(255,240,225,0.82)';
    ctx.fillText(highlightParts.kicker.toUpperCase(), padX + 36, stripY + 32);

    setFont(ctx, 800, 34);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(
      fitCanvasText(ctx, highlightParts.value, 560),
      padX + 36,
      stripY + 74,
    );

    drawBlazeDots(ctx, recap.matches.slice(-8), W - padX - 36, stripY + 76, false);

    // Vibe tagline + footer
    setFont(ctx, 600, 30);
    ctx.fillStyle = 'rgba(255,245,235,0.92)';
    ctx.textAlign = 'center';
    ctx.fillText(fitCanvasText(ctx, labels.vibeSubtitle, contentW), W / 2, 1480);

    setFont(ctx, 800, 24);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText('CourtMatch', W / 2, 1612);
    ctx.restore();
  }
}

function drawBlazeDots(
  ctx: CanvasRenderingContext2D,
  matches: RecapMatchItem[],
  rightX: number,
  cy: number,
  isOverlay: boolean,
) {
  if (matches.length === 0) return;
  const r = 12;
  const gap = 14;
  const totalW = matches.length * (r * 2) + (matches.length - 1) * gap;
  let x = rightX - totalW + r;

  for (const m of matches) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, cy, r, 0, Math.PI * 2);
    if (m.outcome === 'W') {
      ctx.fillStyle = isOverlay ? '#FFB800' : '#FEF08A';
      if (isOverlay) {
        ctx.shadowColor = 'rgba(255,90,0,0.85)';
        ctx.shadowBlur = 16;
      }
    } else if (m.outcome === 'D') {
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
    }
    ctx.fill();
    ctx.restore();
    x += r * 2 + gap;
  }
}

/* =========================================================================
   03. AQUA GLASS (Transparent Water Glass) — Refractive Liquid Glass (1080×1920)
   ========================================================================= */
function renderAquaGlass(
  ctx: CanvasRenderingContext2D,
  recap: PlayerSessionRecap,
  options: ShareCardOptions,
  labels: RecapRenderLabels,
) {
  const isOverlay = options.background === 'overlay';
  const padX = 64;
  const contentW = W - padX * 2;
  const isTourney = recap.scoringMode === 'padel_tournament';
  const isAmericano = !isTourney && recap.americanoPoints !== null;

  if (!isOverlay) {
    // Deep refractive ocean poster mesh + glowing orbs
    const bg = ctx.createLinearGradient(0, 0, W * 0.6, H);
    bg.addColorStop(0, '#061B2E');
    bg.addColorStop(0.52, '#0B3B59');
    bg.addColorStop(1, '#0E5A7A');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const orb1 = ctx.createRadialGradient(W * 0.82, H * 0.22, 30, W * 0.82, H * 0.22, 460);
    orb1.addColorStop(0, 'rgba(125,211,252,0.58)');
    orb1.addColorStop(1, 'rgba(14,165,233,0)');
    ctx.fillStyle = orb1;
    ctx.fillRect(0, 0, W, H);

    const orb2 = ctx.createRadialGradient(W * 0.16, H * 0.72, 20, W * 0.16, H * 0.72, 420);
    orb2.addColorStop(0, 'rgba(190,242,100,0.42)');
    orb2.addColorStop(1, 'rgba(190,242,100,0)');
    ctx.fillStyle = orb2;
    ctx.fillRect(0, 0, W, H);

    // Subtle frosted court blueprint
    ctx.save();
    roundRectPath(ctx, 56, 170, W - 112, H - 340, 44);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.setLineDash([12, 12]);
    ctx.beginPath();
    ctx.moveTo(56, 780);
    ctx.lineTo(W - 56, 780);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(W / 2, 170);
    ctx.lineTo(W / 2, 780);
    ctx.stroke();
    ctx.restore();
  }

  // Top floating glass pill (y: 224)
  ctx.save();
  const topPillText = `${labels.sportPillLabel}  ·  ${recap.sessionTitle}${recap.durationMinutes ? `  ·  ${recap.durationMinutes}m` : ''}`;
  setFont(ctx, 700, 28);
  const pillMaxW = isOverlay ? contentW : contentW - 220;
  const pillLabel = fitCanvasText(ctx, topPillText, pillMaxW - 56);
  const pillW = Math.min(pillMaxW, ctx.measureText(pillLabel).width + 64);
  drawGlassPanel(ctx, padX, 224, pillW, 70, 35, isOverlay);
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillLabel, padX + 32, 260);

  if (!isOverlay && recap.rank !== null) {
    const rkStr = `#${recap.rank} / ${recap.totalRankedPlayers}`;
    setFont(ctx, 800, 28);
    const rpw = ctx.measureText(rkStr).width + 52;
    drawGlassPanel(ctx, W - padX - rpw, 224, rpw, 70, 35, false);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.fillText(rkStr, W - padX - rpw / 2, 260);
  }
  ctx.restore();

  // In Poster mode, add airy upper-mid stat callout above the lower glass dock
  if (!isOverlay) {
    ctx.save();
    setFont(ctx, 700, 28);
    ctx.fillStyle = 'rgba(186,230,253,0.86)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(labels.officialCardLabel.toUpperCase(), padX + 16, 470);

    const bigNum = isTourney
      ? `${recap.setsWon ?? 0}–${recap.setsLost ?? 0}`
      : isAmericano
        ? String(recap.americanoPoints)
        : String(recap.pointsFor);
    setFont(ctx, 800, isTourney ? 156 : 178);
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.fillText(bigNum, padX + 10, 514);
    const bw = ctx.measureText(bigNum).width;
    setFont(ctx, 700, 48);
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillText(isTourney ? 'SETS' : 'PTS', padX + 24 + bw, 616);

    ctx.textAlign = 'right';
    setFont(ctx, 700, 30);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText(labels.formatLabel.toUpperCase(), W - padX - 16, 560);
    ctx.fillText(`${recap.gamesPlayed} ${labels.matchesLabel.toUpperCase()}`, W - padX - 16, 604);
    ctx.restore();
  }

  // Lower floating Liquid Water Glass Dock (y: 1030..1670 — leaves 65% of photo clear in overlay!)
  const dockY = isOverlay ? 1050 : 940;
  const dockH = isOverlay ? 610 : 720;
  drawGlassPanel(ctx, padX, dockY, contentW, dockH, 52, isOverlay);

  const innerX = padX + 54;
  const innerW = contentW - 108;

  // Dock Header: Player name + Vibe left, Rank glass pill right
  ctx.save();
  setSoftShadow(ctx, true, 'rgba(4,16,32,0.35)', 12, 3);
  setFont(ctx, 800, 62);
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(fitCanvasText(ctx, recap.displayName, innerW - 170), innerX, dockY + 52);

  setFont(ctx, 700, 28);
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  const vibeLine = labels.streakText
    ? `${labels.vibeTitle} · ${labels.streakText}`
    : labels.vibeTitle;
  ctx.fillText(fitCanvasText(ctx, vibeLine, innerW - 170), innerX, dockY + 128);
  setSoftShadow(ctx, false);

  if (recap.rank !== null) {
    const rk = `#${recap.rank}`;
    setFont(ctx, 800, 38);
    const rw = Math.max(114, ctx.measureText(rk).width + 52);
    roundRectPath(ctx, innerX + innerW - rw, dockY + 54, rw, 78, 39);
    ctx.fillStyle = 'rgba(255,255,255,0.24)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.52)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(rk, innerX + innerW - rw / 2, dockY + 95);
  }
  ctx.restore();

  // Glass 3-col Hero Trio between crisp translucent hairlines
  const trioY = dockY + 206;
  const trioH = 178;
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(innerX, trioY, innerW, 2);
  ctx.fillRect(innerX, trioY + trioH, innerW, 2);

  const trio = isTourney
    ? [
        { v: `${recap.winRatePct}%`, k: labels.winRateLabel },
        { v: `${recap.setsWon ?? 0}–${recap.setsLost ?? 0}`, k: labels.setsRecordLabel },
        {
          v: `${recap.gamesWon ?? 0}–${recap.gamesLost ?? 0}`,
          k: `${labels.gamesRecordLabel} (${formatDiff(recap.gameDiff ?? 0)})`,
        },
      ]
    : isAmericano
      ? [
          { v: String(recap.americanoPoints), k: labels.americanoPtsLabel },
          { v: formatCompactRecord(recap), k: labels.recordLabel },
          { v: formatDiff(recap.pointDiff), k: labels.diffLabel },
        ]
      : [
          { v: `${recap.winRatePct}%`, k: labels.winRateLabel },
          { v: formatCompactRecord(recap), k: labels.recordLabel },
          { v: formatDiff(recap.pointDiff), k: labels.diffLabel },
        ];

  const colW = innerW / 3;
  for (let i = 0; i < trio.length; i++) {
    const item = trio[i]!;
    const cx = innerX + i * colW;
    if (i > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fillRect(cx, trioY + 26, 2, trioH - 52);
    }
    const textX = i === 0 ? cx : cx + 28;
    setSoftShadow(ctx, true, 'rgba(4,16,32,0.3)', 14, 4);
    setFont(ctx, 800, item.v.length > 5 ? 60 : 74);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(fitCanvasText(ctx, item.v, colW - 34), textX, trioY + 28);

    setSoftShadow(ctx, false);
    setFont(ctx, 700, 22);
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillText(fitCanvasText(ctx, item.k.toUpperCase(), colW - 34), textX, trioY + 116);
  }
  ctx.restore();

  // Glass Orbs + Best Duo row
  const orbsY = trioY + trioH + 54;
  ctx.save();
  const recent = recap.matches.slice(-6);
  const orbR = 29;
  const orbGap = 14;
  let ox = innerX + orbR;
  for (const m of recent) {
    ctx.beginPath();
    ctx.arc(ox, orbsY, orbR, 0, Math.PI * 2);
    if (m.outcome === 'W') {
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fill();
      ctx.fillStyle = '#0B0F17';
    } else if (m.outcome === 'D') {
      ctx.fillStyle = 'rgba(253,230,138,0.88)';
      ctx.fill();
      ctx.fillStyle = '#0B0F17';
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.42)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
    }
    setFont(ctx, 800, 24);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(m.outcome, ox, orbsY + 1);
    ox += orbR * 2 + orbGap;
  }

  setFont(ctx, 700, 26);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    fitCanvasText(
      ctx,
      buildHighlightLine(recap, labels, options.locale),
      Math.max(240, innerW - (ox - innerX) - 16),
    ),
    innerX + innerW,
    orbsY,
  );
  ctx.restore();

  // Bottom tagline inside glass dock
  const footY = dockY + dockH - 64;
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(innerX, footY - 26, innerW, 1.5);
  setFont(ctx, 600, 26);
  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitCanvasText(ctx, labels.vibeSubtitle, innerW - 210), innerX, footY + 6);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  setFont(ctx, 800, 24);
  ctx.fillText('CourtMatch', innerX + innerW, footY + 6);
  ctx.restore();
}

function drawGlassPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  isOverlay: boolean,
) {
  ctx.save();
  // Soft depth shadow
  ctx.shadowColor = isOverlay ? 'rgba(4,12,24,0.42)' : 'rgba(4,12,24,0.34)';
  ctx.shadowBlur = 44;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 20;

  // Translucent liquid glass body
  const fillGrad = ctx.createLinearGradient(x, y, x + w * 0.7, y + h);
  if (isOverlay) {
    // Slightly higher frost tint on transparent PNG so white text pops over any photo
    fillGrad.addColorStop(0, 'rgba(15,34,54,0.42)');
    fillGrad.addColorStop(0.45, 'rgba(255,255,255,0.18)');
    fillGrad.addColorStop(1, 'rgba(125,211,252,0.24)');
  } else {
    fillGrad.addColorStop(0, 'rgba(255,255,255,0.24)');
    fillGrad.addColorStop(0.52, 'rgba(255,255,255,0.10)');
    fillGrad.addColorStop(1, 'rgba(186,230,253,0.16)');
  }
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fillGrad;
  ctx.fill();
  ctx.restore();

  // Crisp refractive border
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = 'rgba(255,255,255,0.44)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Specular top-edge liquid highlight
  ctx.beginPath();
  ctx.moveTo(x + r, y + 2);
  ctx.lineTo(x + w - r, y + 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.82)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

/* =========================================================================
   04. BROADCAST CARD (Modern Score Card) — Official Swiss Editorial (1080×1920)
   ========================================================================= */
function renderBroadcastCard(
  ctx: CanvasRenderingContext2D,
  recap: PlayerSessionRecap,
  options: ShareCardOptions,
  labels: RecapRenderLabels,
) {
  const isOverlay = options.background === 'overlay';
  const isTourney = recap.scoringMode === 'padel_tournament';
  const isAmericano = !isTourney && recap.americanoPoints !== null;

  if (isOverlay) {
    // OVERLAY: Top-right dark broadcast chip + crisp Broadcast Lower-Third Score Card
    const padX = 56;
    const cardW = W - padX * 2;

    // Top-right session broadcast bug (y: 224)
    ctx.save();
    const bugText = `${labels.sportPillLabel} · ${recap.sessionTitle.toUpperCase()} · CourtMatch`;
    setFont(ctx, 800, 24);
    const bugLabel = fitCanvasText(ctx, bugText, cardW - 60);
    const bugW = ctx.measureText(bugLabel).width + 48;
    roundRectPath(ctx, W - padX - bugW, 224, bugW, 58, 12);
    ctx.fillStyle = 'rgba(11,15,23,0.86)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(bugLabel, W - padX - bugW / 2, 254);
    ctx.restore();

    // Lower-Third Broadcast Card (y: 1090..1670)
    const cardY = 1090;
    const cardH = 580;

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = 46;
    ctx.shadowOffsetY = 20;
    roundRectPath(ctx, padX, cardY, cardW, cardH, 32);
    ctx.fillStyle = '#F8F7F2';
    ctx.fill();
    ctx.restore();

    // Clip card interior
    ctx.save();
    roundRectPath(ctx, padX, cardY, cardW, cardH, 32);
    ctx.clip();

    // Dark Header Bar (h: 184)
    const hdH = 184;
    ctx.fillStyle = '#0B0F17';
    ctx.fillRect(padX, cardY, cardW, hdH);

    // Blue Rank Box on right
    const rankBoxW = 196;
    ctx.fillStyle = '#2563EB';
    ctx.fillRect(padX + cardW - rankBoxW, cardY, rankBoxW, hdH);

    // Header text left
    const tagText = recap.clutchestWin
      ? `${labels.vibeTitle.toUpperCase()} · ${labels.clutchLabel.toUpperCase()} ${recap.clutchestWin.scoreLabel ?? `${recap.clutchestWin.pointsFor}–${recap.clutchestWin.pointsAgainst}`}`
      : labels.vibeTitle.toUpperCase();
    setFont(ctx, 800, 24);
    ctx.fillStyle = '#93C5FD';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(fitCanvasText(ctx, tagText, cardW - rankBoxW - 76), padX + 42, cardY + 38);

    setFont(ctx, 800, 56);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(
      fitCanvasText(ctx, recap.displayName, cardW - rankBoxW - 76),
      padX + 42,
      cardY + 84,
    );

    // Rank Box content
    if (recap.rank !== null) {
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      setFont(ctx, 800, 62);
      ctx.fillText(`#${String(recap.rank).padStart(2, '0')}`, padX + cardW - rankBoxW / 2, cardY + 78);
      setFont(ctx, 700, 22);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(labels.ofPlayersLabel, padX + cardW - rankBoxW / 2, cardY + 136);
    }

    // Middle Score Strip (h: 196) — up to 5 latest matches
    const scoreY = cardY + hdH;
    const scoreH = 196;
    ctx.fillStyle = '#F8F7F2';
    ctx.fillRect(padX, scoreY, cardW, scoreH);

    const shown = recap.matches.slice(-5);
    const cols = Math.max(1, shown.length);
    const cellW = cardW / cols;

    for (let i = 0; i < shown.length; i++) {
      const m = shown[i]!;
      const cx = padX + i * cellW;
      if (i > 0) {
        ctx.fillStyle = '#E2E0D8';
        ctx.fillRect(cx, scoreY, 2, scoreH);
      }
      const center = cx + cellW / 2;
      setFont(ctx, 700, 22);
      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`M${m.matchNumber}`, center, scoreY + 34);

      setFont(ctx, 800, shown.length >= 5 ? (isTourney ? 30 : 36) : 40);
      ctx.fillStyle = m.outcome === 'W' ? '#0B0F17' : '#94A3B8';
      ctx.fillText(formatMatchChip(m, isTourney), center, scoreY + 76);

      roundRectPath(ctx, center - 28, scoreY + 144, 56, 10, 5);
      ctx.fillStyle =
        m.outcome === 'W' ? '#16A34A' : m.outcome === 'D' ? '#D97706' : '#CBD5E1';
      ctx.fill();
    }

    // Divider
    ctx.fillStyle = '#E2E0D8';
    ctx.fillRect(padX, scoreY + scoreH, cardW, 2);

    // Bottom White Summary Bar (h: 200)
    const botY = scoreY + scoreH + 2;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(padX, botY, cardW, cardY + cardH - botY);

    const botCols = isTourney
      ? [
          { k: labels.winRateLabel, v: `${recap.winRatePct}%`, blue: false },
          { k: labels.setsRecordLabel, v: `${recap.setsWon ?? 0}–${recap.setsLost ?? 0}`, blue: false },
          { k: labels.setDiffLabel, v: formatDiff(recap.setDiff ?? 0), blue: true },
          {
            k: labels.gamesRecordLabel,
            v: `${recap.gamesWon ?? 0}–${recap.gamesLost ?? 0} (${formatDiff(recap.gameDiff ?? 0)})`,
            blue: false,
          },
        ]
      : isAmericano
        ? [
            { k: labels.americanoPtsLabel, v: String(recap.americanoPoints), blue: true },
            { k: labels.recordLabel, v: formatRecord(recap, options.locale), blue: false },
            { k: labels.diffLabel, v: formatDiff(recap.pointDiff), blue: false },
          ]
        : [
            { k: labels.winRateLabel, v: `${recap.winRatePct}%`, blue: false },
            { k: labels.recordLabel, v: formatRecord(recap, options.locale), blue: false },
            { k: labels.diffLabel, v: formatDiff(recap.pointDiff), blue: true },
          ];

    const bColW = (cardW - 84) / botCols.length;
    for (let i = 0; i < botCols.length; i++) {
      const bc = botCols[i]!;
      const bx = padX + 42 + i * bColW;
      setFont(ctx, 700, 20);
      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(fitCanvasText(ctx, bc.k.toUpperCase(), bColW - 14), bx, botY + 38);

      setFont(ctx, 800, botCols.length === 4 ? (bc.v.length > 8 ? 32 : 44) : 54);
      ctx.fillStyle = bc.blue ? '#2563EB' : '#0B0F17';
      ctx.fillText(fitCanvasText(ctx, bc.v, bColW - 14), bx, botY + 76);
    }

    ctx.restore();

    // Crisp outer card stroke
    roundRectPath(ctx, padX, cardY, cardW, cardH, 32);
    ctx.strokeStyle = 'rgba(11,15,23,0.16)';
    ctx.lineWidth = 2;
    ctx.stroke();
    return;
  }

  // POSTER: Full Swiss Editorial Match Sheet (1080×1920)
  const padX = 76;
  const contentW = W - padX * 2;

  ctx.fillStyle = '#F6F5F0';
  ctx.fillRect(0, 0, W, H);

  // Subtle print margin rule
  ctx.strokeStyle = '#DEDCD3';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 154, W - 72, H - 308);

  // Header block (y: 224)
  ctx.save();
  setFont(ctx, 800, 26);
  ctx.fillStyle = '#2563EB';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(labels.officialCardLabel.toUpperCase(), padX, 224);

  setFont(ctx, 800, 74);
  ctx.fillStyle = '#0B0F17';
  ctx.fillText(fitCanvasText(ctx, recap.displayName, contentW - 220), padX, 268);

  setFont(ctx, 600, 26);
  ctx.fillStyle = '#525B6B';
  ctx.fillText(
    fitCanvasText(
      ctx,
      `${recap.sessionTitle} · ${buildMetaLine(recap, labels, options.locale)}`,
      contentW - 220,
    ),
    padX,
    358,
  );

  // Solid ink Rank Box right
  if (recap.rank !== null) {
    const rx = W - padX - 184;
    roundRectPath(ctx, rx, 224, 184, 166, 22);
    ctx.fillStyle = '#0B0F17';
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    setFont(ctx, 800, 76);
    ctx.fillStyle = '#F6F5F0';
    ctx.fillText(`#${String(recap.rank).padStart(2, '0')}`, rx + 92, 294);
    setFont(ctx, 700, 22);
    ctx.fillStyle = '#93C5FD';
    ctx.fillText(labels.ofPlayersLabel, rx + 92, 356);
  }

  // Thick 5px editorial divider
  ctx.fillStyle = '#0B0F17';
  ctx.fillRect(padX, 428, contentW, 5);

  // 3-Column Hero Stats Row (y: 468..670)
  const heroCols = isTourney
    ? [
        {
          k: labels.winRateLabel,
          v: `${recap.winRatePct}%`,
          s: formatRecord(recap, options.locale),
          blue: false,
        },
        {
          k: labels.setsRecordLabel,
          v: `${recap.setsWon ?? 0}–${recap.setsLost ?? 0}`,
          s: `${labels.setDiffLabel} ${formatDiff(recap.setDiff ?? 0)}`,
          blue: true,
        },
        {
          k: labels.gamesRecordLabel,
          v: `${recap.gamesWon ?? 0}–${recap.gamesLost ?? 0}`,
          s: `${labels.gameDiffLabel} ${formatDiff(recap.gameDiff ?? 0)}`,
          blue: false,
        },
      ]
    : isAmericano
      ? [
          {
            k: labels.americanoPtsLabel,
            v: String(recap.americanoPoints),
            s: formatRecord(recap, options.locale),
            blue: true,
          },
          {
            k: labels.winRateLabel,
            v: `${recap.winRatePct}%`,
            s: `${recap.gamesPlayed} ${labels.matchesLabel.toLowerCase()}`,
            blue: false,
          },
          {
            k: labels.diffLabel,
            v: formatDiff(recap.pointDiff),
            s: `${recap.avgPointsPerMatch.toFixed(1)} ${labels.perGameLabel}`,
            blue: false,
          },
        ]
      : [
          {
            k: labels.winRateLabel,
            v: `${recap.winRatePct}%`,
            s: formatRecord(recap, options.locale),
            blue: false,
          },
          {
            k: labels.diffLabel,
            v: formatDiff(recap.pointDiff),
            s: `${recap.pointsFor} ${labels.pointsLabel.toLowerCase()}`,
            blue: true,
          },
          {
            k: labels.avgLabel,
            v: recap.avgPointsPerMatch.toFixed(1),
            s: labels.perGameLabel,
            blue: false,
          },
        ];

  const hColW = contentW / 3;
  for (let i = 0; i < heroCols.length; i++) {
    const hc = heroCols[i]!;
    const hx = padX + i * hColW;
    if (i > 0) {
      ctx.fillStyle = '#D8D5CB';
      ctx.fillRect(hx, 464, 2, 194);
    }
    const tx = i === 0 ? hx : hx + 32;
    setFont(ctx, 800, 24);
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(hc.k.toUpperCase(), tx, 470);

    setFont(ctx, 800, 96);
    ctx.fillStyle = hc.blue ? '#2563EB' : '#0B0F17';
    ctx.fillText(hc.v, tx, 508);

    setFont(ctx, 600, 26);
    ctx.fillStyle = '#525B6B';
    ctx.fillText(hc.s, tx, 622);
  }

  ctx.fillStyle = '#D8D5CB';
  ctx.fillRect(padX, 686, contentW, 2);

  // Official Match-by-Match Table (up to 7 latest matches)
  const tblY = 736;
  setFont(ctx, 800, 22);
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'left';
  ctx.fillText(labels.matchColLabel.toUpperCase(), padX, tblY);
  ctx.fillText(labels.courtColLabel.toUpperCase(), padX + 260, tblY);
  ctx.fillText(labels.scoreColLabel.toUpperCase(), padX + 430, tblY);
  ctx.textAlign = 'right';
  ctx.fillText(labels.resultColLabel.toUpperCase(), W - padX, tblY);

  ctx.fillStyle = '#D8D5CB';
  ctx.fillRect(padX, tblY + 40, contentW, 2);

  const maxRows = 7;
  const visibleMatches = recap.matches.slice(-maxRows);
  const hiddenCount = Math.max(0, recap.matches.length - visibleMatches.length);
  const rowH = 92;

  for (let i = 0; i < visibleMatches.length; i++) {
    const m = visibleMatches[i]!;
    const ry = tblY + 42 + i * rowH;
    const midY = ry + rowH / 2;

    if (i > 0) {
      ctx.fillStyle = '#E8E6DE';
      ctx.fillRect(padX, ry, contentW, 1.5);
    }

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    setFont(ctx, 700, 30);
    ctx.fillStyle = '#0B0F17';
    ctx.fillText(`${labels.matchColLabel} ${String(m.matchNumber).padStart(2, '0')}`, padX, midY);

    setFont(ctx, 700, 28);
    ctx.fillStyle = '#525B6B';
    ctx.fillText(`C${m.courtNumber}`, padX + 260, midY);

    setFont(ctx, 800, 34);
    ctx.fillStyle = '#0B0F17';
    ctx.fillText(
      m.setScoreLabel ?? `${m.pointsFor} – ${m.pointsAgainst}`,
      padX + 430,
      midY,
    );

    // Result badge right
    const isClutch = m.outcome === 'W' && m.margin >= 1 && m.margin <= 2;
    const pillText = isClutch
      ? labels.clutchLabel.toUpperCase()
      : m.outcome === 'W'
        ? `${labels.winWord.toUpperCase()} +${m.margin}`
        : m.outcome === 'L'
          ? `${labels.lossWord.toUpperCase()} ${m.margin}`
          : labels.drawWord.toUpperCase();

    setFont(ctx, 800, 24);
    const pw = ctx.measureText(pillText).width + 36;
    roundRectPath(ctx, W - padX - pw, midY - 24, pw, 48, 10);
    if (m.outcome === 'W') {
      ctx.fillStyle = '#DCFCE7';
      ctx.fill();
      ctx.fillStyle = '#166534';
    } else if (m.outcome === 'D') {
      ctx.fillStyle = '#FEF3C7';
      ctx.fill();
      ctx.fillStyle = '#92400E';
    } else {
      ctx.fillStyle = '#E2E8F0';
      ctx.fill();
      ctx.fillStyle = '#475569';
    }
    ctx.textAlign = 'center';
    ctx.fillText(pillText, W - padX - pw / 2, midY + 1);
  }

  if (hiddenCount > 0) {
    setFont(ctx, 600, 24);
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
      labels.moreMatchesLabel(hiddenCount),
      padX,
      tblY + 42 + visibleMatches.length * rowH + 16,
    );
  }

  // Editorial Footer (y: 1556..1668)
  const footTop = 1546;
  ctx.fillStyle = '#D8D5CB';
  ctx.fillRect(padX, footTop, contentW, 2);

  // Dark Vibe Pill with neon text
  setFont(ctx, 800, 26);
  const vText = labels.vibeTitle.toUpperCase();
  const vw = ctx.measureText(vText).width + 44;
  roundRectPath(ctx, padX, footTop + 34, vw, 56, 10);
  ctx.fillStyle = '#0B0F17';
  ctx.fill();
  ctx.fillStyle = '#CCFF00';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(vText, padX + vw / 2, footTop + 63);

  setFont(ctx, 700, 26);
  ctx.fillStyle = '#0B0F17';
  ctx.textAlign = 'right';
  ctx.fillText(
    fitCanvasText(
      ctx,
      buildHighlightLine(recap, labels, options.locale).toUpperCase(),
      contentW - vw - 24,
    ),
    W - padX,
    footTop + 63,
  );

  setFont(ctx, 600, 22);
  ctx.fillStyle = '#64748B';
  ctx.textAlign = 'left';
  ctx.fillText(fitCanvasText(ctx, labels.vibeSubtitle, 620), padX, footTop + 124);
  ctx.textAlign = 'right';
  ctx.fillText('CourtMatch', W - padX, footTop + 124);
  ctx.restore();
}

export async function renderRecapToCanvas(
  canvas: HTMLCanvasElement,
  recap: PlayerSessionRecap,
  options: ShareCardOptions,
  labels: RecapRenderLabels,
  shouldCancel?: () => boolean,
): Promise<void> {
  await ensureRecapFontsReady();
  if (shouldCancel?.()) return;

  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Always start with true alpha-transparent canvas
  ctx.clearRect(0, 0, W, H);

  if (recap.gamesPlayed <= 0) return;

  switch (options.style) {
    case 'noir_volt':
      renderNoirVolt(ctx, recap, options, labels);
      break;
    case 'blaze_heat':
      renderBlazeHeat(ctx, recap, options, labels);
      break;
    case 'aqua_glass':
      renderAquaGlass(ctx, recap, options, labels);
      break;
    case 'broadcast_card':
      renderBroadcastCard(ctx, recap, options, labels);
      break;
  }
}

export function getVibeI18nKeys(vibeKey: RecapVibeKey | null): {
  titleKey: string;
  subKey: string;
} {
  const key = vibeKey ?? 'cardio_enjoyer';
  return {
    titleKey: `recap.vibe.${key}`,
    subKey: `recap.vibe.${key}_sub`,
  };
}
