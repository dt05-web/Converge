"use client";

import { useEffect } from 'react';

// The visible viewport shrinks when a mobile keyboard opens. Fixed chat/dialog
// layers follow it without disabling zoom or resizing the document editor.
export function ViewportMetrics() {
  useEffect(() => {
    const viewport = window.visualViewport;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const style = document.documentElement.style;
        style.setProperty('--visual-height', `${viewport?.height ?? window.innerHeight}px`);
        style.setProperty('--visual-width', `${viewport?.width ?? window.innerWidth}px`);
        style.setProperty('--visual-top', `${viewport?.offsetTop ?? 0}px`);
        style.setProperty('--visual-left', `${viewport?.offsetLeft ?? 0}px`);
        document.documentElement.toggleAttribute('data-short-viewport', (viewport?.height ?? window.innerHeight) <= 600);
      });
    };
    update();
    window.addEventListener('resize', update);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', update);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
    };
  }, []);
  return null;
}
