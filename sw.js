/* =====================================================================
 * Shamsi Pro Service Worker (Offline Support & Smart Caching)
 * عدّل رقم الإصدار في CACHE_NAME عند رفع تحديثات رئيسية لإفراغ الكاش القديم
 * ===================================================================== */

const CACHE_PREFIX = 'shamsi-pro-';
const CACHE_NAME = 'shamsi-pro-v1.1.0';

// الملفات الأساسية المطلوبة للعمل بدون إنترنت
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json'
];

// نطاقات واجهات البيانات الحية التي لا يجب تخزينها في الكاش أبداً
function isBypassedUrl(url) {
  if (!url.protocol.startsWith('http')) return true;
  if (url.hostname.endsWith('.workers.dev')) return true;
  if (url.pathname.startsWith('/api/')) return true;
  return false;
}

// تحديد ما إذا كان الملف من مكتبات التصميم الخارجية (CDN)
function isCdnAsset(url) {
  return (
    url.hostname === 'cdn.tailwindcss.com' ||
    url.hostname === 'cdnjs.cloudflare.com' ||
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  );
}

// مرحلة التثبيت: تخزين الملفات الأساسية بأمان دون تعطيل التثبيت عند تعثر ملف فرعي
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_ASSETS.map((asset) => cache.add(new Request(asset, { cache: 'reload' })))
      );
    }).then(() => self.skipWaiting())
  );
});

// مرحلة التفعيل: حذف إصدارات الكاش القديمة فقط وتفعيل التحكم الفوري
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// دعم التحديث الفوري عند إرسال رسالة من الواجهة مستقبلاً
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// إدارة الطلبات (Network-First للصفحات، Stale-While-Revalidate للملفات والمكتبات)
self.addEventListener('fetch', (event) => {
  const request = event.request;

  // لا نعترض طلبات POST/PUT/DELETE حتى لا تتعطل مزامنة Cloudflare D1
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (isBypassedUrl(url)) return;

  const isHtmlNavigation =
    request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html');

  // 1) صفحات HTML: الشبكة أولاً للحصول على أحدث نسخة، ثم الكاش عند انقطاع الإنترنت
  if (isHtmlNavigation) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put('./index.html', copy).catch(() => {});
            });
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedExact = await caches.match(request);
          if (cachedExact) return cachedExact;
          const cachedHome = await caches.match('./index.html');
          if (cachedHome) return cachedHome;
          return new Response(
            '<html lang="ar" dir="rtl"><body style="background:#0F172A;color:#fff;font-family:sans-serif;text-align:center;padding:40px;"><h2>أنت غير متصل بالإنترنت</h2><p>أعد الاتصال ثم أعد تحميل تطبيق شمسي برو.</p></body></html>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        })
    );
    return;
  }

  // 2) ملفات نفس النطاق ومكتبات الـ CDN (الخطوط والأيقونات وTailwind): سرعة من الكاش مع تحديث صامت بالخلفية
  if (url.origin === self.location.origin || isCdnAsset(url)) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        const networkFetch = fetch(request)
          .then((networkResponse) => {
            if (
              networkResponse &&
              (networkResponse.ok || networkResponse.type === 'opaque')
            ) {
              const copy = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => {
                cache.put(request, copy).catch(() => {});
              });
            }
            return networkResponse;
          })
          .catch(() => cachedResponse || Response.error());

        return cachedResponse || networkFetch;
      })
    );
  }
});