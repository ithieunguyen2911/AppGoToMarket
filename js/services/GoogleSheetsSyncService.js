/**
 * Dịch vụ đồng bộ dữ liệu trực tiếp từ Google Sheets (hỗ trợ cả link /edit?gid=... lẫn link CSV /pub?output=csv).
 * Xử lý riêng các đặc thù của file LUNA NEW YEAR 2027:
 * - Tự động chuyển link Google Sheets thường sang endpoint export CSV.
 * - Xử lý 2 cột cùng tên "Nơi mua" (Cột F = Kênh mua Chợ/Siêu thị, Cột H = Nơi mua mẹ mua/aeon/coop/emart).
 * - Đọc động Ngân sách tổng & Hạn mức 3 nhóm ở các dòng đầu (Rows 4–7).
 * - Chuẩn hóa ký tự xuống dòng thừa trong ô Tên món (ví dụ "Chả giò xốp...").
 * - Bỏ qua các dòng 0đ trống ở cuối bảng; đưa Thực chi = 0₫ của món "Chưa mua" về null.
 * - Xuất ngược bảng định dạng TSV để dán thẳng lại vào Google Sheets nếu cần.
 */
(function (global) {
  'use strict';

  const Formatters = global.Formatters;
  const ShoppingItem = global.ShoppingItem;

  class GoogleSheetsSyncService {
    /**
     * Phân tích chuỗi CSV chuẩn RFC-4180 thành mảng 2 chiều.
     * @param {string} csvText
     * @returns {string[][]}
     */
    parseCSV(csvText) {
      const text = String(csvText || '').replace(/^\uFEFF/, '');
      const rows = [];
      let currentRow = [];
      let currentField = '';
      let insideQuotes = false;

      for (let i = 0; i < text.length; i += 1) {
        const char = text[i];
        const nextChar = text[i + 1];

        if (insideQuotes) {
          if (char === '"' && nextChar === '"') {
            currentField += '"';
            i += 1;
          } else if (char === '"') {
            insideQuotes = false;
          } else {
            currentField += char;
          }
        } else if (char === '"') {
          insideQuotes = true;
        } else if (char === ',') {
          currentRow.push(currentField.trim());
          currentField = '';
        } else if (char === '\r' && nextChar === '\n') {
          currentRow.push(currentField.trim());
          rows.push(currentRow);
          currentRow = [];
          currentField = '';
          i += 1;
        } else if (char === '\n' || char === '\r') {
          currentRow.push(currentField.trim());
          rows.push(currentRow);
          currentRow = [];
          currentField = '';
        } else {
          currentField += char;
        }
      }

      if (currentField.length > 0 || currentRow.length > 0) {
        currentRow.push(currentField.trim());
        rows.push(currentRow);
      }

      return rows.filter((row) => row.some((cell) => cell !== ''));
    }

    /**
     * Làm sạch tên món (loại bỏ ký tự xuống dòng thừa từ Google Sheets).
     * @param {string} raw
     * @returns {string}
     */
    _cleanInlineText(raw) {
      return String(raw || '')
        .replace(/[\r\n]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    /**
     * Tự động nhận diện chỉ số dòng tiêu đề và ánh xạ cột tiếng Việt/tiếng Anh.
     * Đặc biệt xử lý trường hợp 2 cột trùng tên "Nơi mua" (cột đầu -> channel, cột cuối -> store).
     * @param {string[][]} rows
     * @returns {{ headerRowIndex: number, colMap: Record<string, number> } | null}
     */
    detectHeaderMapping(rows) {
      const storeAliases = ['noi mua', 'cua hang', 'sieu thi', 'store', 'shop'];
      const fieldAliases = {
        stt: ['stt', 'no', '#', 'so thu tu'],
        name: ['ten mon', 'ten hang', 'san pham', 'mon hang', 'name', 'item'],
        category: ['phan loai', 'nhom hang', 'nhom', 'danh muc', 'category'],
        phase: ['dot', 'dot mua', 'giai doan', 'phase'],
        channel: ['kenh', 'kenh mua', 'channel'],
        priority: ['uu tien', 'muc do uu tien', 'priority'],
        qty: ['sl', 'so luong', 'qty', 'quantity'],
        estPrice: ['don gia du kien', 'don gia', 'gia du kien', 'estprice', 'est price', 'price'],
        estTotal: ['thanh tien du kien', 'thanh tien', 'du kien chi', 'esttotal', 'est total'],
        actualSpent: ['thuc chi', 'gia thuc te', 'thuc te', 'actualspent', 'actual spent', 'actual'],
        status: ['trang thai', 'da mua', 'status', 'bought']
      };

      const searchLimit = Math.min(rows.length, 25);
      for (let r = 0; r < searchLimit; r += 1) {
        const normalizedCells = rows[r].map((cell) => Formatters.normalizeText(this._cleanInlineText(cell)));
        const colMap = {};

        for (const [field, aliases] of Object.entries(fieldAliases)) {
          const idx = normalizedCells.findIndex((cell) =>
            aliases.some((alias) => cell === alias || cell.includes(alias))
          );
          if (idx !== -1) {
            colMap[field] = idx;
          }
        }

        // Tìm TẤT CẢ các cột khớp với "Nơi mua" / store
        const storeIndices = [];
        normalizedCells.forEach((cell, idx) => {
          if (storeAliases.some((alias) => cell === alias || cell.includes(alias))) {
            storeIndices.push(idx);
          }
        });

        if (storeIndices.length >= 2) {
          // Trường hợp file gốc có 2 cột "Nơi mua": cột 1 là Kênh (Chợ/Siêu thị), cột cuối là Nơi mua chi tiết (mẹ mua/aeon/coop...)
          if (colMap.channel === undefined) {
            colMap.channel = storeIndices[0];
          }
          colMap.store = storeIndices[storeIndices.length - 1];
        } else if (storeIndices.length === 1) {
          colMap.store = storeIndices[0];
        }

        // Bắt buộc tối thiểu phải nhận diện được cột tên món
        if (colMap.name !== undefined && Object.keys(colMap).length >= 3) {
          return { headerRowIndex: r, colMap };
        }
      }

      return null;
    }

    /**
     * Đọc động Ngân sách tổng & Hạn mức từng nhóm từ các dòng tóm tắt phía trên bảng chính.
     * @param {string[][]} rows
     * @param {number} headerRowIndex
     * @returns {{ totalBudget: number|null, categoryLimits: Record<string, number>|null }}
     */
    extractBudgetConfig(rows, headerRowIndex) {
      let totalBudget = null;
      const categoryLimits = {};

      for (let r = 0; r < headerRowIndex; r += 1) {
        const normRow = rows[r].map((cell) => Formatters.normalizeText(this._cleanInlineText(cell)));

        // Tìm ô "NGÂN SÁCH TỔNG" và lấy giá trị ngay dòng phía dưới
        const totalIdx = normRow.findIndex((cell) => cell === 'ngan sach tong' || cell.includes('ngan sach tong'));
        if (totalIdx !== -1 && r + 1 < headerRowIndex) {
          const val = Formatters.parseNumberInput(rows[r + 1][totalIdx]);
          if (val !== null && val > 0) {
            totalBudget = val;
          }
        }

        // Tìm bảng nhỏ "Nhóm hàng" | "Hạn mức"
        const catCol = normRow.findIndex((cell) => cell === 'nhom hang' || cell.includes('nhom hang'));
        const limitCol = normRow.findIndex((cell) => cell === 'han muc' || cell.includes('han muc'));
        if (catCol !== -1 && limitCol !== -1) {
          for (let sub = r + 1; sub < headerRowIndex; sub += 1) {
            const catName = this._cleanInlineText(rows[sub][catCol]);
            const limitVal = Formatters.parseNumberInput(rows[sub][limitCol]);
            if (!catName) break;
            if (limitVal !== null && limitVal > 0) {
              categoryLimits[catName] = limitVal;
            }
          }
        }
      }

      return {
        totalBudget,
        categoryLimits: Object.keys(categoryLimits).length > 0 ? categoryLimits : null
      };
    }

    /**
     * Kiểm tra định dạng URL hợp lệ.
     * @param {string} rawUrl
     * @returns {string}
     */
    validateUrl(rawUrl) {
      const trimmed = String(rawUrl || '').trim();
      if (!trimmed) {
        throw new Error('Vui lòng dán đường dẫn Google Sheets hoặc CSV.');
      }
      let parsed;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new Error('Đường dẫn không hợp lệ. Cần bắt đầu bằng https://');
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Chỉ hỗ trợ đường dẫn http:// hoặc https://');
      }
      return parsed.toString();
    }

    /**
     * Chuyển đổi link Google Sheets thường (/edit?gid=...) sang endpoint export CSV công khai.
     * Giữ nguyên nếu URL đã là /pub?output=csv, /export?format=csv hoặc link .csv trực tiếp.
     * @param {string} rawUrl
     * @returns {string}
     */
    normalizeSheetCsvUrl(rawUrl) {
      const valid = this.validateUrl(rawUrl);
      const parsed = new URL(valid);
      const lowerHref = valid.toLowerCase();

      if (
        lowerHref.includes('output=csv') ||
        lowerHref.includes('format=csv') ||
        lowerHref.includes('tqx=out:csv') ||
        parsed.pathname.toLowerCase().endsWith('.csv')
      ) {
        return valid;
      }

      const sheetMatch = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
      if (parsed.hostname.includes('docs.google.com') && sheetMatch) {
        const sheetId = sheetMatch[1];
        let gid = parsed.searchParams.get('gid');
        if (!gid && parsed.hash) {
          const hashMatch = parsed.hash.match(/gid=(\d+)/);
          if (hashMatch) gid = hashMatch[1];
        }
        return `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid || '0'}`;
      }

      return valid;
    }

    /**
     * Đọc tiêu đề kế hoạch từ các dòng banner phía trên bảng chính (nếu có).
     * @param {string[][]} rows
     * @param {number} headerRowIndex
     * @returns {string}
     */
    extractPlanTitle(rows, headerRowIndex) {
      for (let r = 0; r < Math.min(headerRowIndex, 5); r += 1) {
        const candidate = rows[r]
          .map((cell) => this._cleanInlineText(cell))
          .find((cell) => cell.length >= 4 && !/ngan sach|du kien|thuc chi|nhom hang|han muc/i.test(Formatters.normalizeText(cell)));
        if (candidate) {
          return candidate;
        }
      }
      return '';
    }

    /**
     * Chuyển đổi mảng 2 chiều (từ CSV hoặc Excel SheetJS) thành danh sách món hàng VÀ cấu hình ngân sách động.
     * Tự động đánh lại STT tuần tự (1..N) nếu file gốc bị thiếu hoặc trùng STT.
     * @param {string[][]} rows
     * @returns {{ items: ShoppingItem[], budgetConfig: { totalBudget: number|null, categoryLimits: Record<string, number>|null }, planTitle: string }}
     */
    parseRowsToSyncResult(rows) {
      const cleanRows = (rows || []).filter((row) =>
        Array.isArray(row) && row.some((cell) => this._cleanInlineText(cell) !== '')
      );
      if (cleanRows.length < 2) {
        throw new Error('Bảng dữ liệu không có đủ dòng để nhập (cần ít nhất dòng tiêu đề và 1 dòng món hàng).');
      }

      const headerInfo = this.detectHeaderMapping(cleanRows);
      if (!headerInfo) {
        throw new Error('Không tìm thấy dòng tiêu đề hợp lệ (cần ít nhất cột Tên món, Số lượng, Đơn giá).');
      }

      const { headerRowIndex, colMap } = headerInfo;
      const budgetConfig = this.extractBudgetConfig(cleanRows, headerRowIndex);
      const planTitle = this.extractPlanTitle(cleanRows, headerRowIndex);
      const items = [];

      for (let i = headerRowIndex + 1; i < cleanRows.length; i += 1) {
        const row = cleanRows[i];
        const getVal = (field) => (colMap[field] !== undefined ? this._cleanInlineText(row[colMap[field]]) : '');

        const name = getVal('name');
        if (!name) continue;

        const qty = Formatters.parseQuantity(getVal('qty'), 0);
        const estPrice = Formatters.parseNumberInput(getVal('estPrice')) ?? 0;
        const estTotalRaw = Formatters.parseNumberInput(getVal('estTotal'));
        const estTotal = estTotalRaw !== null && estTotalRaw > 0 ? estTotalRaw : Math.round(qty * estPrice);
        const actualRaw = Formatters.parseNumberInput(getVal('actualSpent'));

        // Bỏ qua các dòng trống / 0đ ở cuối bảng
        if (estTotal <= 0 && estPrice <= 0 && (actualRaw === null || actualRaw <= 0)) {
          continue;
        }

        const statusText = Formatters.normalizeText(getVal('status'));
        const isBought = ['da mua', 'mua roi', 'xong', 'done', 'bought', 'true', 'yes', 'x', '1'].includes(statusText);

        let actualSpent = null;
        if (isBought) {
          actualSpent = actualRaw !== null && actualRaw > 0 ? actualRaw : estTotal;
        } else if (actualRaw !== null && actualRaw > 0) {
          actualSpent = actualRaw;
        }

        // Luôn đánh STT tuần tự sạch sẽ (1, 2, ..., N) tránh lỗi trùng STT (VD 15, 15) trên file gốc
        const nextStt = items.length + 1;

        items.push(
          new ShoppingItem({
            id: `sheet-${nextStt}-${Formatters.normalizeText(name).slice(0, 14).replace(/\s+/g, '-')}`,
            stt: nextStt,
            name,
            category: getVal('category') || 'Chưa phân loại',
            phase: getVal('phase') || 'Đợt 1 (Sớm)',
            channel: getVal('channel') || 'Siêu thị',
            priority: getVal('priority') || 'Trung bình',
            store: (getVal('store') || 'khác').toLowerCase(),
            qty: qty > 0 ? qty : 1,
            estPrice,
            estTotal,
            actualSpent,
            status: isBought ? 'bought' : 'pending',
            source: 'sheet'
          })
        );
      }

      if (items.length === 0) {
        throw new Error('Không đọc được món hàng hợp lệ nào (các dòng có thể đều đang trống hoặc 0 đ).');
      }

      return { items, budgetConfig, planTitle };
    }

    /**
     * Chuyển đổi chuỗi CSV thành danh sách món hàng VÀ cấu hình ngân sách động.
     * @param {string} csvText
     * @returns {{ items: ShoppingItem[], budgetConfig: { totalBudget: number|null, categoryLimits: Record<string, number>|null }, planTitle: string }}
     */
    convertCsvToSyncResult(csvText) {
      const rows = this.parseCSV(csvText);
      return this.parseRowsToSyncResult(rows);
    }

    /**
     * Hàm tương thích ngược chỉ trả về danh sách ShoppingItem[].
     * @param {string} csvText
     * @returns {ShoppingItem[]}
     */
    convertCsvToItems(csvText) {
      return this.convertCsvToSyncResult(csvText).items;
    }

    /**
     * Tải CSV trực tiếp từ Google Sheets (không cache) và phân tích dữ liệu + ngân sách.
     * Tự động thử fallback sang /gviz/tq?tqx=out:csv nếu /export gặp lỗi CORS hoặc HTTP.
     * @param {string} sheetUrl
     * @returns {Promise<{ items: ShoppingItem[], budgetConfig: Object, resolvedCsvUrl: string }>}
     */
    async fetchAndParse(sheetUrl) {
      const csvUrl = this.normalizeSheetCsvUrl(sheetUrl);
      const candidates = [csvUrl];

      // Chuẩn bị URL dự phòng gviz nếu là Google Sheets
      const match = csvUrl.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+).*?gid=(\d+)/);
      if (match) {
        const gvizUrl = `https://docs.google.com/spreadsheets/d/${match[1]}/gviz/tq?tqx=out:csv&gid=${match[2]}`;
        if (!candidates.includes(gvizUrl)) {
          candidates.push(gvizUrl);
        }
      }

      let lastError = null;
      for (const candidate of candidates) {
        try {
          const separator = candidate.includes('?') ? '&' : '?';
          const bustUrl = `${candidate}${separator}_ts=${Date.now()}`;
          const response = await fetch(bustUrl, { cache: 'no-store' });
          if (!response.ok) {
            throw new Error(`Google Sheets trả về lỗi HTTP ${response.status}. Hãy đảm bảo Sheet đang bật quyền xem công khai hoặc "Xuất bản lên web".`);
          }
          const csvText = await response.text();
          const result = this.convertCsvToSyncResult(csvText);
          return { ...result, resolvedCsvUrl: candidate };
        } catch (err) {
          lastError = err;
        }
      }

      throw lastError || new Error('Không kết nối được Google Sheets. Vui lòng kiểm tra mạng hoặc quyền chia sẻ.');
    }

    /**
     * Hợp nhất dữ liệu mới từ Google Sheets với tiến độ & món tự thêm trên điện thoại.
     * @param {ShoppingItem[]} remoteItems
     * @param {ShoppingItem[]} localItems
     * @param {{ keepBoughtProgress?: boolean, keepLocalAdded?: boolean }} options
     * @returns {ShoppingItem[]}
     */
    mergeWithLocalProgress(remoteItems, localItems, options = {}) {
      const {
        keepBoughtProgress = true,
        keepLocalAdded = true
      } = options;

      const localMap = new Map();
      for (const local of localItems) {
        localMap.set(Formatters.normalizeText(local.name), local);
      }

      const remoteNames = new Set();
      const merged = remoteItems.map((remote) => {
        const normName = Formatters.normalizeText(remote.name);
        remoteNames.add(normName);

        if (keepBoughtProgress) {
          const match = localMap.get(normName);
          if (match && match.isBought()) {
            remote.status = 'bought';
            remote.qty = match.qty;
            remote.recalculateEstTotal();
            remote.actualSpent = match.actualSpent !== null ? match.actualSpent : remote.estTotal;
          }
        }
        return remote;
      });

      if (keepLocalAdded) {
        let nextStt = merged.reduce((max, it) => Math.max(max, it.stt || 0), 0);
        for (const local of localItems) {
          if (local.source !== 'local') continue;
          const normName = Formatters.normalizeText(local.name);
          if (remoteNames.has(normName)) continue;
          nextStt += 1;
          const cloned = ShoppingItem.fromJSON({
            ...local.toJSON(),
            stt: nextStt
          });
          merged.push(cloned);
          remoteNames.add(normName);
        }
      }

      return merged;
    }

    /**
     * Xuất toàn bộ danh sách ra chuỗi TSV (12 cột giống hệt bảng Google Sheets của người dùng)
     * để dán ngược lại vào Google Sheets chỉ bằng 1 lần chạm.
     * @param {ShoppingItem[]} items
     * @returns {string}
     */
    exportItemsToTSV(items) {
      const cleanCell = (val) => String(val ?? '').replace(/[\t\r\n]+/g, ' ').trim();
      const lines = items.map((item, idx) => [
        item.stt || idx + 1,
        cleanCell(item.name),
        cleanCell(item.category),
        cleanCell(item.phase),
        cleanCell(item.channel),
        cleanCell(item.priority),
        cleanCell(item.store),
        item.qty,
        item.estPrice,
        item.estTotal,
        item.isBought() ? item.getEffectiveSpent() : 0,
        item.isBought() ? 'Đã mua' : 'Chưa mua'
      ].join('\t'));

      return lines.join('\n');
    }
  }

  global.GoogleSheetsSyncService = GoogleSheetsSyncService;
})(typeof window !== 'undefined' ? window : globalThis);
