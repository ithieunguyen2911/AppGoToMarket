# AppGoToMarket — Mobile-First PWA Quản Lý Đi Chợ, Ngân Sách & Đồng Bộ Nhóm Realtime

Ứng dụng web tiến bộ (**PWA**) gọn nhẹ, tối ưu cho **iPhone 13 (`390×844px`, hỗ trợ `safe-area-inset`)** để lên kế hoạch mua sắm, đồng bộ **đa thiết bị tức thì (<1 giây)** qua **Cloudflare D1 + Durable Objects WebSocket**, phân quyền bảo vệ kế hoạch (**RBAC**) và tái sử dụng cho mọi dịp lễ, sinh nhật, đám tiệc.

- **Public Live App (Cloudflare Pages):** https://app-go-to-market.pages.dev
- **GitHub Repository:** https://github.com/ithieunguyen2911/AppGoToMarket

---

## 1. Kiến trúc hệ thống (Full-Stack Cloudflare Serverless)

```text
[iPhone 13 / Máy tính — PWA Offline-First]
   │  (localStorage cache + Outbox Queue khi mất mạng)
   ▼ HTTPS + HttpOnly Cookie (SameSite=Lax) + WSS Realtime
[Cloudflare Pages — app-go-to-market.pages.dev]
   ├── Static Assets (HTML / CSS / JS OOP / Icons / sw.js)
   └── _worker.js (Service Binding API -> app-go-to-market-api)
          │
          ▼
[Cloudflare Worker API — app-go-to-market-api]
   ├── Auth (Email/Username + PBKDF2-SHA256 + Signed JWT Cookie)
   ├── RBAC (owner / editor / viewer + Khóa kế hoạch is_locked)
   ├── Delta Sync (?since=...) + Batch Upsert + Soft Delete (deleted_at)
   ├── [Cloudflare D1 SQLite — app-go-to-market-db (APAC)]
   └── [Durable Object — PlanRoomDO (WebSocket Hibernation API <1s)]
```

---

## 2. Tính năng nổi bật

- **Đồng bộ đa thiết bị & Offline-First:** Hỗ trợ **Đăng nhập 1 chạm bằng Google Account** (`ux_mode: "redirect"` tương thích Safari iPhone PWA, xác thực chữ ký RS256 bằng Google JWKS — không cần Client Secret) hoặc Email/tên đăng nhập + Mật khẩu. Khi vào siêu thị mất mạng, thao tác lưu trong **Outbox Queue** và tự đẩy lên Cloud khi có mạng.
- **Realtime WebSocket (<1 giây):** Khi 2 người cùng đi chợ chung 1 kế hoạch, tick Đã mua hoặc sửa giá ở máy A sẽ nhảy ngay trên máy B kèm nhãn người mua (`Mẹ mua · 09:15`) và số người đang xem.
- **Kế hoạch riêng & Kế hoạch chia sẻ chung (RBAC):**
  - **Kế hoạch của tôi (Private):** Chỉ chủ sở hữu xem/sửa.
  - **Link mời qua Zalo / Messenger:** Chọn quyền **`Cùng đi chợ (Editor)`** hoặc **`Chỉ xem (Viewer)`**, thu hồi link, đổi quyền hoặc gỡ thành viên bất kỳ lúc nào.
  - **Khóa kế hoạch:** Chủ kế hoạch gạt khóa để tránh người khác sửa nhầm khi đang đi mua.
  - **Chế độ Khách (Guest):** Người chưa đăng nhập vẫn xem và dùng thử được đầy đủ với dữ liệu cục bộ.
- **Cột STT cố định (`#1..#16`):** Nằm gọn phía trên nút checkbox tròn, khớp 1:1 với Excel / Google Sheets.
- **CRUD đầy đủ & Đổi file Excel/Google Sheets:** Thêm/sửa/xóa món (ngăn kéo 2 tab `Giá & SL` / `Sửa chi tiết`), nhập/xuất `.xlsx`/`.xls`/`.csv` qua SheetJS, đồng bộ trực tiếp link Google Sheets (`LUNA NEW YEAR 2027` mặc định hoặc link Sheet khác).

---

## 3. Cấu trúc mã nguồn

```text
AppGoToMarket/
├── index.html                           # Giao diện Mobile-First, 3 view & 3 Bottom Sheets
├── manifest.json                        # Cấu hình Add to Home Screen (standalone, portrait)
├── sw.js                                # Service Worker cache offline (tet-2027-pwa-v6)
├── css/styles.css                       # Token màu hiện đại, safe-area-inset, Bottom Sheet
├── icons/                               # PNG icons (180×180, 192×192, 512×512)
├── pages-worker/_worker.js              # Cloudflare Pages proxy (/api/* & /ws/* -> Worker API)
├── worker/
│   ├── schema.sql                       # Schema SQLite cho Cloudflare D1
│   └── index.js                         # Worker API + PlanRoomDO (WebSocket Hibernation)
└── js/
    ├── data/defaultData.js              # Dữ liệu mặc định 16 món & link LUNA NEW YEAR 2027
    ├── utils/Formatters.js              # Định dạng VNĐ, parse số, tìm kiếm không dấu
    ├── models/ShoppingItem.js           # Model OOP 13 trường + metadata mua nhóm
    ├── services/
    │   ├── StorageService.js            # Lưu offline items, planMeta, plan cache
    │   ├── BudgetCalculator.js          # Tính tổng quan, phân tích nhóm động & nơi mua
    │   ├── GoogleSheetsSyncService.js   # Đồng bộ trực tiếp link /edit?gid=... & chuẩn hóa STT
    │   ├── ExcelImportExportService.js  # Nhập/xuất .xlsx/.xls/.csv bằng SheetJS
    │   └── CloudSyncService.js          # Auth, Multi-Plan, Outbox Queue & Realtime WebSocket
    ├── ui/
    │   ├── BottomSheetController.js     # Ngăn kéo Giá/SL, Sửa chi tiết & Dữ liệu/Excel
    │   ├── AuthSheetController.js       # Ngăn kéo Đăng nhập, Chuyển kế hoạch & Chia sẻ RBAC
    │   └── UIRenderer.js                # Render Header động, STT trên checkbox, boughtByName
    └── app.js                           # Controller chính TetShoppingApp
```

---

## 4. Cài đặt lên iPhone 13

1. Mở https://app-go-to-market.pages.dev bằng **Safari** trên iPhone 13.
2. Chạm **Chia sẻ (Share)** → **Thêm vào MH chính (Add to Home Screen)** → **Thêm (Add)**.
3. Bấm nút **Đăng nhập** trên góc phải Header để tạo tài khoản và đồng bộ đa thiết bị.
