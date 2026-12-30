"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

let locks = 0;
let unlockBody: (() => void) | undefined;
let sequence = 0;

type FocusLayerOptions = {
  priority?: number;
  returnFocus?: HTMLElement | RefObject<HTMLElement | null> | null;
};
type FocusLayerEntry = {
  element: HTMLElement;
  priority: number;
  sequence: number;
  returnFocus: HTMLElement | null;
  lastFocus: RefObject<HTMLElement | null>;
};
const layers: FocusLayerEntry[] = [];

function visible(element: HTMLElement | null): element is HTMLElement {
  return !!element?.isConnected && !!element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden' && !element.matches(':disabled') && !element.closest('[inert]');
}

// Include the departing entry during cleanup: React may already have detached
// its DOM by the time an effect cleanup runs.
function topLayer(departing?: FocusLayerEntry) {
  return layers.reduce<FocusLayerEntry | undefined>((top, layer) => {
    if (layer !== departing && !visible(layer.element)) return top;
    if (!top || layer.priority > top.priority || (layer.priority === top.priority && layer.sequence > top.sequence)) return layer;
    return top;
  }, undefined);
}

function focusLayer(layer: FocusLayerEntry) {
  if (layer.element.contains(document.activeElement)) return;
  const previous = layer.lastFocus.current;
  const target = visible(previous) && layer.element.contains(previous) ? previous : layer.element;
  target.focus({ preventScroll: true });
}

// Shared by drawers and dialogs so closing one layer cannot unlock another.
function lockScroll() {
  if (locks++ === 0) {
    const body = document.body, x = window.scrollX, y = window.scrollY;
    const previous = { overflow: body.style.overflow, position: body.style.position, top: body.style.top, left: body.style.left, right: body.style.right, width: body.style.width };
    Object.assign(body.style, { overflow: 'hidden', position: 'fixed', top: `${-y}px`, left: `${-x}px`, right: '0', width: '100%' });
    unlockBody = () => { Object.assign(body.style, previous); window.scrollTo(x, y); };
  }
  return () => { if (--locks === 0) { unlockBody?.(); unlockBody = undefined; } };
}

export function useFocusLayer(ref: RefObject<HTMLElement | null>, active: boolean, onClose: () => void, { priority = 100, returnFocus }: FocusLayerOptions = {}) {
  const close = useRef(onClose);
  const lastFocus = useRef<HTMLElement | null>(null);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useLayoutEffect(() => {
    if (!active || !ref.current) return;
    const element: HTMLElement = ref.current;
    const previous = returnFocus && 'current' in returnFocus ? returnFocus.current : returnFocus;
    const layer: FocusLayerEntry = { element, priority, sequence: ++sequence, returnFocus: previous ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null), lastFocus };
    if (element.contains(document.activeElement) && document.activeElement instanceof HTMLElement) lastFocus.current = document.activeElement;
    const unlock = lockScroll();
    layers.push(layer);
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || topLayer() !== layer) return;
      if (event.key === 'Escape') { event.preventDefault(); close.current(); return; }
      if (event.key !== 'Tab') return;
      const nodes = Array.from(element.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]')).filter(visible);
      const first = nodes[0], last = nodes.at(-1);
      if (!first || !last) { event.preventDefault(); element.focus(); return; }
      if (!element.contains(document.activeElement) || document.activeElement === element) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    function focusin(event: FocusEvent) {
      if (topLayer() !== layer) return;
      if (event.target instanceof HTMLElement && element.contains(event.target)) lastFocus.current = event.target;
      // A newly mounting dialog may auto-focus its input before its layout
      // effect registers it. Let that commit finish before correcting focus.
      else queueMicrotask(() => { if (topLayer() === layer) focusLayer(layer); });
    }
    document.addEventListener('keydown', keydown);
    document.addEventListener('focusin', focusin);
    const top = topLayer();
    if (top) focusLayer(top);
    return () => {
      const wasTop = topLayer(layer) === layer;
      document.removeEventListener('keydown', keydown);
      document.removeEventListener('focusin', focusin);
      layers.splice(layers.indexOf(layer), 1);
      // If an underlying layer disappeared first, remaining layers must restore
      // past its removed DOM rather than retaining one of its old controls.
      for (const remaining of layers) {
        if (remaining.returnFocus && element.contains(remaining.returnFocus)) remaining.returnFocus = layer.returnFocus;
      }
      unlock();
      if (!wasTop) return;
      // Restore after the commit, when React has finished its own focus
      // restoration and any newly active layer has joined the stack.
      queueMicrotask(() => {
        const next = topLayer();
        if (next) {
          if (visible(layer.returnFocus) && next.element.contains(layer.returnFocus)) layer.returnFocus.focus({ preventScroll: true });
          else focusLayer(next);
        } else if (visible(layer.returnFocus)) layer.returnFocus.focus({ preventScroll: true });
      });
    };
  }, [active, ref, priority, returnFocus]);
}
