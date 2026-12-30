import Link from "next/link";

export function Brand({ compact = false }: { compact?: boolean }) {
  return <Link className={`brand ${compact ? "brand-compact" : ""}`} href="/" aria-label="Converge — Trang chủ">
    <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
    {!compact && <span>converge<span className="brand-dot">.</span></span>}
  </Link>;
}
