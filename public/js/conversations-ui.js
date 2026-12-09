const ConversationsUI = {
    conversations: [],
    linkedPages: [],
    metaConnected: false,
    resendConfigured: false,
    activeLeadId: null,
    activeLead: null,
    messages: [],
    messengerWindowOpen: false,
    activeChannel: 'note',
    filterMode: 'all',
    pollTimer: null,
    isLoadingMessages: false,

    esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

    toast(msg) {
        if (typeof App !== 'undefined' && typeof App.showToast === 'function') {
            App.showToast(msg);
        }
    },

    formatTime(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        const now = new Date();
        const sameDay = d.toDateString() === now.toDateString();
        if (sameDay) {
            return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
        }
        return d.toLocaleString('es-ES', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit'
        });
    },

    showFeedback(msg, type = 'error') {
        const box = document.getElementById('conv-feedback-box');
        if (!box) return;
        if (type === 'success') {
            box.className = 'px-3 py-2 rounded-xl text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200';
        } else if (type === 'warning') {
            box.className = 'px-3 py-2 rounded-xl text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200';
        } else {
            box.className = 'px-3 py-2 rounded-xl text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200';
        }
        box.textContent = msg;
        box.classList.remove('hidden');
    },

    hideFeedback() {
        document.getElementById('conv-feedback-box')?.classList.add('hidden');
    },

    startPolling() {
        if (this.pollTimer) return;
        this.pollTimer = setInterval(async () => {
            if (typeof Store === 'undefined' || Store.currentView !== 'conversations') return;
            await this.load({ silent: true });
        }, 8000);
    },

    async load(opts = {}) {
        const listBox = document.getElementById('conv-list-dom');
        if (listBox && !opts.silent && this.conversations.length === 0) {
            listBox.innerHTML = '<div class="p-6 text-center text-xs text-slate-400">Cargando conversaciones...</div>';
        }

        try {
            const res = await fetch('/api/conversations');
            const data = await res.json();
            if (!data.success) {
                if (listBox && !opts.silent) {
                    listBox.innerHTML = `<div class="p-6 text-center text-xs text-rose-600 font-semibold">${this.esc(data.error || 'Error cargando conversaciones.')}</div>`;
                }
                return;
            }

            this.conversations = Array.isArray(data.conversations) ? data.conversations : [];
            this.linkedPages = Array.isArray(data.linkedPages) ? data.linkedPages : [];
            this.metaConnected = Boolean(data.metaConnected);
            this.resendConfigured = Boolean(data.resendConfigured);

            this.renderPageStatusBar();
            this.renderList();
            this.startPolling();

            if (this.conversations.length === 0) {
                this.activeLeadId = null;
                this.activeLead = null;
                this.messages = [];
                this.renderEmptyThread();
                if (typeof lucide !== 'undefined') lucide.createIcons();
                return;
            }

            const targetId = (this.activeLeadId && this.conversations.some((c) => c.id === this.activeLeadId))
                ? this.activeLeadId
                : this.conversations[0].id;

            await this.selectConversation(targetId, {
                skipHistory: true,
                silent: Boolean(opts.silent),
                keepChannel: Boolean(opts.silent && targetId === this.activeLeadId)
            });
        } catch (err) {
            console.error('Error cargando conversaciones:', err);
            if (listBox && !opts.silent) {
                listBox.innerHTML = '<div class="p-6 text-center text-xs text-rose-600 font-semibold">Error de conexión con el servidor.</div>';
            }
        }
    },

    setFilter(mode) {
        this.filterMode = mode;
        ['all', 'messenger', 'unread'].forEach((m) => {
            const btn = document.getElementById(`conv-filter-${m}`);
            if (!btn) return;
            btn.className = m === mode
                ? 'px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-slate-900 text-white transition-all'
                : 'px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-all';
        });
        this.renderList();
    },

    renderPageStatusBar() {
        const bar = document.getElementById('conv-messenger-bar');
        if (!bar) return;

        if (!this.metaConnected) {
            bar.innerHTML = `
                <div class="flex items-center justify-between gap-2">
                    <span class="text-[10px] font-bold text-slate-500 truncate">Meta sin conectar</span>
                    <button type="button" onclick="window.location.href='/auth/facebook'" class="text-[10px] font-extrabold text-blue-600 hover:underline shrink-0">Conectar Meta</button>
                </div>`;
            return;
        }

        if (this.linkedPages.length === 0) {
            bar.innerHTML = `
                <div class="flex items-center justify-between gap-2">
                    <span class="text-[10px] font-bold text-amber-700 truncate">Sin Página vinculada a Messenger</span>
                    <button type="button" onclick="ConversationsUI.openPageLinker()" class="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold shrink-0">Vincular Página</button>
                </div>`;
            return;
        }

        const pageNames = this.linkedPages.map((p) => p.page_name || p.page_id).join(', ');
        bar.innerHTML = `
            <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] font-bold text-emerald-700 truncate flex items-center gap-1.5" title="${this.esc(pageNames)}">
                    <span class="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
                    <span class="truncate">Messenger: ${this.esc(pageNames)}</span>
                </span>
                <button type="button" onclick="ConversationsUI.openPageLinker()" class="text-[10px] font-bold text-slate-500 hover:text-slate-900 shrink-0">Cambiar</button>
            </div>`;
    },

    renderList() {
        const listBox = document.getElementById('conv-list-dom');
        if (!listBox) return;

        const q = (document.getElementById('conv-search-input')?.value || '').trim().toLowerCase();
        const filtered = this.conversations.filter((c) => {
            if (this.filterMode === 'messenger' && !c.messenger_psid) return false;
            if (this.filterMode === 'unread' && Number(c.unread_count || 0) <= 0) return false;
            if (!q) return true;
            const hay = `${c.name || ''} ${c.email || ''} ${c.phone || ''} ${c.source || ''} ${c.last_message_body || ''}`.toLowerCase();
            return hay.includes(q);
        });

        if (filtered.length === 0) {
            listBox.innerHTML = '<div class="p-6 text-center text-xs text-slate-400">No hay conversaciones con ese filtro.</div>';
            return;
        }

        listBox.innerHTML = filtered.map((c) => {
            const isAct = c.id === this.activeLeadId;
            const unread = Number(c.unread_count || 0);
            const hasMessenger = Boolean(c.messenger_psid);
            const lastText = c.last_message_body || c.source || 'Lead sin mensajes aún';
            const timeLabel = this.formatTime(c.last_message_created_at || c.last_message_at || c.created_at);
            const channelTag = c.last_message_channel === 'messenger'
                ? '<span class="text-[9px] font-extrabold text-blue-600">Messenger</span>'
                : c.last_message_channel === 'email'
                    ? '<span class="text-[9px] font-extrabold text-indigo-600">Email</span>'
                    : c.last_message_channel === 'whatsapp'
                        ? '<span class="text-[9px] font-extrabold text-emerald-600">WhatsApp</span>'
                        : c.last_message_channel === 'note'
                            ? '<span class="text-[9px] font-extrabold text-amber-600">Nota</span>'
                            : `<span class="text-[9px] font-bold text-slate-400">${this.esc(c.source || 'Lead')}</span>`;

            return `
                <div onclick="ConversationsUI.selectConversation('${c.id}')"
                     class="p-3 cursor-pointer transition-all ${isAct ? 'border-l-4 stela-border-accent bg-white shadow-sm' : 'bg-slate-50/40 hover:bg-white'}">
                    <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center gap-1.5 min-w-0">
                            ${hasMessenger ? '<span class="w-2 h-2 rounded-full bg-[#0084ff] shrink-0" title="Conectado por Facebook Messenger"></span>' : ''}
                            <h4 class="text-xs font-extrabold text-slate-900 truncate">${this.esc(c.name || 'Sin nombre')}</h4>
                        </div>
                        <span class="text-[10px] text-slate-400 shrink-0">${this.esc(timeLabel)}</span>
                    </div>
                    <div class="flex items-center justify-between gap-2 mt-1">
                        <p class="text-[11px] text-slate-500 truncate">${this.esc(lastText)}</p>
                        ${unread > 0 ? `<span class="px-1.5 py-0.5 rounded-full bg-blue-600 text-white text-[9px] font-black shrink-0">${unread}</span>` : ''}
                    </div>
                    <div class="mt-1 flex items-center justify-between">
                        ${channelTag}
                        <span class="text-[9px] text-slate-400 truncate max-w-[120px]">${this.esc(c.phone || c.email || '')}</span>
                    </div>
                </div>`;
        }).join('');
    },

    async selectConversation(leadId, opts = {}) {
        if (!leadId) return;
        this.activeLeadId = leadId;

        if (!opts.skipHistory && typeof Store !== 'undefined' && Store.currentView === 'conversations' && typeof App !== 'undefined') {
            App.updateUrl('conversations', leadId, true);
        }

        if (!opts.silent) {
            this.hideFeedback();
            this.renderList();
        }

        try {
            const res = await fetch(`/api/conversations/${encodeURIComponent(leadId)}/messages`);
            const data = await res.json();
            if (!data.success) {
                if (!opts.silent) this.showFeedback(data.error || 'No se pudo cargar el historial.');
                return;
            }

            this.activeLead = data.lead;
            this.messages = Array.isArray(data.messages) ? data.messages : [];
            this.messengerWindowOpen = Boolean(data.messengerWindowOpen);

            const convItem = this.conversations.find((c) => c.id === leadId);
            if (convItem) convItem.unread_count = 0;

            if (!opts.keepChannel) {
                if (this.activeLead.messenger_psid) this.setChannel('messenger', true);
                else if (this.activeLead.email) this.setChannel('email', true);
                else if (this.activeLead.phone) this.setChannel('whatsapp', true);
                else this.setChannel('note', true);
            } else {
                this.renderChannelButtons();
            }

            this.renderList();
            this.renderThreadHeader();
            this.renderMessages(opts.silent);
            if (typeof lucide !== 'undefined') lucide.createIcons();
        } catch (err) {
            console.error('Error cargando mensajes:', err);
        }
    },

    renderEmptyThread() {
        const nameEl = document.getElementById('conv-header-name');
        const subEl = document.getElementById('conv-header-sub');
        const avatarEl = document.getElementById('conv-header-avatar');
        const box = document.getElementById('conv-messages-box');

        if (nameEl) nameEl.textContent = 'Sin conversaciones';
        if (subEl) subEl.textContent = 'Cuando llegue un lead o un mensaje de Facebook Messenger aparecerá aquí.';
        if (avatarEl) avatarEl.textContent = '—';
        if (box) {
            box.innerHTML = '<div class="my-auto text-center text-xs text-slate-400 p-8">Todavía no hay mensajes registrados.</div>';
        }
    },

    renderThreadHeader() {
        const lead = this.activeLead;
        if (!lead) return;

        const nameEl = document.getElementById('conv-header-name');
        const subEl = document.getElementById('conv-header-sub');
        const avatarEl = document.getElementById('conv-header-avatar');
        const badgesEl = document.getElementById('conv-header-badges');

        if (nameEl) nameEl.textContent = lead.name || 'Contacto';
        if (subEl) {
            const parts = [lead.source || 'CRM'];
            if (lead.phone) parts.push(lead.phone);
            if (lead.email) parts.push(lead.email);
            subEl.textContent = parts.join(' · ');
        }
        if (avatarEl) {
            const pic = lead.custom_data?._messenger_avatar;
            if (pic) {
                avatarEl.innerHTML = `<img src="${this.esc(pic)}" alt="" class="w-full h-full object-cover rounded-xl">`;
            } else {
                avatarEl.textContent = (lead.name || 'L').trim().charAt(0).toUpperCase();
            }
        }
        if (badgesEl) {
            const pills = [];
            if (lead.messenger_psid) {
                pills.push(
                    this.messengerWindowOpen
                        ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">Messenger · Ventana 24h activa</span>'
                        : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">Messenger · +24h (usa Email/WA)</span>'
                );
            }
            badgesEl.innerHTML = pills.join('');
        }
    },

    setChannel(channel, silent = false) {
        this.activeChannel = channel;
        if (!silent) this.hideFeedback();
        this.renderChannelButtons();

        const subjWrap = document.getElementById('conv-subject-wrap');
        const input = document.getElementById('conv-text-input');
        const sendLabel = document.getElementById('conv-send-label');

        if (subjWrap) subjWrap.classList.toggle('hidden', channel !== 'email');

        const placeholders = {
            messenger: 'Escribe tu respuesta para Facebook Messenger...',
            email: 'Escribe el correo que se enviará al lead vía Resend...',
            whatsapp: 'Escribe el mensaje (se guardará en el historial y abrirá WhatsApp)...',
            note: 'Escribe una nota interna privada (solo visible para tu equipo)...'
        };
        const btnLabels = {
            messenger: 'Enviar Messenger',
            email: 'Enviar Email',
            whatsapp: 'Abrir WhatsApp',
            note: 'Guardar Nota'
        };

        if (input) input.placeholder = placeholders[channel] || 'Escribe tu mensaje...';
        if (sendLabel) sendLabel.textContent = btnLabels[channel] || 'Enviar';

        if (!silent && this.activeLead) {
            if (channel === 'messenger' && !this.activeLead.messenger_psid) {
                this.showFeedback('Este contacto aún no ha iniciado conversación por Facebook Messenger. Usa Email, WhatsApp o Nota interna.', 'warning');
            } else if (channel === 'messenger' && !this.messengerWindowOpen) {
                this.showFeedback('Han pasado más de 24h desde el último mensaje del usuario en Messenger. Meta puede bloquear la respuesta; si falla, continúa por Email o WhatsApp.', 'warning');
            } else if (channel === 'email' && !this.activeLead.email) {
                this.showFeedback('Este contacto no tiene correo electrónico registrado.', 'warning');
            } else if (channel === 'whatsapp' && !this.activeLead.phone) {
                this.showFeedback('Este contacto no tiene teléfono registrado para WhatsApp.', 'warning');
            }
        }
    },

    renderChannelButtons() {
        const channels = [
            { id: 'messenger', activeCls: 'bg-[#0084ff] text-white border-[#0084ff]' },
            { id: 'email', activeCls: 'bg-indigo-600 text-white border-indigo-600' },
            { id: 'whatsapp', activeCls: 'bg-emerald-600 text-white border-emerald-600' },
            { id: 'note', activeCls: 'bg-amber-500 text-white border-amber-500' }
        ];

        channels.forEach(({ id, activeCls }) => {
            const btn = document.getElementById(`conv-ch-${id}`);
            if (!btn) return;
            const isAct = this.activeChannel === id;
            btn.className = isAct
                ? `px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-all flex items-center gap-1.5 ${activeCls}`
                : 'px-2.5 py-1.5 rounded-lg text-[11px] font-bold border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-all flex items-center gap-1.5';
        });
    },

    renderMessages(preserveScroll = false) {
        const box = document.getElementById('conv-messages-box');
        if (!box) return;

        const wasAtBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;

        if (this.messages.length === 0) {
            box.innerHTML = `
                <div class="my-auto text-center max-w-xs mx-auto p-6 bg-white/80 border border-dashed border-slate-300 rounded-2xl space-y-1.5">
                    <p class="text-xs font-extrabold text-slate-700">Sin mensajes todavía</p>
                    <p class="text-[11px] text-slate-500">Elige un canal abajo (Messenger, Email, WhatsApp o Nota) para iniciar el seguimiento con este contacto.</p>
                </div>`;
            return;
        }

        const channelLabels = {
            messenger: 'Messenger',
            email: 'Email',
            whatsapp: 'WhatsApp',
            note: 'Nota interna'
        };

        box.innerHTML = this.messages.map((m) => {
            const isInbound = m.direction === 'inbound';
            const isNote = m.channel === 'note';
            const isFailed = m.status === 'failed';
            const chLabel = channelLabels[m.channel] || m.channel;
            const attachments = Array.isArray(m.metadata?.attachments) ? m.metadata.attachments : [];

            let bubbleCls = '';
            if (isNote) {
                bubbleCls = 'bg-amber-50 text-amber-950 border border-amber-300 border-dashed rounded-2xl';
            } else if (isInbound) {
                bubbleCls = 'bg-white text-slate-800 border border-slate-200 rounded-2xl rounded-tl-none';
            } else if (m.channel === 'messenger') {
                bubbleCls = 'bg-[#0084ff] text-white rounded-2xl rounded-tr-none';
            } else if (m.channel === 'whatsapp') {
                bubbleCls = 'bg-emerald-600 text-white rounded-2xl rounded-tr-none';
            } else {
                bubbleCls = 'stela-btn-primary rounded-2xl rounded-tr-none';
            }

            const attachmentsHtml = attachments.map((att) => {
                if (att.type === 'image' && att.url) {
                    return `<a href="${this.esc(att.url)}" target="_blank" class="block mt-2"><img src="${this.esc(att.url)}" alt="Adjunto" class="max-h-48 rounded-xl border border-black/10"></a>`;
                }
                if (att.url) {
                    return `<a href="${this.esc(att.url)}" target="_blank" class="block mt-1.5 underline text-[11px] opacity-90">Abrir adjunto (${this.esc(att.type)})</a>`;
                }
                return '';
            }).join('');

            return `
                <div class="flex flex-col max-w-[82%] ${isInbound ? 'mr-auto items-start' : 'ml-auto items-end'}">
                    <div class="px-3.5 py-2.5 text-xs shadow-sm ${bubbleCls} ${isFailed ? 'ring-2 ring-rose-500' : ''}">
                        ${m.subject ? `<p class="text-[10px] font-extrabold opacity-80 border-b border-current/20 pb-1 mb-1">Asunto: ${this.esc(m.subject)}</p>` : ''}
                        <p class="whitespace-pre-line leading-relaxed break-words">${this.esc(m.body)}</p>
                        ${attachmentsHtml}
                        ${isFailed && m.error_message ? `<p class="mt-1.5 text-[10px] font-bold bg-rose-600 text-white px-2 py-1 rounded-lg">Error: ${this.esc(m.error_message)}</p>` : ''}
                    </div>
                    <div class="flex items-center gap-1.5 mt-1 px-1 text-[10px] text-slate-400">
                        <span class="font-bold">${this.esc(chLabel)}</span>
                        <span>·</span>
                        <span>${this.esc(this.formatTime(m.created_at))}</span>
                    </div>
                </div>`;
        }).join('');

        if (!preserveScroll || wasAtBottom) {
            box.scrollTop = box.scrollHeight;
        }
    },

    async sendMessage(e) {
        if (e) e.preventDefault();
        if (!this.activeLeadId) return;

        const input = document.getElementById('conv-text-input');
        const subjectInput = document.getElementById('conv-subject-input');
        const sendBtn = document.getElementById('conv-send-btn');

        const body = (input?.value || '').trim();
        const subject = (subjectInput?.value || '').trim();
        if (!body) return;

        this.hideFeedback();
        if (sendBtn) sendBtn.disabled = true;

        try {
            const res = await fetch(`/api/conversations/${encodeURIComponent(this.activeLeadId)}/messages`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    channel: this.activeChannel,
                    body,
                    subject: this.activeChannel === 'email' ? subject : ''
                })
            });
            const data = await res.json();

            if (data.messageRecord) {
                this.messages.push(data.messageRecord);
                this.renderMessages(false);
            }

            if (!data.success) {
                this.showFeedback(data.error || 'No se pudo enviar el mensaje.');
                return;
            }

            if (input) input.value = '';
            if (subjectInput) subjectInput.value = '';

            if (data.waUrl) {
                window.open(data.waUrl, '_blank', 'noopener');
            }

            const convItem = this.conversations.find((c) => c.id === this.activeLeadId);
            if (convItem && data.messageRecord) {
                convItem.last_message_body = data.messageRecord.body;
                convItem.last_message_channel = data.messageRecord.channel;
                convItem.last_message_created_at = data.messageRecord.created_at;
                this.renderList();
            }

            this.toast(
                this.activeChannel === 'messenger'
                    ? 'Enviado a Messenger'
                    : this.activeChannel === 'email'
                        ? 'Correo enviado por Resend'
                        : this.activeChannel === 'whatsapp'
                            ? 'Registrado y abierto en WhatsApp'
                            : 'Nota guardada'
            );
        } catch (err) {
            this.showFeedback('Error de conexión al enviar el mensaje.');
        } finally {
            if (sendBtn) sendBtn.disabled = false;
            if (typeof lucide !== 'undefined') lucide.createIcons();
        }
    },

    async openActiveLeadDetail() {
        if (!this.activeLeadId || typeof App === 'undefined') return;
        if (!Store.leads.some((l) => l.id === this.activeLeadId)) {
            await App.fetchLeads();
        }
        App.openDetailModal(this.activeLeadId);
    },

    async openPageLinker() {
        const modal = document.getElementById('modal-messenger-pages');
        const list = document.getElementById('messenger-pages-list');
        const fb = document.getElementById('messenger-pages-feedback');
        if (!modal || !list) return;

        if (fb) fb.classList.add('hidden');
        list.innerHTML = '<div class="p-4 text-center text-xs text-slate-400">Consultando tus Páginas de Facebook...</div>';
        modal.classList.remove('hidden');

        try {
            const res = await fetch('/api/meta/pages');
            const data = await res.json();
            if (!data.success) {
                list.innerHTML = `<div class="p-4 text-xs text-rose-600 font-semibold">${this.esc(data.error || 'No se pudieron obtener las páginas.')}</div>`;
                return;
            }

            const pages = Array.isArray(data.pages) ? data.pages : [];
            if (pages.length === 0) {
                list.innerHTML = '<div class="p-4 text-xs text-slate-500">No encontramos Páginas en tu cuenta de Meta. Verifica que seas Administrador de la Página.</div>';
                return;
            }

            list.innerHTML = pages.map((p) => {
                const isLinked = this.linkedPages.some((lp) => lp.page_id === p.id);
                return `
                    <div class="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between gap-3 hover:bg-slate-50">
                        <div class="min-w-0">
                            <p class="text-xs font-extrabold text-slate-900 truncate">${this.esc(p.name)}</p>
                            <p class="text-[10px] text-slate-400 font-mono">ID: ${this.esc(p.id)}${p.category ? ` · ${this.esc(p.category)}` : ''}</p>
                        </div>
                        <button type="button"
                                onclick="ConversationsUI.linkPage('${this.esc(p.id)}', '${this.esc(p.name)}')"
                                class="${isLinked ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100' : 'bg-blue-600 hover:bg-blue-700 text-white'} text-[11px] font-bold px-3 py-1.5 rounded-lg shrink-0 transition-all">
                            ${isLinked ? '✓ Re-suscribir' : 'Vincular Página'}
                        </button>
                    </div>`;
            }).join('');
        } catch (err) {
            list.innerHTML = '<div class="p-4 text-xs text-rose-600 font-semibold">Error de conexión consultando Páginas de Meta.</div>';
        }
    },

    closePageLinker() {
        document.getElementById('modal-messenger-pages')?.classList.add('hidden');
    },

    async linkPage(pageId, pageName) {
        const fb = document.getElementById('messenger-pages-feedback');
        if (fb) {
            fb.className = 'p-3 rounded-xl text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200';
            fb.textContent = 'Vinculando y suscribiendo webhook de Messenger...';
            fb.classList.remove('hidden');
        }

        try {
            const res = await fetch('/api/meta/select-page', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pageId, pageName })
            });
            const data = await res.json();
            if (!data.success) {
                if (fb) {
                    fb.className = 'p-3 rounded-xl text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200';
                    fb.textContent = data.error || 'No se pudo vincular la página.';
                }
                return;
            }

            if (fb) {
                fb.className = data.messengerSubscribed
                    ? 'p-3 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'p-3 rounded-xl text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200';
                fb.textContent = data.message;
            }

            this.toast('Página vinculada');
            await this.load({ silent: true });
        } catch (err) {
            if (fb) {
                fb.className = 'p-3 rounded-xl text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200';
                fb.textContent = 'Error de conexión al vincular la página.';
            }
        }
    }
};