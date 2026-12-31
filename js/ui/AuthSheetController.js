/**
 * Bộ điều khiển Bottom Sheet "Tài khoản, Chuyển kế hoạch & Chia sẻ nhóm".
 * Hỗ trợ:
 * - Chế độ Khách (chưa đăng nhập): Preview link mời (?invite=...), Đăng nhập / Đăng ký (hỗ trợ Face ID Safari).
 * - Chế độ Đã đăng nhập (3 tab):
 *   1. "Kế hoạch": Chuyển nhanh giữa Kế hoạch của tôi (Private) & Được chia sẻ (Shared).
 *   2. "Chia sẻ": Chủ kế hoạch bật/tắt Khóa chỉnh sửa, tạo/copy/thu hồi link mời (Editor/Viewer), đổi quyền/gỡ thành viên.
 *   3. "Tài khoản": Xem tài khoản, số thay đổi chờ đẩy offline, Đồng bộ ngay, Đăng xuất.
 */
(function (global) {
  'use strict';

  const Formatters = global.Formatters;

  class AuthSheetController {
    constructor(handlers = {}) {
      this.handlers = handlers;
      this.activeTab = 'plans';
      this.authMode = 'login';
      this.backdrop = document.getElementById('auth-sheet');
      this.panel = document.getElementById('auth-sheet-panel');
      this.closeBtn = document.getElementById('auth-close-btn');
      this.titleEl = document.getElementById('auth-sheet-title');

      // Guest views
      this.guestWrap = document.getElementById('auth-guest-wrap');
      this.inviteBanner = document.getElementById('auth-invite-banner');
      this.googleSection = document.getElementById('google-signin-section');
      this.googleBtnSlot = document.getElementById('google-signin-btn-slot');
      this.googleClientId = null;
      this.googleInitialized = false;
      this.modeBtns = document.querySelectorAll('[data-auth-mode]');
      this.authForm = document.getElementById('auth-form');
      this.nameWrap = document.getElementById('auth-display-name-wrap');
      this.nameInput = document.getElementById('auth-display-name');
      this.accountInput = document.getElementById('auth-account');
      this.passwordInput = document.getElementById('auth-password');
      this.submitBtn = document.getElementById('auth-submit-btn');
      this.authErrorEl = document.getElementById('auth-error-text');

      // Signed-in views
      this.userWrap = document.getElementById('auth-user-wrap');
      this.tabBtns = document.querySelectorAll('[data-cloud-tab]');
      this.panelPlans = document.getElementById('cloud-panel-plans');
      this.panelShare = document.getElementById('cloud-panel-share');
      this.panelAccount = document.getElementById('cloud-panel-account');

      this.ownedListEl = document.getElementById('cloud-owned-plans');
      this.sharedListEl = document.getElementById('cloud-shared-plans');
      this.newCloudPlanBtn = document.getElementById('cloud-new-plan-btn');

      this.shareContentEl = document.getElementById('cloud-share-content');
      this.accountNameEl = document.getElementById('cloud-account-name');
      this.accountEmailEl = document.getElementById('cloud-account-email');
      this.accountOutboxEl = document.getElementById('cloud-account-outbox');
      this.syncNowBtn = document.getElementById('cloud-sync-now-btn');
      this.logoutBtn = document.getElementById('cloud-logout-btn');

      this._bindEvents();
    }

    _bindEvents() {
      this.backdrop?.addEventListener('click', (e) => {
        if (e.target === this.backdrop) this.close();
      });
      this.closeBtn?.addEventListener('click', () => this.close());
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.backdrop?.classList.contains('is-open')) this.close();
      });

      this.modeBtns.forEach((btn) => {
        btn.addEventListener('click', () => this._setAuthMode(btn.getAttribute('data-auth-mode')));
      });

      this.authForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        this._handleAuthSubmit();
      });

      this.tabBtns.forEach((btn) => {
        btn.addEventListener('click', () => this._switchCloudTab(btn.getAttribute('data-cloud-tab')));
      });

      this.newCloudPlanBtn?.addEventListener('click', () => {
        this.close();
        this.handlers.onOpenCreatePlan?.();
      });

      this.syncNowBtn?.addEventListener('click', async () => {
        this.syncNowBtn.disabled = true;
        this.syncNowBtn.textContent = 'Đang đồng bộ...';
        try {
          await this.handlers.onForceSync?.();
        } finally {
          this.syncNowBtn.disabled = false;
          this.syncNowBtn.textContent = 'Đồng bộ Cloud ngay';
        }
      });

      this.logoutBtn?.addEventListener('click', () => {
        this.handlers.onLogout?.();
        this.close();
      });

      // Delegation for plan switching & deletion
      this.userWrap?.addEventListener('click', (e) => {
        const switchBtn = e.target.closest('[data-switch-plan]');
        if (switchBtn) {
          this.handlers.onSwitchPlan?.(switchBtn.getAttribute('data-switch-plan'));
          this.close();
          return;
        }
        const delPlanBtn = e.target.closest('[data-delete-plan]');
        if (delPlanBtn) {
          const planId = delPlanBtn.getAttribute('data-delete-plan');
          if (delPlanBtn.getAttribute('data-confirm') !== '1') {
            delPlanBtn.setAttribute('data-confirm', '1');
            delPlanBtn.textContent = 'Chạm lần nữa để xóa';
            delPlanBtn.classList.add('bg-red-600', 'text-white');
            return;
          }
          this.handlers.onDeletePlan?.(planId);
          return;
        }
        const inviteBtn = e.target.closest('[data-create-invite]');
        if (inviteBtn) {
          this.handlers.onCreateInvite?.(inviteBtn.getAttribute('data-create-invite'));
          return;
        }
        const copyInvBtn = e.target.closest('[data-copy-invite]');
        if (copyInvBtn) {
          this.handlers.onCopyInvite?.(copyInvBtn.getAttribute('data-copy-invite'));
          return;
        }
        const revokeInvBtn = e.target.closest('[data-revoke-invite]');
        if (revokeInvBtn) {
          this.handlers.onRevokeInvite?.(revokeInvBtn.getAttribute('data-revoke-invite'));
          return;
        }
        const roleBtn = e.target.closest('[data-toggle-member-role]');
        if (roleBtn) {
          this.handlers.onToggleMemberRole?.(
            roleBtn.getAttribute('data-toggle-member-role'),
            roleBtn.getAttribute('data-next-role')
          );
          return;
        }
        const removeMemBtn = e.target.closest('[data-remove-member]');
        if (removeMemBtn) {
          this.handlers.onRemoveMember?.(removeMemBtn.getAttribute('data-remove-member'));
          return;
        }
      });

      this.userWrap?.addEventListener('change', (e) => {
        if (e.target?.id === 'cloud-lock-toggle') {
          this.handlers.onTogglePlanLock?.(Boolean(e.target.checked));
        }
      });

      this._attachSwipeToClose();
    }

    _attachSwipeToClose() {
      const handle = this.panel?.querySelector('.sheet-handle-zone');
      if (!handle || !this.panel) return;
      let startY = 0, deltaY = 0, dragging = false;
      handle.addEventListener('touchstart', (e) => {
        if (!e.touches.length) return;
        dragging = true; startY = e.touches[0].clientY; deltaY = 0;
        this.panel.style.transition = 'none';
      }, { passive: true });
      handle.addEventListener('touchmove', (e) => {
        if (!dragging || !e.touches.length) return;
        deltaY = Math.max(0, e.touches[0].clientY - startY);
        this.panel.style.transform = `translateY(${deltaY}px)`;
      }, { passive: true });
      const end = () => {
        if (!dragging) return;
        dragging = false;
        this.panel.style.transition = '';
        this.panel.style.transform = '';
        if (deltaY > 85) this.close();
      };
      handle.addEventListener('touchend', end);
      handle.addEventListener('touchcancel', end);
    }

    _setAuthMode(mode) {
      this.authMode = mode === 'register' ? 'register' : 'login';
      this.modeBtns.forEach((btn) => {
        const active = btn.getAttribute('data-auth-mode') === this.authMode;
        btn.className = active
          ? 'flex-1 py-1.5 rounded-lg text-[13px] font-semibold bg-white text-slate-900 shadow-sm'
          : 'flex-1 py-1.5 rounded-lg text-[13px] font-medium text-slate-600';
      });
      this.nameWrap?.classList.toggle('is-hidden', this.authMode !== 'register');
      if (this.passwordInput) {
        this.passwordInput.setAttribute('autocomplete', this.authMode === 'register' ? 'new-password' : 'current-password');
      }
      if (this.submitBtn) {
        this.submitBtn.textContent = this.authMode === 'register' ? 'Tạo tài khoản & đồng bộ' : 'Đăng nhập';
      }
      this._showAuthError('');
    }

    _switchCloudTab(tab) {
      this.activeTab = ['plans', 'share', 'account'].includes(tab) ? tab : 'plans';
      this.tabBtns.forEach((btn) => {
        const active = btn.getAttribute('data-cloud-tab') === this.activeTab;
        btn.className = active
          ? 'flex-1 py-1.5 rounded-lg text-[13px] font-semibold bg-white text-slate-900 shadow-sm'
          : 'flex-1 py-1.5 rounded-lg text-[13px] font-medium text-slate-600';
      });
      this.panelPlans?.classList.toggle('is-hidden', this.activeTab !== 'plans');
      this.panelShare?.classList.toggle('is-hidden', this.activeTab !== 'share');
      this.panelAccount?.classList.toggle('is-hidden', this.activeTab !== 'account');
      if (this.activeTab === 'share') {
        this.handlers.onLoadShareData?.();
      } else if (this.activeTab === 'plans') {
        this.handlers.onLoadPlansList?.();
      }
    }

    _showAuthError(msg) {
      if (!this.authErrorEl) return;
      this.authErrorEl.textContent = msg || '';
      this.authErrorEl.classList.toggle('is-hidden', !msg);
    }

    async _handleAuthSubmit() {
      const account = this.accountInput?.value.trim() || '';
      const displayName = this.nameInput?.value.trim() || '';
      const password = this.passwordInput?.value || '';
      this._showAuthError('');

      if (!account || !password) {
        this._showAuthError('Vui lòng nhập đầy đủ tài khoản và mật khẩu.');
        return;
      }
      if (this.authMode === 'register' && !displayName) {
        this._showAuthError('Vui lòng nhập tên hiển thị (VD: Mẹ, Bố, Hiếu...).');
        return;
      }

      if (this.submitBtn) {
        this.submitBtn.disabled = true;
        this.submitBtn.textContent = 'Đang xử lý...';
      }
      try {
        if (this.authMode === 'register') {
          await this.handlers.onRegister?.({ account, displayName, password });
        } else {
          await this.handlers.onLogin?.({ account, password });
        }
        this.authForm?.reset();
      } catch (err) {
        this._showAuthError(err.message || 'Không thể đăng nhập.');
      } finally {
        if (this.submitBtn) {
          this.submitBtn.disabled = false;
          this.submitBtn.textContent = this.authMode === 'register' ? 'Tạo tài khoản & đồng bộ' : 'Đăng nhập';
        }
      }
    }

    /**
     * Cấu hình và hiển thị nút "Tiếp tục với Google" (GIS ux_mode: redirect).
     * Chạy mượt trên iPhone 13 PWA standalone, không bị Safari chặn popup.
     * @param {string|null} clientId
     */
    setGoogleClientId(clientId) {
      this.googleClientId = clientId || null;
      if (!this.googleClientId || !this.googleSection) {
        this.googleSection?.classList.add('is-hidden');
        return;
      }
      this.googleSection.classList.remove('is-hidden');
      this._renderGoogleButtonWithRetry(0);
    }

    _renderGoogleButtonWithRetry(attempt = 0) {
      if (!this.googleClientId || !this.googleBtnSlot) return;
      const gsi = global.google?.accounts?.id;
      if (!gsi) {
        if (attempt < 25) {
          setTimeout(() => this._renderGoogleButtonWithRetry(attempt + 1), 200);
        }
        return;
      }

      if (!this.googleInitialized) {
        gsi.initialize({
          client_id: this.googleClientId,
          ux_mode: 'redirect',
          login_uri: `${location.origin}/api/auth/google/callback`
        });
        this.googleInitialized = true;
      }

      const slotWidth = Math.min(335, Math.max(260, (this.googleBtnSlot.clientWidth || 320)));
      this.googleBtnSlot.innerHTML = '';
      gsi.renderButton(this.googleBtnSlot, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
        width: slotWidth,
        locale: 'vi'
      });
    }

    openGuest({ invitePreview = null, mode = 'login' } = {}) {
      if (this.titleEl) this.titleEl.textContent = 'Đồng bộ Cloud & Chia sẻ';
      this.guestWrap?.classList.remove('is-hidden');
      this.userWrap?.classList.add('is-hidden');
      this._setAuthMode(mode);
      if (this.googleClientId) {
        this.googleSection?.classList.remove('is-hidden');
        this._renderGoogleButtonWithRetry(0);
      }

      if (this.inviteBanner) {
        if (invitePreview && invitePreview.valid) {
          const roleLabel = invitePreview.role === 'viewer' ? 'Chỉ xem' : 'Cùng đi chợ (chỉnh sửa)';
          this.inviteBanner.innerHTML = `
            <p class="text-[13px] font-bold text-emerald-900">Lời mời tham gia kế hoạch chung</p>
            <p class="text-[13px] text-emerald-800 mt-0.5">
              <strong>${Formatters.escapeHtml(invitePreview.ownerName)}</strong> mời bạn vào
              <strong>${Formatters.escapeHtml(invitePreview.planTitle)}</strong> (${roleLabel}).
            </p>
            <p class="text-xs text-emerald-700 mt-1">Đăng nhập hoặc tạo tài khoản ngay bên dưới để tham gia.</p>
          `;
          this.inviteBanner.classList.remove('is-hidden');
        } else {
          this.inviteBanner.classList.add('is-hidden');
        }
      }

      this._open();
    }

    openSignedIn({ user, activeTab = 'plans', pendingCount = 0 } = {}) {
      if (this.titleEl) this.titleEl.textContent = 'Tài khoản & Kế hoạch';
      this.guestWrap?.classList.add('is-hidden');
      this.userWrap?.classList.remove('is-hidden');

      if (this.accountNameEl && user) this.accountNameEl.textContent = user.displayName;
      if (this.accountEmailEl && user) this.accountEmailEl.textContent = user.account;
      if (this.accountOutboxEl) {
        this.accountOutboxEl.textContent = pendingCount > 0
          ? `${pendingCount} thay đổi đang chờ đẩy lên Cloud`
          : 'Mọi thay đổi đã đồng bộ mới nhất';
      }

      this._switchCloudTab(activeTab);
      this._open();
    }

    renderPlansList({ owned = [], shared = [], activePlanId = null }) {
      const roleMap = { owner: 'Chủ', editor: 'Cùng đi chợ', viewer: 'Chỉ xem' };
      const renderCard = (plan, allowDelete) => {
        const isCurrent = plan.id === activePlanId;
        const lockIcon = plan.isLocked ? ' · Đã khóa' : '';
        return `
          <div class="border ${isCurrent ? 'border-red-400 bg-red-50/40' : 'border-slate-200 bg-white'} rounded-xl p-3 flex items-center justify-between gap-2">
            <button type="button" data-switch-plan="${Formatters.escapeHtml(plan.id)}" class="flex-1 text-left min-w-0">
              <p class="text-[14px] font-bold text-slate-900 truncate">${Formatters.escapeHtml(plan.title)}</p>
              <p class="text-xs text-slate-500 mt-0.5 num-tabular">
                ${plan.boughtCount || 0}/${plan.itemCount || 0} món · ${Formatters.formatCompactVND(plan.totalBudget)} · ${roleMap[plan.role] || ''}${lockIcon}
              </p>
              ${plan.role !== 'owner' ? `<p class="text-[11px] text-slate-500">Chủ: ${Formatters.escapeHtml(plan.ownerName)}</p>` : ''}
            </button>
            <div class="flex items-center gap-1.5 shrink-0">
              ${isCurrent ? '<span class="px-2 py-0.5 rounded-full bg-red-600 text-white text-[11px] font-bold">Đang mở</span>' : ''}
              ${allowDelete && !isCurrent ? `<button type="button" data-delete-plan="${Formatters.escapeHtml(plan.id)}" class="px-2 py-1 rounded-lg border border-red-200 text-red-700 text-xs font-semibold">Xóa</button>` : ''}
            </div>
          </div>
        `;
      };

      if (this.ownedListEl) {
        this.ownedListEl.innerHTML = owned.length
          ? owned.map((p) => renderCard(p, owned.length > 1)).join('')
          : '<p class="text-xs text-slate-500">Chưa có kế hoạch riêng nào.</p>';
      }
      if (this.sharedListEl) {
        this.sharedListEl.innerHTML = shared.length
          ? shared.map((p) => renderCard(p, false)).join('')
          : '<p class="text-xs text-slate-500">Chưa tham gia kế hoạch chung nào.</p>';
      }
    }

    renderSharePanel({ plan, role, members = [], invites = [], currentUserId = '' }) {
      if (!this.shareContentEl) return;
      if (!plan) {
        this.shareContentEl.innerHTML = '<p class="text-sm text-slate-500">Hãy chọn hoặc tạo 1 kế hoạch Cloud trước.</p>';
        return;
      }

      const isOwner = role === 'owner';
      const roleLabels = { owner: 'Chủ kế hoạch', editor: 'Cùng đi chợ', viewer: 'Chỉ xem' };

      const ownerControls = isOwner ? `
        <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
          <label class="flex items-center justify-between gap-2 cursor-pointer select-none">
            <div>
              <p class="text-[13px] font-bold text-slate-900">Khóa kế hoạch</p>
              <p class="text-xs text-slate-500">Khi bật, người khác chỉ xem, không sửa nhầm</p>
            </div>
            <input id="cloud-lock-toggle" type="checkbox" ${plan.isLocked ? 'checked' : ''} class="w-5 h-5 accent-red-600">
          </label>
        </div>

        <div class="space-y-2">
          <p class="text-[13px] font-bold text-slate-800">Tạo link mời gửi qua Zalo / Messenger</p>
          <div class="grid grid-cols-2 gap-2">
            <button type="button" data-create-invite="editor" class="py-2.5 px-2 rounded-xl bg-red-600 text-white text-[13px] font-semibold">
              + Link Cùng đi chợ
            </button>
            <button type="button" data-create-invite="viewer" class="py-2.5 px-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-[13px] font-semibold">
              + Link Chỉ xem
            </button>
          </div>
          ${invites.length > 0 ? `
            <div class="space-y-1.5 pt-1">
              ${invites.map((inv) => `
                <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50/70 border border-amber-200/80 text-xs">
                  <span class="font-semibold text-amber-900">${inv.role === 'viewer' ? 'Chỉ xem' : 'Cùng đi chợ'} · ${Formatters.escapeHtml(inv.token.slice(0, 8))}…</span>
                  <div class="flex items-center gap-2 shrink-0">
                    <button type="button" data-copy-invite="${Formatters.escapeHtml(inv.token)}" class="font-bold text-slate-800 underline">Copy</button>
                    <button type="button" data-revoke-invite="${Formatters.escapeHtml(inv.token)}" class="font-bold text-red-700">Thu hồi</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
      ` : `
        <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 text-[13px] text-slate-700">
          Vai trò của bạn: <strong>${roleLabels[role] || role}</strong>${plan.isLocked ? ' · Kế hoạch đang bị Chủ khóa chỉnh sửa.' : ''}
        </div>
      `;

      const membersHtml = members.map((m) => {
        const isSelf = m.userId === currentUserId;
        const canManage = isOwner && m.role !== 'owner';
        const nextRole = m.role === 'viewer' ? 'editor' : 'viewer';
        return `
          <div class="flex items-center justify-between gap-2 py-2 border-b border-slate-100 last:border-b-0">
            <div class="min-w-0">
              <p class="text-[14px] font-semibold text-slate-900 truncate">${Formatters.escapeHtml(m.displayName)}${isSelf ? ' (Bạn)' : ''}</p>
              <p class="text-xs text-slate-500 truncate">${Formatters.escapeHtml(m.account)} · ${roleLabels[m.role] || m.role}</p>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              ${canManage ? `<button type="button" data-toggle-member-role="${Formatters.escapeHtml(m.userId)}" data-next-role="${nextRole}" class="px-2 py-1 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700">${nextRole === 'viewer' ? 'Hạ Chỉ xem' : 'Cho sửa'}</button>` : ''}
              ${canManage ? `<button type="button" data-remove-member="${Formatters.escapeHtml(m.userId)}" class="px-2 py-1 rounded-lg bg-red-50 text-red-700 text-xs font-semibold">Gỡ</button>` : ''}
              ${!isOwner && isSelf ? `<button type="button" data-remove-member="${Formatters.escapeHtml(m.userId)}" class="px-2 py-1 rounded-lg bg-red-50 text-red-700 text-xs font-semibold">Rời</button>` : ''}
            </div>
          </div>
        `;
      }).join('');

      this.shareContentEl.innerHTML = `
        <div class="space-y-4">
          ${ownerControls}
          <div>
            <p class="text-[13px] font-bold text-slate-800 mb-1.5">Thành viên (${members.length})</p>
            <div class="bg-white border border-slate-200 rounded-xl px-3">${membersHtml}</div>
          </div>
        </div>
      `;
    }

    _open() {
      this.backdrop?.classList.add('is-open');
      this.backdrop?.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    }

    close() {
      this.backdrop?.classList.remove('is-open');
      this.backdrop?.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    }
  }

  global.AuthSheetController = AuthSheetController;
})(typeof window !== 'undefined' ? window : globalThis);
