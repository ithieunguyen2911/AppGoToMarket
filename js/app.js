/**
 * Lớp điều phối chính (Application Controller) cho PWA Đi Chợ Tết 2027.
 * Kết nối các tầng: Dữ liệu (TetData), Mô hình (ShoppingItem),
 * Dịch vụ (StorageService, BudgetCalculator, GoogleSheetsSyncService)
 * và Giao diện (UIRenderer, BottomSheetController).
 */
(function (global) {
  'use strict';

  const {
    TetData,
    Formatters,
    ShoppingItem,
    StorageService,
    BudgetCalculator,
    GoogleSheetsSyncService,
    ExcelImportExportService,
    UIRenderer,
    BottomSheetController
  } = global;

  class TetShoppingApp {
    constructor() {
      this.storage = new StorageService();
      this.planMeta = this.storage.loadPlanMeta();
      this.calculator = new BudgetCalculator(
        this.planMeta.totalBudget,
        this.planMeta.categoryLimits,
        this.planMeta.defaultStores
      );
      this.syncService = new GoogleSheetsSyncService();
      this.excelService = new ExcelImportExportService(this.syncService);
      this.ui = new UIRenderer();

      this.sheet = new BottomSheetController({
        onSaveItem: (id, payload) => this.handleSaveItemFromSheet(id, payload),
        onDeleteItem: (id) => this.handleDeleteItem(id),
        onImportExcel: (file) => this.handleImportExcelFile(file),
        onExportExcel: () => this.handleExportExcel(),
        onCreateNewPlan: (payload) => this.handleCreateNewPlan(payload),
        onUpdatePlanMeta: (payload) => this.handleUpdatePlanMeta(payload),
        onSyncSheet: (url, options) => this.handleSyncFromGoogleSheets(url, options),
        onCopyToSheets: () => this.handleCopyToSheets(),
        onResetDefaults: () => this.handleResetDefaults()
      });

      // Trạng thái ứng dụng
      this.items = [];
      this.activeTab = 'shopping';
      this.selectedStore = 'all';
      this.selectedStatus = 'pending'; // Mặc định hiện món chưa mua cho gọn khi đi chợ
      this.searchQuery = '';

      // Tham chiếu form Thêm món & tìm kiếm
      this.searchInput = document.getElementById('search-input');
      this.searchClearBtn = document.getElementById('search-clear-btn');
      this.openSyncBtn = document.getElementById('open-sync-btn');
      this.addForm = document.getElementById('add-item-form');
      this.addNameInput = document.getElementById('add-name');
      this.addCategorySelect = document.getElementById('add-category');
      this.addStoreInput = document.getElementById('add-store');
      this.addChannelSelect = document.getElementById('add-channel');
      this.addPhaseSelect = document.getElementById('add-phase');
      this.addPrioritySelect = document.getElementById('add-priority');
      this.addQtyInput = document.getElementById('add-qty');
      this.addEstPriceInput = document.getElementById('add-est-price');
      this.addEstTotalPreview = document.getElementById('add-est-total-preview');
      this.addBoughtNowCheckbox = document.getElementById('add-bought-now');
      this.addActualWrap = document.getElementById('add-actual-wrap');
      this.addActualInput = document.getElementById('add-actual-spent');
    }

    /**
     * Khởi chạy ứng dụng sau khi DOM sẵn sàng.
     */
    init() {
      this.planMeta = this.storage.loadPlanMeta();
      this.calculator.updateConfig(
        this.planMeta.totalBudget,
        this.planMeta.categoryLimits,
        this.planMeta.defaultStores
      );
      this.items = this.storage.loadItems();
      this._syncAddCategoryOptions();
      this._bindGlobalEvents();
      this._bindAddFormEvents();
      this.ui.renderNetworkStatus(navigator.onLine);
      this.renderAll();
      this._registerServiceWorker();
    }

    /**
     * Đăng ký Service Worker hỗ trợ hoạt động offline & cài đặt PWA trên iOS.
     */
    _registerServiceWorker() {
      if (!('serviceWorker' in navigator)) return;
      const isSupportedProtocol = location.protocol === 'https:' || location.protocol === 'http:';
      if (!isSupportedProtocol) return;

      window.addEventListener('load', () => {
        navigator.serviceWorker
          .register('./sw.js')
          .catch((err) => console.warn('Không thể đăng ký Service Worker:', err));
      });
    }

    /**
     * Gắn toàn bộ sự kiện tương tác bằng event delegation để tối ưu hiệu năng.
     */
    _bindGlobalEvents() {
      // Theo dõi mạng
      window.addEventListener('online', () => {
        this.ui.renderNetworkStatus(true);
        this.ui.showToast('Đã có mạng trở lại', 'success');
      });
      window.addEventListener('offline', () => {
        this.ui.renderNetworkStatus(false);
        this.ui.showToast('Đang ngoại tuyến — Dữ liệu vẫn lưu trên máy');
      });

      // Nút mở Sheet Kế hoạch / Excel / Đồng bộ / Reset trên Sticky Header
      this.openSyncBtn?.addEventListener('click', () => {
        this.sheet.openSyncSheet(
          this.storage.getSheetUrl(),
          this.storage.getLastSync(),
          this.planMeta
        );
      });

      // Ô tìm kiếm nhanh
      this.searchInput?.addEventListener('input', (e) => {
        this.searchQuery = e.target.value;
        this.searchClearBtn?.classList.toggle('is-hidden', !this.searchQuery);
        this.renderShoppingSection();
      });

      this.searchClearBtn?.addEventListener('click', () => {
        this.searchQuery = '';
        if (this.searchInput) this.searchInput.value = '';
        this.searchClearBtn.classList.add('is-hidden');
        this.searchInput?.focus();
        this.renderShoppingSection();
      });

      // Horizontal store filter chips
      this.ui.storeChipsContainer?.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-store-chip]');
        if (!chip) return;
        this.selectedStore = chip.getAttribute('data-store-chip');
        this.renderShoppingSection();
      });

      // Segmented control lọc trạng thái
      this.ui.statusTabsContainer?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-status-filter]');
        if (!btn) return;
        this.selectedStatus = btn.getAttribute('data-status-filter');
        this.renderShoppingSection();
      });

      // Event delegation trên danh sách món hàng (tick checkbox hoặc mở Bottom Sheet)
      this.ui.itemListContainer?.addEventListener('click', (e) => {
        const toggleBtn = e.target.closest('[data-toggle-id]');
        if (toggleBtn) {
          e.stopPropagation();
          this.handleToggleBought(toggleBtn.getAttribute('data-toggle-id'));
          return;
        }

        const sheetTrigger = e.target.closest('[data-open-sheet]');
        if (sheetTrigger) {
          const item = this.findItemById(sheetTrigger.getAttribute('data-open-sheet'));
          const initialTab = sheetTrigger.getAttribute('data-sheet-tab') || 'quick';
          if (item) {
            this.sheet.openItemSheet(item, this.getAllStoreNames(), this.getAllCategoryNames(), initialTab);
          }
        }
      });

      // Hỗ trợ bấm Enter/Space bằng bàn phím khi focus vào thẻ món
      this.ui.itemListContainer?.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const trigger = e.target.closest('[data-open-sheet]');
        if (!trigger) return;
        e.preventDefault();
        const item = this.findItemById(trigger.getAttribute('data-open-sheet'));
        const initialTab = trigger.getAttribute('data-sheet-tab') || 'quick';
        if (item) {
          this.sheet.openItemSheet(item, this.getAllStoreNames(), this.getAllCategoryNames(), initialTab);
        }
      });

      // Bottom Navigation Tabs
      this.ui.navTabs.forEach((btn) => {
        btn.addEventListener('click', () => {
          const tab = btn.getAttribute('data-nav-tab');
          this.switchTab(tab);
        });
      });
    }

    /**
     * Gắn sự kiện cho form thêm món phát sinh.
     */
    _bindAddFormEvents() {
      const updatePreview = () => {
        if (!this.addEstTotalPreview) return;
        const qty = Formatters.parseQuantity(this.addQtyInput?.value, 1);
        const price = Formatters.parseNumberInput(this.addEstPriceInput?.value) ?? 0;
        this.addEstTotalPreview.textContent = Formatters.formatVND(Math.round(qty * price));
      };

      this.addQtyInput?.addEventListener('input', updatePreview);
      this.addEstPriceInput?.addEventListener('input', updatePreview);

      this.addBoughtNowCheckbox?.addEventListener('change', (e) => {
        this.addActualWrap?.classList.toggle('is-hidden', !e.target.checked);
      });

      this.addStoreInput?.addEventListener('input', () => {
        this.ui.renderAddStoreChips(this.getAllStoreNames(), this.addStoreInput.value.trim().toLowerCase());
      });

      this.ui.addStoreChipsContainer?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-add-store-pick]');
        if (!btn) return;
        const picked = btn.getAttribute('data-add-store-pick');
        if (this.addStoreInput) {
          this.addStoreInput.value = picked;
        }
        this.ui.renderAddStoreChips(this.getAllStoreNames(), picked);
      });

      this.addCategorySelect?.addEventListener('input', () => {
        this.ui.renderAddCategoryChips(this.getAllCategoryNames(), this.addCategorySelect.value.trim());
      });

      this.ui.addCategoryChipsContainer?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-add-category-pick]');
        if (!btn) return;
        const picked = btn.getAttribute('data-add-category-pick');
        if (this.addCategorySelect) {
          this.addCategorySelect.value = picked;
        }
        this.ui.renderAddCategoryChips(this.getAllCategoryNames(), picked);
      });

      this.addForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleAddNewItem();
      });

      updatePreview();
    }

    /**
     * Chuyển giữa 3 tab: Mua sắm / Ngân sách / Thêm món.
     * @param {'shopping'|'budget'|'add'} tab
     */
    switchTab(tab) {
      if (!['shopping', 'budget', 'add'].includes(tab)) return;
      this.activeTab = tab;
      const overCount = this.calculator.countOverLimitCategories(this.items);
      this.ui.renderActiveTab(tab, overCount);

      if (tab === 'budget') {
        this.renderBudgetSection();
      } else if (tab === 'add') {
        this.ui.renderAddStoreChips(this.getAllStoreNames(), this.addStoreInput?.value.trim().toLowerCase() || '');
        this.ui.renderAddCategoryChips(this.getAllCategoryNames(), this.addCategorySelect?.value.trim() || '');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    /**
     * Tìm món hàng theo id.
     * @param {string} id
     * @returns {ShoppingItem|undefined}
     */
    findItemById(id) {
      return this.items.find((item) => item.id === id);
    }

    /**
     * Lấy danh sách nơi mua duy nhất (giữ thứ tự chuẩn).
     * @returns {string[]}
     */
    getAllStoreNames() {
      return this.calculator.calculateStoreStats(this.items).map((st) => st.store);
    }

    /**
     * Lấy danh sách nhóm hàng duy nhất (từ cấu hình hạn mức kế hoạch hiện tại + các món hiện có).
     * Chỉ thêm nhóm mặc định Tết nếu đang ở kế hoạch mặc định.
     * @returns {string[]}
     */
    getAllCategoryNames() {
      const baseDefaults = this.planMeta.sourceType === 'default' ? TetData.DEFAULT_CATEGORIES : [];
      const fromConfig = Object.keys(this.calculator.categoryLimits || {});
      const fromItems = this.items.map((it) => it.category).filter(Boolean);
      return Array.from(new Set([...baseDefaults, ...fromConfig, ...fromItems]));
    }

    /**
     * Đồng bộ chip chọn nhanh & datalist phân loại trong form Thêm món.
     */
    _syncAddCategoryOptions() {
      if (!this.addCategorySelect) return;
      const categories = this.getAllCategoryNames();
      const current = this.addCategorySelect.value.trim();
      if (!current && categories.length > 0) {
        this.addCategorySelect.value = categories[0];
      }
      this.ui.renderAddCategoryChips(categories, this.addCategorySelect.value.trim());
    }

    /**
     * Lưu thay đổi vào localStorage và vẽ lại giao diện.
     */
    persistAndRender() {
      this.storage.saveItems(this.items);
      this.renderAll();
    }

    /**
     * Đánh dấu / bỏ đánh dấu đã mua cho 1 món hàng.
     * @param {string} id
     */
    handleToggleBought(id) {
      const item = this.findItemById(id);
      if (!item) return;

      const newStatus = item.toggleBought();
      this.persistAndRender();

      if (newStatus === 'bought') {
        this.ui.showToast(`Đã mua: ${Formatters.formatVND(item.getEffectiveSpent())}`, 'success');
      } else {
        this.ui.showToast('Đã chuyển về chưa mua');
      }
    }

    /**
     * Cập nhật số lượng, đơn giá, giá thực chi, trạng thái từ Bottom Sheet.
     * @param {string} id
     * @param {Object} payload
     */
    handleSaveItemFromSheet(id, payload) {
      const item = this.findItemById(id);
      if (!item) return;

      item.updateFromSheet(payload);
      this.persistAndRender();
      this.ui.showToast('Đã cập nhật món hàng', 'success');
    }

    /**
     * Xóa 1 món khỏi danh sách.
     * @param {string} id
     */
    handleDeleteItem(id) {
      const idx = this.items.findIndex((item) => item.id === id);
      if (idx === -1) return;
      const [removed] = this.items.splice(idx, 1);
      this.persistAndRender();
      this.ui.showToast(`Đã xóa "${removed.name}"`);
    }

    /**
     * Thêm món phát sinh ngay trong siêu thị.
     */
    handleAddNewItem() {
      const name = this.addNameInput?.value.trim() || '';
      if (!name) {
        this.ui.showToast('Vui lòng nhập tên món hàng', 'error');
        this.addNameInput?.focus();
        return;
      }

      const qty = Formatters.parseQuantity(this.addQtyInput?.value, 1);
      const estPrice = Formatters.parseNumberInput(this.addEstPriceInput?.value) ?? 0;
      const estTotal = Math.round(qty * estPrice);
      const boughtNow = Boolean(this.addBoughtNowCheckbox?.checked);
      const rawActual = this.addActualInput?.value.trim() || '';
      const actualSpent = boughtNow
        ? (rawActual === '' ? estTotal : Formatters.parseNumberInput(rawActual))
        : null;
      const maxStt = this.items.reduce((max, it) => Math.max(max, it.stt || 0), 0);

      const newItem = new ShoppingItem({
        id: Formatters.generateId(),
        stt: maxStt + 1,
        name,
        category: this.addCategorySelect?.value.trim() || 'Chung',
        phase: this.addPhaseSelect?.value || 'Phát sinh',
        channel: this.addChannelSelect?.value || 'Siêu thị',
        priority: this.addPrioritySelect?.value || 'Cao',
        store: (this.addStoreInput?.value.trim() || 'khác').toLowerCase(),
        qty,
        estPrice,
        estTotal,
        actualSpent,
        status: boughtNow ? 'bought' : 'pending',
        source: 'local'
      });

      this.items.unshift(newItem);
      this.persistAndRender();

      // Reset form gọn gàng
      this.addForm?.reset();
      if (this.addQtyInput) this.addQtyInput.value = '1';
      if (this.addEstTotalPreview) this.addEstTotalPreview.textContent = '0 đ';
      this.addActualWrap?.classList.add('is-hidden');

      // Điều hướng về tab mua sắm để thấy món vừa thêm
      this.selectedStore = 'all';
      this.selectedStatus = boughtNow ? 'all' : 'pending';
      this.switchTab('shopping');
      this.renderShoppingSection();
      this.ui.showToast(`Đã thêm "${newItem.name}"`, 'success');
    }

    /**
     * Nhập file Excel (.xlsx/.xls) hoặc CSV cục bộ để đổi sang kế hoạch mua sắm khác.
     * @param {File} file
     */
    async handleImportExcelFile(file) {
      const result = await this.excelService.importFile(file);
      const uniqueStores = Array.from(new Set(result.items.map((it) => it.store).filter(Boolean)));

      this.planMeta = {
        title: result.planTitle,
        subtitle: result.fileName,
        sourceType: 'excel',
        totalBudget: result.budgetConfig.totalBudget,
        categoryLimits: result.budgetConfig.categoryLimits,
        defaultStores: uniqueStores
      };
      this.items = result.items;

      this.calculator.updateConfig(
        this.planMeta.totalBudget,
        this.planMeta.categoryLimits,
        this.planMeta.defaultStores
      );
      this.storage.savePlanMeta(this.planMeta);
      this.storage.saveBudgetConfig({
        totalBudget: this.planMeta.totalBudget,
        categoryLimits: this.planMeta.categoryLimits
      });
      this.storage.saveItems(this.items);
      this.storage.setLastSync(new Date().toISOString());

      this.selectedStore = 'all';
      this.selectedStatus = 'pending';
      this.searchQuery = '';
      if (this.searchInput) this.searchInput.value = '';
      if (this.addCategorySelect) {
        this.addCategorySelect.value = this.getAllCategoryNames()[0] || '';
      }
      this.renderAll();
      this.ui.showToast(`Đã mở kế hoạch "${this.planMeta.title}" (${this.items.length} món)`, 'success');
    }

    /**
     * Xuất kế hoạch hiện tại ra file Excel (.xlsx).
     */
    handleExportExcel() {
      try {
        this.excelService.exportToExcel(this.items, this.planMeta);
        this.ui.showToast(`Đã xuất file Excel "${this.planMeta.title}.xlsx"`, 'success');
      } catch (err) {
        this.ui.showToast(err.message || 'Không thể xuất file Excel', 'error');
      }
    }

    /**
     * Tạo kế hoạch mua sắm trống mới cho dịp lễ, đám tiệc hoặc sinh nhật khác.
     * @param {{ title: string, totalBudget: number }} payload
     */
    handleCreateNewPlan({ title, totalBudget }) {
      this.planMeta = {
        title,
        subtitle: 'Kế hoạch tự tạo',
        sourceType: 'custom',
        totalBudget: totalBudget >= 0 ? totalBudget : 0,
        categoryLimits: {},
        defaultStores: []
      };
      this.items = [];

      this.calculator.updateConfig(
        this.planMeta.totalBudget,
        this.planMeta.categoryLimits,
        this.planMeta.defaultStores
      );
      this.storage.savePlanMeta(this.planMeta);
      this.storage.saveBudgetConfig({
        totalBudget: this.planMeta.totalBudget,
        categoryLimits: {}
      });
      this.storage.saveItems(this.items);
      this.storage.setLastSync(new Date().toISOString());

      this.selectedStore = 'all';
      this.selectedStatus = 'all';
      if (this.addCategorySelect) this.addCategorySelect.value = '';
      if (this.addStoreInput) this.addStoreInput.value = '';

      this.renderAll();
      this.switchTab('add');
      this.ui.showToast(`Đã tạo kế hoạch "${title}" — hãy thêm món đầu tiên!`, 'success');
    }

    /**
     * Cập nhật tên và ngân sách tổng cho kế hoạch hiện tại.
     * @param {{ title: string, totalBudget: number }} payload
     */
    handleUpdatePlanMeta({ title, totalBudget }) {
      this.planMeta = {
        ...this.planMeta,
        title,
        totalBudget: totalBudget >= 0 ? totalBudget : this.planMeta.totalBudget
      };
      this.calculator.updateConfig(this.planMeta.totalBudget, this.planMeta.categoryLimits, this.planMeta.defaultStores);
      this.storage.savePlanMeta(this.planMeta);
      this.storage.saveBudgetConfig({
        totalBudget: this.planMeta.totalBudget,
        categoryLimits: this.planMeta.categoryLimits
      });
      this.renderAll();
      this.ui.showToast(`Đã lưu kế hoạch "${title}"`, 'success');
    }

    /**
     * Đồng bộ danh sách mới & cấu hình ngân sách trực tiếp từ Google Sheets (/edit?gid=... hoặc CSV).
     * @param {string} url
     * @param {{ keepBoughtProgress?: boolean, keepLocalAdded?: boolean }} options
     */
    async handleSyncFromGoogleSheets(url, options = {}) {
      const { keepBoughtProgress = true, keepLocalAdded = true } = options;
      const result = await this.syncService.fetchAndParse(url);

      const isDefaultSheet = url.includes('1jp2uYrbfFDWydpjmSMCQ-QIUy-upTi66-1Hh7ZE82o8');
      const nextTotalBudget = result.budgetConfig?.totalBudget || this.calculator.totalBudget;
      const nextLimits = result.budgetConfig?.categoryLimits || (isDefaultSheet ? this.calculator.categoryLimits : {});
      const uniqueStores = isDefaultSheet
        ? [...TetData.DEFAULT_STORES]
        : Array.from(new Set(result.items.map((it) => it.store).filter(Boolean)));
      const nextTitle = isDefaultSheet
        ? 'Chợ Tết 2027'
        : (result.planTitle || this.planMeta.title);

      this.planMeta = {
        title: nextTitle,
        subtitle: isDefaultSheet ? TetData.SHEET_TITLE : 'Google Sheets',
        sourceType: isDefaultSheet ? 'default' : 'gsheet',
        totalBudget: nextTotalBudget,
        categoryLimits: nextLimits,
        defaultStores: uniqueStores
      };

      this.calculator.updateConfig(nextTotalBudget, nextLimits, uniqueStores);
      this.storage.savePlanMeta(this.planMeta);
      this.storage.saveBudgetConfig({
        totalBudget: nextTotalBudget,
        categoryLimits: nextLimits
      });

      this.items = (keepBoughtProgress || keepLocalAdded)
        ? this.syncService.mergeWithLocalProgress(result.items, this.items, {
            keepBoughtProgress,
            keepLocalAdded
          })
        : result.items;

      this.storage.setSheetUrl(url);
      this.storage.setLastSync(new Date().toISOString());
      this.storage.saveItems(this.items);
      this._syncAddCategoryOptions();
      this.selectedStore = 'all';
      this.renderAll();

      const localKeptCount = keepLocalAdded
        ? this.items.filter((it) => it.source === 'local').length
        : 0;
      const extraNote = localKeptCount > 0 ? ` (giữ ${localKeptCount} món tự thêm)` : '';
      this.ui.showToast(`Đã đồng bộ ${result.items.length} món từ Google Sheets${extraNote}`, 'success');
    }

    /**
     * Sao chép bảng hiện tại dạng TSV để người dùng dán ngược lại vào Google Sheets.
     */
    async handleCopyToSheets() {
      const tsv = this.syncService.exportItemsToTSV(this.items);
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(tsv);
        } else {
          throw new Error('Clipboard API unavailable');
        }
        this.ui.showToast(`Đã sao chép ${this.items.length} dòng — dán vào ô B10 trên Google Sheets`, 'success');
      } catch {
        const ta = document.createElement('textarea');
        ta.value = tsv;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        this.ui.showToast(`Đã sao chép ${this.items.length} dòng — dán vào ô B10 trên Google Sheets`, 'success');
      }
    }

    /**
     * Reset về 16 món gốc từ Google Sheets mẫu & hạn mức mặc định.
     */
    handleResetDefaults() {
      this.items = this.storage.resetToDefaults();
      this.planMeta = this.storage.loadPlanMeta();
      this.calculator.updateConfig(
        TetData.TOTAL_BUDGET,
        TetData.CATEGORY_LIMITS,
        TetData.DEFAULT_STORES
      );
      this.storage.setSheetUrl(TetData.DEFAULT_SHEET_URL);
      if (this.addCategorySelect) this.addCategorySelect.value = TetData.DEFAULT_CATEGORIES[0];
      this._syncAddCategoryOptions();
      this.selectedStore = 'all';
      this.selectedStatus = 'pending';
      this.searchQuery = '';
      if (this.searchInput) this.searchInput.value = '';
      this.searchClearBtn?.classList.add('is-hidden');
      this.renderAll();
      this.ui.showToast('Đã khôi phục dữ liệu mặc định Chợ Tết 2027 (16 món)', 'success');
    }

    /**
     * Lọc và sắp xếp danh sách món hàng (chưa mua ở trên, đã mua ở dưới).
     * @returns {{ filtered: ShoppingItem[], statusCounts: Object, storeFilteredTotal: number }}
     */
    _getFilteredItems() {
      // Lọc theo nơi mua & từ khóa tìm kiếm trước để đếm chính xác số món trên 3 tab trạng thái
      const byStoreAndSearch = this.items.filter((item) => {
        const matchStore = this.selectedStore === 'all' || item.store === this.selectedStore;
        const matchQuery = item.matchesQuery(this.searchQuery);
        return matchStore && matchQuery;
      });

      const pendingCount = byStoreAndSearch.filter((it) => !it.isBought()).length;
      const boughtCount = byStoreAndSearch.length - pendingCount;

      const byStatus = byStoreAndSearch.filter((item) => {
        if (this.selectedStatus === 'pending') return !item.isBought();
        if (this.selectedStatus === 'bought') return item.isBought();
        return true;
      });

      // Sắp xếp: món chưa mua lên trước, món đã mua xuống cuối; cùng trạng thái giữ thứ tự STT
      byStatus.sort((a, b) => {
        if (a.isBought() !== b.isBought()) {
          return a.isBought() ? 1 : -1;
        }
        return (a.stt || 9999) - (b.stt || 9999);
      });

      return {
        filtered: byStatus,
        statusCounts: {
          pending: pendingCount,
          bought: boughtCount,
          all: byStoreAndSearch.length
        }
      };
    }

    /**
     * Vẽ lại khu vực danh sách mua sắm & chip lọc.
     */
    renderShoppingSection() {
      const storeStats = this.calculator.calculateStoreStats(this.items);
      const totalUnbought = this.items.filter((it) => !it.isBought()).length;

      // Nếu nơi mua đang chọn không còn tồn tại (do xóa hoặc sync), quay về "Tất cả"
      if (
        this.selectedStore !== 'all' &&
        !storeStats.some((st) => st.store === this.selectedStore)
      ) {
        this.selectedStore = 'all';
      }

      const { filtered, statusCounts } = this._getFilteredItems();

      this.ui.renderStoreChips(storeStats, this.selectedStore, totalUnbought);
      this.ui.renderStatusTabs(this.selectedStatus, statusCounts);

      const storeLabel = this.selectedStore === 'all' ? 'Tất cả nơi mua' : `Tại ${this.selectedStore}`;
      const queryNote = this.searchQuery.trim() ? ` · Tìm "${this.searchQuery.trim()}"` : '';
      const desc = `${storeLabel}${queryNote} · ${filtered.length} món`;

      this.ui.renderItemList(filtered, desc);
    }

    /**
     * Vẽ lại tab Ngân sách.
     */
    renderBudgetSection() {
      const overview = this.calculator.calculateOverview(this.items);
      const categories = this.calculator.calculateCategorySummaries(this.items);
      const storeStats = this.calculator.calculateStoreStats(this.items);
      this.ui.renderBudgetView(overview, categories, storeStats, this.planMeta.title);
    }

    /**
     * Vẽ lại toàn bộ ứng dụng.
     */
    renderAll() {
      const overview = this.calculator.calculateOverview(this.items);
      const overLimitCount = this.calculator.countOverLimitCategories(this.items);

      this.ui.renderHeader(overview, this.planMeta.title);
      this.ui.renderActiveTab(this.activeTab, overLimitCount);
      this.renderShoppingSection();
      this.renderBudgetSection();
      this.ui.renderAddStoreChips(
        this.getAllStoreNames(),
        this.addStoreInput?.value.trim().toLowerCase() || ''
      );
      this.ui.renderAddCategoryChips(
        this.getAllCategoryNames(),
        this.addCategorySelect?.value.trim() || ''
      );
    }
  }

  // Khởi tạo ứng dụng khi DOM sẵn sàng
  document.addEventListener('DOMContentLoaded', () => {
    const app = new TetShoppingApp();
    app.init();
    global.tetApp = app;
  });
})(typeof window !== 'undefined' ? window : globalThis);
