export type AnalyticsAction = 'login' | 'sign_up' | 'document_create' | 'branch_create' | 'merge_accept' | 'chat_send';
declare global {
  interface Window { dataLayer?: unknown[]; gtag?: (...arguments_: unknown[]) => void; __convergeAnalytics?: string; }
}

/** Route names only: never transmit document IDs, query strings, titles, account data or chat. */
export function analyticsRoute(pathname: string) {
  const path = pathname.split(/[?#]/)[0];
  if (/^\/documents\/[^/]+\/?$/.test(path)) return { path: '/documents/document', title: 'Converge · Tài liệu' };
  const known: Record<string, string> = { '/': 'Không gian làm việc', '/login': 'Đăng nhập', '/register': 'Đăng ký', '/lab': 'Phòng thí nghiệm' };
  return { path: path in known ? path : '/other', title: `Converge · ${known[path] ?? 'Ứng dụng'}` };
}

export function analyticsAction(path: string, method = 'GET'): AnalyticsAction | null {
  if (method.toUpperCase() !== 'POST') return null;
  if (path === '/auth/login') return 'login';
  if (path === '/auth/register') return 'sign_up';
  if (path === '/documents') return 'document_create';
  if (/^\/documents\/[^/]+\/branches$/.test(path)) return 'branch_create';
  if (/^\/documents\/[^/]+\/merge-requests\/[^/]+\/accept$/.test(path)) return 'merge_accept';
  if (/^\/documents\/[^/]+\/messages$/.test(path)) return 'chat_send';
  return null;
}

export function trackAction(path: string, method?: string) {
  if (typeof window === 'undefined' || !window.__convergeAnalytics || !window.gtag) return;
  const id = window.__convergeAnalytics;
  if ((window as unknown as Record<string, unknown>)[`ga-disable-${id}`]) return;
  const action = analyticsAction(path, method);
  if (action) window.gtag('event', action, { send_to: id });
}

export const ANALYTICS_CONSENT_KEY = 'converge.analytics.consent.v1';

export function configureAnalytics(id: string, pathname: string) {
  if (typeof window === 'undefined' || !/^G-[A-Z0-9]{4,20}$/.test(id)) return;
  window.dataLayer ??= [];
  window.gtag ??= function (..._arguments: unknown[]) { window.dataLayer!.push(arguments); };
  (window as unknown as Record<string, unknown>)[`ga-disable-${id}`] = false;
  const route = analyticsRoute(pathname);
  const safeLocation = new URL(route.path, location.origin).href;
  if (window.__convergeAnalytics !== id) {
    window.gtag('consent', 'default', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    window.gtag('js', new Date());
    window.gtag('config', id, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false, page_location: safeLocation, page_referrer: '', page_title: route.title });
    window.__convergeAnalytics = id;
  }
  window.gtag('consent', 'update', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  window.gtag('set', { page_location: safeLocation, page_referrer: '', page_title: route.title });
  window.gtag('event', 'page_view', { send_to: id, page_location: safeLocation, page_referrer: '', page_title: route.title });
}

export function disableAnalytics(id: string) {
  if (typeof window === 'undefined') return;
  (window as unknown as Record<string, unknown>)[`ga-disable-${id}`] = true;
  window.gtag?.('consent', 'update', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
  const domains = location.hostname.split('.');
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (!/^_ga(?:_|$)/.test(name)) continue;
    document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
    for (let index = 0; index < domains.length - 1; index++) document.cookie = `${name}=; Max-Age=0; Path=/; Domain=.${domains.slice(index).join('.')}; SameSite=Lax`;
  }
}
