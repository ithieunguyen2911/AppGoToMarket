/**
 * Lớp tiện ích tĩnh (Static Utility Class) định dạng tiền tệ, số học,
 * chống XSS và chuẩn hóa tiếng Việt không dấu phục vụ tìm kiếm nhanh.
 */
(function (global) {
  'use strict';

  const vndFormatter = new Intl.NumberFormat('vi-VN');

  class Formatters {
    /**
     * Định dạng số tiền sang chuẩn Việt Nam, ví dụ: 310000 -> "310.000 đ".
     * @param {number|null|undefined} amount
     * @returns {string}
     */
    static formatVND(amount) {
      const safe = Number.isFinite(Number(amount)) ? Math.round(Number(amount)) : 0;
      return `${vndFormatter.format(safe)} đ`;
    }

    /**
     * Định dạng rút gọn cho không gian hẹp trên iPhone 13 (ví dụ: 1.500.000 -> "1,5tr").
     * @param {number} amount
     * @returns {string}
     */
    static formatCompactVND(amount) {
      const value = Number(amount) || 0;
      const abs = Math.abs(value);
      const sign = value < 0 ? '-' : '';
      if (abs >= 1000000) {
        const millions = (abs / 1000000).toFixed(abs % 1000000 === 0 ? 0 : 2).replace(/\.?0+$/, '');
        return `${sign}${millions.replace('.', ',')}tr`;
      }
      if (abs >= 1000) {
        return `${sign}${Math.round(abs / 1000)}k`;
      }
      return `${sign}${Math.round(abs)} đ`;
    }

    /**
     * Chuyển chuỗi nhập liệu tiền tệ (có dấu chấm, phẩy, khoảng trắng, "đ") sang số nguyên không âm.
     * Trả về null nếu chuỗi rỗng.
     * @param {string|number|null|undefined} raw
     * @returns {number|null}
     */
    static parseNumberInput(raw) {
      if (raw === null || raw === undefined) return null;
      if (typeof raw === 'number') {
        return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : null;
      }
      const trimmed = String(raw).trim();
      if (!trimmed) return null;
      // Loại bỏ ký hiệu tiền tệ và khoảng trắng
      const cleaned = trimmed.replace(/[^\d.,-]/g, '');
      if (!cleaned) return null;

      // Trường hợp CSV kiểu "310,000" hoặc "310.000" (nhiều chữ số sau dấu phân cách cuối cùng)
      const digitsOnly = cleaned.replace(/[.,]/g, '');
      const num = parseInt(digitsOnly, 10);
      return Number.isFinite(num) ? Math.max(0, num) : null;
    }

    /**
     * Chuyển chuỗi số lượng sang số thực dương (hỗ trợ cả số lẻ như 0.5 kg nếu nhập từ Sheet).
     * @param {string|number|null|undefined} raw
     * @param {number} fallback
     * @returns {number}
     */
    static parseQuantity(raw, fallback = 1) {
      if (raw === null || raw === undefined || String(raw).trim() === '') return fallback;
      const normalized = String(raw).trim().replace(',', '.').replace(/[^\d.]/g, '');
      const value = parseFloat(normalized);
      if (!Number.isFinite(value) || value <= 0) return fallback;
      return Math.round(value * 100) / 100;
    }

    /**
     * Escape ký tự HTML đặc biệt để an toàn khi render template literal.
     * @param {string|number|null|undefined} value
     * @returns {string}
     */
    static escapeHtml(value) {
      return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    /**
     * Chuẩn hóa văn bản: chuyển chữ thường, bỏ dấu tiếng Việt và gom khoảng trắng thừa.
     * Giúp gõ "banh", "choco", "hat de" vẫn tìm ra đúng món.
     * @param {string} text
     * @returns {string}
     */
    static normalizeText(text) {
      return String(text ?? '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/\s+/g, ' ')
        .trim();
    }

    /**
     * Định dạng thời gian đồng bộ lần cuối dễ đọc trên điện thoại.
     * @param {string|null} isoString
     * @returns {string}
     */
    static formatSyncTime(isoString) {
      if (!isoString) return 'Đang dùng dữ liệu gốc có sẵn';
      const date = new Date(isoString);
      if (Number.isNaN(date.getTime())) return 'Chưa rõ thời gian';
      return date.toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit'
      });
    }

    /**
     * Sinh mã định danh duy nhất cho món phát sinh mới.
     * @returns {string}
     */
    static generateId() {
      const rand = Math.random().toString(36).slice(2, 7);
      return `tet2027-${Date.now().toString(36)}-${rand}`;
    }
  }

  global.Formatters = Formatters;
})(typeof window !== 'undefined' ? window : globalThis);
