/**
 * Lớp kết xuất giao diện (UI Renderer) chuyên biệt cho màn hình iPhone 13 (390×844px).
 * Tách bạch hoàn toàn logic hiển thị khỏi nghiệp vụ và lưu trữ.
 */
(function (global) {
  'use strict';

  const Formatters = global.Formatters;

  class UIRenderer {
    constructor() {
      // Sticky Header
      this.headerTitle = document.getElementById('hdr-plan-title');
      this.headerBudgetLabel = document.getElementById('hdr-budget-label');
      this.headerActual = document.getElementById('hdr-actual');
      this.headerEst = document.getElementById('hdr-est');
      this.headerRemaining = document.getElementById('hdr-remaining');
      this.headerProgressText = document.getElementById('hdr-progress-text');
      this.headerProgressBar = document.getElementById('hdr-progress-bar');
      this.networkDot = document.getElementById('network-dot');
      this.networkLabel = document.getElementById('network-label');
      this.authBtnLabel = document.getElementById('auth-btn-label');
      this.openAuthBtn = document.getElementById('open-auth-btn');
      this.readonlyBanner = document.getElementById('readonly-banner');
      this.addReadonlyGuard = document.getElementById('add-readonly-guard');
      this.addFormEl = document.getElementById('add-item-form');

      // Views
      this.views = {
        shopping: document.getElementById('view-shopping'),
        budget: document.getElementById('view-budget'),
        add: document.getElementById('view-add')
      };

      // Shopping controls & list
      this.storeChipsContainer = document.getElementById('store-chips');
      this.statusTabsContainer = document.getElementById('status-tabs');
      this.itemListContainer = document.getElementById('item-list');
      this.listSummaryText = document.getElementById('list-summary-text');

      // Budget view
      this.budgetOverviewContainer = document.getElementById('budget-overview');
      this.budgetCategoriesHeading = document.getElementById('budget-categories-heading');
      this.budgetCategoriesContainer = document.getElementById('budget-categories');
      this.budgetStoresContainer = document.getElementById('budget-stores');

      // Add form quick store & category chips
      this.addStoreChipsContainer = document.getElementById('add-store-chips');
      this.addCategoryChipsContainer = document.getElementById('add-category-chips');
      this.categoryDatalist = document.getElementById('category-datalist');

      // Bottom Nav
      this.navTabs = document.querySelectorAll('[data-nav-tab]');
      this.budgetAlertDot = document.getElementById('nav-budget-alert');

      // Toast root
      this.toastRoot = document.getElementById('toast-root');
    }

    /**
     * Cập nhật chỉ báo trạng thái mạng / Cloud / Realtime WebSocket trên Header.
     * @param {{ isOnline: boolean, user: Object|null, wsConnected: boolean, onlineCount: number, pendingCount: number }} state
     */
    renderNetworkStatus(state) {
      // Hỗ trợ gọi cũ truyền boolean
      const opts = typeof state === 'boolean'
        ? { isOnline: state, user: null, wsConnected: false, onlineCount: 0, pendingCount: 0 }
        : state;

      if (this.authBtnLabel) {
        if (opts.user) {
          const shortName = opts.user.displayName.split(/\s+/).slice(-1)[0] || opts.user.displayName;
          this.authBtnLabel.textContent = shortName.slice(0, 10);
          this.openAuthBtn?.classList.add('border-emerald-200', 'bg-emerald-50', 'text-emerald-800');
          this.openAuthBtn?.classList.remove('border-slate-200', 'bg-white', 'text-slate-700');
        } else {
          this.authBtnLabel.textContent = 'Đăng nhập';
          this.openAuthBtn?.classList.remove('border-emerald-200', 'bg-emerald-50', 'text-emerald-800');
          this.openAuthBtn?.classList.add('border-slate-200', 'bg-white', 'text-slate-700');
        }
      }

      if (!this.networkDot || !this.networkLabel) return;
      if (!opts.isOnline) {
        this.networkDot.className = 'w-2 h-2 rounded-full bg-amber-500 shrink-0';
        this.networkLabel.textContent = opts.pendingCount > 0
          ? `Ngoại tuyến · ${opts.pendingCount} chờ đẩy`
          : 'Đang ngoại tuyến';
        this.networkLabel.className = 'text-xs text-amber-700 font-semibold truncate';
      } else if (opts.user && opts.wsConnected) {
        this.networkDot.className = 'w-2 h-2 rounded-full bg-emerald-500 shrink-0';
        this.networkLabel.textContent = opts.onlineCount > 1
          ? `Realtime · ${opts.onlineCount} người đang xem`
          : 'Đã đồng bộ Cloud (Realtime)';
        this.networkLabel.className = 'text-xs text-emerald-700 font-semibold truncate';
      } else if (opts.user) {
        this.networkDot.className = 'w-2 h-2 rounded-full bg-sky-500 shrink-0';
        this.networkLabel.textContent = opts.pendingCount > 0
          ? `Đang đồng bộ (${opts.pendingCount})...`
          : 'Đã đăng nhập Cloud';
        this.networkLabel.className = 'text-xs text-sky-700 font-medium truncate';
      } else {
        this.networkDot.className = 'w-2 h-2 rounded-full bg-slate-400 shrink-0';
        this.networkLabel.textContent = 'Lưu cục bộ · Chưa đồng bộ';
        this.networkLabel.className = 'text-xs text-slate-600 font-medium truncate';
      }
    }

    /**
     * Hiện/ẩn cảnh báo chỉ xem (khi role là viewer hoặc chủ kế hoạch bật Khóa kế hoạch).
     * @param {{ canEdit: boolean, reason: string }} info
     */
    renderEditPermission({ canEdit, reason }) {
      if (this.readonlyBanner) {
        this.readonlyBanner.classList.toggle('is-hidden', canEdit);
        this.readonlyBanner.textContent = reason || 'Chế độ chỉ xem — bạn không thể sửa đổi kế hoạch này.';
      }
      if (this.addReadonlyGuard && this.addFormEl) {
        this.addReadonlyGuard.classList.toggle('is-hidden', canEdit);
        this.addFormEl.classList.toggle('is-hidden', !canEdit);
      }
    }

    /**
     * Cập nhật thanh Sticky Header tóm tắt ngân sách, tên kế hoạch & tiến độ mua sắm.
     * @param {Object} overview Kết quả từ BudgetCalculator.calculateOverview()
     * @param {string} planTitle
     */
    renderHeader(overview, planTitle = 'Chợ Tết 2027') {
      if (this.headerTitle) {
        this.headerTitle.textContent = planTitle;
      }

      if (this.headerBudgetLabel) {
        this.headerBudgetLabel.textContent = `Tiến độ (Ngân sách ${Formatters.formatVND(overview.totalBudget)})`;
      }

      if (this.headerActual) {
        this.headerActual.textContent = Formatters.formatVND(overview.totalActualSpent);
        this.headerActual.classList.toggle('text-red-600', overview.isOverTotalBudget);
        this.headerActual.classList.toggle('text-slate-900', !overview.isOverTotalBudget);
      }

      if (this.headerEst) {
        this.headerEst.textContent = Formatters.formatVND(overview.totalEst);
      }

      if (this.headerRemaining) {
        const prefix = overview.remainingBudget < 0 ? 'Vượt ' : '';
        this.headerRemaining.textContent = `${prefix}${Formatters.formatVND(Math.abs(overview.remainingBudget))}`;
        this.headerRemaining.className = overview.remainingBudget < 0
          ? 'text-sm font-bold num-tabular text-red-600 leading-tight'
          : 'text-sm font-bold num-tabular text-emerald-700 leading-tight';
      }

      if (this.headerProgressText) {
        this.headerProgressText.textContent = `${overview.boughtCount}/${overview.totalCount} món (${overview.progressPercent}%)`;
      }

      if (this.headerProgressBar) {
        this.headerProgressBar.style.width = `${overview.progressPercent}%`;
        this.headerProgressBar.style.backgroundColor = overview.progressPercent === 100
          ? '#059669'
          : (overview.isOverTotalBudget ? '#DC2626' : '#DC2626');
      }
    }

    /**
     * Chuyển tab hiện hành trên Bottom Navigation.
     * @param {'shopping'|'budget'|'add'} activeTab
     * @param {number} overLimitCount Số nhóm đang vượt hạn mức
     */
    renderActiveTab(activeTab, overLimitCount = 0) {
      for (const [key, section] of Object.entries(this.views)) {
        if (!section) continue;
        section.classList.toggle('is-hidden', key !== activeTab);
      }

      this.navTabs.forEach((btn) => {
        const isCurrent = btn.getAttribute('data-nav-tab') === activeTab;
        btn.setAttribute('aria-current', isCurrent ? 'page' : 'false');
        btn.classList.toggle('text-red-600', isCurrent);
        btn.classList.toggle('font-semibold', isCurrent);
        btn.classList.toggle('text-slate-500', !isCurrent);
        btn.classList.toggle('font-medium', !isCurrent);
      });

      if (this.budgetAlertDot) {
        this.budgetAlertDot.classList.toggle('is-hidden', overLimitCount <= 0);
        this.budgetAlertDot.textContent = String(overLimitCount);
      }
    }

    /**
     * Hiển thị dãy chip cuộn ngang lọc theo Nơi mua kèm số lượng món chưa mua.
     * @param {Array<Object>} storeStats
     * @param {string} selectedStore
     * @param {number} totalUnbought
     */
    renderStoreChips(storeStats, selectedStore, totalUnbought) {
      if (!this.storeChipsContainer) return;

      const allChip = {
        value: 'all',
        label: 'Tất cả',
        count: totalUnbought
      };

      const chips = [
        allChip,
        ...storeStats.map((st) => ({
          value: st.store,
          label: st.store,
          count: st.unboughtCount
        }))
      ];

      this.storeChipsContainer.innerHTML = chips
        .map((chip) => {
          const isActive = selectedStore === chip.value;
          const activeClass = isActive
            ? 'bg-red-600 text-white border-red-600 shadow-sm'
            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300';
          const badgeClass = isActive
            ? 'bg-white/25 text-white'
            : (chip.count > 0 ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-500');

          return `
            <button
              type="button"
              data-store-chip="${Formatters.escapeHtml(chip.value)}"
              aria-pressed="${isActive ? 'true' : 'false'}"
              class="store-chip shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-[13px] font-semibold whitespace-nowrap ${activeClass}"
            >
              <span>${Formatters.escapeHtml(chip.label)}</span>
              <span class="num-tabular px-1.5 py-0.5 rounded-full text-xs font-bold leading-none ${badgeClass}">${chip.count}</span>
            </button>
          `;
        })
        .join('');
    }

    /**
     * Cập nhật giao diện segmented control lọc trạng thái.
     * @param {'pending'|'bought'|'all'} selectedStatus
     * @param {{ pending: number, bought: number, all: number }} counts
     */
    renderStatusTabs(selectedStatus, counts) {
      if (!this.statusTabsContainer) return;
      const buttons = this.statusTabsContainer.querySelectorAll('[data-status-filter]');
      buttons.forEach((btn) => {
        const key = btn.getAttribute('data-status-filter');
        const isActive = key === selectedStatus;
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        btn.className = isActive
          ? 'flex-auto py-1.5 px-2 rounded-lg text-[12px] font-semibold bg-white text-slate-900 shadow-sm num-tabular whitespace-nowrap transition-colors'
          : 'flex-auto py-1.5 px-2 rounded-lg text-[12px] font-medium text-slate-600 num-tabular whitespace-nowrap transition-colors';

        const labelMap = {
          pending: `Chưa mua (${counts.pending})`,
          bought: `Đã mua (${counts.bought})`,
          all: `Tất cả (${counts.all})`
        };
        if (labelMap[key]) {
          btn.textContent = labelMap[key];
        }
      });
    }

    /**
     * Render danh sách thẻ món hàng tối ưu thao tác ngón cái.
     * Món chưa mua luôn nằm trên, món đã mua gạch ngang + mờ và đẩy xuống cuối.
     * @param {ShoppingItem[]} items Danh sách đã lọc và sắp xếp
     * @param {string} activeFilterDesc Mô tả ngắn bộ lọc hiện tại
     * @param {boolean} canEdit Quyền chỉnh sửa hiện tại
     */
    renderItemList(items, activeFilterDesc = '', canEdit = true) {
      if (!this.itemListContainer) return;

      if (this.listSummaryText) {
        this.listSummaryText.textContent = activeFilterDesc;
      }

      if (items.length === 0) {
        this.itemListContainer.innerHTML = `
          <div class="bg-white border border-slate-200 rounded-2xl p-6 text-center">
            <div class="w-12 h-12 mx-auto rounded-full bg-amber-50 flex items-center justify-center mb-3">
              <svg class="w-6 h-6 text-amber-600" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"/>
              </svg>
            </div>
            <p class="text-[15px] font-semibold text-slate-800">Không có món nào khớp bộ lọc</p>
            <p class="text-[13px] text-slate-500 mt-1">Thử đổi sang nơi mua khác, xem tab "Tất cả" hoặc xóa từ khóa tìm kiếm.</p>
          </div>
        `;
        return;
      }

      this.itemListContainer.innerHTML = items.map((item) => this._renderItemCardHTML(item, canEdit)).join('');
    }

    /**
     * Chọn màu sắc tinh tế cho badge phân loại để dễ liếc mắt trong siêu thị.
     * @param {string} category
     * @returns {string}
     */
    _getCategoryBadgeClass(category) {
      if (category.includes('Bánh mứt')) return 'bg-red-50 text-red-700 border-red-100';
      if (category.includes('Hạt')) return 'bg-amber-50 text-amber-800 border-amber-100';
      return 'bg-sky-50 text-sky-700 border-sky-100';
    }

    /**
     * Tạo HTML cho 1 thẻ món hàng (hiển thị boughtByName khi đi chợ nhóm & khóa thao tác nếu chỉ xem).
     * @param {ShoppingItem} item
     * @param {boolean} canEdit
     * @returns {string}
     */
    _renderItemCardHTML(item, canEdit = true) {
      const bought = item.isBought();
      const effectiveSpent = item.getEffectiveSpent();
      const variance = item.getPriceVariance();
      const hasCustomPrice = bought && variance !== 0;

      const catClass = this._getCategoryBadgeClass(item.category);
      const nameClass = bought
        ? 'line-through text-slate-500'
        : 'text-slate-900';
      const localBadge = item.source === 'local'
        ? '<span class="inline-flex items-center px-2 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-semibold">Tự thêm</span>'
        : '';

      let boughtMeta = '';
      if (bought && item.boughtByName) {
        let timeText = '';
        if (item.boughtAt) {
          const d = new Date(item.boughtAt);
          if (!Number.isNaN(d.getTime())) {
            timeText = ` · ${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`;
          }
        }
        boughtMeta = `<div class="mt-0.5 text-[11px] font-medium text-slate-500">${Formatters.escapeHtml(item.boughtByName)} mua${timeText}</div>`;
      }

      let varianceLine = '';
      if (bought) {
        if (hasCustomPrice) {
          const diffColor = variance > 0 ? 'text-red-600' : 'text-emerald-700';
          const diffPrefix = variance > 0 ? '+' : '';
          varianceLine = `
            <span class="text-xs font-semibold num-tabular ${diffColor}">
              Thực chi: ${Formatters.formatVND(effectiveSpent)} (${diffPrefix}${Formatters.formatVND(variance)})
            </span>
          `;
        } else {
          varianceLine = `
            <span class="text-xs font-semibold num-tabular text-emerald-700">
              Đã mua: ${Formatters.formatVND(effectiveSpent)}
            </span>
          `;
        }
      }

      const actionsHtml = canEdit
        ? `
          <div class="mt-1 inline-flex items-center gap-2.5">
            <button
              type="button"
              data-open-sheet="${Formatters.escapeHtml(item.id)}"
              data-sheet-tab="details"
              class="text-xs font-semibold text-slate-600 hover:text-slate-900 underline underline-offset-2"
            >
              Sửa
            </button>
            <button
              type="button"
              data-open-sheet="${Formatters.escapeHtml(item.id)}"
              data-sheet-tab="quick"
              class="text-xs font-semibold text-amber-700 hover:text-amber-800 underline underline-offset-2"
            >
              ${bought ? 'Sửa giá' : 'Nhập giá'}
            </button>
          </div>
        `
        : '<div class="mt-1 text-[11px] font-medium text-slate-400">Chỉ xem</div>';

      return `
        <article
          class="shopping-card ${bought ? 'is-bought' : ''} p-3 flex items-start gap-2"
          data-item-card="${Formatters.escapeHtml(item.id)}"
        >
          <!-- Cột STT ở trên + Checkbox tròn bên dưới chuẩn thao tác ngón cái -->
          <div class="flex flex-col items-center shrink-0 w-10 -ml-0.5">
            <span
              class="mt-0.5 px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200/80 text-[11px] font-bold num-tabular text-slate-600 leading-none"
              title="Số thứ tự ${item.stt}"
            >#${item.stt || '?'}</span>
            <button
              type="button"
              class="check-btn -mt-0.5 ${canEdit ? '' : 'opacity-60 cursor-not-allowed'}"
              ${canEdit ? `data-toggle-id="${Formatters.escapeHtml(item.id)}"` : 'disabled'}
              aria-label="${bought ? 'Bỏ đánh dấu đã mua' : 'Đánh dấu đã mua'} món số ${item.stt} ${Formatters.escapeHtml(item.name)}"
              aria-pressed="${bought ? 'true' : 'false'}"
            >
              <span class="check-circle">
                <svg class="check-icon text-white" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/>
                </svg>
              </span>
            </button>
          </div>

          <div
            class="flex-1 min-w-0 ${canEdit ? 'cursor-pointer' : ''}"
            ${canEdit ? `data-open-sheet="${Formatters.escapeHtml(item.id)}" role="button" tabindex="0"` : ''}
            aria-label="${canEdit ? 'Mở chỉnh sửa ' : ''}${Formatters.escapeHtml(item.name)}"
          >
            <h3 class="text-[15px] font-semibold leading-snug break-words ${nameClass}">
              ${Formatters.escapeHtml(item.name)}
            </h3>

            <div class="flex flex-wrap items-center gap-1.5 mt-2">
              <span class="inline-flex items-center px-2 py-0.5 rounded-md border text-xs font-medium ${catClass}">
                ${Formatters.escapeHtml(item.category)}
              </span>
              <span class="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-slate-700 text-xs font-semibold">
                ${Formatters.escapeHtml(item.store)}
              </span>
              ${localBadge}
            </div>

            <div class="flex items-end justify-between gap-2 mt-2.5 pt-2 border-t border-slate-100">
              <div class="text-[13px] text-slate-600 num-tabular leading-snug">
                <span>SL: <strong class="text-slate-900">${item.qty}</strong></span>
                <span class="mx-1 text-slate-300">×</span>
                <span>${Formatters.formatVND(item.estPrice)}</span>
                ${varianceLine ? `<div class="mt-0.5">${varianceLine}</div>` : ''}
                ${boughtMeta}
              </div>

              <div class="text-right shrink-0">
                <div class="text-[15px] font-bold num-tabular ${bought ? 'text-slate-500' : 'text-red-700'} leading-tight">
                  ${Formatters.formatVND(item.estTotal)}
                </div>
                ${actionsHtml}
              </div>
            </div>
          </div>
        </article>
      `;
    }

    /**
     * Render Tab Ngân sách gồm tổng ngân sách kế hoạch hiện tại, so sánh từng nhóm hàng
     * và thống kê theo nơi mua.
     * @param {Object} overview
     * @param {Array<Object>} categories
     * @param {Array<Object>} storeStats
     * @param {string} planTitle
     */
    renderBudgetView(overview, categories, storeStats, planTitle = 'Chợ Tết 2027') {
      if (this.budgetOverviewContainer) {
        const diffEst = overview.totalBudget - overview.totalEst;
        const diffActual = overview.remainingBudget;
        const isActualOver = overview.isOverTotalBudget;

        this.budgetOverviewContainer.innerHTML = `
          <div class="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="text-[13px] font-medium text-slate-500 truncate">Tổng ngân sách — ${Formatters.escapeHtml(planTitle)}</p>
                <p class="text-2xl font-bold num-tabular text-slate-900 mt-0.5">${Formatters.formatVND(overview.totalBudget)}</p>
              </div>
              <span class="px-2.5 py-1 rounded-full text-xs font-bold num-tabular shrink-0 ${isActualOver ? 'bg-red-100 text-red-700' : 'bg-emerald-50 text-emerald-700'}">
                Đã mua ${overview.boughtCount}/${overview.totalCount}
              </span>
            </div>

            <div class="grid grid-cols-2 gap-3 mt-4">
              <div class="bg-slate-50 rounded-xl p-3">
                <p class="text-xs text-slate-500 font-medium">Tổng dự kiến</p>
                <p class="text-[15px] font-bold num-tabular text-slate-900 mt-0.5">${Formatters.formatVND(overview.totalEst)}</p>
                <p class="text-xs num-tabular mt-0.5 ${diffEst < 0 ? 'text-red-600 font-semibold' : 'text-emerald-700'}">
                  ${diffEst < 0 ? `Vượt ${Formatters.formatVND(Math.abs(diffEst))}` : `Dư ${Formatters.formatVND(diffEst)}`}
                </p>
              </div>

              <div class="${isActualOver ? 'bg-red-50 border border-red-200' : 'bg-emerald-50/60 border border-emerald-100'} rounded-xl p-3">
                <p class="text-xs ${isActualOver ? 'text-red-700' : 'text-slate-600'} font-medium">Thực chi hiện tại</p>
                <p class="text-[15px] font-bold num-tabular ${isActualOver ? 'text-red-700' : 'text-slate-900'} mt-0.5">${Formatters.formatVND(overview.totalActualSpent)}</p>
                <p class="text-xs num-tabular mt-0.5 ${isActualOver ? 'text-red-700 font-semibold' : 'text-emerald-700'}">
                  ${diffActual < 0 ? `Vượt ${Formatters.formatVND(Math.abs(diffActual))}` : `Còn ${Formatters.formatVND(diffActual)}`}
                </p>
              </div>
            </div>

            <div class="mt-4">
              <div class="flex justify-between text-xs font-medium text-slate-600 mb-1.5 num-tabular">
                <span>Mức sử dụng ngân sách thực chi</span>
                <span>${overview.budgetUsedPercent}%</span>
              </div>
              <div class="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  class="h-full rounded-full progress-fill"
                  style="width: ${overview.budgetUsedPercent}%; background-color: ${isActualOver ? '#DC2626' : '#D97706'};"
                ></div>
              </div>
            </div>
          </div>
        `;
      }

      if (this.budgetCategoriesHeading) {
        this.budgetCategoriesHeading.textContent = categories.length > 0
          ? `Phân tích theo nhóm hàng (${categories.length})`
          : 'Phân tích theo nhóm hàng';
      }

      if (this.budgetCategoriesContainer) {
        this.budgetCategoriesContainer.innerHTML = categories.length > 0
          ? categories.map((cat) => this._renderCategoryCardHTML(cat)).join('')
          : '<div class="bg-white border border-slate-200 rounded-2xl p-4 text-center text-[13px] text-slate-500">Chưa có món hàng nào trong kế hoạch này. Hãy thêm món mới ở tab "Thêm món" hoặc nhập file Excel.</div>';
      }

      if (this.budgetStoresContainer) {
        const activeStores = storeStats.filter((st) => st.totalCount > 0);
        this.budgetStoresContainer.innerHTML = activeStores.length > 0
          ? activeStores
            .map((st) => {
              const done = st.unboughtCount === 0;
              return `
                <div class="flex items-center justify-between py-2.5 border-b border-slate-100 last:border-b-0">
                  <div class="min-w-0">
                    <p class="text-[14px] font-semibold text-slate-900">${Formatters.escapeHtml(st.store)}</p>
                    <p class="text-xs text-slate-500 num-tabular">
                      ${st.boughtCount}/${st.totalCount} món đã mua${done ? ' · Hoàn tất' : ''}
                    </p>
                  </div>
                  <div class="text-right num-tabular shrink-0">
                    <p class="text-[14px] font-bold ${done ? 'text-emerald-700' : 'text-slate-900'}">
                      ${Formatters.formatVND(st.actualSpent)}
                    </p>
                    <p class="text-xs text-slate-500">Dự kiến: ${Formatters.formatVND(st.estTotal)}</p>
                  </div>
                </div>
              `;
            })
            .join('')
          : '<p class="text-[13px] text-slate-500 py-2">Chưa có dữ liệu nơi mua.</p>';
      }
    }

    /**
     * Render thẻ so sánh Hạn mức / Dự kiến chi / Thực chi cho từng nhóm hàng.
     * @param {Object} cat
     * @returns {string}
     */
    _renderCategoryCardHTML(cat) {
      const cardBorder = cat.isWarning
        ? 'border-red-300 bg-red-50/40'
        : 'border-slate-200 bg-white';

      let alertBanner = '';
      if (cat.isActualOverLimit) {
        alertBanner = `
          <div class="mt-2.5 px-3 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold flex items-center gap-1.5">
            <span>Cảnh báo: Thực chi vượt hạn mức ${Formatters.formatVND(cat.overActualAmount)}</span>
          </div>
        `;
      } else if (cat.isEstOverLimit) {
        alertBanner = `
          <div class="mt-2.5 px-3 py-2 rounded-lg bg-red-100 border border-red-200 text-red-800 text-xs font-semibold flex items-center gap-1.5">
            <span>Vượt hạn mức dự kiến ${Formatters.formatVND(cat.overEstAmount)} (${cat.estPercent}%)</span>
          </div>
        `;
      }

      const estBarColor = cat.isEstOverLimit ? '#DC2626' : '#D97706';
      const actualBarColor = cat.isActualOverLimit ? '#B91C1C' : '#059669';

      return `
        <div class="border ${cardBorder} rounded-2xl p-4 shadow-sm">
          <div class="flex items-start justify-between gap-2">
            <div>
              <h3 class="text-[15px] font-bold text-slate-900">${Formatters.escapeHtml(cat.name)}</h3>
              <p class="text-xs text-slate-500 mt-0.5 num-tabular">${cat.boughtCount}/${cat.totalCount} món đã mua</p>
            </div>
            <span class="px-2 py-0.5 rounded-full text-xs font-bold shrink-0 ${cat.isWarning ? 'bg-red-100 text-red-700' : (cat.hasLimit ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600')}">
              ${cat.isActualOverLimit ? 'Vượt thực chi' : (cat.isEstOverLimit ? 'Vượt dự kiến' : (cat.hasLimit ? 'Trong hạn mức' : 'Theo dõi'))}
            </span>
          </div>

          <div class="grid grid-cols-3 gap-2 mt-3 text-center">
            <div class="bg-white border border-slate-200/80 rounded-xl py-2 px-1">
              <p class="text-xs text-slate-500">Hạn mức</p>
              <p class="text-[13px] font-bold num-tabular text-slate-900 mt-0.5">${cat.hasLimit ? Formatters.formatCompactVND(cat.limit) : '—'}</p>
            </div>
            <div class="bg-white border ${cat.isEstOverLimit ? 'border-red-300' : 'border-slate-200/80'} rounded-xl py-2 px-1">
              <p class="text-xs ${cat.isEstOverLimit ? 'text-red-700 font-semibold' : 'text-slate-500'}">Dự kiến</p>
              <p class="text-[13px] font-bold num-tabular ${cat.isEstOverLimit ? 'text-red-700' : 'text-slate-900'} mt-0.5">${Formatters.formatCompactVND(cat.estTotal)}</p>
            </div>
            <div class="bg-white border ${cat.isActualOverLimit ? 'border-red-300' : 'border-slate-200/80'} rounded-xl py-2 px-1">
              <p class="text-xs ${cat.isActualOverLimit ? 'text-red-700 font-semibold' : 'text-slate-500'}">Thực chi</p>
              <p class="text-[13px] font-bold num-tabular ${cat.isActualOverLimit ? 'text-red-700' : 'text-emerald-700'} mt-0.5">${Formatters.formatCompactVND(cat.actualSpent)}</p>
            </div>
          </div>

          <div class="space-y-2.5 mt-3.5">
            <div>
              <div class="flex justify-between text-xs num-tabular mb-1">
                <span class="font-medium ${cat.isEstOverLimit ? 'text-red-700' : 'text-slate-600'}">Dự kiến chi: ${Formatters.formatVND(cat.estTotal)}</span>
                <span class="font-semibold ${cat.isEstOverLimit ? 'text-red-700' : 'text-slate-700'}">${cat.hasLimit ? `${cat.estPercent}%` : '—'}</span>
              </div>
              <div class="h-2 w-full bg-slate-200/70 rounded-full overflow-hidden">
                <div class="h-full rounded-full progress-fill" style="width: ${cat.estBarWidth}%; background-color: ${estBarColor};"></div>
              </div>
            </div>

            <div>
              <div class="flex justify-between text-xs num-tabular mb-1">
                <span class="font-medium ${cat.isActualOverLimit ? 'text-red-700' : 'text-slate-600'}">Thực chi: ${Formatters.formatVND(cat.actualSpent)}</span>
                <span class="font-semibold ${cat.isActualOverLimit ? 'text-red-700' : 'text-emerald-700'}">${cat.hasLimit ? `${cat.actualPercent}%` : '—'}</span>
              </div>
              <div class="h-2 w-full bg-slate-200/70 rounded-full overflow-hidden">
                <div class="h-full rounded-full progress-fill" style="width: ${cat.actualBarWidth}%; background-color: ${actualBarColor};"></div>
              </div>
            </div>
          </div>

          ${alertBanner}
        </div>
      `;
    }

    /**
     * Render các chip chọn nhanh nơi mua trong tab Thêm món.
     * @param {string[]} stores
     * @param {string} activeStore
     */
    renderAddStoreChips(stores, activeStore = '') {
      if (!this.addStoreChipsContainer) return;
      this.addStoreChipsContainer.innerHTML = stores
        .map((st) => {
          const isSelected = activeStore === st;
          return `
            <button
              type="button"
              data-add-store-pick="${Formatters.escapeHtml(st)}"
              class="px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors ${isSelected ? 'bg-red-600 text-white border-red-600' : 'bg-white text-slate-700 border-slate-200'}"
            >
              ${Formatters.escapeHtml(st)}
            </button>
          `;
        })
        .join('');
    }

    /**
     * Render chip chọn nhanh phân loại & cập nhật datalist trong tab Thêm món.
     * @param {string[]} categories
     * @param {string} activeCategory
     */
    renderAddCategoryChips(categories, activeCategory = '') {
      if (this.categoryDatalist) {
        this.categoryDatalist.innerHTML = categories
          .map((cat) => `<option value="${Formatters.escapeHtml(cat)}"></option>`)
          .join('');
      }
      if (!this.addCategoryChipsContainer) return;
      this.addCategoryChipsContainer.innerHTML = categories
        .map((cat) => {
          const isSelected = activeCategory === cat;
          return `
            <button
              type="button"
              data-add-category-pick="${Formatters.escapeHtml(cat)}"
              class="px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors ${isSelected ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-slate-700 border-slate-200'}"
            >
              ${Formatters.escapeHtml(cat)}
            </button>
          `;
        })
        .join('');
    }

    /**
     * Hiển thị thông báo Toast nhỏ gọn phía trên thanh Bottom Nav.
     * @param {string} message
     * @param {'default'|'success'|'error'} type
     */
    showToast(message, type = 'default') {
      if (!this.toastRoot) return;
      const el = document.createElement('div');
      el.className = 'toast-item';
      if (type === 'success') el.classList.add('is-success');
      if (type === 'error') el.classList.add('is-error');
      el.textContent = message;

      this.toastRoot.appendChild(el);
      requestAnimationFrame(() => el.classList.add('is-visible'));

      setTimeout(() => {
        el.classList.remove('is-visible');
        setTimeout(() => el.remove(), 220);
      }, 2600);
    }
  }

  global.UIRenderer = UIRenderer;
})(typeof window !== 'undefined' ? window : globalThis);
