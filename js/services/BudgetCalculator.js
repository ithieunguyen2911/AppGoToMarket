/**
 * Dịch vụ tính toán ngân sách tổng, hạn mức 3 nhóm hàng và thống kê theo nơi mua.
 * Toàn bộ số liệu trên Sticky Header, Store Chips và Tab Ngân sách đều đi qua lớp này.
 */
(function (global) {
  'use strict';

  class BudgetCalculator {
    /**
     * @param {number} totalBudget Ngân sách tổng (mặc định 5.000.000 đ)
     * @param {Record<string, number>} categoryLimits Hạn mức theo từng nhóm hàng
     * @param {string[]} defaultStores Thứ tự nơi mua mặc định
     */
    constructor(totalBudget, categoryLimits, defaultStores = []) {
      this.totalBudget = Number(totalBudget) || 5000000;
      this.categoryLimits = { ...categoryLimits };
      this.defaultStores = [...defaultStores];
    }

    /**
     * Cập nhật lại ngân sách tổng, hạn mức từng nhóm và danh sách nơi mua mặc định
     * (khi đổi file Excel, tạo kế hoạch mới, đồng bộ Google Sheets hoặc Reset).
     * @param {number} totalBudget
     * @param {Record<string, number>} categoryLimits
     * @param {string[]|null} defaultStores
     */
    updateConfig(totalBudget, categoryLimits, defaultStores = null) {
      if (Number.isFinite(Number(totalBudget)) && Number(totalBudget) >= 0) {
        this.totalBudget = Number(totalBudget);
      }
      if (categoryLimits && typeof categoryLimits === 'object') {
        this.categoryLimits = { ...categoryLimits };
      }
      if (Array.isArray(defaultStores)) {
        this.defaultStores = [...defaultStores];
      }
    }

    /**
     * Tính toán tổng quan ngân sách cho Sticky Header & thẻ Tổng quan.
     * @param {ShoppingItem[]} items
     * @returns {Object}
     */
    calculateOverview(items) {
      let totalEst = 0;
      let totalActualSpent = 0;
      let boughtCount = 0;

      for (const item of items) {
        totalEst += Number(item.estTotal) || 0;
        if (item.isBought()) {
          boughtCount += 1;
          totalActualSpent += item.getEffectiveSpent();
        }
      }

      const totalCount = items.length;
      const remainingBudget = this.totalBudget - totalActualSpent;
      const projectedRemaining = this.totalBudget - totalEst;
      const progressPercent = totalCount > 0 ? Math.round((boughtCount / totalCount) * 100) : 0;
      const budgetUsedPercent = this.totalBudget > 0
        ? Math.min(100, Math.round((totalActualSpent / this.totalBudget) * 100))
        : 0;

      return {
        totalBudget: this.totalBudget,
        totalEst,
        totalActualSpent,
        remainingBudget,
        projectedRemaining,
        boughtCount,
        unboughtCount: totalCount - boughtCount,
        totalCount,
        progressPercent,
        budgetUsedPercent,
        isOverTotalBudget: this.totalBudget > 0 && totalActualSpent > this.totalBudget,
        isProjectedOverBudget: this.totalBudget > 0 && totalEst > this.totalBudget
      };
    }

    /**
     * Tính toán bảng so sánh Hạn mức / Dự kiến chi / Thực chi cho từng nhóm hàng.
     * @param {ShoppingItem[]} items
     * @returns {Array<Object>}
     */
    calculateCategorySummaries(items) {
      const orderedNames = Object.keys(this.categoryLimits);
      const map = new Map();

      // Khởi tạo đủ 3 nhóm mặc định
      for (const name of orderedNames) {
        map.set(name, {
          name,
          limit: Number(this.categoryLimits[name]) || 0,
          estTotal: 0,
          actualSpent: 0,
          boughtCount: 0,
          totalCount: 0
        });
      }

      // Cộng dồn theo từng món hàng (tự động thêm nhóm nếu nhập CSV có nhóm mới)
      for (const item of items) {
        const key = item.category || 'Khác';
        if (!map.has(key)) {
          map.set(key, {
            name: key,
            limit: 0,
            estTotal: 0,
            actualSpent: 0,
            boughtCount: 0,
            totalCount: 0
          });
        }
        const entry = map.get(key);
        entry.estTotal += Number(item.estTotal) || 0;
        entry.totalCount += 1;
        if (item.isBought()) {
          entry.boughtCount += 1;
          entry.actualSpent += item.getEffectiveSpent();
        }
      }

      return Array.from(map.values()).map((entry) => {
        const hasLimit = entry.limit > 0;
        const estRatio = hasLimit ? entry.estTotal / entry.limit : 0;
        const actualRatio = hasLimit ? entry.actualSpent / entry.limit : 0;
        const isEstOverLimit = hasLimit && entry.estTotal > entry.limit;
        const isActualOverLimit = hasLimit && entry.actualSpent > entry.limit;

        return {
          ...entry,
          hasLimit,
          estPercent: hasLimit ? Math.round(estRatio * 100) : 0,
          actualPercent: hasLimit ? Math.round(actualRatio * 100) : 0,
          estBarWidth: hasLimit ? Math.min(100, Math.round(estRatio * 100)) : 0,
          actualBarWidth: hasLimit ? Math.min(100, Math.round(actualRatio * 100)) : 0,
          isEstOverLimit,
          isActualOverLimit,
          isWarning: isEstOverLimit || isActualOverLimit,
          overEstAmount: isEstOverLimit ? entry.estTotal - entry.limit : 0,
          overActualAmount: isActualOverLimit ? entry.actualSpent - entry.limit : 0,
          remainingLimit: entry.limit - entry.actualSpent
        };
      });
    }

    /**
     * Đếm số nhóm hàng đang vượt hạn mức (theo dự kiến hoặc thực chi).
     * @param {ShoppingItem[]} items
     * @returns {number}
     */
    countOverLimitCategories(items) {
      return this.calculateCategorySummaries(items).filter((cat) => cat.isWarning).length;
    }

    /**
     * Thống kê danh sách nơi mua (giữ thứ tự chuẩn và bổ sung các nơi mua mới nếu có).
     * @param {ShoppingItem[]} items
     * @returns {Array<Object>}
     */
    calculateStoreStats(items) {
      const storeMap = new Map();

      for (const store of this.defaultStores) {
        const normalized = store.trim().toLowerCase();
        storeMap.set(normalized, {
          store: normalized,
          totalCount: 0,
          unboughtCount: 0,
          boughtCount: 0,
          estTotal: 0,
          actualSpent: 0
        });
      }

      for (const item of items) {
        const key = String(item.store || 'khác').trim().toLowerCase();
        if (!storeMap.has(key)) {
          storeMap.set(key, {
            store: key,
            totalCount: 0,
            unboughtCount: 0,
            boughtCount: 0,
            estTotal: 0,
            actualSpent: 0
          });
        }
        const entry = storeMap.get(key);
        entry.totalCount += 1;
        entry.estTotal += Number(item.estTotal) || 0;
        if (item.isBought()) {
          entry.boughtCount += 1;
          entry.actualSpent += item.getEffectiveSpent();
        } else {
          entry.unboughtCount += 1;
        }
      }

      return Array.from(storeMap.values());
    }
  }

  global.BudgetCalculator = BudgetCalculator;
})(typeof window !== 'undefined' ? window : globalThis);
