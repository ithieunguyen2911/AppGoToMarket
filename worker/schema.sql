-- Schema cho ứng dụng AppGoToMarket trên Cloudflare D1 (SQLite)
-- Hỗ trợ: Đa thiết bị (Cross-Device Sync), Xác thực (Auth), Phân quyền (RBAC),
-- Kế hoạch riêng & chia sẻ chung (Private & Shared Plans), Soft Delete chống xung đột.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  google_sub TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'default',
  total_budget INTEGER NOT NULL DEFAULT 5000000,
  category_limits_json TEXT NOT NULL DEFAULT '{}',
  default_stores_json TEXT NOT NULL DEFAULT '[]',
  sheet_url TEXT NOT NULL DEFAULT '',
  is_locked INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_members (
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('owner', 'editor', 'viewer')),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (plan_id, user_id)
);

CREATE TABLE IF NOT EXISTS plan_invites (
  token TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('editor', 'viewer')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  stt INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  phase TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT 'Siêu thị',
  priority TEXT NOT NULL DEFAULT 'Trung bình',
  store TEXT NOT NULL DEFAULT 'khác',
  qty REAL NOT NULL DEFAULT 1,
  est_price INTEGER NOT NULL DEFAULT 0,
  est_total INTEGER NOT NULL DEFAULT 0,
  actual_spent INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'bought')),
  bought_by_user_id TEXT,
  bought_by_name TEXT,
  bought_at TEXT,
  source TEXT NOT NULL DEFAULT 'sheet',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (plan_id, id)
);

CREATE INDEX IF NOT EXISTS idx_items_plan_updated ON items(plan_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_plan_members_user ON plan_members(user_id);
CREATE INDEX IF NOT EXISTS idx_plan_invites_plan ON plan_invites(plan_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub);
