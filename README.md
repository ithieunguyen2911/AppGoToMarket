# AppGoToMarket — Mobile-First PWA Quản Lý Đi Chợ & Ngân Sách

Ứng dụng web tiến bộ (**PWA**) gọn nhẹ, chạy ngay không cần build, tối ưu cho **iPhone 13 (`390×844px`, hỗ trợ `safe-area-inset`)** để lên kế hoạch mua sắm và quản lý ngân sách cho **Tết 2027** (mặc định: Google Sheets `LUNA NEW YEAR 2027`) hoặc **bất kỳ dịp lễ, sinh nhật, đám tiệc, cắm trại nào khác** bằng file Excel/CSV riêng.

- **Public Live App (Cloudflare):** https://app-go-to-market.noel-baochau.workers.dev
- **GitHub Repository:** https://github.com/ithieunguyen2911/AppGoToMarket

---

## 1. Tính năng nổi bật

- **Cột STT rõ ràng trên mọi danh sách:** Hiển thị `#1`, `#2`, ..., `#16` ngay dưới nút checkbox tròn ở lề trái từng thẻ món (tự đánh số tuần tự sạch sẽ ngay cả khi file gốc trùng hoặc thiếu STT).
- **Đầy đủ CRUD (Thêm / Sửa / Xóa):**
  - **Thêm món:** Hỗ trợ chọn nhanh hoặc gõ **Nhóm hàng** và **Nơi mua** mới tùy ý.
  - **Sửa nhanh Giá & SL:** Chạm thẻ hoặc nút **Nhập giá** → ngăn kéo trượt iOS tab **Giá & SL**.
  - **Sửa chi tiết:** Bấm nút **Sửa** → mở thẳng tab **Sửa chi tiết** (Tên món, Phân loại, Nơi mua, Kênh, Đợt mua, Ưu tiên).
  - **Xóa món:** Xác nhận 2 lần chạm chống bấm nhầm.
- **Tái sử dụng cho nhiều dịp lễ / đám tiệc khác:**
  - Nút **Kế hoạch** trên Header cho phép:
    - **Tải lên file Excel / CSV mới (`.xlsx`, `.xls`, `.csv`)** qua **SheetJS** (tự nhận diện tiêu đề cột tiếng Việt/Anh, tên kế hoạch, ngân sách tổng và hạn mức từng nhóm).
    - **Xuất file Excel (`.xlsx`)** sao lưu hoặc làm mẫu cho sự kiện khác.
    - **Tạo kế hoạch mới** (tên sự kiện + ngân sách tổng riêng, không còn dữ liệu Tết cũ).
    - **Sửa tên & ngân sách** kế hoạch hiện tại.
    - **Đồng bộ trực tiếp Google Sheets** (mặc định gắn sẵn `LUNA NEW YEAR 2027`, hoặc dán link `/edit?gid=...` của bất kỳ Sheet công khai nào khác).
    - **Sao chép bảng TSV** dán ngược lại vào Google Sheets.
    - **Khôi phục file mặc định (Chợ Tết 2027)** bất cứ lúc nào.
- **Offline-first PWA:** Lưu trạng thái mua sắm, giá thực chi, cấu hình kế hoạch trong `localStorage` và cache toàn bộ tài nguyên tĩnh qua Service Worker (`tet-2027-pwa-v4`).

---

## 2. Cấu trúc dự án & Kiến trúc OOP

```text
AppGoToMarket/
├── index.html                           # Giao diện Mobile-First, meta iOS PWA, 3 view & 2 Bottom Sheets
├── manifest.json                        # Cấu hình Add to Home Screen (standalone, portrait)
├── sw.js                                # Service Worker cache offline (tet-2027-pwa-v4)
├── css/styles.css                       # Token màu hiện đại, safe-area-inset, Bottom Sheet
├── icons/                               # PNG icons (180×180, 192×192, 512×512)
└── js/
    ├── data/defaultData.js              # Dữ liệu mặc định 16 món & link Google Sheets LUNA NEW YEAR 2027
    ├── utils/Formatters.js              # Lớp tĩnh định dạng VNĐ, parse số, tìm kiếm không dấu
    ├── models/ShoppingItem.js           # Model OOP 13 trường + source ('sheet' | 'local')
    ├── services/
    │   ├── StorageService.js            # Lưu offline items, planMeta, budgetConfig qua localStorage
    │   ├── BudgetCalculator.js          # Tính tổng quan, phân tích nhóm động & thống kê nơi mua
    │   ├── GoogleSheetsSyncService.js   # Đồng bộ trực tiếp link /edit?gid=... & chuẩn hóa STT
    │   └── ExcelImportExportService.js  # Nhập/xuất .xlsx/.xls/.csv bằng SheetJS
    ├── ui/
    │   ├── BottomSheetController.js     # Ngăn kéo iOS (Giá & SL, Sửa chi tiết, Kế hoạch & Dữ liệu)
    │   └── UIRenderer.js                # Render Header động, cột STT, Store Chips, Budget View
    └── app.js                           # Controller chính TetShoppingApp
```

---

## 3. Chạy cục bộ & cài lên iPhone 13

```powershell
# Chạy thử trên máy tính
python -m http.server 8765
# Mở http://localhost:8765 (chế độ iPhone 13 — 390×844)
```

Trên **iPhone 13**:
1. Mở https://app-go-to-market.noel-baochau.workers.dev bằng **Safari**.
2. Chạm **Chia sẻ (Share)** → **Thêm vào MH chính (Add to Home Screen)** → **Thêm (Add)**.
