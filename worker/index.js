/**
 * Cloudflare Worker API cho AppGoToMarket:
 * - Auth (Email/Tên đăng nhập + Mật khẩu băm PBKDF2-SHA256 + JWT HttpOnly Cookie).
 * - Multi-Plan (Kế hoạch riêng & Kế hoạch chia sẻ chung).
 * - RBAC (owner / editor / viewer) + Khóa kế hoạch (is_locked).
 * - Invite Tokens (tạo / xem trước / tham gia / thu hồi link mời).
 * - Offline-First Delta Sync (?since=...) + Batch Upsert + Soft Delete (deleted_at).
 * - Realtime WebSocket (<1s) qua Durable Object PlanRoomDO (WebSocket Hibernation API).
 */

import { DurableObject } from 'cloudflare:workers';

const SESSION_COOKIE = 'agtm_session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 ngày
const PBKDF2_ITERATIONS = 100000;

const enc = new TextEncoder();
const dec = new TextDecoder();

/* ==========================================================================
   Tiện ích HTTP / JSON / Base64URL / Crypto
   ========================================================================== */

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url) {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function randomHex(byteLen = 16) {
  const arr = new Uint8Array(byteLen);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashPassword(password, saltHex) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBytes = new Uint8Array(saltHex.match(/.{2}/g).map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return bytesToBase64Url(new Uint8Array(bits));
}

/* ==========================================================================
   Xác thực Google ID Token (RS256) qua Public JWKS của Google (không cần Client Secret)
   ========================================================================== */

let cachedGoogleJwks = null;
let cachedGoogleJwksExpiry = 0;

async function fetchGoogleJwks(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedGoogleJwks && cachedGoogleJwksExpiry > now) {
    return cachedGoogleJwks;
  }
  const res = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!res.ok) {
    throw new Error('Không thể tải khóa công khai xác thực từ Google.');
  }
  const data = await res.json();
  cachedGoogleJwks = Array.isArray(data?.keys) ? data.keys : [];
  cachedGoogleJwksExpiry = now + 60 * 60 * 1000; // Cache 1 giờ mỗi isolate
  return cachedGoogleJwks;
}

async function verifyGoogleIdToken(credential, expectedClientId) {
  if (!expectedClientId) {
    throw new Error('Chưa cấu hình GOOGLE_CLIENT_ID trên máy chủ.');
  }
  if (!credential || typeof credential !== 'string') {
    throw new Error('Thiếu mã xác thực Google (ID Token).');
  }

  const parts = credential.split('.');
  if (parts.length !== 3) {
    throw new Error('Định dạng mã xác thực Google không hợp lệ.');
  }

  let header;
  let payload;
  try {
    header = JSON.parse(dec.decode(base64UrlToBytes(parts[0])));
    payload = JSON.parse(dec.decode(base64UrlToBytes(parts[1])));
  } catch {
    throw new Error('Không thể giải mã token Google.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Thuật toán token Google không được hỗ trợ.');
  }

  let keys = await fetchGoogleJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchGoogleJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('Không tìm thấy khóa ký phù hợp từ Google.');
  }

  const rsaKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = enc.encode(`${parts[0]}.${parts[1]}`);
  const sigBytes = base64UrlToBytes(parts[2]);
  const validSig = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', rsaKey, sigBytes, signingInput);
  if (!validSig) {
    throw new Error('Chữ ký token Google không hợp lệ.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const validIss = payload.iss === 'https://accounts.google.com' || payload.iss === 'accounts.google.com';
  if (!validIss) throw new Error('Nguồn phát hành token không hợp lệ.');
  if (payload.aud !== expectedClientId) throw new Error('Token không thuộc ứng dụng này.');
  if (!payload.exp || payload.exp <= nowSec) throw new Error('Token Google đã hết hạn.');
  if (!payload.sub || !payload.email) throw new Error('Token thiếu thông tin tài khoản.');
  if (payload.email_verified !== true && payload.email_verified !== 'true') {
    throw new Error('Email Google chưa được xác minh.');
  }

  return {
    sub: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    name: String(payload.name || payload.email.split('@')[0]).trim().slice(0, 50)
  };
}

async function findOrCreateGoogleUser(env, claims) {
  let user = await env.DB.prepare(
    'SELECT id, email, display_name, created_at, google_sub FROM users WHERE google_sub = ?'
  )
    .bind(claims.sub)
    .first();

  if (user) {
    return {
      id: user.id,
      account: user.email,
      displayName: user.display_name,
      createdAt: user.created_at
    };
  }

  // Liên kết tự động nếu người dùng từng đăng ký bằng chính email Google này
  user = await env.DB.prepare(
    'SELECT id, email, display_name, created_at, google_sub FROM users WHERE email = ?'
  )
    .bind(claims.email)
    .first();

  if (user) {
    await env.DB.prepare('UPDATE users SET google_sub = ? WHERE id = ?')
      .bind(claims.sub, user.id)
      .run();
    return {
      id: user.id,
      account: user.email,
      displayName: user.display_name,
      createdAt: user.created_at
    };
  }

  // Tạo tài khoản mới chỉ đăng nhập qua Google
  const userId = `u_${randomHex(12)}`;
  const now = new Date().toISOString();
  await env.DB.prepare(
    'INSERT INTO users (id, email, display_name, password_hash, salt, google_sub, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(userId, claims.email, claims.name, `google_oauth_only_${randomHex(16)}`, randomHex(16), claims.sub, now)
    .run();

  return {
    id: userId,
    account: claims.email,
    displayName: claims.name,
    createdAt: now
  };
}

async function getJwtKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function signJwt(payload, secret) {
  const header = bytesToBase64Url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = bytesToBase64Url(enc.encode(JSON.stringify(payload)));
  const signingInput = `${header}.${body}`;
  const key = await getJwtKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(signingInput)));
  return `${signingInput}.${bytesToBase64Url(sig)}`;
}

async function verifyJwt(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const signingInput = `${parts[0]}.${parts[1]}`;
    const key = await getJwtKey(secret);
    const sigBytes = base64UrlToBytes(parts[2]);
    const ok = await crypto.subtle.verify('HMAC', key, sigBytes, enc.encode(signingInput));
    if (!ok) return null;
    const payload = JSON.parse(dec.decode(base64UrlToBytes(parts[1])));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader) return result;
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    result[k] = decodeURIComponent(v);
  });
  return result;
}

