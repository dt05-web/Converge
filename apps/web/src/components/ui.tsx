"use client";
import { useRef, useState } from "react";
import { createPortal } from 'react-dom';
import { useFocusLayer } from '@/lib/use-focus-layer';
import { AlertCircle, LoaderCircle, X } from "lucide-react";

export function Notice({ children, tone = "error" }: { children: React.ReactNode; tone?: "error" | "info" | "success" }) {
  return <div className={`notice notice-${tone}`} role={tone === "error" ? "alert" : "status"}><AlertCircle size={17} /><span>{children}</span></div>;
}
export function Loading({ label = "Đang tải không gian làm việc…" }: { label?: string }) {
  return <div className="loading-state" role="status"><LoaderCircle className="spin" size={24} /><span>{label}</span></div>;
}
export function Modal({ title, subtitle, children, onClose, wide = false }: { title: string; subtitle?: string; children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  const panel = useRef<HTMLDivElement>(null);
  // Capture the trigger before a child input's React autoFocus runs at commit.
  const [returnFocus] = useState(() => typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null);
  useFocusLayer(panel, true, onClose, { returnFocus });
  const content = <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={panel}>
      <div className="modal-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" onClick={onClose} aria-label="Đóng"><X size={20} /></button></div>
      <div className="modal-body">{children}</div>
    </div>
  </div>;
  // Escape stacking contexts and overflow clipping in editor toolbars.
  return typeof document==='undefined'?content:createPortal(content,document.body);
}
