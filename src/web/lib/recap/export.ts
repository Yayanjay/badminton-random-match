import { sanitizeRecapFilename } from '$shared/recap/compute';
import {
  RECAP_CANVAS_HEIGHT,
  RECAP_CANVAS_WIDTH,
  type PlayerSessionRecap,
  type ShareCardOptions,
} from '$shared/recap/types';
import { renderRecapToCanvas, type RecapRenderLabels } from './canvas-renderer';

export async function renderRecapToBlob(
  recap: PlayerSessionRecap,
  options: ShareCardOptions,
  labels: RecapRenderLabels,
): Promise<Blob> {
  const offscreen = document.createElement('canvas');
  offscreen.width = RECAP_CANVAS_WIDTH;
  offscreen.height = RECAP_CANVAS_HEIGHT;

  await renderRecapToCanvas(offscreen, recap, options, labels);

  return new Promise<Blob>((resolve, reject) => {
    offscreen.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to export PNG blob'));
    }, 'image/png');
  });
}

export function canShareRecapFiles(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  if (typeof File === 'undefined') return false;
  try {
    const probe = new File([new Uint8Array([137, 80, 78, 71])], 'probe.png', {
      type: 'image/png',
    });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadRecapImage(
  recap: PlayerSessionRecap,
  options: ShareCardOptions,
  labels: RecapRenderLabels,
): Promise<string> {
  const blob = await renderRecapToBlob(recap, options, labels);
  const filename = sanitizeRecapFilename(recap.displayName, options.style, options.background);
  triggerBlobDownload(blob, filename);
  return filename;
}

export async function shareRecapImage(
  recap: PlayerSessionRecap,
  options: ShareCardOptions,
  labels: RecapRenderLabels,
): Promise<'shared' | 'aborted' | 'downloaded'> {
  const blob = await renderRecapToBlob(recap, options, labels);
  const filename = sanitizeRecapFilename(recap.displayName, options.style, options.background);

  if (canShareRecapFiles()) {
    const file = new File([blob], filename, { type: 'image/png' });
    try {
      await navigator.share({
        files: [file],
        title: `${recap.displayName} · ${recap.sessionTitle}`,
      });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'aborted';
      }
      // Fall through to direct download on unexpected share failure
    }
  }

  triggerBlobDownload(blob, filename);
  return 'downloaded';
}
