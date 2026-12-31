/**
 * Dịch vụ đồng bộ Cloud đa thiết bị (Cloudflare D1 + Durable Objects WebSocket Realtime).
 * - Quản lý Auth (đăng ký, đăng nhập, đăng xuất, khôi phục phiên cookie HttpOnly).
 * - Quản lý nhiều kế hoạch (Riêng & Chia sẻ chung), link mời & phân quyền RBAC.
 * - Offline-First Outbox Queue lưu trong localStorage: khi mất mạng vẫn thao tác mượt,
 *   khi có mạng tự đẩy lên Cloud và nhận cập nhật tức thì (<1s) qua WebSocket.
 */
(function (global) {
  'use strict';

  const OUTBOX_KEY = 'agtm_outbox_v1';

  class CloudSyncService {
    constructor(callbacks = {}) {
      this.callbacks = callbacks; // onEvent, onPresence, onConnectionChange, onOutboxChange
      this.ws = null;
      this.wsPlanId = null;
      this.wsClosingManually = false;
      this.wsReconnectAttempt = 0;
      this.wsReconnectTimer = null;
      this.wsPingTimer = null;
      this.wsConnected = false;
      this.onlineCount = 0;
      this.flushing = false;
      this.outbox = this._loadOutbox();
    }

    /* ======================================================================
       HTTP Helper (cùng origin https://app-go-to-market.pages.dev -> cookie HttpOnly tự gửi)
       ====================================================================== */

    async _request(path, options = {}) {
      const fetchOpts = {
        method: options.method || 'GET',
        credentials: 'include',
        headers: {
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.headers || {})
        }
      };
      if (options.body !== undefined) {
        fetchOpts.body = JSON.stringify(options.body);
      }

      const res = await fetch(path, fetchOpts);
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (!res.ok) {
        const err = new Error(data?.error || `Lỗi kết nối (${res.status})`);
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    }

    /* ======================================================================
       Auth API
       ====================================================================== */

    async getMe() {
      try {
        const data = await this._request('/api/auth/me');
        return data?.user || null;
      } catch {
        return null;
      }
    }

    async getAuthConfig() {
      try {
        return await this._request('/api/auth/config');
      } catch {
        return { googleClientId: null };
      }
    }

    async register({ account, displayName, password }) {
      const data = await this._request('/api/auth/register', {
        method: 'POST',
        body: { account, displayName, password }
      });
      return data.user;
    }

    async login({ account, password }) {
      const data = await this._request('/api/auth/login', {
        method: 'POST',
        body: { account, password }
      });
      return data.user;
    }

    async logout() {
      this.disconnectWebSocket();
      try {
        await this._request('/api/auth/logout', { method: 'POST' });
      } catch {
        // Bỏ qua lỗi mạng khi đăng xuất cục bộ
      }
    }

    /* ======================================================================
       Plans & Sharing API
       ====================================================================== */

    async listPlans() {
      return this._request('/api/plans');
    }

    async createPlan(payload) {
      return this._request('/api/plans', { method: 'POST', body: payload });
    }

    async updatePlan(planId, payload) {
      return this._request(`/api/plans/${encodeURIComponent(planId)}`, {
        method: 'PATCH',
        body: payload
      });
    }

    async deletePlan(planId) {
      return this._request(`/api/plans/${encodeURIComponent(planId)}`, {
        method: 'DELETE'
      });
    }

    async syncPlan(planId, since = null) {
      const q = since ? `?since=${encodeURIComponent(since)}` : '';
      return this._request(`/api/plans/${encodeURIComponent(planId)}/sync${q}`);
    }

    async pushBatch(planId, operations) {
      return this._request(`/api/plans/${encodeURIComponent(planId)}/sync-batch`, {
        method: 'POST',
        body: { operations }
      });
    }

    async createInvite(planId, role = 'editor') {
      return this._request(`/api/plans/${encodeURIComponent(planId)}/invites`, {
        method: 'POST',
        body: { role }
      });
    }

    async listInvites(planId) {
      return this._request(`/api/plans/${encodeURIComponent(planId)}/invites`);
    }

    async revokeInvite(planId, token) {
      return this._request(`/api/plans/${encodeURIComponent(planId)}/invites/${encodeURIComponent(token)}`, {
        method: 'DELETE'
      });
    }

    async previewInvite(token) {
      return this._request(`/api/invites/${encodeURIComponent(token)}`);
    }

    async acceptInvite(token) {
      return this._request(`/api/invites/${encodeURIComponent(token)}/accept`, {
        method: 'POST'
      });
    }

    async listMembers(planId) {
      return this._request(`/api/plans/${encodeURIComponent(planId)}/members`);
    }

    async updateMemberRole(planId, userId, role) {
      return this._request(`/api/plans/${encodeURIComponent(planId)}/members/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: { role }
      });
    }

    async removeMember(planId, userId) {
      return this._request(`/api/plans/${encodeURIComponent(planId)}/members/${encodeURIComponent(userId)}`, {
        method: 'DELETE'
      });
    }

    /* ======================================================================
       Offline-First Outbox Queue (localStorage)
       ====================================================================== */

    _loadOutbox() {
      try {
        const raw = global.localStorage.getItem(OUTBOX_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }

    _saveOutbox() {
      try {
        global.localStorage.setItem(OUTBOX_KEY, JSON.stringify(this.outbox));
      } catch {
        // Ignore quota errors
      }
      if (typeof this.callbacks.onOutboxChange === 'function') {
        this.callbacks.onOutboxChange(this.outbox.length);
      }
    }

    getPendingCount(planId = null) {
      if (!planId) return this.outbox.length;
      return this.outbox.filter((op) => op.planId === planId).length;
    }

    enqueueOperation(planId, op) {
      if (!planId || !op) return;
      // Hợp nhất thao tác trùng lặp trên cùng 1 món để hàng đợi luôn gọn
      if (op.type === 'replace_all') {
        this.outbox = this.outbox.filter((entry) => entry.planId !== planId);
      } else if (op.type === 'upsert' && op.item?.id) {
        this.outbox = this.outbox.filter(
          (entry) => !(entry.planId === planId && entry.type === 'upsert' && entry.item?.id === op.item.id)
        );
      } else if (op.type === 'delete' && op.id) {
        this.outbox = this.outbox.filter(
          (entry) => !(entry.planId === planId && (entry.item?.id === op.id || entry.id === op.id))
        );
      }
      this.outbox.push({ ...op, planId, queuedAt: new Date().toISOString() });
      this._saveOutbox();
    }

    clearOutboxForPlan(planId) {
      this.outbox = this.outbox.filter((op) => op.planId !== planId);
      this._saveOutbox();
    }

    /**
     * Đẩy toàn bộ thay đổi đang chờ trong hàng đợi của kế hoạch lên Cloud D1.
     * @param {string} planId
     * @returns {Promise<Object|null>}
     */
    async flushOutbox(planId) {
      if (!planId || this.flushing || !navigator.onLine) return null;
      const pending = this.outbox.filter((op) => op.planId === planId);
      if (pending.length === 0) return null;

      this.flushing = true;
      try {
        const res = await this.pushBatch(planId, pending);
        // Chỉ xóa đúng số lượng thao tác đã gửi thành công (tránh mất thao tác mới bấm trong lúc đang đẩy)
        const sentSet = new Set(pending);
        this.outbox = this.outbox.filter((op) => !sentSet.has(op));
        this._saveOutbox();
        return res;
      } finally {
        this.flushing = false;
      }
    }

    /* ======================================================================
       Realtime WebSocket Client (<1s via Cloudflare Durable Object PlanRoomDO)
       ====================================================================== */

    connectWebSocket(planId) {
      if (!planId) return;
      if (this.ws && this.wsPlanId === planId && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      this.disconnectWebSocket();

      this.wsPlanId = planId;
      this.wsClosingManually = false;

      if (!navigator.onLine || (location.protocol !== 'https:' && location.protocol !== 'http:')) {
        return;
      }

      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${location.host}/ws/plans/${encodeURIComponent(planId)}`;

      try {
        const ws = new WebSocket(wsUrl);
        this.ws = ws;

        ws.addEventListener('open', () => {
          this.wsConnected = true;
          this.wsReconnectAttempt = 0;
          this._notifyConnection();
          this._startPing();
        });

        ws.addEventListener('message', (event) => {
          try {
            const payload = JSON.parse(event.data);
            if (!payload || payload.type === 'pong') return;
            if (payload.type === 'presence') {
              this.onlineCount = Number(payload.onlineCount) || 1;
              if (typeof this.callbacks.onPresence === 'function') {
                this.callbacks.onPresence(payload);
              }
              this._notifyConnection();
              return;
            }
            if (typeof this.callbacks.onEvent === 'function') {
              this.callbacks.onEvent(payload);
            }
          } catch {
            // Bỏ qua frame lỗi
          }
        });

        ws.addEventListener('close', () => {
          this._stopPing();
          this.wsConnected = false;
          this.ws = null;
          this._notifyConnection();
          if (!this.wsClosingManually && this.wsPlanId && navigator.onLine) {
            this._scheduleReconnect(this.wsPlanId);
          }
        });

        ws.addEventListener('error', () => {
          // 'close' event sẽ tự kích hoạt reconnect
        });
      } catch {
        this.wsConnected = false;
        this._notifyConnection();
      }
    }

    disconnectWebSocket() {
      this.wsClosingManually = true;
      this.wsPlanId = null;
      this._stopPing();
      if (this.wsReconnectTimer) {
        clearTimeout(this.wsReconnectTimer);
        this.wsReconnectTimer = null;
      }
      if (this.ws) {
        try {
          this.ws.close(1000, 'Client disconnect');
        } catch {
          // Ignore
        }
        this.ws = null;
      }
      this.wsConnected = false;
      this.onlineCount = 0;
      this._notifyConnection();
    }

    _startPing() {
      this._stopPing();
      this.wsPingTimer = setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25000);
    }

    _stopPing() {
      if (this.wsPingTimer) {
        clearInterval(this.wsPingTimer);
        this.wsPingTimer = null;
      }
    }

    _scheduleReconnect(planId) {
      if (this.wsReconnectTimer) clearTimeout(this.wsReconnectTimer);
      const delay = Math.min(15000, Math.round(1500 * Math.pow(1.6, this.wsReconnectAttempt)));
      this.wsReconnectAttempt += 1;
      this.wsReconnectTimer = setTimeout(() => {
        if (!this.wsClosingManually && this.wsPlanId === planId) {
          this.connectWebSocket(planId);
        }
      }, delay);
    }

    _notifyConnection() {
      if (typeof this.callbacks.onConnectionChange === 'function') {
        this.callbacks.onConnectionChange({
          connected: this.wsConnected,
          onlineCount: this.onlineCount,
          pendingCount: this.outbox.length
        });
      }
    }
  }

  global.CloudSyncService = CloudSyncService;
})(typeof window !== 'undefined' ? window : globalThis);
