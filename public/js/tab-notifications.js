(function (global) {
    'use strict';

    const STORAGE_DESKTOP_KEY = 'stelafunnels_desktop_notifs_enabled';

    const TabNotifications = {
        baseTitle: '',
        lastAppliedTitle: '',
        originalFaviconHref: '',
        unreadCount: 0,
        initializedFetch: false,
        seenIds: new Set(),
        blinkTimer: null,
        blinkToggle: false,
        latestAlertTitle: '',
        isApplyingTitle: false,

        init() {
            this.captureBaseTitle();
            this.captureOriginalFavicon();
            this.hookFetchObserver();
            this.observeBellBadge();
            this.observeTitleChanges();
            this.injectDesktopControlBar();
            this.bindVisibilityListener();
            this.syncFromDomBadge();
        },

        cleanTitleText(raw) {
            return String(raw || '')
                .replace(/^\(\d+\+?\)\s*/, '')
                .replace(/^🔔\s*[^·]+·\s*/i, '')
                .trim();
        },

        captureBaseTitle() {
            const clean = this.cleanTitleText(document.title);
            if (clean) this.baseTitle = clean;
            if (!this.baseTitle) this.baseTitle = 'Stelafunnels | CRM';
        },

        getFaviconLink() {
            return document.querySelector('link[rel="icon"], link[rel="shortcut icon"]');
        },

        captureOriginalFavicon() {
            const link = this.getFaviconLink();
            if (link && link.href && link.dataset.stelaBadged !== '1') {
                this.originalFaviconHref = link.href;
            }
        },

        observeTitleChanges() {
            const titleEl = document.querySelector('title');
            if (!titleEl || typeof MutationObserver === 'undefined') return;
            const obs = new MutationObserver(() => {
                if (this.isApplyingTitle) return;
                if (document.title === this.lastAppliedTitle) return;
                const clean = this.cleanTitleText(document.title);
                if (clean) {
                    this.baseTitle = clean;
                    if (this.unreadCount > 0) {
                        this.applyTabTitle(this.unreadCount);
                    }
                }
            });
            obs.observe(titleEl, { childList: true, characterData: true, subtree: true });
        },

        observeBellBadge() {
            const badge = document.getElementById('notif-bell-badge');
            if (!badge || typeof MutationObserver === 'undefined') return;
            const obs = new MutationObserver(() => {
                this.syncFromDomBadge();
            });
            obs.observe(badge, {
                attributes: true,
                attributeFilter: ['class'],
                childList: true,
                characterData: true,
                subtree: true
            });
        },

        syncFromDomBadge() {
            const badge = document.getElementById('notif-bell-badge');
            if (!badge) return;
            const isHidden = badge.classList.contains('hidden');
            const rawNum = parseInt(String(badge.textContent || '').replace(/\D/g, ''), 10);
            const count = (!isHidden && Number.isFinite(rawNum) && rawNum > 0) ? rawNum : 0;
            this.updateCount(count, false);
        },

        hookFetchObserver() {
            if (typeof global.fetch !== 'function' || global.fetch.__stelaTabNotifHooked) return;
            const originalFetch = global.fetch.bind(global);

            const wrapped = function (input, init) {
                const reqUrl = typeof input === 'string'
                    ? input
                    : (input && typeof input.url === 'string' ? input.url : '');
                const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();

                const promise = originalFetch(input, init);

                if (method === 'GET' && /\/api\/notifications(?:\?|$)/.test(reqUrl)) {
                    promise.then((res) => {
                        if (!res || !res.ok) return;
                        res.clone().json().then((data) => {
                            TabNotifications.handleNotificationsPayload(data);
                        }).catch(() => {});
                    }).catch(() => {});
                }

                return promise;
            };

            wrapped.__stelaTabNotifHooked = true;
            global.fetch = wrapped;
        },

        handleNotificationsPayload(data) {
            if (!data || !data.success) return;
            const items = Array.isArray(data.notifications) ? data.notifications : [];
            const unread = items.filter((n) => !n.is_read);
            const nextCount = Number(data.unreadCount ?? data.counts?.all ?? unread.length) || 0;

            if (!this.initializedFetch) {
                this.initializedFetch = true;
                items.forEach((n) => {
                    if (n && n.id) this.seenIds.add(n.id);
                });
                this.updateCount(nextCount, false);
                return;
            }

            const newArrivals = unread.filter((n) => n && n.id && !this.seenIds.has(n.id));
            items.forEach((n) => {
                if (n && n.id) this.seenIds.add(n.id);
            });

            if (newArrivals.length > 0) {
                const newest = newArrivals[0];
                this.latestAlertTitle = newest.title || 'Nueva notificación';
                this.updateCount(nextCount, true);
                this.maybeSendDesktopNotification(newest, newArrivals.length);
            } else {
                this.updateCount(nextCount, false);
            }
        },

        updateCount(count, hasNewArrival) {
            const safeCount = Math.max(0, Number(count) || 0);
            const prevCount = this.unreadCount;
            this.unreadCount = safeCount;

            this.captureOriginalFavicon();
            this.applyTabTitle(safeCount);
            this.renderFaviconBadge(safeCount);

            if (safeCount === 0) {
                this.stopBlinking();
            } else if (document.hidden && (hasNewArrival || safeCount > prevCount)) {
                this.startBlinking();
            }
        },

        applyTabTitle(count) {
            this.isApplyingTitle = true;
            try {
                const base = this.baseTitle || 'Stelafunnels | CRM';
                const label = count > 0
                    ? `(${count > 99 ? '99+' : count}) ${base}`
                    : base;
                this.lastAppliedTitle = label;
                document.title = label;
            } finally {
                this.isApplyingTitle = false;
            }
        },

        startBlinking() {
            if (this.blinkTimer || !document.hidden || this.unreadCount <= 0) return;
            this.blinkToggle = false;
            this.blinkTimer = setInterval(() => {
                if (!document.hidden || this.unreadCount <= 0) {
                    this.stopBlinking();
                    return;
                }
                this.blinkToggle = !this.blinkToggle;
                this.isApplyingTitle = true;
                try {
                    const countTxt = this.unreadCount > 99 ? '99+' : String(this.unreadCount);
                    const nextTitle = this.blinkToggle
                        ? `🔔 Nueva alerta (${countTxt}) · StelaFunnels`
                        : `(${countTxt}) ${this.baseTitle || 'Stelafunnels | CRM'}`;
                    this.lastAppliedTitle = nextTitle;
                    document.title = nextTitle;
                } finally {
                    this.isApplyingTitle = false;
                }
            }, 1600);
        },

        stopBlinking() {
            if (this.blinkTimer) {
                clearInterval(this.blinkTimer);
                this.blinkTimer = null;
            }
            this.blinkToggle = false;
            this.applyTabTitle(this.unreadCount);
        },

        bindVisibilityListener() {
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden) {
                    this.stopBlinking();
                }
            });
            window.addEventListener('focus', () => {
                this.stopBlinking();
            });
        },

        setFaviconHref(href, isBadged) {
            let link = this.getFaviconLink();
            if (!link) {
                link = document.createElement('link');
                link.rel = 'icon';
                document.head.appendChild(link);
            }
            link.type = isBadged ? 'image/png' : '';
            link.dataset.stelaBadged = isBadged ? '1' : '0';
            link.href = href;
        },

        drawFallbackLogo(ctx, size) {
            const primary = getComputedStyle(document.documentElement)
                .getPropertyValue('--stela-primary')
                .trim() || '#10b981';

            ctx.save();
            ctx.beginPath();
            ctx.arc(size / 2, size / 2, size * 0.46, 0, Math.PI * 2);
            ctx.fillStyle = primary;
            ctx.fill();
            ctx.clip();

            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = size * 0.075;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(-2, size * 0.56);
            ctx.bezierCurveTo(size * 0.25, size * 0.44, size * 0.6, size * 0.47, size * 0.88, size * 0.84);
            ctx.moveTo(-2, size * 0.73);
            ctx.bezierCurveTo(size * 0.22, size * 0.62, size * 0.5, size * 0.66, size * 0.72, size * 0.96);
            ctx.stroke();
            ctx.restore();
        },

        drawBadgeOverlay(ctx, size, count) {
            const text = count > 99 ? '99+' : String(count);
            const r = text.length > 2 ? size * 0.28 : size * 0.25;
            const cx = size - r - 1;
            const cy = r + 1;

            ctx.save();
            ctx.beginPath();
            ctx.arc(cx, cy, r + 2.5, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();

            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fillStyle = '#e11d48';
            ctx.fill();

            ctx.fillStyle = '#ffffff';
            ctx.font = `800 ${text.length > 2 ? 17 : (text.length === 2 ? 20 : 24)}px "Plus Jakarta Sans", Arial, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, cx, cy + 1);
            ctx.restore();
        },

        renderFaviconBadge(count) {
            if (count <= 0) {
                if (this.originalFaviconHref) {
                    this.setFaviconHref(this.originalFaviconHref, false);
                }
                return;
            }

            const size = 64;
            const canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;

            const finalize = () => {
                this.drawBadgeOverlay(ctx, size, count);
                try {
                    this.setFaviconHref(canvas.toDataURL('image/png'), true);
                } catch (e) {}
            };

            if (this.originalFaviconHref) {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                    ctx.clearRect(0, 0, size, size);
                    ctx.drawImage(img, 0, 0, size, size);
                    finalize();
                };
                img.onerror = () => {
                    ctx.clearRect(0, 0, size, size);
                    this.drawFallbackLogo(ctx, size);
                    finalize();
                };
                img.src = this.originalFaviconHref;
            } else {
                this.drawFallbackLogo(ctx, size);
                finalize();
            }
        },

        isDesktopSupported() {
            return typeof global.Notification !== 'undefined';
        },

        isDesktopEnabled() {
            if (!this.isDesktopSupported() || global.Notification.permission !== 'granted') return false;
            try {
                const saved = localStorage.getItem(STORAGE_DESKTOP_KEY);
                return saved !== '0';
            } catch (e) {
                return true;
            }
        },

        maybeSendDesktopNotification(item, arrivalCount) {
            if (!this.isDesktopEnabled()) return;
            if (!document.hidden && document.hasFocus()) return;

            try {
                const title = arrivalCount > 1
                    ? `StelaFunnels · ${arrivalCount} nuevas notificaciones`
                    : (item.title || 'Nueva notificación · StelaFunnels');
                const body = item.body || 'Tienes actividad pendiente en tu CRM.';
                const n = new global.Notification(title, {
                    body,
                    tag: 'stelafunnels-crm-alert',
                    renotify: true
                });
                n.onclick = () => {
                    global.focus();
                    n.close();
                    document.getElementById('btn-notif-bell')?.click();
                };
            } catch (e) {}
        },

        async toggleDesktopNotifications() {
            if (!this.isDesktopSupported()) return;

            if (global.Notification.permission === 'default') {
                const perm = await global.Notification.requestPermission();
                if (perm === 'granted') {
                    try { localStorage.setItem(STORAGE_DESKTOP_KEY, '1'); } catch (e) {}
                    if (typeof global.App?.showToast === 'function') {
                        global.App.showToast('Avisos del navegador activados');
                    }
                }
                this.renderDesktopControlBar();
                return;
            }

            if (global.Notification.permission === 'granted') {
                const next = !this.isDesktopEnabled();
                try { localStorage.setItem(STORAGE_DESKTOP_KEY, next ? '1' : '0'); } catch (e) {}
                if (typeof global.App?.showToast === 'function') {
                    global.App.showToast(next ? 'Avisos de escritorio activados' : 'Avisos de escritorio pausados');
                }
                this.renderDesktopControlBar();
            }
        },

        sendTestDesktopNotification() {
            if (!this.isDesktopEnabled()) return;
            try {
                const n = new global.Notification('StelaFunnels CRM · Aviso de prueba', {
                    body: 'Así recibirás alertas de nuevos leads y mensajes incluso estando en otra pestaña.',
                    tag: 'stelafunnels-test-alert'
                });
                n.onclick = () => {
                    global.focus();
                    n.close();
                };
            } catch (e) {}
        },

        injectDesktopControlBar() {
            const dropdown = document.getElementById('notif-dropdown');
            if (!dropdown || document.getElementById('notif-desktop-bar')) return;

            const bar = document.createElement('div');
            bar.id = 'notif-desktop-bar';
            bar.className = 'px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]';
            dropdown.appendChild(bar);
            this.renderDesktopControlBar();
        },

        renderDesktopControlBar() {
            const bar = document.getElementById('notif-desktop-bar');
            if (!bar) return;

            if (!this.isDesktopSupported()) {
                bar.innerHTML = '<span class="text-slate-400">Contador activo en la pestaña del navegador</span>';
                return;
            }

            const perm = global.Notification.permission;
            if (perm === 'denied') {
                bar.innerHTML = '<span class="text-slate-400">Avisos bloqueados en ajustes del navegador (pestaña activa)</span>';
                return;
            }

            if (perm === 'default') {
                bar.innerHTML = `
                    <span class="text-slate-500 font-medium">¿Recibir avisos si estás en otra pestaña?</span>
                    <button type="button" onclick="TabNotifications.toggleDesktopNotifications()"
                        class="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-extrabold transition-colors shrink-0">
                        Activar avisos
                    </button>
                `;
                return;
            }

            const active = this.isDesktopEnabled();
            bar.innerHTML = `
                <span class="text-slate-600 font-semibold flex items-center gap-1.5">
                    <span class="w-2 h-2 rounded-full ${active ? 'bg-emerald-500' : 'bg-slate-300'}"></span>
                    <span>Avisos escritorio: ${active ? 'Activos' : 'Pausados'}</span>
                </span>
                <div class="flex items-center gap-1.5 shrink-0">
                    ${active ? '<button type="button" onclick="TabNotifications.sendTestDesktopNotification()" class="px-2 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold">Probar</button>' : ''}
                    <button type="button" onclick="TabNotifications.toggleDesktopNotifications()"
                        class="px-2.5 py-1 rounded-lg ${active ? 'bg-slate-200/80 hover:bg-slate-200 text-slate-700' : 'bg-emerald-600 hover:bg-emerald-700 text-white'} text-[10px] font-extrabold transition-colors">
                        ${active ? 'Pausar' : 'Activar'}
                    </button>
                </div>
            `;
        }
    };

    global.TabNotifications = TabNotifications;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => TabNotifications.init());
    } else {
        TabNotifications.init();
    }
})(window);