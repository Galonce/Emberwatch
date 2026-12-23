/**
 * Mouse, touch and pen input on the map, through Pointer Events.
 *
 * - One finger (or mouse button) dragged: pan, once zoomed in.
 * - Two fingers: pinch to zoom, and move together to pan.
 * - Mouse wheel or trackpad pinch: zoom at the pointer.
 * - Tap or click without moving: `onTap`.
 * - Double tap or double click: zoom in there, or back out if already zoomed in far.
 * - Mouse moving with no button down: `onHover`.
 */
export interface MapTarget {
  zoomAt(clientX: number, clientY: number, factor: number): void;
  panBy(dx: number, dy: number): void;
  resetView(): void;
  readonly zoomed: boolean;
}

export interface GestureHandlers {
  onTap(clientX: number, clientY: number, pointerType: string): void;
  onHover(clientX: number, clientY: number): void;
  onLeave(): void;
}

/** Movement, in CSS pixels, below which a press still counts as a tap. */
const TAP_SLOP = 8;
const DOUBLE_TAP_MS = 300;

export function attachMapGestures(el: HTMLElement, target: () => MapTarget | null, handlers: GestureHandlers): void {
  const pointers = new Map<number, { x: number; y: number; startX: number; startY: number }>();
  let moved = false;
  let pinchDist = 0;
  let lastTap = { time: 0, x: 0, y: 0 };

  const mid = () => {
    const ps = [...pointers.values()];
    return { x: (ps[0]!.x + ps[1]!.x) / 2, y: (ps[0]!.y + ps[1]!.y) / 2, d: Math.hypot(ps[0]!.x - ps[1]!.x, ps[0]!.y - ps[1]!.y) };
  };

  el.addEventListener('pointerdown', (e) => {
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic or already-released pointer */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY });
    if (pointers.size === 1) moved = false;
    if (pointers.size === 2) {
      moved = true; // a pinch is never a tap
      pinchDist = mid().d;
    }
  });

  el.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') handlers.onHover(e.clientX, e.clientY);
      return;
    }
    const t = target();
    if (pointers.size === 2 && t) {
      const before = mid();
      p.x = e.clientX;
      p.y = e.clientY;
      const after = mid();
      t.panBy(after.x - before.x, after.y - before.y);
      if (pinchDist > 0) t.zoomAt(after.x, after.y, after.d / pinchDist);
      pinchDist = after.d;
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (!moved && Math.hypot(e.clientX - p.startX, e.clientY - p.startY) > TAP_SLOP) moved = true;
    if (moved && t) t.panBy(dx, dy);
    if (e.pointerType === 'mouse') handlers.onHover(e.clientX, e.clientY);
  });

  const end = (e: PointerEvent, cancelled: boolean) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      // Lifting one finger of a pinch: keep panning with the other from where it is.
      pinchDist = 0;
      return;
    }
    if (cancelled || moved || pointers.size > 0) return;
    const now = performance.now();
    const t = target();
    if (now - lastTap.time < DOUBLE_TAP_MS && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30 && t) {
      lastTap.time = 0;
      t.zoomAt(e.clientX, e.clientY, 2.5);
      return;
    }
    lastTap = { time: now, x: e.clientX, y: e.clientY };
    handlers.onTap(e.clientX, e.clientY, e.pointerType);
  };
  el.addEventListener('pointerup', (e) => end(e, false));
  el.addEventListener('pointercancel', (e) => end(e, true));
  el.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse' && !pointers.has(e.pointerId)) handlers.onLeave();
  });

  el.addEventListener('wheel', (e) => {
    const t = target();
    if (!t) return;
    e.preventDefault();
    // Trackpad pinches arrive as wheel events with ctrlKey, in small steps.
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    t.zoomAt(e.clientX, e.clientY, factor);
  }, { passive: false });
}
