/**
 * Dịch vụ nhập & xuất file Excel (.xlsx, .xls) và CSV cục bộ bằng SheetJS.
 * Giúp ứng dụng tái sử dụng linh hoạt cho mọi dịp lễ, đám tiệc hoặc kế hoạch mua sắm khác.
 */
(function (global) {
  'use strict';

  class ExcelImportExportService {
    /**
     * @param {GoogleSheetsSyncService} sheetsSyncService
     */
    constructor(sheetsSyncService) {
      this.sheetsSync = sheetsSyncService;
    }

    /**
     * Làm sạch tên file thành tiêu đề kế hoạch dễ đọc.
     * @param {string} fileName
     * @returns {string}
     */
    _titleFromFileName(fileName) {
      return String(fileName || 'Kế hoạch mua sắm')
        .replace(/\.[^.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || 'Kế hoạch mua sắm';
    }

    /**
     * Chuyển đổi mảng dòng (2D array) từ Excel/CSV sang dữ liệu hoàn chỉnh của ứng dụng.
     * Nếu file không có bảng ngân sách riêng ở trên -> tự dùng tổng dự kiến làm ngân sách
     * và không giữ lại hạn mức nhóm cũ của dịp lễ trước.
     * @param {string[][]} rows
     * @param {string} fallbackTitle
     * @returns {{ items: ShoppingItem[], budgetConfig: { totalBudget: number, categoryLimits: Record<string, number> }, planTitle: string }}
     */
    parseRowsToSyncResult(rows, fallbackTitle = 'Kế hoạch mua sắm') {
      const parsed = this.sheetsSync.parseRowsToSyncResult(rows);
      const sumEst = parsed.items.reduce((acc, it) => acc + (Number(it.estTotal) || 0), 0);

      const totalBudget = parsed.budgetConfig?.totalBudget > 0
        ? parsed.budgetConfig.totalBudget
        : sumEst;

      // Nếu file mới có bảng Hạn mức nhóm hàng -> dùng đúng hạn mức đó; nếu không -> {}
      const categoryLimits = (parsed.budgetConfig?.categoryLimits && Object.keys(parsed.budgetConfig.categoryLimits).length > 0)
        ? { ...parsed.budgetConfig.categoryLimits }
        : {};

      return {
        items: parsed.items,
        budgetConfig: {
          totalBudget,
          categoryLimits
        },
        planTitle: parsed.planTitle || fallbackTitle
      };
    }

    /**
     * Nhập file .csv, .xlsx hoặc .xls từ thiết bị của người dùng.
     * @param {File} file
     * @returns {Promise<{ items: ShoppingItem[], budgetConfig: Object, planTitle: string, fileName: string, sheetName: string }>}
     */
    async importFile(file) {
      if (!file) {
        throw new Error('Chưa chọn tệp nào để nhập.');
      }

      const fileName = file.name || 'ke-hoach';
      const lowerName = fileName.toLowerCase();
      const fallbackTitle = this._titleFromFileName(fileName);

      // CSV thuần (không cần phụ thuộc CDN SheetJS)
      if (lowerName.endsWith('.csv')) {
        const csvText = await file.text();
        const rows = this.sheetsSync.parseCSV(csvText);
        const result = this.parseRowsToSyncResult(rows, fallbackTitle);
        return { ...result, fileName, sheetName: 'CSV' };
      }

      // Excel (.xlsx / .xls) qua SheetJS
      if (!global.XLSX) {
        throw new Error('Chưa tải được thư viện đọc Excel (SheetJS). Hãy kết nối mạng hoặc lưu file sang định dạng .csv để nhập offline.');
      }

      const buffer = await file.arrayBuffer();
      const workbook = global.XLSX.read(buffer, { type: 'array' });
      const sheetNames = workbook.SheetNames || [];
      if (sheetNames.length === 0) {
        throw new Error('File Excel không có trang tính (sheet) nào.');
      }

      let lastErr = null;
      for (const sheetName of sheetNames) {
        const worksheet = workbook.Sheets[sheetName];
        const rows = global.XLSX.utils.sheet_to_json(worksheet, {
          header: 1,
          raw: false,
          defval: ''
        });
        try {
          const result = this.parseRowsToSyncResult(rows, fallbackTitle);
          return { ...result, fileName, sheetName };
        } catch (err) {
          lastErr = err;
        }
      }

      throw lastErr || new Error('Không tìm thấy bảng danh sách món hàng hợp lệ trong file Excel này.');
    }

    /**
     * Xuất kế hoạch mua sắm hiện tại ra file Excel (.xlsx) chuẩn cấu trúc 12 cột
     * (dùng làm bản sao lưu hoặc mẫu lên kế hoạch cho dịp lễ/tiệc khác).
     * @param {ShoppingItem[]} items
     * @param {Object} planMeta
     */
    exportToExcel(items, planMeta = {}) {
      if (!global.XLSX) {
        throw new Error('Chưa tải được thư viện xuất Excel (SheetJS). Vui lòng thử lại khi có mạng hoặc dùng nút "Sao chép bảng".');
      }

      const title = planMeta.title || 'Kế hoạch mua sắm';
      const totalBudget = Number(planMeta.totalBudget) || 0;
      const categoryLimits = planMeta.categoryLimits || {};

      const sumEst = items.reduce((acc, it) => acc + (Number(it.estTotal) || 0), 0);
      const sumActual = items.reduce((acc, it) => acc + (it.isBought() ? it.getEffectiveSpent() : 0), 0);
      const remaining = totalBudget - sumActual;
      const boughtCount = items.filter((it) => it.isBought()).length;
      const progress = items.length > 0 ? `${Math.round((boughtCount / items.length) * 100)}%` : '0%';

      const aoa = [
        [],
        ['', title.toUpperCase()],
        [],
        ['', 'NGÂN SÁCH TỔNG', 'DỰ KIẾN CHI', 'THỰC CHI', 'CÒN LẠI', 'TIẾN ĐỘ MUA SẮM', '', 'Nhóm hàng', 'Hạn mức'],
        ['', totalBudget, sumEst, sumActual, remaining, progress]
      ];

      const catEntries = Object.entries(categoryLimits);
      if (catEntries.length > 0) {
        catEntries.forEach(([catName, limitVal], idx) => {
          const rowIdx = 4 + idx;
          while (aoa.length <= rowIdx) aoa.push([]);
          aoa[rowIdx][7] = catName;
          aoa[rowIdx][8] = limitVal;
        });
      }

      aoa.push([]);
      aoa.push([
        '',
        'STT',
        'Tên món',
        'Phân loại',
        'Đợt mua',
        'Kênh mua',
        'Ưu tiên',
        'Nơi mua',
        'Số lượng',
        'Đơn giá dự kiến',
        'Thành tiền dự kiến',
        'Thực chi',
        'Trạng thái'
      ]);

      items.forEach((item, idx) => {
        aoa.push([
          '',
          idx + 1,
          item.name,
          item.category,
          item.phase,
          item.channel,
          item.priority,
          item.store,
          item.qty,
          item.estPrice,
          item.estTotal,
          item.isBought() ? item.getEffectiveSpent() : 0,
          item.isBought() ? 'Đã mua' : 'Chưa mua'
        ]);
      });

      const ws = global.XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = [
        { wch: 3 },
        { wch: 6 },
        { wch: 38 },
        { wch: 24 },
        { wch: 15 },
        { wch: 12 },
        { wch: 12 },
        { wch: 14 },
        { wch: 10 },
        { wch: 15 },
        { wch: 17 },
        { wch: 14 },
        { wch: 12 }
      ];

      const wb = global.XLSX.utils.book_new();
      global.XLSX.utils.book_append_sheet(wb, ws, 'Danh sach');

      const safeSlug = title
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'ke-hoach-mua-sam';

      global.XLSX.writeFile(wb, `${safeSlug}.xlsx`);
    }
  }

  global.ExcelImportExportService = ExcelImportExportService;
})(typeof window !== 'undefined' ? window : globalThis);
