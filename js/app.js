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
    CloudSyncService,
    UIRenderer,
    BottomSheetController,
    AuthSheetController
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

      // Cloud & Auth State
      this.user = null;
      this.activePlanId = this.storage.getActivePlanId();
      this.activeRole = 'owner';
      this.activePlanLocked = false;
      this.pendingInviteToken = this._readInviteTokenFromUrl();
      this.invitePreview = null;
      this.lastServerTime = null;
      this.wsConnected = false;
      this.onlineCount = 0;

      this.cloud = new CloudSyncService({
        onEvent: (evt) => this._handleRealtimeEvent(evt),
        onPresence: (p) => {
          this.onlineCount = Number(p.onlineCount) || 1;
          this._renderNetworkBadge();
        },
        onConnectionChange: (info) => {
          this.wsConnected = Boolean(info.connected);
          this.onlineCount = Number(info.onlineCount) || 0;
          this._renderNetworkBadge();
        },
        onOutboxChange: () => this._renderNetworkBadge()
      });

      this.authSheet = new AuthSheetController({
        onRegister: (creds) => this.handleRegister(creds),
        onLogin: (creds) => this.handleLogin(creds),
        onLogout: () => this.handleLogout(),
        onLoadPlansList: () => this.refreshPlansListUI(),
        onLoadShareData: () => this.refreshSharePanelUI(),
        onSwitchPlan: (planId) => this.openCloudPlan(planId),
        onDeletePlan: (planId) => this.handleDeleteCloudPlan(planId),
        onOpenCreatePlan: () => {
          this.sheet.openSyncSheet(this.storage.getSheetUrl(), this.storage.getLastSync(), this.planMeta);
          this.sheet.newPlanFormWrap?.classList.remove('is-hidden');
          this.sheet.newPlanTitleInput?.focus();
        },
        onTogglePlanLock: (isLocked) => this.handleTogglePlanLock(isLocked),
        onCreateInvite: (role) => this.handleCreateInvite(role),
        onCopyInvite: (token) => this.handleCopyInviteLink(token),
        onRevokeInvite: (token) => this.handleRevokeInvite(token),
        onToggleMemberRole: (userId, nextRole) => this.handleToggleMemberRole(userId, nextRole),
        onRemoveMember: (userId) => this.handleRemoveMember(userId),
        onForceSync: () => this.syncActiveCloudPlan({ forceFull: true, showToast: true })
      });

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
      this.openAuthBtn = document.getElementById('open-auth-btn');
      this.planSwitchBtn = document.getElementById('hdr-plan-switch-btn');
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
      this._renderNetworkBadge();
      this.renderAll();
      this._registerServiceWorker();
      this._bootstrapCloudSession();
    }

    _readInviteTokenFromUrl() {
      try {
        const params = new URLSearchParams(window.location.search);
        return params.get('invite') || null;
      } catch {
        return null;
      }
    }

    _clearInviteTokenFromUrl() {
      this.pendingInviteToken = null;
      this.invitePreview = null;
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      } catch {
        // Ignore
      }
    }

    canEditActivePlan() {
      if (!this.user || !this.activePlanId) return true; // Chế độ khách cục bộ vẫn sửa tự do
      if (this.activeRole === 'owner') return true;
      if (this.activeRole === 'viewer') return false;
      return !this.activePlanLocked;
    }

    _getReadonlyReason() {
      if (this.activeRole === 'viewer') {
        return 'Chế độ chỉ xem — bạn không thể sửa đổi kế hoạch này.';
      }
      if (this.activePlanLocked && this.activeRole !== 'owner') {
        return 'Kế hoạch đang bị Chủ khóa chỉnh sửa — hiện chỉ có thể xem.';
      }
      return '';
    }

    _renderNetworkBadge() {
      this.ui.renderNetworkStatus({
        isOnline: navigator.onLine,
        user: this.user,
        wsConnected: this.wsConnected,
        onlineCount: this.onlineCount,
        pendingCount: this.cloud.getPendingCount(this.activePlanId)
      });
    }

    async _bootstrapCloudSession() {
      if (!navigator.onLine) return;

      // Hiển thị lỗi Google Sign-In (nếu có) khi redirect quay lại từ callback
      try {
        const params = new URLSearchParams(window.location.search);
        const authError = params.get('auth_error');
        if (authError) {
          this.ui.showToast(authError, 'error');
          params.delete('auth_error');
          const nextSearch = params.toString();
          window.history.replaceState({}, '', window.location.pathname + (nextSearch ? `?${nextSearch}` : '') + window.location.hash);
        }
      } catch {
        // Ignore
      }

      // Lưu token lời mời vào cookie ngắn hạn để không bị mất sau khi Google redirect
      if (this.pendingInviteToken) {
        document.cookie = `agtm_pending_invite=${encodeURIComponent(this.pendingInviteToken)}; Path=/; Max-Age=600; SameSite=Lax; Secure`;
        try {
          this.invitePreview = await this.cloud.previewInvite(this.pendingInviteToken);
        } catch {
          this.invitePreview = null;
        }
      }

      // Nạp Google Client ID từ backend (không hardcode, dễ bật/tắt)
      this.cloud.getAuthConfig()
        .then((cfg) => {
          if (cfg?.googleClientId) {
            this.authSheet.setGoogleClientId(cfg.googleClientId);
          }
        })
        .catch(() => {});

      const me = await this.cloud.getMe();
      if (!me) {
        this._renderNetworkBadge();
        if (this.pendingInviteToken && this.invitePreview?.valid) {
          this.authSheet.openGuest({ invitePreview: this.invitePreview, mode: 'login' });
        }
        return;
      }

      this.user = me;
      await this._afterAuthenticated({ isFreshLogin: false });
    }

    async _afterAuthenticated({ isFreshLogin = false } = {}) {
      if (this.pendingInviteToken) {
        try {
          const accepted = await this.cloud.acceptInvite(this.pendingInviteToken);
          this._clearInviteTokenFromUrl();
          await this.openCloudPlan(accepted.planId);
          this.ui.showToast('Đã tham gia kế hoạch chung!', 'success');
          return;
        } catch (err) {
          this.ui.showToast(err.message || 'Không thể tham gia link mời', 'error');
          this._clearInviteTokenFromUrl();
        }
      }

      try {
        const { owned, shared } = await this.cloud.listPlans();
        const all = [...owned, ...shared];
        if (all.length === 0) {
          // Lần đầu đăng nhập -> tự đưa kế hoạch hiện có trên máy lên Cloud để không mất lịch sử đã mua
          const created = await this.cloud.createPlan({
            title: this.planMeta.title,
            subtitle: this.planMeta.subtitle,
            sourceType: this.planMeta.sourceType,
            totalBudget: this.planMeta.totalBudget,
            categoryLimits: this.planMeta.categoryLimits,
            defaultStores: this.planMeta.defaultStores,
            sheetUrl: this.storage.getSheetUrl(),
            items: this.items.map((it) => it.toJSON())
          });
          await this.openCloudPlan(created.plan.id);
          if (isFreshLogin) this.ui.showToast('Đã đồng bộ kế hoạch hiện tại lên Cloud!', 'success');
          return;
        }

        const preferred = all.find((p) => p.id === this.activePlanId) || owned[0] || shared[0];
        await this.openCloudPlan(preferred.id);
        if (isFreshLogin) this.ui.showToast(`Xin chào ${this.user.displayName}!`, 'success');
      } catch (err) {
        this._renderNetworkBadge();
        console.warn('Bootstrap cloud error:', err);
      }
    }

    async handleRegister(creds) {
      this.user = await this.cloud.register(creds);
      await this._afterAuthenticated({ isFreshLogin: true });
      this.authSheet.close();
    }

    async handleLogin(creds) {
      this.user = await this.cloud.login(creds);
      await this._afterAuthenticated({ isFreshLogin: true });
      this.authSheet.close();
    }

    async handleLogout() {
      await this.cloud.logout();
      this.user = null;
      this.activePlanId = null;
      this.activeRole = 'owner';
      this.activePlanLocked = false;
      this.storage.setActivePlanId(null);
      this._renderNetworkBadge();
      this.renderAll();
      this.ui.showToast('Đã đăng xuất — đang dùng dữ liệu cục bộ trên máy');
    }

    async openCloudPlan(planId) {
      if (!this.user || !planId) return;
      this.activePlanId = planId;
      this.storage.setActivePlanId(planId);

      // Nạp cache offline trước cho mượt tức thì
      const cached = this.storage.loadPlanCache(planId);
      if (cached?.plan && Array.isArray(cached.items)) {
        this._applyCloudSnapshot(cached);
      }

      await this.syncActiveCloudPlan({ forceFull: true, showToast: false });
      this.cloud.connectWebSocket(planId);
      this._renderNetworkBadge();
    }

    _applyCloudSnapshot({ plan, role, items, serverTime }) {
      if (plan) {
        this.activeRole = role || plan.role || 'viewer';
        this.activePlanLocked = Boolean(plan.isLocked);
        this.planMeta = {
          title: plan.title,
          subtitle: plan.subtitle || '',
          sourceType: plan.sourceType || 'custom',
          totalBudget: Number(plan.totalBudget) || 0,
          categoryLimits: plan.categoryLimits || {},
          defaultStores: Array.isArray(plan.defaultStores) ? plan.defaultStores : []
        };
        this.calculator.updateConfig(
          this.planMeta.totalBudget,
          this.planMeta.categoryLimits,
          this.planMeta.defaultStores
        );
        this.storage.savePlanMeta(this.planMeta);
        if (plan.sheetUrl) this.storage.setSheetUrl(plan.sheetUrl);
      }

      if (Array.isArray(items)) {
        this.items = items.map((it) => ShoppingItem.fromJSON(it));
        this.storage.saveItems(this.items);
      }

      if (serverTime) {
        this.lastServerTime = serverTime;
        this.storage.setLastSync(serverTime);
      }

      this._syncAddCategoryOptions();
      this.renderAll();
    }

    async syncActiveCloudPlan({ forceFull = false, showToast = false } = {}) {
      if (!this.user || !this.activePlanId || !navigator.onLine) return;
      try {
        // Đẩy hàng đợi thay đổi offline lên Cloud trước khi kéo bản mới
        await this.cloud.flushOutbox(this.activePlanId);
        const snap = await this.cloud.syncPlan(this.activePlanId, forceFull ? null : this.lastServerTime);
        if (snap.isDelta) {
          this._mergeDeltaItems(snap.items);
          if (snap.plan) {
            this.activeRole = snap.role || snap.plan.role || this.activeRole;
            this.activePlanLocked = Boolean(snap.plan.isLocked);
            this.planMeta = {
              ...this.planMeta,
              title: snap.plan.title,
              totalBudget: snap.plan.totalBudget,
              categoryLimits: snap.plan.categoryLimits || {},
              defaultStores: snap.plan.defaultStores || []
            };
            this.calculator.updateConfig(this.planMeta.totalBudget, this.planMeta.categoryLimits, this.planMeta.defaultStores);
          }
          this.lastServerTime = snap.serverTime;
          this.storage.saveItems(this.items);
          this.renderAll();
        } else {
          this._applyCloudSnapshot(snap);
          this.storage.savePlanCache(this.activePlanId, snap);
        }
        if (showToast) this.ui.showToast('Đã đồng bộ mới nhất từ Cloud!', 'success');
      } catch (err) {
        if (err.status === 403 || err.status === 404) {
          this.ui.showToast(err.message || 'Bạn không còn quyền truy cập kế hoạch này', 'error');
        } else if (showToast) {
          this.ui.showToast(err.message || 'Không thể đồng bộ lúc này', 'error');
        }
      }
      this._renderNetworkBadge();
    }

    _mergeDeltaItems(incomingItems) {
      if (!Array.isArray(incomingItems) || incomingItems.length === 0) return;
      const map = new Map(this.items.map((it) => [it.id, it]));
      for (const raw of incomingItems) {
        if (raw.deletedAt) {
          map.delete(raw.id);
        } else {
          map.set(raw.id, ShoppingItem.fromJSON(raw));
        }
      }
      this.items = Array.from(map.values());
    }

    _handleRealtimeEvent(evt) {
      if (!evt || (evt.planId && evt.planId !== this.activePlanId)) return;
      const isOtherUser = evt.actor?.userId && this.user && evt.actor.userId !== this.user.id;

      if (evt.type === 'plan_replaced') {
        this._applyCloudSnapshot({
          plan: evt.plan,
          role: this.activeRole,
          items: evt.updatedItems || [],
          serverTime: evt.serverTime
        });
        if (isOtherUser) this.ui.showToast(`${evt.actor.displayName} đã cập nhật toàn bộ danh sách`);
        return;
      }

      if (evt.type === 'items_changed') {
        const map = new Map(this.items.map((it) => [it.id, it]));
        for (const id of evt.deletedIds || []) map.delete(id);
        for (const raw of evt.updatedItems || []) {
          if (raw.deletedAt) map.delete(raw.id);
          else map.set(raw.id, ShoppingItem.fromJSON(raw));
        }
        this.items = Array.from(map.values());
        this.storage.saveItems(this.items);
        if (evt.serverTime) this.lastServerTime = evt.serverTime;
        this.renderAll();

        if (isOtherUser) {
          const first = evt.updatedItems?.[0];
          const msg = first
            ? `${evt.actor.displayName} vừa cập nhật "${first.name}"`
            : `${evt.actor.displayName} vừa cập nhật danh sách`;
          this.ui.showToast(msg);
        }
        return;
      }

      if (evt.type === 'plan_updated' && evt.plan) {
        this.activePlanLocked = Boolean(evt.plan.isLocked);
        this.planMeta = {
          ...this.planMeta,
          title: evt.plan.title,
          totalBudget: evt.plan.totalBudget,
          categoryLimits: evt.plan.categoryLimits || {},
          defaultStores: evt.plan.defaultStores || []
        };
        this.calculator.updateConfig(this.planMeta.totalBudget, this.planMeta.categoryLimits, this.planMeta.defaultStores);
        this.renderAll();
        if (isOtherUser) this.ui.showToast(`${evt.actor.displayName} vừa cập nhật cài đặt kế hoạch`);
        return;
      }

      if (evt.type === 'members_updated') {
        this.refreshSharePanelUI();
        if (evt.removedUserId && this.user && evt.removedUserId === this.user.id) {
          this.ui.showToast('Bạn đã bị gỡ khỏi kế hoạch này', 'error');
          this._afterAuthenticated();
        } else {
          this.syncActiveCloudPlan({ forceFull: false, showToast: false });
        }
        return;
      }

      if (evt.type === 'plan_deleted') {
        this.ui.showToast('Kế hoạch này đã bị Chủ xóa', 'error');
        this._afterAuthenticated();
      }
    }

    _queueCloudOp(op) {
      if (!this.user || !this.activePlanId || !this.canEditActivePlan()) return;
      this.cloud.enqueueOperation(this.activePlanId, op);
      this._renderNetworkBadge();
      if (navigator.onLine) {
        this.cloud.flushOutbox(this.activePlanId)
          .then((res) => {
            if (res?.updatedItems) {
              this._mergeDeltaItems(res.updatedItems);
              this.storage.saveItems(this.items);
              this.renderAll();
            }
            this._renderNetworkBadge();
          })
          .catch((err) => {
            console.warn('Queue flush deferred:', err.message);
            this._renderNetworkBadge();
          });
      }
    }

    async refreshPlansListUI() {
      if (!this.user) return;
      try {
        const data = await this.cloud.listPlans();
        this.authSheet.renderPlansList({ ...data, activePlanId: this.activePlanId });
      } catch (err) {
        this.ui.showToast(err.message || 'Không tải được danh sách kế hoạch', 'error');
      }
    }

    async refreshSharePanelUI() {
      if (!this.user || !this.activePlanId) return;
      try {
        const [memData, invData] = await Promise.all([
          this.cloud.listMembers(this.activePlanId),
          this.activeRole === 'owner' ? this.cloud.listInvites(this.activePlanId) : Promise.resolve({ invites: [] })
        ]);
        this.authSheet.renderSharePanel({
          plan: { ...this.planMeta, id: this.activePlanId, isLocked: this.activePlanLocked },
          role: this.activeRole,
          members: memData.members || [],
          invites: invData.invites || [],
          currentUserId: this.user.id
        });
      } catch (err) {
        this.ui.showToast(err.message || 'Không tải được thông tin chia sẻ', 'error');
      }
    }

    async handleDeleteCloudPlan(planId) {
      try {
        await this.cloud.deletePlan(planId);
        this.ui.showToast('Đã xóa kế hoạch', 'success');
        await this.refreshPlansListUI();
      } catch (err) {
        this.ui.showToast(err.message || 'Không thể xóa kế hoạch', 'error');
      }
    }

    async handleTogglePlanLock(isLocked) {
      try {
        const res = await this.cloud.updatePlan(this.activePlanId, { isLocked });
        this.activePlanLocked = Boolean(res.plan.isLocked);
        this.ui.showToast(isLocked ? 'Đã khóa kế hoạch (chỉ Chủ được sửa)' : 'Đã mở khóa kế hoạch', 'success');
        this.renderAll();
      } catch (err) {
        this.ui.showToast(err.message || 'Không thể đổi trạng thái khóa', 'error');
      }
    }

    async handleCreateInvite(role) {
      try {
        const inv = await this.cloud.createInvite(this.activePlanId, role);
        await this.handleCopyInviteLink(inv.token);
        await this.refreshSharePanelUI();
      } catch (err) {
        this.ui.showToast(err.message || 'Không tạo được link mời', 'error');
      }
    }

    async handleCopyInviteLink(token) {
      const link = `${location.origin}/?invite=${token}`;
      try {
        await navigator.clipboard.writeText(link);
        this.ui.showToast('Đã copy link mời — dán gửi Zalo nhé!', 'success');
      } catch {
        prompt('Sao chép link mời này gửi cho người nhà:', link);
      }
    }

    async handleRevokeInvite(token) {
      try {
        await this.cloud.revokeInvite(this.activePlanId, token);
        this.ui.showToast('Đã thu hồi link mời');
        await this.refreshSharePanelUI();
      } catch (err) {
        this.ui.showToast(err.message || 'Không thu hồi được link mời', 'error');
      }
    }

    async handleToggleMemberRole(userId, nextRole) {
      try {
        await this.cloud.updateMemberRole(this.activePlanId, userId, nextRole);
        this.ui.showToast('Đã đổi quyền thành viên', 'success');
        await this.refreshSharePanelUI();
      } catch (err) {
        this.ui.showToast(err.message || 'Không đổi được quyền', 'error');
      }
    }

    async handleRemoveMember(userId) {
      try {
        await this.cloud.removeMember(this.activePlanId, userId);
        if (userId === this.user?.id) {
          this.ui.showToast('Bạn đã rời khỏi kế hoạch chung');
          this.authSheet.close();
          await this._afterAuthenticated();
        } else {
          this.ui.showToast('Đã gỡ thành viên');
          await this.refreshSharePanelUI();
        }
      } catch (err) {
        this.ui.showToast(err.message || 'Không thể gỡ thành viên', 'error');
      }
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
        this._renderNetworkBadge();
        this.ui.showToast('Đã có mạng trở lại', 'success');
        if (this.user && this.activePlanId) {
          this.cloud.connectWebSocket(this.activePlanId);
          this.syncActiveCloudPlan({ forceFull: false, showToast: false });
        }
      });
      window.addEventListener('offline', () => {
        this._renderNetworkBadge();
        this.ui.showToast('Đang ngoại tuyến — Thay đổi sẽ tự đẩy lên Cloud khi có mạng');
      });

      // Nút mở Tài khoản / Cloud / Chia sẻ & bấm vào tên kế hoạch
      const openCloud = (tab = 'plans') => {
        if (this.user) {
          this.authSheet.openSignedIn({
            user: this.user,
            activeTab: tab,
            pendingCount: this.cloud.getPendingCount(this.activePlanId)
          });
        } else {
          this.authSheet.openGuest({ invitePreview: this.invitePreview, mode: 'login' });
        }
      };
      this.openAuthBtn?.addEventListener('click', () => openCloud('plans'));
      this.planSwitchBtn?.addEventListener('click', () => openCloud('plans'));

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
          if (!this.canEditActivePlan()) return;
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
      if (!this.canEditActivePlan()) {
        this.ui.showToast(this._getReadonlyReason(), 'error');
        return;
      }
      const item = this.findItemById(id);
      if (!item) return;

      const newStatus = item.toggleBought();
      if (newStatus === 'bought' && this.user) {
        item.boughtByUserId = this.user.id;
        item.boughtByName = this.user.displayName;
        item.boughtAt = new Date().toISOString();
      }
      this.persistAndRender();
      this._queueCloudOp({ type: 'upsert', item: item.toJSON() });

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
      if (!this.canEditActivePlan()) {
        this.ui.showToast(this._getReadonlyReason(), 'error');
        return;
      }
      const item = this.findItemById(id);
      if (!item) return;

      item.updateFromSheet(payload);
      if (item.isBought() && this.user && !item.boughtByName) {
        item.boughtByUserId = this.user.id;
        item.boughtByName = this.user.displayName;
        item.boughtAt = new Date().toISOString();
      }
      this.persistAndRender();
      this._queueCloudOp({ type: 'upsert', item: item.toJSON() });
      this.ui.showToast('Đã cập nhật món hàng', 'success');
    }

    /**
     * Xóa 1 món khỏi danh sách.
     * @param {string} id
     */
    handleDeleteItem(id) {
      if (!this.canEditActivePlan()) {
        this.ui.showToast(this._getReadonlyReason(), 'error');
        return;
      }
      const idx = this.items.findIndex((item) => item.id === id);
      if (idx === -1) return;
      const [removed] = this.items.splice(idx, 1);
      this.persistAndRender();
      this._queueCloudOp({ type: 'delete', id: removed.id });
      this.ui.showToast(`Đã xóa "${removed.name}"`);
    }

    /**
     * Thêm món phát sinh ngay trong siêu thị.
     */
    handleAddNewItem() {
      if (!this.canEditActivePlan()) {
        this.ui.showToast(this._getReadonlyReason(), 'error');
        return;
      }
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
      this._queueCloudOp({ type: 'upsert', item: newItem.toJSON() });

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

      this._queueCloudOp({
        type: 'replace_all',
        planMeta: this.planMeta,
        items: this.items.map((it) => it.toJSON())
      });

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
     * Nếu đã đăng nhập Cloud -> tạo kế hoạch riêng mới trên D1!
     * @param {{ title: string, totalBudget: number }} payload
     */
    async handleCreateNewPlan({ title, totalBudget }) {
      if (this.user && navigator.onLine) {
        try {
          const res = await this.cloud.createPlan({
            title,
            subtitle: 'Kế hoạch Cloud riêng',
            sourceType: 'custom',
            totalBudget: totalBudget >= 0 ? totalBudget : 0,
            categoryLimits: {},
            defaultStores: [],
            items: []
          });
          await this.openCloudPlan(res.plan.id);
          this.switchTab('add');
          this.ui.showToast(`Đã tạo kế hoạch Cloud "${title}"!`, 'success');
          return;
        } catch (err) {
          this.ui.showToast(err.message || 'Không tạo được kế hoạch Cloud', 'error');
        }
      }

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
      if (this.user && this.activePlanId && this.activeRole === 'owner' && navigator.onLine) {
        this.cloud.updatePlan(this.activePlanId, {
          title: this.planMeta.title,
          totalBudget: this.planMeta.totalBudget
        }).catch(() => {});
      }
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
      if (this.user && this.activePlanId && this.activeRole === 'owner') {
        this._queueCloudOp({
          type: 'replace_all',
          planMeta: { ...this.planMeta, sheetUrl: url },
          items: this.items.map((it) => it.toJSON())
        });
      }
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
      if (this.user && this.activePlanId && this.activeRole === 'owner') {
        this._queueCloudOp({
          type: 'replace_all',
          planMeta: { ...this.planMeta, sheetUrl: TetData.DEFAULT_SHEET_URL },
          items: this.items.map((it) => it.toJSON())
        });
      }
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

      this.ui.renderItemList(filtered, desc, this.canEditActivePlan());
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
      this.ui.renderEditPermission({
        canEdit: this.canEditActivePlan(),
        reason: this._getReadonlyReason()
      });
      this._renderNetworkBadge();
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
