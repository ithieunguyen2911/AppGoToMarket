/**
 * Service Worker cho PWA Đi Chợ Tết 2027.
 * Chiến lược:
 * - Precache toàn bộ tệp tĩnh nội bộ để mở được offline trong siêu thị.
 * - Cache-first cho tệp cùng origin.
 * - Network-first (fallback cache) cho CDN Tailwind & Google Fonts.
 * - Bỏ qua cache (network-only) cho link Google Sheets CSV để dữ liệu đồng bộ luôn mới nhất.
 */

const CACHE_NAME = 'tet-2027-pwa-v7';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/data/defaultData.js',
  './js/utils/Formatters.js',
  './js/models/ShoppingItem.js',
  './js/services/StorageService.js',
  './js/services/BudgetCalculator.js',
  './js/services/GoogleSheetsSyncService.js',
  './js/services/ExcelImportExportService.js',
  './js/services/CloudSyncService.js',
  './js/ui/BottomSheetController.js',
  './js/ui/UIRenderer.js',
  './js/app.js',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

/**
 * Kiểm tra xem URL có phải là nguồn Google Sheets / CSV cần luôn tải mới hay không.
 * @param {URL} url
 * @returns {boolean}
 */
function isLiveSheetRequest(url) {
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  const search = url.search.toLowerCase();
  return (
    host.includes('docs.google.com') ||
    host.includes('googleusercontent.com') ||
    path.endsWith('.csv') ||
    search.includes('output=csv') ||
    search.includes('format=csv')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Luôn bỏ qua cache đối với API Cloud, WebSocket, Google Identity Services và Google Sheets CSV
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/ws/') ||
    url.hostname.toLowerCase().includes('accounts.google.com') ||
    isLiveSheetRequest(url)
  ) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  // Tài nguyên nội bộ: Cache-first để chạy tức thì khi mất mạng
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.ok) {
              const copy = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return networkResponse;
          })
          .catch(() => caches.match('./index.html'));
      })
    );
    return;
  }

  // CDN bên ngoài (Tailwind / Google Fonts): Network-first kèm cache fallback
  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse && (networkResponse.ok || networkResponse.type === 'opaque')) {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return networkResponse;
      })
      .catch(() => caches.match(request))
  );
});