function makeSessionCookie(token, maxAge = SESSION_MAX_AGE) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

async function getCurrentUser(request, env) {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;
  const payload = await verifyJwt(token, env.JWT_SECRET);
  if (!payload || !payload.sub) return null;

  const user = await env.DB.prepare(
    'SELECT id, email, display_name, created_at FROM users WHERE id = ?'
  )
    .bind(payload.sub)
    .first();

  if (!user) return null;
  return {
    id: user.id,
    account: user.email,
    displayName: user.display_name,
    createdAt: user.created_at
  };
}

function formatPlanRow(row) {
  let categoryLimits = {};
  let defaultStores = [];
  try {
    categoryLimits = JSON.parse(row.category_limits_json || '{}');
  } catch {
    categoryLimits = {};
  }
  try {
    defaultStores = JSON.parse(row.default_stores_json || '[]');
  } catch {
    defaultStores = [];
  }

  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerName: row.owner_name || '',
    title: row.title,
    subtitle: row.subtitle || '',
    sourceType: row.source_type || 'default',
    totalBudget: Number(row.total_budget) || 0,
    categoryLimits,
    defaultStores,
    sheetUrl: row.sheet_url || '',
    isLocked: Boolean(row.is_locked),
    version: Number(row.version) || 1,
    updatedAt: row.updated_at,
    role: row.role || undefined,
    memberCount: row.member_count !== undefined ? Number(row.member_count) : undefined,
    itemCount: row.item_count !== undefined ? Number(row.item_count) : undefined,
    boughtCount: row.bought_count !== undefined ? Number(row.bought_count) : undefined
  };
}

function formatItemRow(row) {
  return {
    id: row.id,
    planId: row.plan_id,
    stt: Number(row.stt) || 1,
    name: row.name,
    category: row.category || '',
    phase: row.phase || '',
    channel: row.channel || 'Siêu thị',
    priority: row.priority || 'Trung bình',
    store: row.store || 'khác',
    qty: Number(row.qty) || 1,
    estPrice: Number(row.est_price) || 0,
    estTotal: Number(row.est_total) || 0,
    actualSpent: row.actual_spent === null || row.actual_spent === undefined ? null : Number(row.actual_spent),
    status: row.status === 'bought' ? 'bought' : 'pending',
    boughtByUserId: row.bought_by_user_id || null,
    boughtByName: row.bought_by_name || null,
    boughtAt: row.bought_at || null,
    source: row.source === 'local' ? 'local' : 'sheet',
    version: Number(row.version) || 1,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at || null
  };
}

async function getMembership(env, planId, userId) {
  return env.DB.prepare(
    'SELECT plan_id, user_id, role, joined_at FROM plan_members WHERE plan_id = ? AND user_id = ?'
  )
    .bind(planId, userId)
    .first();
}

async function broadcastToRoom(env, planId, payload) {
  try {
    const stub = env.PLAN_ROOM.getByName(planId);
    await stub.broadcastEvent(payload);
  } catch (err) {
    console.warn('DO broadcast warning:', err?.message || err);
  }
}

/* ==========================================================================
   Durable Object: PlanRoomDO (WebSocket Hibernation API — <1s Realtime)
   Mỗi kế hoạch (planId) có đúng 1 instance DO riêng biệt.
   ========================================================================== */

export class PlanRoomDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
  }

  _collectPresence() {
    const sockets = this.ctx.getWebSockets();
    const uniqueUsers = new Map();
    for (const ws of sockets) {
      const meta = ws.deserializeAttachment();
      if (meta && meta.userId) {
        uniqueUsers.set(meta.userId, {
          userId: meta.userId,
          displayName: meta.displayName,
          role: meta.role
        });
      }
    }
    return {
      type: 'presence',
      onlineCount: uniqueUsers.size,
      connectionCount: sockets.length,
      members: Array.from(uniqueUsers.values())
    };
  }

  _broadcastRaw(payloadObj) {
    const text = JSON.stringify(payloadObj);
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      try {
        ws.send(text);
      } catch {
        // Socket đã đóng, bỏ qua
      }
    }
  }

  async fetch(request) {
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket Upgrade', { status: 426 });
    }

    const userId = request.headers.get('X-User-Id') || '';
    const displayName = decodeURIComponent(request.headers.get('X-User-Name') || 'Thành viên');
    const role = request.headers.get('X-User-Role') || 'viewer';

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ userId, displayName, role, connectedAt: Date.now() });

    // Phát sóng danh sách người đang xem ngay khi có thành viên mới vào
    this._broadcastRaw(this._collectPresence());

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== 'string') return;
    try {
      const data = JSON.parse(message);
      if (data && data.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      }
    } catch {
      // Bỏ qua thông điệp không hợp lệ
    }
  }

  async webSocketClose(ws) {
    try {
      ws.close(1000, 'Closing');
    } catch {
      // Ignore
    }
    this._broadcastRaw(this._collectPresence());
  }

  async webSocketError(ws) {
    try {
      ws.close(1011, 'Error');
    } catch {
      // Ignore
    }
    this._broadcastRaw(this._collectPresence());
  }

  /**
   * RPC method được Worker gọi sau khi ghi dữ liệu thành công vào Cloudflare D1.
   * Phát tức thì (<1s) đến toàn bộ thiết bị đang mở cùng kế hoạch.
   * @param {Object} eventPayload
   */
  async broadcastEvent(eventPayload) {
    this._broadcastRaw(eventPayload);
    return { deliveredTo: this.ctx.getWebSockets().length };
  }
}

