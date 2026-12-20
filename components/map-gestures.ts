'use client';

import { useEffect, useRef, type RefObject } from 'react';

// Zoom with the hand on the tile maps: pinch with two fingers, or the mouse wheel / trackpad.
// The map zooms one level at a time around the fingers or the cursor. Dragging stays with the
// map's own pointer handlers, which should ignore events while `active()` is true.
export function useMapGestures(
  element: RefObject<HTMLElement | null>,
  zoomAt: (step: 1 | -1, x: number, y: number) => void,
  onPinchStart?: () => void,
) {
  const latest = useRef({ zoomAt, onPinchStart });
  latest.current = { zoomAt, onPinchStart };
  const pinch = useRef<{ distance: number } | null>(null);

  useEffect(() => {
    const target = element.current;
    if (!target) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let wheel = 0;
    let lastWheel = 0;

    const local = (x: number, y: number) => {
      const box = target.getBoundingClientRect();
      return { x: x - box.left, y: y - box.top };
    };
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return { distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };

    const down = (event: PointerEvent) => {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        pinch.current = { distance: spread().distance || 1 };
        latest.current.onPinchStart?.();
      }
    };
    const move = (event: PointerEvent) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (!pinch.current || pointers.size < 2) return;
      const now = spread();
      const ratio = now.distance / pinch.current.distance;
      if (ratio > 1.45 || ratio < 0.69) {
        const at = local(now.x, now.y);
        latest.current.zoomAt(ratio > 1 ? 1 : -1, at.x, at.y);
        pinch.current = { distance: now.distance };
      }
    };
    const up = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch.current = null;
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      // Trackpads send many small deltas (and ctrl+wheel for pinch); add them up to one step.
      wheel += event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY * (event.ctrlKey ? 4 : 1);
      const now = Date.now();
      if (Math.abs(wheel) < 80 || now - lastWheel < 220) return;
      const at = local(event.clientX, event.clientY);
      latest.current.zoomAt(wheel < 0 ? 1 : -1, at.x, at.y);
      wheel = 0;
      lastWheel = now;
    };

    target.addEventListener('pointerdown', down);
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
    target.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      target.removeEventListener('pointerdown', down);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      target.removeEventListener('wheel', onWheel);
    };
  }, [element]);

  return { active: () => pinch.current !== null };
}
