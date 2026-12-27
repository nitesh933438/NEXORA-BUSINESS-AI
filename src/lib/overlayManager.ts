import { handleDialogKeyDown, KeyboardEventLike, lockBodyScroll } from './appShell.ts';

interface OverlayEntry {
  id: string;
  onClose: () => void;
}

const OVERLAY_Z_CLASSES = ['z-50', 'z-[60]', 'z-[70]', 'z-[80]', 'z-[90]'] as const;

let overlayStack: OverlayEntry[] = [];
let stackVersion = 0;
let listeners = new Set<() => void>();
let releaseBodyScrollLock: (() => void) | null = null;
let globalEscapeBound = false;

function notifySubscribers() {
  stackVersion++;
  for (const listener of listeners) {
    listener();
  }
}

function handleGlobalWindowKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  dispatchOverlayEscape(event);
}

function syncGlobalListenersAndScrollLock() {
  if (typeof window === 'undefined') return;

  if (overlayStack.length > 0 && !releaseBodyScrollLock) {
    releaseBodyScrollLock = lockBodyScroll();
  } else if (overlayStack.length === 0 && releaseBodyScrollLock) {
    const unlock = releaseBodyScrollLock;
    releaseBodyScrollLock = null;
    unlock();
  }

  if (overlayStack.length > 0 && !globalEscapeBound) {
    window.addEventListener('keydown', handleGlobalWindowKeyDown);
    globalEscapeBound = true;
  } else if (overlayStack.length === 0 && globalEscapeBound) {
    window.removeEventListener('keydown', handleGlobalWindowKeyDown);
    globalEscapeBound = false;
  }
}

export function dispatchOverlayEscape(event: KeyboardEventLike): string | null {
  if (overlayStack.length === 0) return null;
  const topmost = overlayStack[overlayStack.length - 1];
  const result = handleDialogKeyDown(event, {
    isOpen: true,
    onClose: topmost.onClose,
  });
  return result === 'closed' ? topmost.id : null;
}

export function registerOverlay(id: string, onClose: () => void): () => void {
  const existingIdx = overlayStack.findIndex((entry) => entry.id === id);
  if (existingIdx >= 0) {
    overlayStack = [
      ...overlayStack.slice(0, existingIdx),
      ...overlayStack.slice(existingIdx + 1),
      { id, onClose },
    ];
  } else {
    overlayStack = [...overlayStack, { id, onClose }];
  }

  syncGlobalListenersAndScrollLock();
  notifySubscribers();

  return () => {
    const idx = overlayStack.findIndex((entry) => entry.id === id);
    if (idx === -1) return;
    overlayStack = [
      ...overlayStack.slice(0, idx),
      ...overlayStack.slice(idx + 1),
    ];
    syncGlobalListenersAndScrollLock();
    notifySubscribers();
  };
}

export function updateOverlayHandler(id: string, onClose: () => void): void {
  const idx = overlayStack.findIndex((entry) => entry.id === id);
  if (idx === -1) return;
  if (overlayStack[idx].onClose === onClose) return;
  overlayStack = overlayStack.map((entry) =>
    entry.id === id ? { ...entry, onClose } : entry
  );
}

export function getOverlayStackIndex(id: string): number {
  return overlayStack.findIndex((entry) => entry.id === id);
}

export function getOverlayStackIds(): string[] {
  return overlayStack.map((entry) => entry.id);
}

export function getTopmostOverlayId(): string | null {
  return overlayStack.length > 0 ? overlayStack[overlayStack.length - 1].id : null;
}

export function isTopmostOverlay(id: string): boolean {
  return getTopmostOverlayId() === id;
}

export function getOverlayZIndexClass(id: string): string {
  const idx = getOverlayStackIndex(id);
  if (idx <= 0) return OVERLAY_Z_CLASSES[0];
  return OVERLAY_Z_CLASSES[Math.min(idx, OVERLAY_Z_CLASSES.length - 1)];
}

export function subscribeOverlayStack(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getOverlaySnapshot(): number {
  return stackVersion;
}

export function getOverlayServerSnapshot(): number {
  return 0;
}

export function resetOverlayManagerForTesting(): void {
  overlayStack = [];
  if (releaseBodyScrollLock) {
    const unlock = releaseBodyScrollLock;
    releaseBodyScrollLock = null;
    unlock();
  }
  if (typeof window !== 'undefined' && globalEscapeBound) {
    window.removeEventListener('keydown', handleGlobalWindowKeyDown);
  }
  globalEscapeBound = false;
  notifySubscribers();
}
