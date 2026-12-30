import type { Metadata, Viewport } from "next";
import { connection } from 'next/server';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import './vendor-fonts/fonts.css';
import "katex/dist/katex.min.css";
import "./globals.css";
import './interface-upgrade.css';
import './responsive.css';
import './docs-workspace.css';
import './collaboration-dock.css';
import './productivity-workspace.css';
import './accessibility.css';
import './editor-usability.css';
import './dashboard-usability.css';
import './auth-usability.css';
import { Analytics } from '@/components/analytics';
import { ViewportMetrics } from '@/components/viewport-metrics';
import { ControlTooltips } from '@/components/control-tooltips';

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content' };

export const metadata: Metadata = {
  title: { default: "Converge — Cùng viết, cùng tiến", template: "%s · Converge" },
  description: "Không gian cộng tác tài liệu, làm việc ngoại tuyến và quản lý các nhánh nội dung.",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // Next attaches the request's CSP nonce while rendering the document.
  await connection();
  return <html lang="vi"><body><ViewportMetrics />{children}<ControlTooltips/><Analytics /></body></html>;
}
