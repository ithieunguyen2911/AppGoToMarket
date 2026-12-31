/**
 * Cloudflare Pages proxy worker (_worker.js):
 * Giữ giao diện PWA, API (/api/*) và WebSocket (/ws/*) cùng 1 origin duy nhất
 * https://app-go-to-market.pages.dev (không CORS, cookie HttpOnly SameSite=Lax hoạt động chuẩn trên Safari iPhone).
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) {
      return env.API.fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};
