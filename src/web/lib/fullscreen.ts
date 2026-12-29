interface WebkitDocument extends Document {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitHTMLElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface LockableScreenOrientation {
  lock?: (orientation: string) => Promise<void>;
  unlock?: () => void;
}

/**
 * Returns true if the current browser exposes either standard or WebKit-prefixed
 * Fullscreen APIs and fullscreen is not explicitly disabled by policy.
 */
export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as WebkitDocument;
  const root = document.documentElement as WebkitHTMLElement | null;
  if (!root) return false;

  const hasRequest =
    typeof root.requestFullscreen === 'function' ||
    typeof root.webkitRequestFullscreen === 'function';
  if (!hasRequest) return false;

  if (doc.fullscreenEnabled === true || doc.webkitFullscreenEnabled === true) {
    return true;
  }

  return (
    typeof doc.fullscreenEnabled !== 'boolean' &&
    typeof doc.webkitFullscreenEnabled !== 'boolean'
  );
}

/**
 * Returns the currently active fullscreen element across standard and WebKit APIs.
 */
export function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as WebkitDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

async function lockLandscapeOrientation(): Promise<void> {
  if (typeof screen === 'undefined') return;
  const orientation = screen.orientation as LockableScreenOrientation | undefined;
  if (typeof orientation?.lock !== 'function') return;
  try {
    await orientation.lock('landscape');
  } catch {
    // Opportunistic: silently ignore rejections on desktop or unsupported browsers
  }
}

function unlockOrientation(): void {
  if (typeof screen === 'undefined') return;
  const orientation = screen.orientation as LockableScreenOrientation | undefined;
  if (typeof orientation?.unlock !== 'function') return;
  try {
    orientation.unlock();
  } catch {
    // Silently ignore unsupported orientation unlock
  }
}

/**
 * Requests fullscreen for the given element (defaulting to document.documentElement)
 * and opportunistically locks screen orientation to landscape.
 */
export async function enterLandscapeFullscreen(el?: HTMLElement): Promise<boolean> {
  if (typeof document === 'undefined') return false;

  if (getFullscreenElement()) {
    await lockLandscapeOrientation();
    return true;
  }

  const target = (el ?? document.documentElement) as WebkitHTMLElement | null;
  if (!target) return false;

  try {
    if (typeof target.requestFullscreen === 'function') {
      await target.requestFullscreen();
    } else if (typeof target.webkitRequestFullscreen === 'function') {
      await target.webkitRequestFullscreen();
    } else {
      return false;
    }
    await lockLandscapeOrientation();
    return true;
  } catch {
    return false;
  }
}

/**
 * Exits fullscreen across standard and WebKit APIs and unlocks screen orientation.
 */
export async function exitLandscapeFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return;
  const doc = document as WebkitDocument;

  if (getFullscreenElement()) {
    try {
      if (typeof doc.exitFullscreen === 'function') {
        await doc.exitFullscreen();
      } else if (typeof doc.webkitExitFullscreen === 'function') {
        await doc.webkitExitFullscreen();
      }
    } catch {
      // Silently ignore fullscreen exit errors
    }
  }

  unlockOrientation();
}

/**
 * Toggles landscape fullscreen mode. Returns true if fullscreen was entered, false if exited.
 */
export async function toggleLandscapeFullscreen(el?: HTMLElement): Promise<boolean> {
  if (getFullscreenElement()) {
    await exitLandscapeFullscreen();
    return false;
  }
  return enterLandscapeFullscreen(el);
}

/**
 * Subscribes to standard and WebKit fullscreenchange events, immediately invoking
 * handler with the current state, and returns a cleanup function.
 */
export function subscribeFullscreenChange(handler: (isFullscreen: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => {};

  const onChange = () => {
    handler(Boolean(getFullscreenElement()));
  };

  onChange();
  document.addEventListener('fullscreenchange', onChange);
  document.addEventListener('webkitfullscreenchange', onChange);

  return () => {
    document.removeEventListener('fullscreenchange', onChange);
    document.removeEventListener('webkitfullscreenchange', onChange);
  };
}
