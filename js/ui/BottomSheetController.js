/**
 * Bộ điều khiển ngăn kéo trượt từ dưới lên chuẩn iOS (Bottom Sheet).
 * Hỗ trợ:
 * 1. Sheet 2 tab: "Giá & SL" (sửa nhanh tại quầy) và "Sửa chi tiết" (đầy đủ CRUD tên, nhóm, nơi mua, kênh, đợt, ưu tiên).
 * 2. Sheet Đồng bộ Google Sheets (/edit?gid=... hoặc CSV), Sao chép TSV dán ngược & Reset dữ liệu gốc.
 * Có cử chỉ vuốt xuống để đóng (touch swipe down) và phím Escape.
 */
(function (global) {
  'use strict';

  const Formatters = global.Formatters;

  class BottomSheetController {
    /**
     * @param {Object} handlers
     * @param {(id: string, payload: Object) => void} handlers.onSaveItem
     * @param {(id: string) => void} handlers.onDeleteItem
     * @param {(url: string, options: { keepBoughtProgress: boolean, keepLocalAdded: boolean }) => Promise<void>} handlers.onSyncSheet
     * @param {() => Promise<void>} handlers.onCopyToSheets
     * @param {() => void} handlers.onResetDefaults
     */
    constructor(handlers = {}) {
      this.handlers = handlers;
      this.activeItem = null;
      this.activeSheetEl = null;
      this.activeItemTab = 'quick';
      this.availableStores = [];
      this.confirmingDelete = false;
      this.confirmingReset = false;

      // Tham chiếu DOM — Item Sheet
      this.itemBackdrop = document.getElementById('item-sheet');
      this.itemPanel = document.getElementById('item-sheet-panel');
      this.itemTitle = document.getElementById('sheet-item-title');
      this.itemMeta = document.getElementById('sheet-item-meta');
      this.itemCloseBtn = document.getElementById('sheet-close-btn');
      this.itemTabButtons = document.querySelectorAll('[data-sheet-tab-btn]');
      this.itemTabQuick = document.getElementById('sheet-tab-quick');
      this.itemTabDetails = document.getElementById('sheet-tab-details');

      // Tab 1: Giá & SL
      this.itemQtyInput = document.getElementById('sheet-qty');
      this.itemQtyMinus = document.getElementById('sheet-qty-minus');
      this.itemQtyPlus = document.getElementById('sheet-qty-plus');
      this.itemEstPriceInput = document.getElementById('sheet-est-price');
      this.itemEstTotalPreview = document.getElementById('sheet-est-total-preview');
      this.itemActualInput = document.getElementById('sheet-actual-spent');
      this.itemFillEstBtn = document.getElementById('sheet-fill-est-btn');
      this.itemStoreSelect = document.getElementById('sheet-store');
      this.itemBoughtToggle = document.getElementById('sheet-bought-toggle');

      // Tab 2: Sửa chi tiết (CRUD đầy đủ)
      this.itemNameInput = document.getElementById('sheet-name');
      this.itemCategorySelect = document.getElementById('sheet-category');
      this.itemStoreChips = document.getElementById('sheet-store-chips');
      this.itemStoreInput = document.getElementById('sheet-store-input');
      this.itemChannelSelect = document.getElementById('sheet-channel');
      this.itemPhaseSelect = document.getElementById('sheet-phase');
      this.itemPrioritySelect = document.getElementById('sheet-priority');

      // Actions
      this.itemSaveBtn = document.getElementById('sheet-save-btn');
      this.itemDeleteBtn = document.getElementById('sheet-delete-btn');

      // Tham chiếu DOM — Sync/Reset/Excel/Plan Sheet
      this.syncBackdrop = document.getElementById('sync-sheet');
      this.syncPanel = document.getElementById('sync-sheet-panel');
      this.syncCloseBtn = document.getElementById('sync-close-btn');
      this.excelFileInput = document.getElementById('excel-file-input');
      this.excelStatusText = document.getElementById('excel-status-text');
      this.exportExcelBtn = document.getElementById('export-excel-btn');
      this.toggleNewPlanBtn = document.getElementById('toggle-new-plan-btn');
      this.newPlanFormWrap = document.getElementById('new-plan-form-wrap');
      this.newPlanTitleInput = document.getElementById('new-plan-title');
      this.newPlanBudgetInput = document.getElementById('new-plan-budget');
      this.createNewPlanBtn = document.getElementById('create-new-plan-btn');
      this.planTitleInput = document.getElementById('plan-title-input');
      this.planBudgetInput = document.getElementById('plan-budget-input');
      this.planMetaSaveBtn = document.getElementById('plan-meta-save-btn');
      this.syncUrlInput = document.getElementById('sync-csv-url');
      this.syncMergeCheckbox = document.getElementById('sync-merge-mode');
      this.syncKeepLocalCheckbox = document.getElementById('sync-keep-local');
      this.syncSubmitBtn = document.getElementById('sync-submit-btn');
      this.syncCopyTsvBtn = document.getElementById('sync-copy-tsv-btn');
      this.syncStatusText = document.getElementById('sync-status-text');
      this.syncLastTime = document.getElementById('sync-last-time');
      this.resetBtn = document.getElementById('sync-reset-btn');

      this._bindEvents();
    }

    /**
     * Gắn toàn bộ sự kiện cho cả 2 Bottom Sheet.
     */
    _bindEvents() {
      if (this.itemBackdrop) {
        this.itemBackdrop.addEventListener('click', (e) => {
          if (e.target === this.itemBackdrop) this.closeAll();
        });
      }
      if (this.syncBackdrop) {
        this.syncBackdrop.addEventListener('click', (e) => {
          if (e.target === this.syncBackdrop) this.closeAll();
        });
      }

      this.itemCloseBtn?.addEventListener('click', () => this.closeAll());
      this.syncCloseBtn?.addEventListener('click', () => this.closeAll());

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.activeSheetEl) {
          this.closeAll();
        }
      });

      // Chuyển tab trong Item Sheet ("Giá & SL" <-> "Sửa chi tiết")
      this.itemTabButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
          this._switchItemTab(btn.getAttribute('data-sheet-tab-btn'));
        });
      });

      // Đồng bộ 2 chiều nơi mua giữa select (tab 1) và input/chips (tab 2)
      this.itemStoreSelect?.addEventListener('change', () => {
        const val = this.itemStoreSelect.value;
        if (this.itemStoreInput) this.itemStoreInput.value = val;
        this._renderStoreQuickChips(val);
      });

      this.itemStoreInput?.addEventListener('input', () => {
        const val = this.itemStoreInput.value.trim().toLowerCase();
        this._renderStoreQuickChips(val);
        this._syncStoreSelectValue(val);
      });

      this.itemStoreChips?.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-sheet-store-pick]');
        if (!chip) return;
        const picked = chip.getAttribute('data-sheet-store-pick');
        if (this.itemStoreInput) this.itemStoreInput.value = picked;
        this._renderStoreQuickChips(picked);
        this._syncStoreSelectValue(picked);
      });

      // Cập nhật tiêu đề preview khi sửa tên món
      this.itemNameInput?.addEventListener('input', () => {
        const v = this.itemNameInput.value.trim();
        if (this.itemTitle && v) this.itemTitle.textContent = v;
      });

      // Stepper tăng giảm số lượng
      this.itemQtyMinus?.addEventListener('click', () => {
        const current = Formatters.parseQuantity(this.itemQtyInput.value, 1);
        const next = Math.max(0.5, Math.round((current > 1 ? current - 1 : current - 0.5) * 10) / 10);
        this.itemQtyInput.value = String(next);
        this._updateEstPreview();
      });

      this.itemQtyPlus?.addEventListener('click', () => {
        const current = Formatters.parseQuantity(this.itemQtyInput.value, 1);
        const next = Math.round((current + 1) * 10) / 10;
        this.itemQtyInput.value = String(next);
        this._updateEstPreview();
      });

      this.itemQtyInput?.addEventListener('input', () => this._updateEstPreview());
      this.itemEstPriceInput?.addEventListener('input', () => this._updateEstPreview());

      // Nút điền nhanh giá thực tế = dự kiến
      this.itemFillEstBtn?.addEventListener('click', () => {
        const estTotal = this._computeDraftEstTotal();
        this.itemActualInput.value = String(estTotal);
        this.itemBoughtToggle.checked = true;
      });

      this.itemSaveBtn?.addEventListener('click', () => this._handleSaveItem());
      this.itemDeleteBtn?.addEventListener('click', () => this._handleDeleteItem());
      this.excelFileInput?.addEventListener('change', (e) => this._handleExcelImport(e));
      this.exportExcelBtn?.addEventListener('click', () => {
        if (typeof this.handlers.onExportExcel === 'function') {
          this.handlers.onExportExcel();
        }
      });
      this.toggleNewPlanBtn?.addEventListener('click', () => {
        this.newPlanFormWrap?.classList.toggle('is-hidden');
        if (!this.newPlanFormWrap?.classList.contains('is-hidden')) {
          this.newPlanTitleInput?.focus();
        }
      });
      this.createNewPlanBtn?.addEventListener('click', () => this._handleCreateNewPlan());
      this.planMetaSaveBtn?.addEventListener('click', () => this._handleSavePlanMeta());
      this.syncSubmitBtn?.addEventListener('click', () => this._handleSyncSubmit());
      this.syncCopyTsvBtn?.addEventListener('click', () => {
        if (typeof this.handlers.onCopyToSheets === 'function') {
          this.handlers.onCopyToSheets();
        }
      });
      this.resetBtn?.addEventListener('click', () => this._handleResetClick());

      this._attachSwipeToClose(this.itemBackdrop, this.itemPanel);
      this._attachSwipeToClose(this.syncBackdrop, this.syncPanel);
    }

    /**
     * Chuyển đổi giữa tab "Giá & SL" và "Sửa chi tiết".
     * @param {'quick'|'details'} tab
     */
    _switchItemTab(tab) {
      this.activeItemTab = tab === 'details' ? 'details' : 'quick';
      this.itemTabQuick?.classList.toggle('is-hidden', this.activeItemTab !== 'quick');
      this.itemTabDetails?.classList.toggle('is-hidden', this.activeItemTab !== 'details');

      this.itemTabButtons.forEach((btn) => {
        const isCurrent = btn.getAttribute('data-sheet-tab-btn') === this.activeItemTab;
        btn.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
        btn.className = isCurrent
          ? 'flex-1 py-1.5 rounded-lg text-[13px] font-semibold bg-white text-slate-900 shadow-sm'
          : 'flex-1 py-1.5 rounded-lg text-[13px] font-medium text-slate-600';
      });
    }

    _attachSwipeToClose(backdrop, panel) {
      if (!backdrop || !panel) return;
      const handle = panel.querySelector('.sheet-handle-zone');
      if (!handle) return;

      let startY = 0;
      let deltaY = 0;
      let dragging = false;

      handle.addEventListener('touchstart', (e) => {
        if (!e.touches.length) return;
        dragging = true;
        startY = e.touches[0].clientY;
        deltaY = 0;
        panel.style.transition = 'none';
      }, { passive: true });

      handle.addEventListener('touchmove', (e) => {
        if (!dragging || !e.touches.length) return;
        deltaY = Math.max(0, e.touches[0].clientY - startY);
        panel.style.transform = `translateY(${deltaY}px)`;
      }, { passive: true });

      const finishDrag = () => {
        if (!dragging) return;
        dragging = false;
        panel.style.transition = '';
        panel.style.transform = '';
        if (deltaY > 85) {
          this.closeAll();
        }
      };

      handle.addEventListener('touchend', finishDrag);
      handle.addEventListener('touchcancel', finishDrag);
    }

    _computeDraftEstTotal() {
      const qty = Formatters.parseQuantity(this.itemQtyInput?.value, 1);
      const price = Formatters.parseNumberInput(this.itemEstPriceInput?.value) ?? 0;
      return Math.round(qty * price);
    }

    _updateEstPreview() {
      if (!this.itemEstTotalPreview) return;
      this.itemEstTotalPreview.textContent = Formatters.formatVND(this._computeDraftEstTotal());
    }

    _populateStoreOptions(stores, currentStore) {
      this.availableStores = Array.from(new Set([...stores, currentStore].filter(Boolean)));
      if (this.itemStoreSelect) {
        this.itemStoreSelect.innerHTML = this.availableStores
          .map((st) => `<option value="${Formatters.escapeHtml(st)}">${Formatters.escapeHtml(st)}</option>`)
          .join('');
        this.itemStoreSelect.value = currentStore;
      }
      this._renderStoreQuickChips(currentStore);
    }

    _syncStoreSelectValue(storeName) {
      if (!this.itemStoreSelect || !storeName) return;
      const exists = Array.from(this.itemStoreSelect.options).some((opt) => opt.value === storeName);
      if (!exists) {
        const opt = document.createElement('option');
        opt.value = storeName;
        opt.textContent = storeName;
        this.itemStoreSelect.appendChild(opt);
      }
      this.itemStoreSelect.value = storeName;
    }

    _renderStoreQuickChips(activeStore) {
      if (!this.itemStoreChips) return;
      this.itemStoreChips.innerHTML = this.availableStores
        .map((st) => {
          const isSelected = activeStore === st;
          return `
            <button
              type="button"
              data-sheet-store-pick="${Formatters.escapeHtml(st)}"
              class="px-2.5 py-1 rounded-full border text-xs font-semibold transition-colors ${isSelected ? 'bg-red-600 text-white border-red-600' : 'bg-white text-slate-700 border-slate-200'}"
            >
              ${Formatters.escapeHtml(st)}
            </button>
          `;
        })
        .join('');
    }

    _ensureSelectOption(selectEl, value) {
      if (!selectEl || !value) return;
      const exists = Array.from(selectEl.options).some((opt) => opt.value === value);
      if (!exists) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = value;
        selectEl.appendChild(opt);
      }
      selectEl.value = value;
    }

    _populateCategoryOptions(categories, currentCategory) {
      if (!this.itemCategorySelect) return;
      const list = Array.from(new Set([...categories, currentCategory].filter(Boolean)));
      this.itemCategorySelect.innerHTML = list
        .map((cat) => `<option value="${Formatters.escapeHtml(cat)}">${Formatters.escapeHtml(cat)}</option>`)
        .join('');
      this.itemCategorySelect.value = currentCategory;
    }

    /**
     * Mở Bottom Sheet chỉnh sửa món hàng (tab 'quick' hoặc 'details').
     * @param {ShoppingItem} item
     * @param {string[]} availableStores
     * @param {string[]} availableCategories
     * @param {'quick'|'details'} initialTab
     */
    openItemSheet(item, availableStores = [], availableCategories = [], initialTab = 'quick') {
      if (!item || !this.itemBackdrop) return;
      this.activeItem = item;
      this.confirmingDelete = false;
      this._resetDeleteButtonUI();

      this.itemTitle.textContent = item.name;
      this.itemMeta.textContent = `${item.category} · ${item.channel} · ${item.phase}`;

      // Nạp tab 1: Giá & SL
      this.itemQtyInput.value = String(item.qty);
      this.itemEstPriceInput.value = String(item.estPrice);
      this.itemActualInput.value = item.actualSpent !== null ? String(item.actualSpent) : '';
      this.itemActualInput.placeholder = `Mặc định: ${Formatters.formatVND(item.estTotal)}`;
      this.itemBoughtToggle.checked = item.isBought();
      this._populateStoreOptions(availableStores, item.store);
      this._updateEstPreview();

      // Nạp tab 2: Sửa chi tiết
      if (this.itemNameInput) this.itemNameInput.value = item.name;
      if (this.itemStoreInput) this.itemStoreInput.value = item.store;
      this._populateCategoryOptions(availableCategories, item.category);
      this._ensureSelectOption(this.itemChannelSelect, item.channel);
      this._ensureSelectOption(this.itemPhaseSelect, item.phase);
      this._ensureSelectOption(this.itemPrioritySelect, item.priority);

      this._switchItemTab(initialTab);
      this._openBackdrop(this.itemBackdrop);
    }

    /**
     * Mở Bottom Sheet Kế hoạch / Excel / Đồng bộ Google Sheets / Reset dữ liệu mặc định.
     * @param {string} savedUrl
     * @param {string|null} lastSyncIso
     * @param {{ title: string, totalBudget: number }} planMeta
     */
    openSyncSheet(savedUrl = '', lastSyncIso = null, planMeta = {}) {
      if (!this.syncBackdrop) return;
      this.confirmingReset = false;
      this._resetResetButtonUI();

      if (this.planTitleInput) {
        this.planTitleInput.value = planMeta.title || 'Chợ Tết 2027';
      }
      if (this.planBudgetInput) {
        this.planBudgetInput.value = String(planMeta.totalBudget ?? 5000000);
      }
      if (this.newPlanFormWrap) {
        this.newPlanFormWrap.classList.add('is-hidden');
      }
      if (this.excelStatusText) {
        this.excelStatusText.textContent = '';
        this.excelStatusText.className = 'text-sm is-hidden';
      }
      if (this.excelFileInput) {
        this.excelFileInput.value = '';
      }
      if (this.syncUrlInput) {
        this.syncUrlInput.value = savedUrl;
      }
      if (this.syncLastTime) {
        this.syncLastTime.textContent = Formatters.formatSyncTime(lastSyncIso);
      }
      if (this.syncStatusText) {
        this.syncStatusText.textContent = '';
        this.syncStatusText.className = 'text-sm mt-2 is-hidden';
      }

      this._openBackdrop(this.syncBackdrop);
    }

    _openBackdrop(backdrop) {
      if (this.activeSheetEl && this.activeSheetEl !== backdrop) {
        this.activeSheetEl.classList.remove('is-open');
        this.activeSheetEl.setAttribute('aria-hidden', 'true');
      }
      backdrop.classList.add('is-open');
      backdrop.setAttribute('aria-hidden', 'false');
      this.activeSheetEl = backdrop;
      document.body.style.overflow = 'hidden';
    }

    closeAll() {
      if (this.itemBackdrop) {
        this.itemBackdrop.classList.remove('is-open');
        this.itemBackdrop.setAttribute('aria-hidden', 'true');
      }
      if (this.syncBackdrop) {
        this.syncBackdrop.classList.remove('is-open');
        this.syncBackdrop.setAttribute('aria-hidden', 'true');
      }
      this.activeSheetEl = null;
      this.activeItem = null;
      this.confirmingDelete = false;
      this.confirmingReset = false;
      document.body.style.overflow = '';
    }

    /**
     * Xử lý bấm nút Lưu trong Item Sheet (lưu cả Giá/SL lẫn chi tiết món).
     */
    _handleSaveItem() {
      if (!this.activeItem) return;

      const name = this.itemNameInput?.value.trim() || '';
      if (!name) {
        this._switchItemTab('details');
        this.itemNameInput?.focus();
        return;
      }

      const qty = Formatters.parseQuantity(this.itemQtyInput.value, this.activeItem.qty);
      const estPrice = Formatters.parseNumberInput(this.itemEstPriceInput.value) ?? this.activeItem.estPrice;
      const rawActual = this.itemActualInput.value.trim();
      const actualSpent = rawActual === '' ? null : Formatters.parseNumberInput(rawActual);
      const status = this.itemBoughtToggle.checked ? 'bought' : 'pending';
      const storeFromInput = this.itemStoreInput?.value.trim().toLowerCase();
      const store = storeFromInput || this.itemStoreSelect.value || this.activeItem.store;

      if (typeof this.handlers.onSaveItem === 'function') {
        this.handlers.onSaveItem(this.activeItem.id, {
          name,
          category: this.itemCategorySelect?.value || this.activeItem.category,
          channel: this.itemChannelSelect?.value || this.activeItem.channel,
          phase: this.itemPhaseSelect?.value || this.activeItem.phase,
          priority: this.itemPrioritySelect?.value || this.activeItem.priority,
          qty,
          estPrice,
          actualSpent,
          status,
          store
        });
      }
      this.closeAll();
    }

    _handleDeleteItem() {
      if (!this.activeItem) return;
      if (!this.confirmingDelete) {
        this.confirmingDelete = true;
        this.itemDeleteBtn.textContent = 'Chạm lần nữa để xóa';
        this.itemDeleteBtn.classList.add('bg-red-600', 'text-white', 'border-red-600');
        this.itemDeleteBtn.classList.remove('text-red-700', 'bg-red-50', 'border-red-200');
        return;
      }

      const idToDelete = this.activeItem.id;
      this.closeAll();
      if (typeof this.handlers.onDeleteItem === 'function') {
        this.handlers.onDeleteItem(idToDelete);
      }
    }

    _resetDeleteButtonUI() {
      if (!this.itemDeleteBtn) return;
      this.itemDeleteBtn.textContent = 'Xóa món';
      this.itemDeleteBtn.classList.remove('bg-red-600', 'text-white', 'border-red-600');
      this.itemDeleteBtn.classList.add('text-red-700', 'bg-red-50', 'border-red-200');
    }

    async _handleSyncSubmit() {
      if (typeof this.handlers.onSyncSheet !== 'function') return;
      const url = this.syncUrlInput?.value.trim() || '';
      const keepBoughtProgress = Boolean(this.syncMergeCheckbox?.checked);
      const keepLocalAdded = Boolean(this.syncKeepLocalCheckbox?.checked);

      if (this.syncSubmitBtn) {
        this.syncSubmitBtn.disabled = true;
        this.syncSubmitBtn.textContent = 'Đang tải từ Google Sheets...';
      }
      this._setSyncMessage('Đang kết nối Google Sheets...', 'info');

      try {
        await this.handlers.onSyncSheet(url, { keepBoughtProgress, keepLocalAdded });
        this._setSyncMessage('Đồng bộ thành công! Đã lưu offline trên máy.', 'success');
        if (this.syncLastTime) {
          this.syncLastTime.textContent = Formatters.formatSyncTime(new Date().toISOString());
        }
      } catch (err) {
        this._setSyncMessage(err.message || 'Đồng bộ thất bại.', 'error');
      } finally {
        if (this.syncSubmitBtn) {
          this.syncSubmitBtn.disabled = false;
          this.syncSubmitBtn.textContent = 'Đồng bộ từ Google Sheets';
        }
      }
    }

    _handleResetClick() {
      if (!this.confirmingReset) {
        this.confirmingReset = true;
        this.resetBtn.textContent = 'Xác nhận Reset toàn bộ về dữ liệu gốc?';
        this.resetBtn.classList.add('bg-red-600', 'text-white', 'border-red-600');
        this.resetBtn.classList.remove('bg-white', 'text-red-700', 'border-red-300');
        return;
      }

      if (typeof this.handlers.onResetDefaults === 'function') {
        this.handlers.onResetDefaults();
      }
      this.closeAll();
    }

    async _handleExcelImport(event) {
      const file = event.target?.files?.[0];
      if (!file || typeof this.handlers.onImportExcel !== 'function') return;

      this._setExcelMessage(`Đang đọc file "${file.name}"...`, 'info');
      try {
        await this.handlers.onImportExcel(file);
        this._setExcelMessage(`Đã nhập thành công "${file.name}"!`, 'success');
        setTimeout(() => this.closeAll(), 450);
      } catch (err) {
        this._setExcelMessage(err.message || 'Không đọc được file Excel/CSV này.', 'error');
      } finally {
        if (this.excelFileInput) this.excelFileInput.value = '';
      }
    }

    _handleCreateNewPlan() {
      if (typeof this.handlers.onCreateNewPlan !== 'function') return;
      const title = this.newPlanTitleInput?.value.trim() || '';
      if (!title) {
        this._setExcelMessage('Vui lòng nhập tên kế hoạch mới (VD: Tiệc sinh nhật).', 'error');
        this.newPlanTitleInput?.focus();
        return;
      }
      const totalBudget = Formatters.parseNumberInput(this.newPlanBudgetInput?.value) ?? 0;
      this.handlers.onCreateNewPlan({ title, totalBudget });
      if (this.newPlanTitleInput) this.newPlanTitleInput.value = '';
      if (this.newPlanBudgetInput) this.newPlanBudgetInput.value = '';
      this.closeAll();
    }

    _handleSavePlanMeta() {
      if (typeof this.handlers.onUpdatePlanMeta !== 'function') return;
      const title = this.planTitleInput?.value.trim() || '';
      if (!title) {
        this.planTitleInput?.focus();
        return;
      }
      const totalBudget = Formatters.parseNumberInput(this.planBudgetInput?.value) ?? 0;
      this.handlers.onUpdatePlanMeta({ title, totalBudget });
      this._setExcelMessage('Đã cập nhật tên & ngân sách kế hoạch.', 'success');
    }

    _setExcelMessage(msg, type) {
      if (!this.excelStatusText) return;
      this.excelStatusText.textContent = msg;
      this.excelStatusText.classList.remove('is-hidden', 'text-slate-600', 'text-emerald-700', 'text-red-700');
      if (type === 'success') {
        this.excelStatusText.classList.add('text-emerald-700', 'font-medium');
      } else if (type === 'error') {
        this.excelStatusText.classList.add('text-red-700', 'font-medium');
      } else {
        this.excelStatusText.classList.add('text-slate-600');
      }
    }

    _resetResetButtonUI() {
      if (!this.resetBtn) return;
      this.resetBtn.textContent = 'Khôi phục file mặc định (Chợ Tết 2027)';
      this.resetBtn.classList.remove('bg-red-600', 'text-white', 'border-red-600');
      this.resetBtn.classList.add('bg-white', 'text-red-700', 'border-red-300');
    }

    _setSyncMessage(msg, type) {
      if (!this.syncStatusText) return;
      this.syncStatusText.textContent = msg;
      this.syncStatusText.classList.remove('is-hidden', 'text-slate-600', 'text-emerald-700', 'text-red-700');
      if (type === 'success') {
        this.syncStatusText.classList.add('text-emerald-700', 'font-medium');
      } else if (type === 'error') {
        this.syncStatusText.classList.add('text-red-700', 'font-medium');
      } else {
        this.syncStatusText.classList.add('text-slate-600');
      }
    }
  }

  global.BottomSheetController = BottomSheetController;
})(typeof window !== 'undefined' ? window : globalThis);
