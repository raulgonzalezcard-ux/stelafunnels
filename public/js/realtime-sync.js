(function (global) {
    'use strict';

    const RealtimeSync = {
        es: null,
        connected: false,
        bootTimer: null,
        leadSyncTimer: null,
        notifSyncTimer: null,
        msgSyncTimer: null,
        pendingNewLead: false,
        suppressOwnToastUntil: 0,
        lastKnownLeadIds: null,

        init() {
            this.bindLocalCreateDetector();
            this.watchSessionAndConnect();
            window.addEventListener('beforeunload', () => this.disconnect());
        },

        bindLocalCreateDetector() {
            document.addEventListener('submit', (e) => {
                if (e.target && e.target.id === 'lead-interactive-form') {
                    this.suppressOwnToastUntil = Date.now() + 4000;
                }
            }, true);
        },

        watchSessionAndConnect() {
            const check = () => {
                const tenantId = global.currentUser && global.currentUser.tenantId;
                if (tenantId) {
                    if (!this.es) this.connect();
                } else if (this.es) {
                    this.disconnect();
                }
            };
            check();
            this.bootTimer = setInterval(check, 2000);
        },

        connect() {
            if (typeof global.EventSource === 'undefined' || this.es) return;

            try {
                const es = new global.EventSource('/api/realtime/stream');
                this.es = es;

                es.addEventListener('connected', () => {
                    this.connected = true;
                    this.snapshotLeadIds();
                });

                es.addEventListener('lead_changed', (ev) => {
                    let data = {};
                    try { data = JSON.parse(ev.data || '{}'); } catch (e) {}
                    if (data.op === 'INSERT') {
                        this.pendingNewLead = true;
                    }
                    this.scheduleLeadsRefresh();
                    this.scheduleNotificationsRefresh();
                });

                es.addEventListener('notification', () => {
                    this.scheduleNotificationsRefresh();
                });

                es.addEventListener('message', () => {
                    this.scheduleNotificationsRefresh();
                    this.scheduleConversationsRefresh();
                });

                es.onerror = () => {
                    this.connected = false;
                    if (!global.currentUser || !global.currentUser.tenantId) {
                        this.disconnect();
                    }
                };
            } catch (err) {
                this.es = null;
            }
        },

        disconnect() {
            this.connected = false;
            if (this.es) {
                try { this.es.close(); } catch (e) {}
                this.es = null;
            }
        },

        snapshotLeadIds() {
            const leads = Array.isArray(global.Store?.leads) ? global.Store.leads : [];
            this.lastKnownLeadIds = new Set(leads.map((l) => l.id));
        },

        scheduleNotificationsRefresh() {
            clearTimeout(this.notifSyncTimer);
            this.notifSyncTimer = setTimeout(() => {
                if (!global.currentUser?.tenantId) return;
                if (typeof global.NotificationsUI?.load === 'function') {
                    global.NotificationsUI.load(false);
                }
            }, 300);
        },

        scheduleLeadsRefresh() {
            clearTimeout(this.leadSyncTimer);
            this.leadSyncTimer = setTimeout(() => this.runLeadsRefresh(), 350);
        },

        async runLeadsRefresh() {
            if (!global.currentUser?.tenantId || typeof global.App?.fetchLeads !== 'function') return;

            // Nunca interrumpir un drag & drop activo en el Kanban
            if (global.Store?.draggingLeadId) {
                this.leadSyncTimer = setTimeout(() => this.runLeadsRefresh(), 1200);
                return;
            }

            const prevIds = this.lastKnownLeadIds
                ? new Set(this.lastKnownLeadIds)
                : new Set((global.Store?.leads || []).map((l) => l.id));

            const wasNewLeadEvent = this.pendingNewLead;
            this.pendingNewLead = false;

            await global.App.fetchLeads();

            const nextLeads = Array.isArray(global.Store?.leads) ? global.Store.leads : [];
            const addedLeads = nextLeads.filter((l) => l && l.id && !prevIds.has(l.id));
            this.lastKnownLeadIds = new Set(nextLeads.map((l) => l.id));

            const view = global.Store?.currentView;
            if (view === 'pipeline' && typeof global.App.renderPipelineBoard === 'function') {
                global.App.renderPipelineBoard();
            } else if (view === 'contacts' && typeof global.App.renderContactsTable === 'function') {
                global.App.renderContactsTable();
            } else if (view === 'dashboard' && typeof global.App.renderDashboardView === 'function') {
                global.App.renderDashboardView();
            }

            if ((wasNewLeadEvent || addedLeads.length > 0) && Date.now() > this.suppressOwnToastUntil) {
                const newest = addedLeads[0];
                if (newest && typeof global.App?.showToast === 'function') {
                    global.App.showToast(`Nueva oportunidad: ${newest.name || 'Nuevo lead'}`);
                }
            }
        },

        scheduleConversationsRefresh() {
            clearTimeout(this.msgSyncTimer);
            this.msgSyncTimer = setTimeout(async () => {
                if (!global.currentUser?.tenantId) return;
                if (global.Store?.currentView !== 'conversations') return;
                if (typeof global.ConversationsUI?.load !== 'function') return;

                const input = document.getElementById('conv-text-input');
                const draft = input ? input.value : '';
                const wasFocused = input && document.activeElement === input;

                try {
                    await global.ConversationsUI.load();
                } catch (e) {}

                if (input && draft && input.value !== draft) {
                    input.value = draft;
                    if (wasFocused) input.focus();
                }
            }, 350);
        }
    };

    global.RealtimeSync = RealtimeSync;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => RealtimeSync.init());
    } else {
        RealtimeSync.init();
    }
})(window);