/**
 * Dữ liệu gốc ánh xạ từ file Google Sheets "LUNA NEW YEAR 2027".
 * Đã loại bỏ các dòng 0đ trống ở cuối bảng.
 */
(function (global) {
  'use strict';

  const DEFAULT_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1jp2uYrbfFDWydpjmSMCQ-QIUy-upTi66-1Hh7ZE82o8/edit?gid=0#gid=0';

  const TOTAL_BUDGET = 5000000;

  const CATEGORY_LIMITS = Object.freeze({
    'Bánh mứt chính': 1500000,
    'Hạt & Trà Tết': 1500000,
    'Thực phẩm mặn & Đồ uống': 2000000
  });

  const DEFAULT_CATEGORIES = Object.freeze(Object.keys(CATEGORY_LIMITS));

  const DEFAULT_STORES = Object.freeze([
    'mẹ mua',
    'aeon',
    'big c',
    'coop',
    'emart'
  ]);

  const DEFAULT_PHASES = Object.freeze([
    'Đợt 1 (Sớm)',
    'Đợt 2 (Cận Tết)',
    'Phát sinh'
  ]);

  const DEFAULT_CHANNELS = Object.freeze([
    'Siêu thị',
    'Chợ',
    'Online'
  ]);

  const DEFAULT_PRIORITIES = Object.freeze([
    'Cao',
    'Trung bình',
    'Thấp'
  ]);

  /**
   * Danh sách 16 món hàng thực tế từ Google Sheets.
   * Mỗi đối tượng bao gồm đầy đủ 13 trường chuẩn theo yêu cầu.
   */
  const DEFAULT_ITEMS = Object.freeze([
    {
      id: 'tet2027-001',
      stt: 1,
      name: 'Bánh Choco Pie Orion hộp 36.3g x 12 gói',
      category: 'Bánh mứt chính',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Chợ',
      priority: 'Cao',
      store: 'mẹ mua',
      qty: 5,
      estPrice: 62000,
      estTotal: 310000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-002',
      stt: 2,
      name: 'Bánh Custas Kem Trứng Orion Hộp 6 cái (141g)',
      category: 'Bánh mứt chính',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Chợ',
      priority: 'Cao',
      store: 'mẹ mua',
      qty: 3,
      estPrice: 33000,
      estTotal: 99000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-003',
      stt: 3,
      name: 'Bánh Quy High Selection (Hộp Thiếc) 333.2g',
      category: 'Bánh mứt chính',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'aeon',
      qty: 2,
      estPrice: 249000,
      estTotal: 498000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-004',
      stt: 4,
      name: 'Chocolate Nhân Bạc Hà Sữa Andes Mỹ 132g',
      category: 'Bánh mứt chính',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'aeon',
      qty: 3,
      estPrice: 103000,
      estTotal: 309000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-005',
      stt: 5,
      name: 'Socola Assorted Pralines Lacasa hộp giấy 72g',
      category: 'Bánh mứt chính',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'big c',
      qty: 5,
      estPrice: 76500,
      estTotal: 382500,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-006',
      stt: 6,
      name: 'Hạt điều rang muối',
      category: 'Hạt & Trà Tết',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Chợ',
      priority: 'Cao',
      store: 'mẹ mua',
      qty: 2,
      estPrice: 195000,
      estTotal: 390000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-007',
      stt: 7,
      name: 'Hạt dẻ cười Co.op Finest 500g',
      category: 'Hạt & Trà Tết',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'coop',
      qty: 2,
      estPrice: 362000,
      estTotal: 724000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-008',
      stt: 8,
      name: 'Hạt mắc ca Co.op Finest 500g',
      category: 'Hạt & Trà Tết',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'coop',
      qty: 2,
      estPrice: 183000,
      estTotal: 366000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-009',
      stt: 9,
      name: 'Hạt hạnh nhân Co.op Finest rang bơ túi 500g',
      category: 'Hạt & Trà Tết',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'coop',
      qty: 2,
      estPrice: 175000,
      estTotal: 350000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-010',
      stt: 10,
      name: 'Hướng dương nguyên vỏ nướng',
      category: 'Hạt & Trà Tết',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'coop',
      qty: 2,
      estPrice: 100000,
      estTotal: 200000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-011',
      stt: 11,
      name: 'Kẹo Top Fudge Bạc Hà Không Đường 650G',
      category: 'Bánh mứt chính',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'emart',
      qty: 1,
      estPrice: 69000,
      estTotal: 69000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-012',
      stt: 12,
      name: 'Kẹo Dẻo Trái Cây No Brand Vị Táo Xoài Gói 70G',
      category: 'Bánh mứt chính',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'emart',
      qty: 4,
      estPrice: 25000,
      estTotal: 100000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-013',
      stt: 13,
      name: 'Lạp xưởng tôm Vissan gói 200g',
      category: 'Thực phẩm mặn & Đồ uống',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'coop',
      qty: 2,
      estPrice: 59000,
      estTotal: 118000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-014',
      stt: 14,
      name: 'Lạp xưởng thường Vissan gói 200g',
      category: 'Thực phẩm mặn & Đồ uống',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'coop',
      qty: 2,
      estPrice: 43000,
      estTotal: 86000,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-015',
      stt: 15,
      name: 'Bánh Quy Phủ Socola Binch Lotte Hộp 102G',
      category: 'Bánh mứt chính',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'emart',
      qty: 2,
      estPrice: 40700,
      estTotal: 81400,
      actualSpent: null,
      status: 'pending'
    },
    {
      id: 'tet2027-016',
      stt: 16,
      name: 'Chả giò xốp con tôm PTO Cholimex 500g',
      category: 'Thực phẩm mặn & Đồ uống',
      phase: 'Đợt 1 (Sớm)',
      channel: 'Siêu thị',
      priority: 'Cao',
      store: 'coop',
      qty: 1,
      estPrice: 83400,
      estTotal: 83400,
      actualSpent: null,
      status: 'pending',
      source: 'sheet'
    }
  ]);

  global.TetData = Object.freeze({
    SHEET_TITLE: 'LUNA NEW YEAR 2027',
    DEFAULT_SHEET_URL,
    TOTAL_BUDGET,
    CATEGORY_LIMITS,
    DEFAULT_CATEGORIES,
    DEFAULT_STORES,
    DEFAULT_PHASES,
    DEFAULT_CHANNELS,
    DEFAULT_PRIORITIES,
    DEFAULT_ITEMS
  });
})(typeof window !== 'undefined' ? window : globalThis);
