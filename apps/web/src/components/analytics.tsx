"use client";
import Script from 'next/script';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ANALYTICS_CONSENT_KEY, configureAnalytics, disableAnalytics } from '@/lib/analytics';

export function Analytics() {
  const pathname = usePathname();
  const id = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? '';
  const configured = !pathname.startsWith('/public/') && process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_GA_ENABLED === 'true' && /^G-[A-Z0-9]{4,20}$/.test(id);
  const [consent, setConsent] = useState<'granted' | 'denied' | null>(null);
  const [settings, setSettings] = useState(false);
  useEffect(() => { if (!configured) return; try { const value = localStorage.getItem(ANALYTICS_CONSENT_KEY); if (value === 'granted' || value === 'denied') setConsent(value); } catch { /* consent remains unset and no tag is loaded */ } }, [configured]);
  useEffect(() => { if (!configured || consent !== 'granted') return; configureAnalytics(id, pathname); }, [configured, consent, id, pathname]);
  function choose(value: 'granted' | 'denied') {
    setConsent(value); setSettings(false);
    try { localStorage.setItem(ANALYTICS_CONSENT_KEY, value); } catch { /* applies for current tab only */ }
    if (value === 'denied') disableAnalytics(id);
  }
  if (!configured) return null;
  return <>
    {consent === 'granted' && <Script id="converge-google-analytics" src={`https://www.googletagmanager.com/gtag/js?id=${id}`} strategy="afterInteractive" />}
    {(consent === null || settings) ? <section className="analytics-consent" aria-label="Tùy chọn thống kê"><h3>Cho phép thống kê sử dụng?</h3><p>Giúp cải thiện Converge bằng thống kê truy cập. Sự kiện của ứng dụng không chứa nội dung tài liệu, tin nhắn hay thông tin tài khoản.</p><div><button className="button primary small" onClick={() => choose('granted')}>Cho phép</button><button className="button secondary small" onClick={() => choose('denied')}>Không cho phép</button></div></section> : <button className="analytics-settings" onClick={() => setSettings(true)}>Tùy chọn thống kê</button>}
  </>;
}
