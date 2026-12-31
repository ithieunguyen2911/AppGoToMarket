/**
 * Mô hình hướng đối tượng đại diện cho 1 món hàng trong danh sách đi chợ Tết 2027.
 * Ánh xạ trực tiếp 13 trường từ bảng Google Sheets "LUNA NEW YEAR 2027".
 */
(function (global) {
  'use strict';

  const Formatters = global.Formatters;

  class ShoppingItem {
    /**
     * @param {Object} data Dữ liệu thô của món hàng
     */
    constructor(data = {}) {
      this.id = data.id || Formatters.generateId();
      this.stt = Number.isFinite(Number(data.stt)) ? Number(data.stt) : 0;
      this.name = String(data.name || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
      this.category = String(data.category || 'Bánh mứt chính').trim();
      this.phase = String(data.phase || 'Phát sinh').trim();
      this.channel = String(data.channel || 'Siêu thị').trim();
      this.priority = String(data.priority || 'Trung bình').trim();
      this.store = String(data.store || 'coop').trim().toLowerCase();
      this.qty = Formatters.parseQuantity(data.qty, 1);
      this.estPrice = Formatters.parseNumberInput(data.estPrice) ?? 0;

      // Tự động tính lại thành tiền dự kiến nếu thiếu hoặc bằng 0 khi có đơn giá
      const parsedEstTotal = Formatters.parseNumberInput(data.estTotal);
      this.estTotal = parsedEstTotal !== null && parsedEstTotal > 0
        ? parsedEstTotal
        : this.recalculateEstTotal();

      const parsedActual = Formatters.parseNumberInput(data.actualSpent);
      this.actualSpent = parsedActual !== null ? parsedActual : null;

      this.status = data.status === 'bought' ? 'bought' : 'pending';
      this.source = data.source === 'local' ? 'local' : 'sheet';
      this.boughtByUserId = data.boughtByUserId || null;
      this.boughtByName = data.boughtByName || null;
      this.boughtAt = data.boughtAt || null;
      this.version = Number.isFinite(Number(data.version)) ? Number(data.version) : 1;
      this.updatedAt = data.updatedAt || null;
    }

    /**
     * Tính lại thành tiền dự kiến = số lượng * đơn giá dự kiến.
     * @returns {number}
     */
    recalculateEstTotal() {
      this.estTotal = Math.round(this.qty * this.estPrice);
      return this.estTotal;
    }

    /**
     * Kiểm tra món hàng đã được tick mua hay chưa.
     * @returns {boolean}
     */
    isBought() {
      return this.status === 'bought';
    }

    /**
     * Lấy số tiền thực chi được tính vào ngân sách.
     * - Nếu chưa mua: 0 đ
     * - Nếu đã mua và có nhập actualSpent: trả về actualSpent
     * - Nếu đã mua nhưng chưa nhập giá thực tế: mặc định lấy estTotal
     * @returns {number}
     */
    getEffectiveSpent() {
      if (!this.isBought()) return 0;
      return this.actualSpent !== null ? this.actualSpent : this.estTotal;
    }

    /**
     * Tính chênh lệch giữa thực chi và dự kiến (dương = đắt hơn dự kiến, âm = rẻ hơn).
     * Trả về null nếu món chưa mua.
     * @returns {number|null}
     */
    getPriceVariance() {
      if (!this.isBought()) return null;
      return this.getEffectiveSpent() - this.estTotal;
    }

    /**
     * Đảo trạng thái đã mua / chưa mua khi người dùng bấm nút tròn checkbox.
     * Khi đánh dấu đã mua mà chưa nhập giá thực tế -> tự lấy giá dự kiến.
     * @returns {'bought'|'pending'} Trạng thái mới
     */
    toggleBought() {
      if (this.isBought()) {
        // Nếu người dùng bỏ tick, đưa về pending và xóa actualSpent nếu trước đó chỉ đang lấy mặc định
        if (this.actualSpent === this.estTotal) {
          this.actualSpent = null;
        }
        this.status = 'pending';
        this.boughtByUserId = null;
        this.boughtByName = null;
        this.boughtAt = null;
      } else {
        this.status = 'bought';
        if (this.actualSpent === null) {
          this.actualSpent = this.estTotal;
        }
      }
      return this.status;
    }

    /**
     * Cập nhật đầy đủ thông tin món hàng từ Bottom Sheet (CRUD: giá/SL hoặc sửa chi tiết).
     * @param {Object} payload
     */
    updateFromSheet(payload = {}) {
      const previousEstTotal = this.estTotal;

      if (payload.name !== undefined) {
        const cleanedName = String(payload.name || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
        if (cleanedName) this.name = cleanedName;
      }
      if (payload.category !== undefined && String(payload.category).trim()) {
        this.category = String(payload.category).trim();
      }
      if (payload.channel !== undefined && String(payload.channel).trim()) {
        this.channel = String(payload.channel).trim();
      }
      if (payload.phase !== undefined && String(payload.phase).trim()) {
        this.phase = String(payload.phase).trim();
      }
      if (payload.priority !== undefined && String(payload.priority).trim()) {
        this.priority = String(payload.priority).trim();
      }
      if (payload.qty !== undefined) {
        this.qty = Formatters.parseQuantity(payload.qty, this.qty);
      }
      if (payload.estPrice !== undefined) {
        this.estPrice = Formatters.parseNumberInput(payload.estPrice) ?? this.estPrice;
      }
      if (payload.store !== undefined && String(payload.store).trim()) {
        this.store = String(payload.store).trim().toLowerCase();
      }

      this.recalculateEstTotal();

      if (payload.status !== undefined) {
        this.status = payload.status === 'bought' ? 'bought' : 'pending';
      }

      if (payload.actualSpent !== undefined) {
        const parsed = Formatters.parseNumberInput(payload.actualSpent);
        this.actualSpent = parsed !== null ? parsed : null;
      } else if (this.isBought() && this.actualSpent === previousEstTotal) {
        // Nếu chưa sửa giá thực tế riêng mà chỉ chỉnh số lượng -> cập nhật theo dự kiến mới
        this.actualSpent = this.estTotal;
      }

      // Quy tắc mặc định: nếu đánh dấu đã mua mà không nhập giá thực tế -> lấy giá dự kiến
      if (this.isBought() && this.actualSpent === null) {
        this.actualSpent = this.estTotal;
      }
    }

    /**
     * Kiểm tra món hàng có khớp với từ khóa tìm kiếm hay không (không phân biệt dấu tiếng Việt).
     * @param {string} rawQuery
     * @returns {boolean}
     */
    matchesQuery(rawQuery) {
      const q = Formatters.normalizeText(rawQuery);
      if (!q) return true;
      const haystack = Formatters.normalizeText(
        `${this.name} ${this.store} ${this.category} ${this.channel} ${this.phase}`
      );
      return haystack.includes(q);
    }

    /**
     * Chuyển đổi sang plain JSON để lưu vào localStorage.
     * @returns {Object}
     */
    toJSON() {
      return {
        id: this.id,
        stt: this.stt,
        name: this.name,
        category: this.category,
        phase: this.phase,
        channel: this.channel,
        priority: this.priority,
        store: this.store,
        qty: this.qty,
        estPrice: this.estPrice,
        estTotal: this.estTotal,
        actualSpent: this.actualSpent,
        status: this.status,
        source: this.source,
        boughtByUserId: this.boughtByUserId,
        boughtByName: this.boughtByName,
        boughtAt: this.boughtAt,
        version: this.version,
        updatedAt: this.updatedAt
      };
    }

    /**
     * Tạo đối tượng ShoppingItem từ JSON thô.
     * @param {Object} data
     * @returns {ShoppingItem}
     */
    static fromJSON(data) {
      return new ShoppingItem(data);
    }
  }

  global.ShoppingItem = ShoppingItem;
})(typeof window !== 'undefined' ? window : globalThis);