/* ==========================================================================
   Xử lý các route REST API (/api/*) & WebSocket (/ws/plans/:planId)
   ========================================================================== */

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function handleRegister(request, env) {
  const body = await readJsonBody(request);
  if (!body) return json({ error: 'Dữ liệu gửi lên không hợp lệ.' }, 400);

  const account = String(body.account || body.email || '').trim().toLowerCase();
  const displayName = String(body.displayName || '').trim();
  const password = String(body.password || '');

  if (account.length < 3 || account.length > 100 || /\s/.test(account)) {
    return json({ error: 'Email hoặc tên đăng nhập cần tối thiểu 3 ký tự và không chứa khoảng trắng.' }, 400);
  }
  if (!displayName || displayName.length > 50) {
    return json({ error: 'Vui lòng nhập tên hiển thị (tối đa 50 ký tự).' }, 400);
  }
  if (password.length < 6 || password.length > 128) {
    return json({ error: 'Mật khẩu cần tối thiểu 6 ký tự.' }, 400);
  }

  const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(account).first();
  if (existing) {
    return json({ error: 'Email hoặc tên đăng nhập này đã được sử dụng.' }, 409);
  }

  const userId = `u_${randomHex(12)}`;
  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  const now = new Date().toISOString();

  await env.DB.prepare(
    'INSERT INTO users (id, email, display_name, password_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(userId, account, displayName, passwordHash, salt, now)
    .run();

  const token = await signJwt(
    { sub: userId, exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE },
    env.JWT_SECRET
  );

  return json(
    { user: { id: userId, account, displayName, createdAt: now } },
    201,
    { 'Set-Cookie': makeSessionCookie(token) }
  );
}

async function handleLogin(request, env) {
  const body = await readJsonBody(request);
  if (!body) return json({ error: 'Dữ liệu gửi lên không hợp lệ.' }, 400);

  const account = String(body.account || body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (!account || !password) {
    return json({ error: 'Vui lòng nhập đầy đủ tài khoản và mật khẩu.' }, 400);
  }

  const user = await env.DB.prepare(
    'SELECT id, email, display_name, password_hash, salt, created_at FROM users WHERE email = ?'
  )
    .bind(account)
    .first();

  if (!user) {
    return json({ error: 'Sai tài khoản hoặc mật khẩu.' }, 401);
  }
  if (String(user.password_hash || '').startsWith('google_oauth_only_')) {
    return json({ error: 'Tài khoản này dùng Đăng nhập bằng Google. Hãy bấm nút "Tiếp tục với Google".' }, 401);
  }

  const computedHash = await hashPassword(password, user.salt);
  if (!safeEqual(computedHash, user.password_hash)) {
    return json({ error: 'Sai tài khoản hoặc mật khẩu.' }, 401);
  }

  const token = await signJwt(
    { sub: user.id, exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE },
    env.JWT_SECRET
  );

  return json(
    {
      user: {
        id: user.id,
        account: user.email,
        displayName: user.display_name,
        createdAt: user.created_at
      }
    },
    200,
    { 'Set-Cookie': makeSessionCookie(token) }
  );
}

function handleLogout() {
  return json({ ok: true }, 200, { 'Set-Cookie': makeSessionCookie('', 0) });
}

async function handleListPlans(env, user) {
  const rows = await env.DB.prepare(`
    SELECT
      p.*,
      pm.role,
      u.display_name AS owner_name,
      (SELECT COUNT(*) FROM plan_members m WHERE m.plan_id = p.id) AS member_count,
      (SELECT COUNT(*) FROM items i WHERE i.plan_id = p.id AND i.deleted_at IS NULL) AS item_count,
      (SELECT COUNT(*) FROM items i WHERE i.plan_id = p.id AND i.deleted_at IS NULL AND i.status = 'bought') AS bought_count
    FROM plan_members pm
    JOIN plans p ON p.id = pm.plan_id
    JOIN users u ON u.id = p.owner_id
    WHERE pm.user_id = ?
    ORDER BY p.updated_at DESC
  `)
    .bind(user.id)
    .all();

  const owned = [];
  const shared = [];
  for (const row of rows.results || []) {
    const formatted = formatPlanRow(row);
    if (row.role === 'owner') {
      owned.push(formatted);
    } else {
      shared.push(formatted);
    }
  }
  return json({ owned, shared });
}

async function handleCreatePlan(request, env, user) {
  const body = await readJsonBody(request);
  if (!body) return json({ error: 'Dữ liệu kế hoạch không hợp lệ.' }, 400);

  const title = String(body.title || '').trim();
  if (!title || title.length > 100) {
    return json({ error: 'Vui lòng nhập tên kế hoạch (1–100 ký tự).' }, 400);
  }

  const planId = `pl_${randomHex(10)}`;
  const now = new Date().toISOString();
  const totalBudget = Math.max(0, Math.round(Number(body.totalBudget) || 0));
  const categoryLimits = body.categoryLimits && typeof body.categoryLimits === 'object' ? body.categoryLimits : {};
  const defaultStores = Array.isArray(body.defaultStores) ? body.defaultStores : [];
  const subtitle = String(body.subtitle || '').trim();
  const sourceType = String(body.sourceType || 'custom').trim();
  const sheetUrl = String(body.sheetUrl || '').trim();

  const stmts = [
    env.DB.prepare(`
      INSERT INTO plans (id, owner_id, title, subtitle, source_type, total_budget, category_limits_json, default_stores_json, sheet_url, is_locked, version, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)
    `).bind(
      planId,
      user.id,
      title,
      subtitle,
      sourceType,
      totalBudget,
      JSON.stringify(categoryLimits),
      JSON.stringify(defaultStores),
      sheetUrl,
      now,
      now
    ),
    env.DB.prepare('INSERT INTO plan_members (plan_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').bind(
      planId,
      user.id,
      'owner',
      now
    )
  ];

  const items = Array.isArray(body.items) ? body.items : [];
  for (let idx = 0; idx < items.length; idx += 1) {
    const it = items[idx];
    if (!it || !String(it.name || '').trim()) continue;
    const itemId = String(it.id || `it_${randomHex(8)}`);
    const isBought = it.status === 'bought';
    const qty = Math.max(0.01, Number(it.qty) || 1);
    const estPrice = Math.max(0, Math.round(Number(it.estPrice) || 0));
    const estTotal = Math.round(Number(it.estTotal) || qty * estPrice);
    const actualSpent = it.actualSpent === null || it.actualSpent === undefined
      ? (isBought ? estTotal : null)
      : Math.max(0, Math.round(Number(it.actualSpent)));

    stmts.push(
      env.DB.prepare(`
        INSERT OR REPLACE INTO items (
          id, plan_id, stt, name, category, phase, channel, priority, store,
          qty, est_price, est_total, actual_spent, status,
          bought_by_user_id, bought_by_name, bought_at,
          source, version, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)
      `).bind(
        itemId,
        planId,
        Number(it.stt) || idx + 1,
        String(it.name).trim(),
        String(it.category || '').trim(),
        String(it.phase || '').trim(),
        String(it.channel || 'Siêu thị').trim(),
        String(it.priority || 'Trung bình').trim(),
        String(it.store || 'khác').trim().toLowerCase(),
        qty,
        estPrice,
        estTotal,
        actualSpent,
        isBought ? 'bought' : 'pending',
        isBought ? (it.boughtByUserId || user.id) : null,
        isBought ? (it.boughtByName || user.displayName) : null,
        isBought ? (it.boughtAt || now) : null,
        it.source === 'local' ? 'local' : 'sheet',
        now
      )
    );
  }

  await env.DB.batch(stmts);

  const created = await env.DB.prepare(`
    SELECT p.*, 'owner' AS role, u.display_name AS owner_name
    FROM plans p JOIN users u ON u.id = p.owner_id
    WHERE p.id = ?
  `)
    .bind(planId)
    .first();

  return json({ plan: formatPlanRow(created), role: 'owner', itemCount: items.length }, 201);
}

async function handleGetPlanSync(url, env, user, planId) {
  const member = await getMembership(env, planId, user.id);
  if (!member) {
    return json({ error: 'Bạn không có quyền truy cập kế hoạch này.' }, 403);
  }

  const planRow = await env.DB.prepare(`
    SELECT p.*, u.display_name AS owner_name
    FROM plans p JOIN users u ON u.id = p.owner_id
    WHERE p.id = ?
  `)
    .bind(planId)
    .first();

  if (!planRow) {
    return json({ error: 'Không tìm thấy kế hoạch.' }, 404);
  }

  const since = url.searchParams.get('since');
  let itemsQuery;
  if (since) {
    itemsQuery = env.DB.prepare(
      'SELECT * FROM items WHERE plan_id = ? AND updated_at > ? ORDER BY stt ASC, id ASC'
    ).bind(planId, since);
  } else {
    itemsQuery = env.DB.prepare(
      'SELECT * FROM items WHERE plan_id = ? AND deleted_at IS NULL ORDER BY stt ASC, id ASC'
    ).bind(planId);
  }

  const membersRes = await env.DB.prepare(`
    SELECT pm.user_id, pm.role, pm.joined_at, u.display_name, u.email
    FROM plan_members pm JOIN users u ON u.id = pm.user_id
    WHERE pm.plan_id = ?
    ORDER BY CASE pm.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, pm.joined_at ASC
  `)
    .bind(planId)
    .all();

  const itemsRes = await itemsQuery.all();
  const serverTime = new Date().toISOString();

  return json({
    plan: formatPlanRow({ ...planRow, role: member.role }),
    role: member.role,
    members: (membersRes.results || []).map((m) => ({
      userId: m.user_id,
      displayName: m.display_name,
      account: m.email,
      role: m.role,
      joinedAt: m.joined_at
    })),
    items: (itemsRes.results || []).map(formatItemRow),
    isDelta: Boolean(since),
    serverTime
  });
}

async function handlePatchPlan(request, env, user, planId) {
  const member = await getMembership(env, planId, user.id);
  if (!member || member.role !== 'owner') {
    return json({ error: 'Chỉ chủ kế hoạch mới có quyền thay đổi cài đặt hoặc khóa kế hoạch.' }, 403);
  }

  const body = await readJsonBody(request);
  if (!body) return json({ error: 'Dữ liệu không hợp lệ.' }, 400);

  const existing = await env.DB.prepare('SELECT * FROM plans WHERE id = ?').bind(planId).first();
  if (!existing) return json({ error: 'Không tìm thấy kế hoạch.' }, 404);

  const title = body.title !== undefined ? String(body.title).trim() : existing.title;
  if (!title) return json({ error: 'Tên kế hoạch không được để trống.' }, 400);

  const subtitle = body.subtitle !== undefined ? String(body.subtitle).trim() : existing.subtitle;
  const sourceType = body.sourceType !== undefined ? String(body.sourceType).trim() : existing.source_type;
  const totalBudget = body.totalBudget !== undefined
    ? Math.max(0, Math.round(Number(body.totalBudget) || 0))
    : existing.total_budget;
  const categoryLimitsJson = body.categoryLimits !== undefined
    ? JSON.stringify(body.categoryLimits || {})
    : existing.category_limits_json;
  const defaultStoresJson = body.defaultStores !== undefined
    ? JSON.stringify(Array.isArray(body.defaultStores) ? body.defaultStores : [])
    : existing.default_stores_json;
  const sheetUrl = body.sheetUrl !== undefined ? String(body.sheetUrl).trim() : existing.sheet_url;
  const isLocked = body.isLocked !== undefined ? (body.isLocked ? 1 : 0) : existing.is_locked;
  const now = new Date().toISOString();

  await env.DB.prepare(`
    UPDATE plans
    SET title = ?, subtitle = ?, source_type = ?, total_budget = ?,
        category_limits_json = ?, default_stores_json = ?, sheet_url = ?,
        is_locked = ?, version = version + 1, updated_at = ?
    WHERE id = ?
  `)
    .bind(
      title,
      subtitle,
      sourceType,
      totalBudget,
      categoryLimitsJson,
      defaultStoresJson,
      sheetUrl,
      isLocked,
      now,
      planId
    )
    .run();

  const updatedRow = await env.DB.prepare(`
    SELECT p.*, 'owner' AS role, u.display_name AS owner_name
    FROM plans p JOIN users u ON u.id = p.owner_id
    WHERE p.id = ?
  `)
    .bind(planId)
    .first();

  const formattedPlan = formatPlanRow(updatedRow);
  await broadcastToRoom(env, planId, {
    type: 'plan_updated',
    planId,
    plan: formattedPlan,
    actor: { userId: user.id, displayName: user.displayName },
    serverTime: now
  });

  return json({ plan: formattedPlan, serverTime: now });
}

async function handleDeletePlan(env, user, planId) {
  const member = await getMembership(env, planId, user.id);
  if (!member || member.role !== 'owner') {
    return json({ error: 'Chỉ chủ kế hoạch mới có quyền xóa kế hoạch.' }, 403);
  }

  await env.DB.prepare('DELETE FROM plans WHERE id = ?').bind(planId).run();
  await broadcastToRoom(env, planId, {
    type: 'plan_deleted',
    planId,
    actor: { userId: user.id, displayName: user.displayName }
  });
  return json({ ok: true, planId });
}

async function handleSyncBatch(request, env, user, planId) {
  const member = await getMembership(env, planId, user.id);
  if (!member) {
    return json({ error: 'Bạn không thuộc kế hoạch này.' }, 403);
  }
  if (member.role === 'viewer') {
    return json({ error: 'Bạn đang ở chế độ Chỉ xem, không thể thay đổi dữ liệu.' }, 403);
  }

  const planRow = await env.DB.prepare('SELECT * FROM plans WHERE id = ?').bind(planId).first();
  if (!planRow) return json({ error: 'Không tìm thấy kế hoạch.' }, 404);

  if (member.role !== 'owner' && Boolean(planRow.is_locked)) {
    return json({ error: 'Kế hoạch này đang bị Chủ kế hoạch khóa chỉnh sửa.' }, 403);
  }

  const body = await readJsonBody(request);
  const operations = Array.isArray(body?.operations) ? body.operations : [];
  if (operations.length === 0) {
    return json({ updatedItems: [], deletedIds: [], serverTime: new Date().toISOString() });
  }

  const now = new Date().toISOString();
  const stmts = [];
  const updatedIds = new Set();
  const deletedIds = new Set();
  let replacedAll = false;
  let updatedPlanObj = null;

  for (const op of operations) {
    if (!op || !op.type) continue;

    if (op.type === 'replace_all') {
      if (member.role !== 'owner') {
        return json({ error: 'Chỉ chủ kế hoạch mới được nhập Excel / đồng bộ thay thế toàn bộ.' }, 403);
      }
      replacedAll = true;
      stmts.push(
        env.DB.prepare('UPDATE items SET deleted_at = ?, updated_at = ?, version = version + 1 WHERE plan_id = ? AND deleted_at IS NULL')
          .bind(now, now, planId)
      );

      if (op.planMeta && typeof op.planMeta === 'object') {
        const pm = op.planMeta;
        stmts.push(
          env.DB.prepare(`
            UPDATE plans
            SET title = ?, subtitle = ?, source_type = ?, total_budget = ?,
                category_limits_json = ?, default_stores_json = ?, sheet_url = ?,
                version = version + 1, updated_at = ?
            WHERE id = ?
          `).bind(
            String(pm.title || planRow.title).trim(),
            String(pm.subtitle ?? planRow.subtitle).trim(),
            String(pm.sourceType || planRow.source_type).trim(),
            Math.max(0, Math.round(Number(pm.totalBudget ?? planRow.total_budget) || 0)),
            JSON.stringify(pm.categoryLimits !== undefined ? pm.categoryLimits : JSON.parse(planRow.category_limits_json || '{}')),
            JSON.stringify(Array.isArray(pm.defaultStores) ? pm.defaultStores : JSON.parse(planRow.default_stores_json || '[]')),
            String(pm.sheetUrl ?? planRow.sheet_url).trim(),
            now,
            planId
          )
        );
      }

      const incoming = Array.isArray(op.items) ? op.items : [];
      for (let i = 0; i < incoming.length; i += 1) {
        const it = incoming[i];
        if (!it || !String(it.name || '').trim()) continue;
        const itemId = String(it.id || `it_${randomHex(8)}`);
        const isBought = it.status === 'bought';
        const qty = Math.max(0.01, Number(it.qty) || 1);
        const estPrice = Math.max(0, Math.round(Number(it.estPrice) || 0));
        const estTotal = Math.round(Number(it.estTotal) || qty * estPrice);
        const actualSpent = it.actualSpent === null || it.actualSpent === undefined
          ? (isBought ? estTotal : null)
          : Math.max(0, Math.round(Number(it.actualSpent)));

        stmts.push(
          env.DB.prepare(`
            INSERT INTO items (
              id, plan_id, stt, name, category, phase, channel, priority, store,
              qty, est_price, est_total, actual_spent, status,
              bought_by_user_id, bought_by_name, bought_at,
              source, version, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)
            ON CONFLICT(plan_id, id) DO UPDATE SET
              stt = excluded.stt,
              name = excluded.name,
              category = excluded.category,
              phase = excluded.phase,
              channel = excluded.channel,
              priority = excluded.priority,
              store = excluded.store,
              qty = excluded.qty,
              est_price = excluded.est_price,
              est_total = excluded.est_total,
              actual_spent = excluded.actual_spent,
              status = excluded.status,
              bought_by_user_id = excluded.bought_by_user_id,
              bought_by_name = excluded.bought_by_name,
              bought_at = excluded.bought_at,
              source = excluded.source,
              version = items.version + 1,
              updated_at = excluded.updated_at,
              deleted_at = NULL
          `).bind(
            itemId,
            planId,
            Number(it.stt) || i + 1,
            String(it.name).trim(),
            String(it.category || '').trim(),
            String(it.phase || '').trim(),
            String(it.channel || 'Siêu thị').trim(),
            String(it.priority || 'Trung bình').trim(),
            String(it.store || 'khác').trim().toLowerCase(),
            qty,
            estPrice,
            estTotal,
            actualSpent,
            isBought ? 'bought' : 'pending',
            isBought ? (it.boughtByUserId || user.id) : null,
            isBought ? (it.boughtByName || user.displayName) : null,
            isBought ? (it.boughtAt || now) : null,
            it.source === 'local' ? 'local' : 'sheet',
            now
          )
        );
      }
      continue;
    }

    if (op.type === 'delete' && op.id) {
      const id = String(op.id);
      deletedIds.add(id);
      updatedIds.delete(id);
      stmts.push(
        env.DB.prepare('UPDATE items SET deleted_at = ?, updated_at = ?, version = version + 1 WHERE plan_id = ? AND id = ?')
          .bind(now, now, planId, id)
      );
      continue;
    }

    if (op.type === 'upsert' && op.item && op.item.id && String(op.item.name || '').trim()) {
      const it = op.item;
      const itemId = String(it.id);
      const isBought = it.status === 'bought';
      const qty = Math.max(0.01, Number(it.qty) || 1);
      const estPrice = Math.max(0, Math.round(Number(it.estPrice) || 0));
      const estTotal = Math.round(Number(it.estTotal) || qty * estPrice);
      const actualSpent = it.actualSpent === null || it.actualSpent === undefined
        ? (isBought ? estTotal : null)
        : Math.max(0, Math.round(Number(it.actualSpent)));

      // Luôn gắn dấu vết người mua từ user đã xác thực phía server
      const existingItem = await env.DB.prepare(
        'SELECT status, bought_by_user_id, bought_by_name, bought_at FROM items WHERE plan_id = ? AND id = ?'
      )
        .bind(planId, itemId)
        .first();

      let boughtByUserId = null;
      let boughtByName = null;
      let boughtAt = null;
      if (isBought) {
        if (existingItem && existingItem.status === 'bought' && existingItem.bought_by_user_id) {
          boughtByUserId = existingItem.bought_by_user_id;
          boughtByName = existingItem.bought_by_name;
          boughtAt = existingItem.bought_at;
        } else {
          boughtByUserId = user.id;
          boughtByName = user.displayName;
          boughtAt = now;
        }
      }

      updatedIds.add(itemId);
      deletedIds.delete(itemId);

      stmts.push(
        env.DB.prepare(`
          INSERT INTO items (
            id, plan_id, stt, name, category, phase, channel, priority, store,
            qty, est_price, est_total, actual_spent, status,
            bought_by_user_id, bought_by_name, bought_at,
            source, version, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)
          ON CONFLICT(plan_id, id) DO UPDATE SET
            stt = excluded.stt,
            name = excluded.name,
            category = excluded.category,
            phase = excluded.phase,
            channel = excluded.channel,
            priority = excluded.priority,
            store = excluded.store,
            qty = excluded.qty,
            est_price = excluded.est_price,
            est_total = excluded.est_total,
            actual_spent = excluded.actual_spent,
            status = excluded.status,
            bought_by_user_id = excluded.bought_by_user_id,
            bought_by_name = excluded.bought_by_name,
            bought_at = excluded.bought_at,
            source = excluded.source,
            version = items.version + 1,
            updated_at = excluded.updated_at,
            deleted_at = NULL
        `).bind(
          itemId,
          planId,
          Number(it.stt) || 1,
          String(it.name).trim(),
          String(it.category || '').trim(),
          String(it.phase || '').trim(),
          String(it.channel || 'Siêu thị').trim(),
          String(it.priority || 'Trung bình').trim(),
          String(it.store || 'khác').trim().toLowerCase(),
          qty,
          estPrice,
          estTotal,
          actualSpent,
          isBought ? 'bought' : 'pending',
          boughtByUserId,
          boughtByName,
          boughtAt,
          it.source === 'local' ? 'local' : 'sheet',
          now
        )
      );
    }
  }

  if (stmts.length > 0) {
    stmts.push(
      env.DB.prepare('UPDATE plans SET updated_at = ?, version = version + 1 WHERE id = ?').bind(now, planId)
    );
    await env.DB.batch(stmts);
  }

  let updatedItems = [];
  if (replacedAll) {
    const allRes = await env.DB.prepare(
      'SELECT * FROM items WHERE plan_id = ? AND deleted_at IS NULL ORDER BY stt ASC, id ASC'
    )
      .bind(planId)
      .all();
    updatedItems = (allRes.results || []).map(formatItemRow);

    const pRow = await env.DB.prepare(`
      SELECT p.*, ? AS role, u.display_name AS owner_name
      FROM plans p JOIN users u ON u.id = p.owner_id
      WHERE p.id = ?
    `)
      .bind(member.role, planId)
      .first();
    if (pRow) updatedPlanObj = formatPlanRow(pRow);
  } else if (updatedIds.size > 0) {
    const idArr = Array.from(updatedIds);
    const placeholders = idArr.map(() => '?').join(',');
    const res = await env.DB.prepare(
      `SELECT * FROM items WHERE plan_id = ? AND id IN (${placeholders})`
    )
      .bind(planId, ...idArr)
      .all();
    updatedItems = (res.results || []).map(formatItemRow);
  }

  const deletedList = Array.from(deletedIds);

  // Phát sóng tức thì (<1s) tới tất cả thiết bị đang kết nối qua Durable Object
  await broadcastToRoom(env, planId, {
    type: replacedAll ? 'plan_replaced' : 'items_changed',
    planId,
    updatedItems,
    deletedIds: deletedList,
    plan: updatedPlanObj,
    actor: { userId: user.id, displayName: user.displayName },
    serverTime: now
  });

  return json({
    replacedAll,
    updatedItems,
    deletedIds: deletedList,
    plan: updatedPlanObj,
    serverTime: now
  });
}

async function handleCreateInvite(request, env, user, planId) {
  const member = await getMembership(env, planId, user.id);
  if (!member || member.role !== 'owner') {
    return json({ error: 'Chỉ chủ kế hoạch mới có thể tạo link mời.' }, 403);
  }

  const body = await readJsonBody(request);
  const role = body?.role === 'viewer' ? 'viewer' : 'editor';
  const token = randomHex(12);
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString(); // 30 ngày

  await env.DB.prepare(
    'INSERT INTO plan_invites (token, plan_id, role, created_by, expires_at, revoked_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)'
  )
    .bind(token, planId, role, user.id, expiresAt, now)
    .run();

  return json({ token, planId, role, expiresAt, createdAt: now }, 201);
}

async function handleListInvites(env, user, planId) {
  const member = await getMembership(env, planId, user.id);
  if (!member || member.role !== 'owner') {
    return json({ error: 'Chỉ chủ kế hoạch mới có thể xem danh sách link mời.' }, 403);
  }

  const res = await env.DB.prepare(
    'SELECT token, plan_id, role, expires_at, created_at FROM plan_invites WHERE plan_id = ? AND revoked_at IS NULL ORDER BY created_at DESC'
  )
    .bind(planId)
    .all();

  return json({
    invites: (res.results || []).map((inv) => ({
      token: inv.token,
      role: inv.role,
      expiresAt: inv.expires_at,
      createdAt: inv.created_at
    }))
  });
}

async function handleRevokeInvite(env, user, planId, token) {
  const member = await getMembership(env, planId, user.id);
  if (!member || member.role !== 'owner') {
    return json({ error: 'Chỉ chủ kế hoạch mới có thể thu hồi link mời.' }, 403);
  }
  await env.DB.prepare(
    'UPDATE plan_invites SET revoked_at = ? WHERE plan_id = ? AND token = ?'
  )
    .bind(new Date().toISOString(), planId, token)
    .run();
  return json({ ok: true });
}

async function handlePreviewInvite(env, token) {
  const inv = await env.DB.prepare(`
    SELECT i.token, i.role, i.expires_at, i.revoked_at, p.title AS plan_title, u.display_name AS owner_name
    FROM plan_invites i
    JOIN plans p ON p.id = i.plan_id
    JOIN users u ON u.id = p.owner_id
    WHERE i.token = ?
  `)
    .bind(token)
    .first();

  if (!inv || inv.revoked_at) {
    return json({ valid: false, error: 'Link mời không tồn tại hoặc đã bị thu hồi.' }, 404);
  }
  if (inv.expires_at && new Date(inv.expires_at).getTime() < Date.now()) {
    return json({ valid: false, error: 'Link mời đã hết hạn.' }, 410);
  }

  return json({
    valid: true,
    token: inv.token,
    role: inv.role,
    planTitle: inv.plan_title,
    ownerName: inv.owner_name
  });
}

async function handleAcceptInvite(env, user, token) {
  const inv = await env.DB.prepare(
    'SELECT token, plan_id, role, expires_at, revoked_at FROM plan_invites WHERE token = ?'
  )
    .bind(token)
    .first();

  if (!inv || inv.revoked_at) {
    return json({ error: 'Link mời không tồn tại hoặc đã bị thu hồi.' }, 404);
  }
  if (inv.expires_at && new Date(inv.expires_at).getTime() < Date.now()) {
    return json({ error: 'Link mời đã hết hạn.' }, 410);
  }

  const existing = await getMembership(env, inv.plan_id, user.id);
  const now = new Date().toISOString();
  let finalRole = inv.role;

  if (existing) {
    if (existing.role === 'owner') {
      finalRole = 'owner';
    } else if (existing.role !== inv.role) {
      await env.DB.prepare('UPDATE plan_members SET role = ? WHERE plan_id = ? AND user_id = ?')
        .bind(inv.role, inv.plan_id, user.id)
        .run();
    }
  } else {
    await env.DB.prepare('INSERT INTO plan_members (plan_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)')
      .bind(inv.plan_id, user.id, inv.role, now)
      .run();
  }

  await broadcastToRoom(env, inv.plan_id, {
    type: 'members_updated',
    planId: inv.plan_id,
    actor: { userId: user.id, displayName: user.displayName }
  });

  return json({ planId: inv.plan_id, role: finalRole });
}

async function handleListMembers(env, user, planId) {
  const member = await getMembership(env, planId, user.id);
  if (!member) {
    return json({ error: 'Bạn không có quyền xem thành viên kế hoạch này.' }, 403);
  }
  const res = await env.DB.prepare(`
    SELECT pm.user_id, pm.role, pm.joined_at, u.display_name, u.email
    FROM plan_members pm JOIN users u ON u.id = pm.user_id
    WHERE pm.plan_id = ?
    ORDER BY CASE pm.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, pm.joined_at ASC
  `)
    .bind(planId)
    .all();

  return json({
    members: (res.results || []).map((m) => ({
      userId: m.user_id,
      displayName: m.display_name,
      account: m.email,
      role: m.role,
      joinedAt: m.joined_at
    }))
  });
}

async function handleUpdateMemberRole(request, env, user, planId, targetUserId) {
  const member = await getMembership(env, planId, user.id);
  if (!member || member.role !== 'owner') {
    return json({ error: 'Chỉ chủ kế hoạch mới có thể đổi quyền thành viên.' }, 403);
  }
  if (targetUserId === user.id) {
    return json({ error: 'Không thể tự hạ quyền chủ kế hoạch.' }, 400);
  }
  const body = await readJsonBody(request);
  const newRole = body?.role === 'viewer' ? 'viewer' : 'editor';

  await env.DB.prepare('UPDATE plan_members SET role = ? WHERE plan_id = ? AND user_id = ? AND role != ?')
    .bind(newRole, planId, targetUserId, 'owner')
    .run();

  await broadcastToRoom(env, planId, {
    type: 'members_updated',
    planId,
    targetUserId,
    newRole
  });

  return json({ ok: true, userId: targetUserId, role: newRole });
}

async function handleRemoveMember(env, user, planId, targetUserId) {
  const member = await getMembership(env, planId, user.id);
  if (!member) {
    return json({ error: 'Bạn không thuộc kế hoạch này.' }, 403);
  }
  const isSelf = targetUserId === user.id;
  if (member.role !== 'owner' && !isSelf) {
    return json({ error: 'Chỉ chủ kế hoạch mới có thể gỡ thành viên khác.' }, 403);
  }
  if (member.role === 'owner' && isSelf) {
    return json({ error: 'Chủ kế hoạch không thể tự rời kế hoạch (hãy xóa kế hoạch nếu không dùng nữa).' }, 400);
  }

  await env.DB.prepare('DELETE FROM plan_members WHERE plan_id = ? AND user_id = ? AND role != ?')
    .bind(planId, targetUserId, 'owner')
    .run();

  await broadcastToRoom(env, planId, {
    type: 'members_updated',
    planId,
    removedUserId: targetUserId
  });

  return json({ ok: true });
}

async function handleWebSocketUpgrade(request, env, planId) {
  const user = await getCurrentUser(request, env);
  if (!user) {
    return new Response('Unauthorized', { status: 401 });
  }
  const member = await getMembership(env, planId, user.id);
  if (!member) {
    return new Response('Forbidden', { status: 403 });
  }

  const stub = env.PLAN_ROOM.getByName(planId);
  const headers = new Headers(request.headers);
  headers.set('X-User-Id', user.id);
  headers.set('X-User-Name', encodeURIComponent(user.displayName));
  headers.set('X-User-Role', member.role);

  return stub.fetch(new Request(request.url, { method: 'GET', headers }));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    try {
      // Health check
      if (pathname === '/api/health') {
        return json({ ok: true, service: 'app-go-to-market-api', time: new Date().toISOString() });
      }

      // Realtime WebSocket endpoint
      const wsMatch = pathname.match(/^\/ws\/plans\/([a-zA-Z0-9_-]+)$/);
      if (wsMatch && method === 'GET') {
        return await handleWebSocketUpgrade(request, env, wsMatch[1]);
      }

      // Public Auth routes
      if (pathname === '/api/auth/config' && method === 'GET') {
        return json({ googleClientId: env.GOOGLE_CLIENT_ID || null });
      }
      if (pathname === '/api/auth/google/callback' && method === 'POST') {
        const origin = url.origin;
        const cookies = parseCookies(request.headers.get('Cookie'));
        const pendingInvite = cookies.agtm_pending_invite || '';
        const clearInviteCookie = 'agtm_pending_invite=; Path=/; Max-Age=0; SameSite=Lax; Secure';

        const formData = await request.formData().catch(() => null);
        const csrfBody = formData ? String(formData.get('g_csrf_token') || '') : '';
        const csrfCookie = String(cookies.g_csrf_token || '');
        const credential = formData ? String(formData.get('credential') || '') : '';

        if (!csrfCookie || !csrfBody || !safeEqual(csrfCookie, csrfBody)) {
          const msg = encodeURIComponent('Xác minh bảo mật CSRF thất bại. Vui lòng thử đăng nhập lại.');
          return new Response(null, { status: 302, headers: { Location: `${origin}/?auth_error=${msg}` } });
        }

        try {
          const claims = await verifyGoogleIdToken(credential, env.GOOGLE_CLIENT_ID);
          const googleUser = await findOrCreateGoogleUser(env, claims);
          const token = await signJwt(
            { sub: googleUser.id, exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE },
            env.JWT_SECRET
          );
          const headers = new Headers();
          headers.append('Set-Cookie', makeSessionCookie(token));
          headers.append('Set-Cookie', clearInviteCookie);
          const target = pendingInvite
            ? `${origin}/?invite=${encodeURIComponent(pendingInvite)}`
            : `${origin}/`;
          headers.set('Location', target);
          return new Response(null, { status: 302, headers });
        } catch (err) {
          const msg = encodeURIComponent(err?.message || 'Đăng nhập Google thất bại.');
          return new Response(null, { status: 302, headers: { Location: `${origin}/?auth_error=${msg}` } });
        }
      }
      if (pathname === '/api/auth/google/token' && method === 'POST') {
        const body = await readJsonBody(request);
        try {
          const claims = await verifyGoogleIdToken(String(body?.credential || ''), env.GOOGLE_CLIENT_ID);
          const googleUser = await findOrCreateGoogleUser(env, claims);
          const token = await signJwt(
            { sub: googleUser.id, exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE },
            env.JWT_SECRET
          );
          return json({ user: googleUser }, 200, { 'Set-Cookie': makeSessionCookie(token) });
        } catch (err) {
          return json({ error: err?.message || 'Đăng nhập Google thất bại.' }, 401);
        }
      }
      if (pathname === '/api/auth/register' && method === 'POST') return await handleRegister(request, env);
      if (pathname === '/api/auth/login' && method === 'POST') return await handleLogin(request, env);
      if (pathname === '/api/auth/logout' && method === 'POST') return handleLogout();

      // Public Invite preview
      const invitePreviewMatch = pathname.match(/^\/api\/invites\/([a-zA-Z0-9_-]+)$/);
      if (invitePreviewMatch && method === 'GET') {
        return await handlePreviewInvite(env, invitePreviewMatch[1]);
      }

      // Authenticated routes
      const user = await getCurrentUser(request, env);
      if (pathname === '/api/auth/me' && method === 'GET') {
        return json({ user });
      }
      if (!user) {
        return json({ error: 'Vui lòng đăng nhập để sử dụng tính năng đồng bộ.' }, 401);
      }

      // Accept Invite
      const inviteAcceptMatch = pathname.match(/^\/api\/invites\/([a-zA-Z0-9_-]+)\/accept$/);
      if (inviteAcceptMatch && method === 'POST') {
        return await handleAcceptInvite(env, user, inviteAcceptMatch[1]);
      }

      // Plans collection
      if (pathname === '/api/plans' && method === 'GET') return await handleListPlans(env, user);
      if (pathname === '/api/plans' && method === 'POST') return await handleCreatePlan(request, env, user);

      // Plan single item routes
      const planSyncMatch = pathname.match(/^\/api\/plans\/([a-zA-Z0-9_-]+)\/sync$/);
      if (planSyncMatch && method === 'GET') return await handleGetPlanSync(url, env, user, planSyncMatch[1]);

      const planBatchMatch = pathname.match(/^\/api\/plans\/([a-zA-Z0-9_-]+)\/sync-batch$/);
      if (planBatchMatch && method === 'POST') return await handleSyncBatch(request, env, user, planBatchMatch[1]);

      const planInvitesMatch = pathname.match(/^\/api\/plans\/([a-zA-Z0-9_-]+)\/invites$/);
      if (planInvitesMatch && method === 'POST') return await handleCreateInvite(request, env, user, planInvitesMatch[1]);
      if (planInvitesMatch && method === 'GET') return await handleListInvites(env, user, planInvitesMatch[1]);

      const planInviteDelMatch = pathname.match(/^\/api\/plans\/([a-zA-Z0-9_-]+)\/invites\/([a-zA-Z0-9_-]+)$/);
      if (planInviteDelMatch && method === 'DELETE') {
        return await handleRevokeInvite(env, user, planInviteDelMatch[1], planInviteDelMatch[2]);
      }

      const planMembersMatch = pathname.match(/^\/api\/plans\/([a-zA-Z0-9_-]+)\/members$/);
      if (planMembersMatch && method === 'GET') return await handleListMembers(env, user, planMembersMatch[1]);

      const planMemberOneMatch = pathname.match(/^\/api\/plans\/([a-zA-Z0-9_-]+)\/members\/([a-zA-Z0-9_-]+)$/);
      if (planMemberOneMatch && method === 'PATCH') {
        return await handleUpdateMemberRole(request, env, user, planMemberOneMatch[1], planMemberOneMatch[2]);
      }
      if (planMemberOneMatch && method === 'DELETE') {
        return await handleRemoveMember(env, user, planMemberOneMatch[1], planMemberOneMatch[2]);
      }

      const planOneMatch = pathname.match(/^\/api\/plans\/([a-zA-Z0-9_-]+)$/);
      if (planOneMatch && method === 'PATCH') return await handlePatchPlan(request, env, user, planOneMatch[1]);
      if (planOneMatch && method === 'DELETE') return await handleDeletePlan(env, user, planOneMatch[1]);

      return json({ error: 'API endpoint không tồn tại.' }, 404);
    } catch (err) {
      console.error('Worker API error:', err);
      return json({ error: 'Lỗi máy chủ nội bộ. Vui lòng thử lại.' }, 500);
    }
  }
};
