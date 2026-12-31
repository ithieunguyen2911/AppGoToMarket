/**
 * Dịch vụ lưu trữ offline sử dụng localStorage.
 * Tự động fallback an toàn nếu dữ liệu hỏng hoặc trình duyệt chặn lưu trữ.
 */
(function (global) {
  'use strict';

  const ShoppingItem = global.ShoppingItem;
  const TetData = global.TetData;

  const STORAGE_KEYS = Object.freeze({
    ITEMS: 'tet2027_items_v1',
    SHEET_URL: 'tet2027_sheet_csv_url_v1',
    LAST_SYNC: 'tet2027_last_sync_v1',
    BUDGET_CONFIG: 'tet2027_budget_config_v1',
    PLAN_META: 'tet2027_plan_meta_v1',
    ACTIVE_PLAN_ID: 'agtm_active_plan_id_v1',
    PLAN_CACHE_PREFIX: 'agtm_plan_cache_v1_'
  });

  class StorageService {
    constructor(keys = STORAGE_KEYS) {
      this.keys = keys;
      this.available = this._checkAvailability();
    }

    /**
     * Kiểm tra khả năng đọc/ghi localStorage (phòng trường hợp duyệt ẩn danh iOS).
     * @returns {boolean}
     */
    _checkAvailability() {
      try {
        const testKey = '__tet2027_probe__';
        global.localStorage.setItem(testKey, '1');
        global.localStorage.removeItem(testKey);
        return true;
      } catch (err) {
        console.warn('localStorage không khả dụng:', err);
        return false;
      }
    }

    /**
     * Nạp danh sách món hàng từ localStorage. Nếu chưa có hoặc lỗi thì dùng dữ liệu gốc.
     * @returns {ShoppingItem[]}
     */
    loadItems() {
      if (!this.available) {
        return this.createDefaultItems();
      }

      try {
        const raw = global.localStorage.getItem(this.keys.ITEMS);
        if (!raw) {
          const defaults = this.createDefaultItems();
          this.saveItems(defaults);
          return defaults;
        }
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) {
          return this.createDefaultItems();
        }
        return parsed.map((entry) => ShoppingItem.fromJSON(entry));
      } catch (err) {
        console.warn('Lỗi đọc dữ liệu localStorage, khôi phục mặc định:', err);
        return this.createDefaultItems();
      }
    }

    /**
     * Lưu toàn bộ danh sách món hàng vào localStorage.
     * @param {ShoppingItem[]} items
     * @returns {boolean}
     */
    saveItems(items) {
      if (!this.available) return false;
      try {
        const payload = items.map((item) => (typeof item.toJSON === 'function' ? item.toJSON() : item));
        global.localStorage.setItem(this.keys.ITEMS, JSON.stringify(payload));
        return true;
      } catch (err) {
        console.warn('Lỗi ghi localStorage:', err);
        return false;
      }
    }

    /**
     * Khởi tạo bản sao mới từ dữ liệu gốc TetData.DEFAULT_ITEMS.
     * @returns {ShoppingItem[]}
     */
    createDefaultItems() {
      return TetData.DEFAULT_ITEMS.map((entry) => ShoppingItem.fromJSON({ ...entry }));
    }

    /**
     * Reset toàn bộ danh sách về dữ liệu gốc Tết 2027 và xóa mốc đồng bộ cũ.
     * @returns {ShoppingItem[]}
     */
    resetToDefaults() {
      const defaults = this.createDefaultItems();
      this.saveItems(defaults);
      if (this.available) {
        global.localStorage.removeItem(this.keys.LAST_SYNC);
        global.localStorage.removeItem(this.keys.BUDGET_CONFIG);
        global.localStorage.removeItem(this.keys.PLAN_META);
      }
      return defaults;
    }

    /**
     * Nạp thông tin kế hoạch hiện tại (tên sự kiện, ngân sách, hạn mức nhóm, nơi mua mặc định).
     * @returns {{ title: string, subtitle: string, sourceType: string, totalBudget: number, categoryLimits: Record<string, number>, defaultStores: string[] }}
     */
    loadPlanMeta() {
      const fallback = {
        title: 'Chợ Tết 2027',
        subtitle: TetData.SHEET_TITLE,
        sourceType: 'default',
        totalBudget: TetData.TOTAL_BUDGET,
        categoryLimits: { ...TetData.CATEGORY_LIMITS },
        defaultStores: [...TetData.DEFAULT_STORES]
      };
      if (!this.available) return fallback;

      try {
        const raw = global.localStorage.getItem(this.keys.PLAN_META);
        if (!raw) {
          const oldBudget = this.loadBudgetConfig();
          return {
            ...fallback,
            totalBudget: oldBudget.totalBudget,
            categoryLimits: oldBudget.categoryLimits
          };
        }
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return fallback;
        return {
          title: String(parsed.title || fallback.title).trim() || fallback.title,
          subtitle: String(parsed.subtitle || '').trim(),
          sourceType: String(parsed.sourceType || 'default'),
          totalBudget: Number.isFinite(Number(parsed.totalBudget)) && Number(parsed.totalBudget) >= 0
            ? Number(parsed.totalBudget)
            : fallback.totalBudget,
          categoryLimits: (parsed.categoryLimits && typeof parsed.categoryLimits === 'object')
            ? { ...parsed.categoryLimits }
            : {},
          defaultStores: Array.isArray(parsed.defaultStores)
            ? [...parsed.defaultStores]
            : []
        };
      } catch {
        return fallback;
      }
    }

    /**
     * Lưu thông tin kế hoạch hiện tại vào localStorage.
     * @param {Object} meta
     */
    savePlanMeta(meta) {
      if (!this.available || !meta) return;
      try {
        global.localStorage.setItem(this.keys.PLAN_META, JSON.stringify(meta));
      } catch (err) {
        console.warn('Lỗi lưu thông tin kế hoạch:', err);
      }
    }

    /**
     * Nạp cấu hình ngân sách tổng và hạn mức từng nhóm (từ lần sync gần nhất hoặc mặc định).
     * @returns {{ totalBudget: number, categoryLimits: Record<string, number> }}
     */
    loadBudgetConfig() {
      const fallback = {
        totalBudget: TetData.TOTAL_BUDGET,
        categoryLimits: { ...TetData.CATEGORY_LIMITS }
      };
      if (!this.available) return fallback;

      try {
        const raw = global.localStorage.getItem(this.keys.BUDGET_CONFIG);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return fallback;
        const totalBudget = Number(parsed.totalBudget) > 0
          ? Number(parsed.totalBudget)
          : fallback.totalBudget;
        const categoryLimits = (parsed.categoryLimits && Object.keys(parsed.categoryLimits).length > 0)
          ? { ...parsed.categoryLimits }
          : fallback.categoryLimits;
        return { totalBudget, categoryLimits };
      } catch {
        return fallback;
      }
    }

    /**
     * Lưu cấu hình ngân sách tổng và hạn mức từng nhóm sau khi đồng bộ từ Google Sheets.
     * @param {{ totalBudget: number, categoryLimits: Record<string, number> }} config
     */
    saveBudgetConfig(config) {
      if (!this.available || !config) return;
      try {
        global.localStorage.setItem(this.keys.BUDGET_CONFIG, JSON.stringify(config));
      } catch (err) {
        console.warn('Lỗi lưu cấu hình ngân sách:', err);
      }
    }

    /**
     * Lấy link Google Sheets / CSV đã lưu; mặc định trả về file LUNA NEW YEAR 2027 của người dùng.
     * @returns {string}
     */
    getSheetUrl() {
      if (!this.available) return TetData.DEFAULT_SHEET_URL || '';
      return global.localStorage.getItem(this.keys.SHEET_URL) || TetData.DEFAULT_SHEET_URL || '';
    }

    /**
     * Lưu link CSV Google Sheets.
     * @param {string} url
     */
    setSheetUrl(url) {
      if (!this.available) return;
      const trimmed = String(url || '').trim();
      if (trimmed) {
        global.localStorage.setItem(this.keys.SHEET_URL, trimmed);
      } else {
        global.localStorage.removeItem(this.keys.SHEET_URL);
      }
    }

    /**
     * Lấy thời gian đồng bộ Google Sheets gần nhất.
     * @returns {string|null}
     */
    getLastSync() {
      if (!this.available) return null;
      return global.localStorage.getItem(this.keys.LAST_SYNC);
    }

    /**
     * Lưu thời gian đồng bộ Google Sheets gần nhất.
     * @param {string} isoString
     */
    setLastSync(isoString) {
      if (!this.available) return;
      global.localStorage.setItem(this.keys.LAST_SYNC, isoString);
    }

    getActivePlanId() {
      if (!this.available) return null;
      return global.localStorage.getItem(this.keys.ACTIVE_PLAN_ID) || null;
    }

    setActivePlanId(planId) {
      if (!this.available) return;
      if (planId) {
        global.localStorage.setItem(this.keys.ACTIVE_PLAN_ID, planId);
      } else {
        global.localStorage.removeItem(this.keys.ACTIVE_PLAN_ID);
      }
    }

    savePlanCache(planId, payload) {
      if (!this.available || !planId) return;
      try {
        global.localStorage.setItem(
          this.keys.PLAN_CACHE_PREFIX + planId,
          JSON.stringify(payload)
        );
      } catch {
        // Ignore quota errors
      }
    }

    loadPlanCache(planId) {
      if (!this.available || !planId) return null;
      try {
        const raw = global.localStorage.getItem(this.keys.PLAN_CACHE_PREFIX + planId);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    }
  }

  global.StorageService = StorageService;
})(typeof window !== 'undefined' ? window : globalThis);
