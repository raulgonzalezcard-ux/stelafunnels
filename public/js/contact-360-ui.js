(function (global) {
    'use strict';

    const FALLBACK_STAGES = [
        { id: 'lead_entrante', label: 'Lead Entrante' },
        { id: 'contactado', label: 'Contactado' },
        { id: 'cita_agendada', label: 'Cita Agendada' },
        { id: 'propuesta_enviada', label: 'Propuesta Enviada' },
        { id: 'cierre_ganado', label: 'Cierre Ganado' },
        { id: 'perdido', label: 'Perdido' }
    ];

    const BASE_FIELD_SKIP = new Set([
        'nombre', 'name', 'apellidos', 'email', 'correo', 'telefono', 'phone'
    ]);

    function esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function getInitials(name) {
        const clean = String(name || 'C').trim();
        const parts = clean.split(/\s+/).filter(Boolean);
        if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
        return clean.slice(0, 2).toUpperCase();
    }

    function fmtTime(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    }

    function fmtDateTime(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleString('es-ES', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    function fmtDayLabel(iso) {
        if (!iso) return '';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        const now = new Date();
        const dKey = d.toDateString();
        const todayKey = now.toDateString();
        const yest = new Date(now);
        yest.setDate(now.getDate() - 1);
        if (dKey === todayKey) return 'Hoy';
        if (dKey === yest.toDateString()) return 'Ayer';
        return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
    }

    function getStageOptions(currentStage) {
        const fromStore = Array.isArray(global.Store?.pipelineStages) && global.Store.pipelineStages.length
            ? global.Store.pipelineStages.map(s => ({ id: s.id || s.key, label: s.label || s.name || s.id }))
            : (Array.isArray(global.PIPELINE_STAGES) && global.PIPELINE_STAGES.length
                ? global.PIPELINE_STAGES.map(s => ({ id: s.id || s.key, label: s.label || s.name || s.id }))
                : FALLBACK_STAGES);

        const list = [...fromStore];
        if (currentStage && !list.some(s => s.id === currentStage)) {
            list.unshift({ id: currentStage, label: currentStage.replace(/_/g, ' ') });
        }
        return list;
    }

    function getStageLabel(stageId) {
        const found = getStageOptions(stageId).find(s => s.id === stageId);
        return found ? found.label : String(stageId || 'Lead Entrante');
    }

    const Contact360UI = {
        isOpen: false,
        leadId: null,
        lead: null,
        messages: [],
        activities: [],
        attributionSummary: null,
        messengerWindowOpen: false,
        resendConfigured: false,
        crmFields: [],
        crmFieldsLoaded: false,
        composerChannel: 'email',
        tagsDraft: [],
        searchQuery: '',
        collapsedGroups: {},
        sfHookInstalled: false,

        installSalesforceSyncHook() {
            if (this.sfHookInstalled || !global.SalesforceUI) return;
            const orig = global.SalesforceUI.renderLeadDetailBar;
            if (typeof orig !== 'function') return;
            global.SalesforceUI.renderLeadDetailBar = function (lead) {
                orig.call(this, lead);
                if (Contact360UI.isOpen && lead && lead.id === Contact360UI.leadId) {
                    Contact360UI.lead = lead;
                    Contact360UI.renderSalesforceBar(lead);
                    Contact360UI.refreshDataSilent();
                }
            };
            this.sfHookInstalled = true;
        },

        ensureContainers() {
            if (!document.getElementById('modal-contact-360')) {
                const root = document.createElement('div');
                root.id = 'modal-contact-360';
                root.className = 'fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[115] hidden flex items-center justify-center p-0 sm:p-3';
                root.innerHTML = `
                    <div class="bg-white w-full h-full sm:h-[95vh] sm:max-w-[1520px] sm:rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden text-left">
                        <!-- BARRA SUPERIOR 360 -->
                        <div class="px-4 sm:px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
                            <div class="flex items-center gap-3 min-w-0">
                                <button type="button" onclick="Contact360UI.close()" class="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 px-2.5 py-1.5 rounded-xl hover:bg-slate-100 transition-colors">
                                    <i data-lucide="arrow-left" class="w-4 h-4"></i>
                                    <span class="hidden sm:inline">Volver</span>
                                </button>
                                <div id="c360-avatar" class="w-9 h-9 rounded-full bg-amber-100 text-amber-800 border border-amber-200 font-extrabold text-xs flex items-center justify-center shrink-0">CO</div>
                                <div class="min-w-0">
                                    <div class="flex items-center gap-2 flex-wrap">
                                        <h2 id="c360-header-name" class="text-sm sm:text-base font-extrabold text-slate-900 truncate max-w-[240px] sm:max-w-md">Contacto</h2>
                                        <span id="c360-header-status-pill" class="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">Abierto</span>
                                    </div>
                                    <p id="c360-header-meta" class="text-[11px] text-slate-500 truncate">Cargando información...</p>
                                </div>
                            </div>

                            <div class="flex flex-wrap items-center gap-2 ml-auto">
                                <!-- Estado y botón Salesforce -->
                                <div class="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-sky-50/80 border border-sky-200">
                                    <i data-lucide="cloud" class="w-3.5 h-3.5 text-[#0176d3] shrink-0"></i>
                                    <span id="c360-sf-status-text" class="text-[11px] text-slate-600 max-w-[220px] truncate">Salesforce</span>
                                    <button type="button" id="btn-c360-send-sf" onclick="Contact360UI.triggerSalesforceSend()" class="bg-[#0176d3] hover:bg-[#015ba3] text-white text-[11px] font-bold px-2.5 py-1 rounded-lg transition-all flex items-center gap-1 shrink-0">
                                        <i data-lucide="send" class="w-3 h-3"></i> Enviar a Salesforce
                                    </button>
                                </div>

                                <button type="button" id="btn-c360-save" onclick="Contact360UI.saveContactChanges()" class="bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold px-3.5 py-2 rounded-xl shadow-sm transition-all flex items-center gap-1.5">
                                    <i data-lucide="save" class="w-3.5 h-3.5"></i> Guardar
                                </button>
                                <button type="button" onclick="Contact360UI.deleteContact()" title="Eliminar contacto" class="p-2 rounded-xl text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-colors">
                                    <i data-lucide="trash-2" class="w-4 h-4"></i>
                                </button>
                                <button type="button" onclick="Contact360UI.close()" title="Cerrar" class="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors">
                                    <i data-lucide="x" class="w-4 h-4"></i>
                                </button>
                            </div>
                        </div>

                        <!-- BARRA MÓVIL DE TABS (solo visible en pantallas pequeñas) -->
                        <div class="lg:hidden px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 shrink-0">
                            <button type="button" data-c360-mob="left" onclick="Contact360UI.switchMobilePane('left')" class="flex-1 py-1.5 rounded-lg text-xs font-extrabold bg-white text-slate-900 shadow-sm border border-slate-200">Datos</button>
                            <button type="button" data-c360-mob="center" onclick="Contact360UI.switchMobilePane('center')" class="flex-1 py-1.5 rounded-lg text-xs font-bold text-slate-500">Conversaciones</button>
                            <button type="button" data-c360-mob="right" onclick="Contact360UI.switchMobilePane('right')" class="flex-1 py-1.5 rounded-lg text-xs font-bold text-slate-500">Actividad</button>
                        </div>

                        <!-- CUERPO DE 3 COLUMNAS -->
                        <div class="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden bg-slate-50/70">
                            <!-- COLUMNA 1: DETALLES Y CAMPOS (IZQUIERDA) -->
                            <aside id="c360-pane-left" class="lg:col-span-3 xl:col-span-3 bg-white border-r border-slate-200 flex flex-col min-h-0 overflow-hidden">
                                <!-- Etiquetas + Buscador -->
                                <div class="p-4 border-b border-slate-100 space-y-3 shrink-0">
                                    <!-- Salesforce rápido en móvil -->
                                    <div class="md:hidden p-2.5 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-between gap-2">
                                        <span id="c360-sf-status-mobile" class="text-[11px] font-semibold text-slate-700 truncate">Salesforce</span>
                                        <button type="button" onclick="Contact360UI.triggerSalesforceSend()" class="bg-[#0176d3] text-white text-[10px] font-bold px-2.5 py-1 rounded-lg shrink-0">Enviar SF</button>
                                    </div>

                                    <div>
                                        <div class="flex items-center justify-between mb-1.5">
                                            <span class="text-[11px] font-extrabold text-slate-700">Etiquetas</span>
                                        </div>
                                        <div id="c360-tags-wrap" class="flex flex-wrap items-center gap-1.5"></div>
                                        <div class="flex items-center gap-1.5 mt-2">
                                            <input type="text" id="c360-new-tag-input" onkeydown="if(event.key==='Enter'){event.preventDefault();Contact360UI.addTag();}" placeholder="+ Añadir etiqueta..." class="flex-1 text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 outline-none focus:bg-white focus:border-blue-500">
                                            <button type="button" onclick="Contact360UI.addTag()" class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold">+</button>
                                        </div>
                                    </div>

                                    <div class="relative">
                                        <i data-lucide="search" class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"></i>
                                        <input type="text" id="c360-field-search" oninput="Contact360UI.onFieldSearch(this.value)" placeholder="Buscar campos y carpetas..." class="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-2 outline-none focus:bg-white focus:border-blue-500">
                                    </div>
                                </div>

                                <!-- Formulario de campos agrupados -->
                                <div id="c360-fields-scroll" class="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-3"></div>
                            </aside>

                            <!-- COLUMNA 2: CONVERSACIONES (CENTRO) -->
                            <section id="c360-pane-center" class="hidden lg:flex lg:col-span-6 xl:col-span-6 flex-col min-h-0 overflow-hidden bg-[#f8fafc] border-r border-slate-200">
                                <!-- Cabecera hilo -->
                                <div class="px-5 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
                                    <div class="flex items-center gap-2.5 min-w-0">
                                        <span class="text-xs font-extrabold text-[#0176d3] border-b-2 border-[#0176d3] pb-1">Conversaciones</span>
                                        <span id="c360-messenger-badge" class="hidden text-[10px] font-bold px-2 py-0.5 rounded-full"></span>
                                    </div>
                                    <div class="flex items-center gap-1.5 shrink-0">
                                        <a id="c360-quick-call" href="#" class="hidden p-2 rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 transition-colors" title="Llamar por teléfono">
                                            <i data-lucide="phone" class="w-4 h-4"></i>
                                        </a>
                                        <button type="button" onclick="Contact360UI.setComposerChannel('email')" class="p-2 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50 transition-colors" title="Enviar correo">
                                            <i data-lucide="mail" class="w-4 h-4"></i>
                                        </button>
                                        <button type="button" onclick="Contact360UI.setComposerChannel('whatsapp')" class="p-2 rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 transition-colors" title="Enviar WhatsApp">
                                            <i data-lucide="message-circle" class="w-4 h-4"></i>
                                        </button>
                                        <button type="button" onclick="Contact360UI.refreshDataSilent()" class="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors" title="Actualizar conversación">
                                            <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
                                        </button>
                                    </div>
                                </div>

                                <!-- Hilo de mensajes -->
                                <div id="c360-messages-list" class="flex-1 overflow-y-auto custom-scrollbar p-4 sm:p-5 space-y-3"></div>

                                <!-- Caja de respuesta omnicanal -->
                                <div class="p-3.5 bg-white border-t border-slate-200 space-y-2.5 shrink-0">
                                    <div class="flex flex-wrap items-center justify-between gap-2">
                                        <div class="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                                            <button type="button" data-c360-ch="email" onclick="Contact360UI.setComposerChannel('email')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all">Email</button>
                                            <button type="button" data-c360-ch="messenger" onclick="Contact360UI.setComposerChannel('messenger')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all">Messenger</button>
                                            <button type="button" data-c360-ch="whatsapp" onclick="Contact360UI.setComposerChannel('whatsapp')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all">WhatsApp</button>
                                            <button type="button" data-c360-ch="note" onclick="Contact360UI.setComposerChannel('note')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all">Nota interna</button>
                                        </div>
                                        <span id="c360-channel-hint" class="text-[10px] text-slate-500"></span>
                                    </div>

                                    <input type="text" id="c360-msg-subject" placeholder="Asunto del correo..." class="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 outline-none focus:bg-white focus:border-blue-500">

                                    <div id="c360-msg-error" class="hidden p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-semibold"></div>

                                    <div class="flex items-end gap-2">
                                        <textarea id="c360-msg-body" rows="2" onkeydown="if(event.key==='Enter' && (event.ctrlKey || event.metaKey)){event.preventDefault();Contact360UI.sendMessage();}" placeholder="Escribir un mensaje... (Ctrl+Enter para enviar)" class="flex-1 text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 outline-none focus:bg-white focus:border-blue-500 resize-none"></textarea>
                                        <button type="button" id="btn-c360-send-msg" onclick="Contact360UI.sendMessage()" class="bg-[#0176d3] hover:bg-[#015ba3] text-white px-4 py-2.5 rounded-xl text-xs font-extrabold shadow-sm transition-all flex items-center gap-1.5 shrink-0">
                                            <i data-lucide="send" class="w-3.5 h-3.5"></i> Enviar
                                        </button>
                                    </div>
                                </div>
                            </section>

                            <!-- COLUMNA 3: ACTIVIDAD Y ATRIBUCIÓN (DERECHA) -->
                            <aside id="c360-pane-right" class="hidden lg:flex lg:col-span-3 xl:col-span-3 bg-white flex-col min-h-0 overflow-hidden">
                                <div class="px-4 py-3 border-b border-slate-200 flex items-center justify-between shrink-0">
                                    <div>
                                        <h3 class="text-xs font-extrabold text-slate-900">Actividad</h3>
                                        <p class="text-[10px] text-slate-400">Haz clic en un formulario para ver el detalle completo</p>
                                    </div>
                                    <button type="button" onclick="Contact360UI.refreshDataSilent()" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100" title="Refrescar actividad">
                                        <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
                                    </button>
                                </div>

                                <div id="c360-activities-list" class="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-3"></div>

                                <div id="c360-attribution-footer" class="px-4 py-3 bg-slate-50 border-t border-slate-200 text-[11px] space-y-1 shrink-0">
                                    <p class="text-slate-500">Fuente de primera atribución: <strong id="c360-attr-first" class="text-slate-800">—</strong></p>
                                    <p class="text-slate-500">Fuente de atribución más reciente: <strong id="c360-attr-last" class="text-slate-800">—</strong></p>
                                </div>
                            </aside>
                        </div>
                    </div>
                `;
                document.body.appendChild(root);
            }

            // MODAL SECUNDARIO: "Detalles de la actividad" (estilo Real Estate Rocket)
            if (!document.getElementById('modal-c360-activity-detail')) {
                const actModal = document.createElement('div');
                actModal.id = 'modal-c360-activity-detail';
                actModal.className = 'fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-[125] hidden flex items-center justify-center p-4';
                actModal.onclick = (e) => {
                    if (e.target === actModal) this.closeActivityModal();
                };
                actModal.innerHTML = `
                    <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden text-left">
                        <div class="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
                            <div class="flex items-center gap-2.5 min-w-0">
                                <div class="w-7 h-7 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                                    <i data-lucide="clock" class="w-4 h-4"></i>
                                </div>
                                <h3 class="text-sm sm:text-base font-extrabold text-slate-900 truncate">Detalles de la actividad</h3>
                            </div>
                            <button type="button" onclick="Contact360UI.closeActivityModal()" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100">
                                <i data-lucide="x" class="w-5 h-5"></i>
                            </button>
                        </div>

                        <div id="c360-activity-modal-body" class="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-6 text-xs"></div>

                        <div class="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
                            <button type="button" onclick="Contact360UI.closeActivityModal()" class="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 transition-colors">
                                Cerrar
                            </button>
                        </div>
                    </div>
                `;
                document.body.appendChild(actModal);
            }
        },

        async loadCrmFieldsOnce() {
            if (this.crmFieldsLoaded) return;
            try {
                const res = await fetch('/api/objects/fields');
                const data = await res.json();
                if (data.success && Array.isArray(data.fields)) {
                    this.crmFields = data.fields;
                }
                this.crmFieldsLoaded = true;
            } catch (e) {
                this.crmFields = [];
            }
        },

        async open(leadId) {
            if (!leadId) return;
            this.installSalesforceSyncHook();
            this.ensureContainers();

            this.leadId = leadId;
            this.isOpen = true;
            this.searchQuery = '';
            const searchEl = document.getElementById('c360-field-search');
            if (searchEl) searchEl.value = '';

            if (typeof global.Store !== 'undefined') {
                global.Store.activeDetailLeadId = leadId;
            }

            // Mostrar inmediatamente con datos en caché si existen para respuesta instantánea
            const cached = (global.Store?.leads || []).find(l => l.id === leadId);
            if (cached) {
                this.lead = cached;
                this.tagsDraft = Array.isArray(cached.tags) ? [...cached.tags] : [];
                this.renderHeader();
                this.renderSalesforceBar(cached);
                this.renderTags();
            }

            const msgList = document.getElementById('c360-messages-list');
            const actList = document.getElementById('c360-activities-list');
            if (msgList) msgList.innerHTML = '<div class="py-12 text-center text-xs text-slate-400">Cargando conversaciones...</div>';
            if (actList) actList.innerHTML = '<div class="py-10 text-center text-xs text-slate-400">Cargando actividad...</div>';

            document.getElementById('modal-contact-360').classList.remove('hidden');
            this.switchMobilePane('left');
            if (typeof global.lucide !== 'undefined') global.lucide.createIcons();

            await Promise.all([
                this.loadCrmFieldsOnce(),
                this.fetchDetail360(leadId)
            ]);
        },

        async fetchDetail360(leadId) {
            try {
                const res = await fetch(`/api/conversations/${encodeURIComponent(leadId)}/detail-360`);
                const data = await res.json();
                if (!data.success || !data.lead) {
                    if (typeof global.App?.showToast === 'function') {
                        global.App.showToast(data.error || 'No se pudo cargar el contacto');
                    }
                    return;
                }

                this.lead = data.lead;
                this.messages = Array.isArray(data.messages) ? data.messages : [];
                this.activities = Array.isArray(data.activities) ? data.activities : [];
                this.attributionSummary = data.attributionSummary || null;
                this.messengerWindowOpen = Boolean(data.messengerWindowOpen);
                this.resendConfigured = Boolean(data.resendConfigured);
                this.tagsDraft = Array.isArray(data.lead.tags) ? [...data.lead.tags] : [];

                // Sincronizar caché global
                if (Array.isArray(global.Store?.leads)) {
                    const idx = global.Store.leads.findIndex(l => l.id === leadId);
                    if (idx !== -1) {
                        global.Store.leads[idx] = typeof global.normalizeLead === 'function'
                            ? global.normalizeLead(data.lead)
                            : data.lead;
                    }
                }

                // Elegir canal por defecto inteligente
                if (data.lead.messenger_psid && this.messengerWindowOpen) {
                    this.composerChannel = 'messenger';
                } else if (data.lead.email) {
                    this.composerChannel = 'email';
                } else if (data.lead.phone) {
                    this.composerChannel = 'whatsapp';
                } else {
                    this.composerChannel = 'note';
                }

                this.renderAll();
            } catch (err) {
                console.error('Error cargando vista 360:', err);
            }
        },

        async refreshDataSilent() {
            if (!this.isOpen || !this.leadId) return;
            await this.fetchDetail360(this.leadId);
        },

        close() {
            this.isOpen = false;
            this.closeActivityModal();
            document.getElementById('modal-contact-360')?.classList.add('hidden');
        },

        switchMobilePane(pane) {
            const panes = ['left', 'center', 'right'];
            for (const p of panes) {
                const el = document.getElementById(`c360-pane-${p}`);
                if (!el) continue;
                if (p === pane) {
                    el.classList.remove('hidden');
                    el.classList.add('flex');
                } else {
                    el.classList.add('hidden');
                    el.classList.remove('flex');
                }
            }
            // En desktop (lg+) las 3 columnas siempre quedan visibles por lg:flex
            document.getElementById('c360-pane-left')?.classList.add('lg:flex');
            document.getElementById('c360-pane-center')?.classList.add('lg:flex');
            document.getElementById('c360-pane-right')?.classList.add('lg:flex');

            document.querySelectorAll('[data-c360-mob]').forEach(btn => {
                const active = btn.getAttribute('data-c360-mob') === pane;
                btn.className = active
                    ? 'flex-1 py-1.5 rounded-lg text-xs font-extrabold bg-white text-slate-900 shadow-sm border border-slate-200'
                    : 'flex-1 py-1.5 rounded-lg text-xs font-bold text-slate-500';
            });
        },

        renderAll() {
            if (!this.lead) return;
            this.renderHeader();
            this.renderSalesforceBar(this.lead);
            this.renderTags();
            this.renderLeftFields();
            this.renderMessages();
            this.setComposerChannel(this.composerChannel);
            this.renderActivities();
            if (typeof global.lucide !== 'undefined') global.lucide.createIcons();
        },

        renderHeader() {
            const l = this.lead;
            if (!l) return;
            const avatar = document.getElementById('c360-avatar');
            if (avatar) avatar.textContent = getInitials(l.name);

            const hName = document.getElementById('c360-header-name');
            if (hName) hName.textContent = l.name || 'Sin nombre';

            const pill = document.getElementById('c360-header-status-pill');
            if (pill) {
                const st = l.status || 'Abierto';
                pill.textContent = st;
                if (st === 'Ganado') {
                    pill.className = 'text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200';
                } else if (st === 'Perdido') {
                    pill.className = 'text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200';
                } else {
                    pill.className = 'text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-200';
                }
            }

            const meta = document.getElementById('c360-header-meta');
            if (meta) {
                const parts = [
                    getStageLabel(l.stage),
                    l.source || 'Directo',
                    Number(l.value) > 0 ? `${Number(l.value).toLocaleString('es-ES')} ${l.currency || 'EUR'}` : ''
                ].filter(Boolean);
                meta.textContent = parts.join(' · ');
            }

            const callLink = document.getElementById('c360-quick-call');
            if (callLink) {
                if (l.phone) {
                    callLink.href = `tel:${String(l.phone).replace(/\s+/g, '')}`;
                    callLink.classList.remove('hidden');
                } else {
                    callLink.classList.add('hidden');
                }
            }

            const msgBadge = document.getElementById('c360-messenger-badge');
            if (msgBadge) {
                if (l.messenger_psid) {
                    msgBadge.classList.remove('hidden');
                    if (this.messengerWindowOpen) {
                        msgBadge.textContent = 'Messenger conectado (ventana 24h activa)';
                        msgBadge.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200';
                    } else {
                        msgBadge.textContent = 'Messenger vinculado (>24h sin respuesta)';
                        msgBadge.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200';
                    }
                } else {
                    msgBadge.classList.add('hidden');
                }
            }
        },

        renderSalesforceBar(lead) {
            const statusEl = document.getElementById('c360-sf-status-text');
            const mobEl = document.getElementById('c360-sf-status-mobile');
            const btnEl = document.getElementById('btn-c360-send-sf');
            const cd = lead?.custom_data || {};
            const synced = Boolean(cd._sf_synced);
            const sfMode = cd._sf_mode === 'opportunity'
                ? (cd._sf_stage_name || 'Noticia')
                : 'Lead';
            const sfErr = cd._sf_error || '';

            let txt = 'Listo para Salesforce';
            let html = '<span class="text-slate-600">Listo para enviar</span>';
            if (!global.Store?.sfConnected) {
                txt = 'Salesforce no conectado';
                html = '<span class="text-slate-500">Sin conectar</span>';
                if (btnEl) btnEl.innerHTML = '<i data-lucide="settings" class="w-3 h-3"></i> Conectar SF';
            } else if (synced) {
                txt = `✓ Enviado (${sfMode})`;
                html = `<span class="text-emerald-700 font-bold">✓ Enviado (${esc(sfMode)})</span>`;
                if (btnEl) btnEl.innerHTML = '<i data-lucide="send" class="w-3 h-3"></i> Reenviar SF';
            } else if (sfErr) {
                txt = 'Error Salesforce';
                html = `<span class="text-rose-600 font-bold" title="${esc(sfErr)}">Error SF</span>`;
                if (btnEl) btnEl.innerHTML = '<i data-lucide="send" class="w-3 h-3"></i> Reintentar';
            } else {
                if (btnEl) btnEl.innerHTML = '<i data-lucide="send" class="w-3 h-3"></i> Enviar a Salesforce';
            }

            if (statusEl) statusEl.innerHTML = html;
            if (mobEl) mobEl.textContent = txt;
        },

        triggerSalesforceSend() {
            if (typeof global.Store !== 'undefined' && this.leadId) {
                global.Store.activeDetailLeadId = this.leadId;
            }
            if (global.SalesforceUI && typeof global.SalesforceUI.sendActiveLead === 'function') {
                global.SalesforceUI.sendActiveLead();
            }
        },

        renderTags() {
            const wrap = document.getElementById('c360-tags-wrap');
            if (!wrap) return;
            if (!this.tagsDraft.length) {
                wrap.innerHTML = '<span class="text-[11px] text-slate-400">Sin etiquetas</span>';
                return;
            }
            wrap.innerHTML = this.tagsDraft.map((t, idx) => `
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold">
                    ${esc(t)}
                    <button type="button" onclick="Contact360UI.removeTag(${idx})" class="hover:text-rose-600 font-black ml-0.5">×</button>
                </span>
            `).join('');
        },

        addTag() {
            const inp = document.getElementById('c360-new-tag-input');
            const val = String(inp?.value || '').trim();
            if (!val) return;
            if (!this.tagsDraft.includes(val)) {
                this.tagsDraft.push(val);
                this.renderTags();
            }
            if (inp) inp.value = '';
        },

        removeTag(idx) {
            this.tagsDraft.splice(idx, 1);
            this.renderTags();
        },

        onFieldSearch(q) {
            this.searchQuery = String(q || '').trim().toLowerCase();
            this.renderLeftFields();
        },

        toggleGroup(groupId) {
            this.collapsedGroups[groupId] = !this.collapsedGroups[groupId];
            this.renderLeftFields();
        },

        renderLeftFields() {
            const container = document.getElementById('c360-fields-scroll');
            const l = this.lead;
            if (!container || !l) return;

            const q = this.searchQuery;
            const cd = (l.custom_data && typeof l.custom_data === 'object') ? l.custom_data : {};
            const stages = getStageOptions(l.stage);

            const matchFilter = (label, key, val) => {
                if (!q) return true;
                return (
                    String(label || '').toLowerCase().includes(q) ||
                    String(key || '').toLowerCase().includes(q) ||
                    String(val || '').toLowerCase().includes(q)
                );
            };

            const renderAccordion = (id, title, bodyHtml) => {
                if (!bodyHtml.trim()) return '';
                const collapsed = Boolean(this.collapsedGroups[id]) && !q;
                return `
                    <div class="border border-slate-200 rounded-xl overflow-hidden bg-white">
                        <button type="button" onclick="Contact360UI.toggleGroup('${esc(id)}')" class="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100/80 flex items-center justify-between text-left transition-colors">
                            <span class="text-xs font-extrabold text-slate-800">${esc(title)}</span>
                            <span class="text-[10px] font-bold text-slate-400">${collapsed ? '▸' : '▾'}</span>
                        </button>
                        <div class="${collapsed ? 'hidden' : 'p-3.5 space-y-3'}">${bodyHtml}</div>
                    </div>
                `;
            };

            // 1. Sección estándar: Contacto y Oportunidad
            const coreItems = [];
            if (matchFilter('Nombre completo', 'name', l.name)) {
                coreItems.push(`
                    <div>
                        <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Nombre</label>
                        <input type="text" id="c360-in-name" value="${esc(l.name || '')}" class="w-full text-xs font-semibold border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-blue-500">
                    </div>
                `);
            }
            if (matchFilter('Correo electrónico', 'email', l.email)) {
                coreItems.push(`
                    <div>
                        <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Correo electrónico</label>
                        <input type="email" id="c360-in-email" value="${esc(l.email || '')}" class="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-blue-500">
                    </div>
                `);
            }
            if (matchFilter('Teléfono', 'phone', l.phone)) {
                coreItems.push(`
                    <div>
                        <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Teléfono</label>
                        <input type="tel" id="c360-in-phone" value="${esc(l.phone || '')}" class="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-blue-500">
                    </div>
                `);
            }
            if (matchFilter('Fase pipeline', 'stage', l.stage)) {
                coreItems.push(`
                    <div class="grid grid-cols-2 gap-2">
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Fase</label>
                            <select id="c360-in-stage" class="w-full text-xs font-semibold bg-white border border-slate-200 rounded-lg px-2 py-2 outline-none focus:border-blue-500">
                                ${stages.map(s => `<option value="${esc(s.id)}" ${s.id === l.stage ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
                            </select>
                        </div>
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Estado</label>
                            <select id="c360-in-status" class="w-full text-xs font-semibold bg-white border border-slate-200 rounded-lg px-2 py-2 outline-none focus:border-blue-500">
                                <option value="Abierto" ${(l.status || 'Abierto') === 'Abierto' ? 'selected' : ''}>Abierto</option>
                                <option value="Ganado" ${l.status === 'Ganado' ? 'selected' : ''}>Ganado</option>
                                <option value="Perdido" ${l.status === 'Perdido' ? 'selected' : ''}>Perdido</option>
                            </select>
                        </div>
                    </div>
                `);
            }
            if (matchFilter('Valor comercial', 'value', l.value)) {
                coreItems.push(`
                    <div class="grid grid-cols-2 gap-2">
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Valor (${esc(l.currency || 'EUR')})</label>
                            <input type="number" step="any" id="c360-in-value" value="${esc(l.value ?? 0)}" class="w-full text-xs font-bold border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-blue-500">
                        </div>
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Fuente</label>
                            <input type="text" id="c360-in-source" value="${esc(l.source || '')}" class="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-blue-500">
                        </div>
                    </div>
                `);
            }
            if (matchFilter('Notas comerciales', '_notas_crm', cd._notas_crm)) {
                coreItems.push(`
                    <div>
                        <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Notas comerciales</label>
                        <textarea id="c360-in-notes" rows="2" placeholder="Anotaciones del equipo..." class="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-blue-500">${esc(cd._notas_crm || '')}</textarea>
                    </div>
                `);
            }

            let html = renderAccordion('grp_core', 'Contacto y Oportunidad', coreItems.join(''));

            // 2. Secciones agrupadas por Objetos y Campos de StelaFunnels
            const handledKeys = new Set();
            const groups = new Map();
            for (const f of this.crmFields) {
                if (!f || !f.field_key) continue;
                const fkLower = String(f.field_key).toLowerCase();
                if (BASE_FIELD_SKIP.has(fkLower)) continue;
                const grpName = f.object_name_plural || f.object_name || 'Campos personalizados';
                if (!groups.has(grpName)) groups.set(grpName, []);
                groups.get(grpName).push(f);
            }

            let groupIdx = 0;
            for (const [grpName, fList] of groups.entries()) {
                groupIdx++;
                const rows = [];
                for (const f of fList) {
                    const key = f.field_key;
                    const val = cd[key] ?? '';
                    handledKeys.add(key);
                    if (!matchFilter(f.name, key, val)) continue;

                    let control = '';
                    if (f.field_type === 'select' && Array.isArray(f.options) && f.options.length) {
                        control = `
                            <select data-c360-custom-key="${esc(key)}" class="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-blue-500">
                                <option value="">—</option>
                                ${f.options.map(o => `<option value="${esc(o)}" ${String(val) === String(o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}
                            </select>
                        `;
                    } else if (f.field_type === 'textarea') {
                        control = `<textarea data-c360-custom-key="${esc(key)}" rows="2" class="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-blue-500">${esc(val)}</textarea>`;
                    } else if (String(val).startsWith('/api/sites/assets/')) {
                        control = `<a href="${esc(val)}" target="_blank" rel="noopener noreferrer" class="block p-2 rounded-lg border border-slate-200 bg-slate-50 text-blue-600 underline text-[11px] font-semibold">Ver imagen adjunta ↗</a>`;
                    } else {
                        const typeAttr = ({ number: 'number', currency: 'number', date: 'date', email: 'email', phone: 'tel' })[f.field_type] || 'text';
                        control = `<input type="${typeAttr}" data-c360-custom-key="${esc(key)}" value="${esc(val)}" class="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-blue-500">`;
                    }

                    rows.push(`
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">${esc(f.name || key)}</label>
                            ${control}
                        </div>
                    `);
                }
                html += renderAccordion(`grp_obj_${groupIdx}`, grpName, rows.join(''));
            }

            // 3. Otros datos capturados en custom_data que no estén en Objetos y Campos
            const extraRows = [];
            for (const [k, v] of Object.entries(cd)) {
                if (k.startsWith('_') || handledKeys.has(k) || BASE_FIELD_SKIP.has(k.toLowerCase())) continue;
                const label = k.replace(/_/g, ' ');
                if (!matchFilter(label, k, v)) continue;
                if (String(v || '').startsWith('/api/sites/assets/')) {
                    extraRows.push(`
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">${esc(label)}</label>
                            <a href="${esc(v)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 underline">Ver imagen adjunta ↗</a>
                        </div>
                    `);
                } else {
                    extraRows.push(`
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">${esc(label)}</label>
                            <input type="text" data-c360-custom-key="${esc(k)}" value="${esc(v ?? '')}" class="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-blue-500">
                        </div>
                    `);
                }
            }
            if (extraRows.length) {
                html += renderAccordion('grp_extra', 'Datos adicionales del formulario', extraRows.join(''));
            }

            container.innerHTML = html || '<p class="text-xs text-slate-400 text-center py-6">No hay campos que coincidan con la búsqueda.</p>';
        },

        async saveContactChanges() {
            if (!this.leadId || !this.lead) return;
            const btn = document.getElementById('btn-c360-save');
            const origHtml = btn ? btn.innerHTML : '';

            const customDataPatch = {};
            document.querySelectorAll('#c360-fields-scroll [data-c360-custom-key]').forEach(el => {
                const key = el.getAttribute('data-c360-custom-key');
                if (key) customDataPatch[key] = el.value;
            });

            const payload = {
                name: document.getElementById('c360-in-name')?.value.trim() ?? this.lead.name,
                email: document.getElementById('c360-in-email')?.value.trim() ?? this.lead.email,
                phone: document.getElementById('c360-in-phone')?.value.trim() ?? this.lead.phone,
                stage: document.getElementById('c360-in-stage')?.value ?? this.lead.stage,
                status: document.getElementById('c360-in-status')?.value ?? this.lead.status,
                value: document.getElementById('c360-in-value')?.value ?? this.lead.value,
                source: document.getElementById('c360-in-source')?.value.trim() ?? this.lead.source,
                notes: document.getElementById('c360-in-notes')?.value ?? (this.lead.custom_data?._notas_crm || ''),
                tags: this.tagsDraft,
                customData: customDataPatch
            };

            if (btn) {
                btn.disabled = true;
                btn.textContent = 'Guardando...';
            }

            try {
                const res = await fetch(`/api/meta/leads/${encodeURIComponent(this.leadId)}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (!data.success) {
                    if (typeof global.App?.showToast === 'function') global.App.showToast(data.error || 'Error guardando cambios');
                    return;
                }

                this.lead = data.lead;
                this.tagsDraft = Array.isArray(data.lead.tags) ? [...data.lead.tags] : [];
                if (Array.isArray(global.Store?.leads)) {
                    const idx = global.Store.leads.findIndex(l => l.id === this.leadId);
                    if (idx !== -1) {
                        global.Store.leads[idx] = typeof global.normalizeLead === 'function'
                            ? global.normalizeLead(data.lead)
                            : data.lead;
                    }
                }
                this.renderHeader();
                if (typeof global.App?.rerenderVisibleDataViews === 'function') global.App.rerenderVisibleDataViews();
                if (typeof global.App?.showToast === 'function') global.App.showToast('Ficha actualizada correctamente');
            } catch (err) {
                if (typeof global.App?.showToast === 'function') global.App.showToast('Error de conexión al guardar');
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = origHtml;
                }
                if (typeof global.lucide !== 'undefined') global.lucide.createIcons();
            }
        },

        async deleteContact() {
            if (!this.leadId) return;
            if (!confirm(`¿Seguro que deseas eliminar a "${this.lead?.name || 'este contacto'}" de forma permanente?`)) return;

            try {
                const res = await fetch(`/api/meta/leads/${encodeURIComponent(this.leadId)}`, { method: 'DELETE' });
                const data = await res.json();
                if (!data.success) {
                    if (typeof global.App?.showToast === 'function') global.App.showToast(data.error || 'No se pudo eliminar');
                    return;
                }
                if (Array.isArray(global.Store?.leads)) {
                    global.Store.leads = global.Store.leads.filter(l => l.id !== this.leadId);
                }
                this.close();
                if (typeof global.App?.rerenderVisibleDataViews === 'function') global.App.rerenderVisibleDataViews();
                if (typeof global.App?.showToast === 'function') global.App.showToast('Contacto eliminado');
            } catch (err) {
                if (typeof global.App?.showToast === 'function') global.App.showToast('Error de conexión');
            }
        },

        renderMessages() {
            const container = document.getElementById('c360-messages-list');
            if (!container) return;

            const l = this.lead || {};
            const oppPill = `
                <div class="flex justify-center">
                    <div class="inline-flex flex-wrap items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white border border-slate-200 shadow-sm text-[11px] text-slate-600">
                        <span class="font-bold text-slate-800">Oportunidad ${esc(l.name || '')}</span>
                        <span>creada en</span>
                        <span class="font-bold text-blue-700">${esc(getStageLabel(l.stage))}</span>
                        <span class="text-slate-400">· ${esc(fmtDateTime(l.created_at))}</span>
                    </div>
                </div>
            `;

            if (!this.messages.length) {
                container.innerHTML = oppPill + `
                    <div class="my-10 max-w-sm mx-auto text-center p-6 rounded-2xl bg-white border border-dashed border-slate-300 space-y-2">
                        <div class="w-10 h-10 rounded-full bg-slate-100 text-slate-500 mx-auto flex items-center justify-center">
                            <i data-lucide="messages-square" class="w-5 h-5"></i>
                        </div>
                        <p class="text-xs font-extrabold text-slate-800">Aún no hay conversaciones con este contacto</p>
                        <p class="text-[11px] text-slate-500">Aquí aparecerán automáticamente los mensajes de Facebook Messenger, correos enviados desde Workflows y tus respuestas directas.</p>
                    </div>
                `;
                return;
            }

            const channelBadge = (ch) => {
                if (ch === 'messenger') return '<span class="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[9px] font-extrabold uppercase">Messenger</span>';
                if (ch === 'email') return '<span class="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[9px] font-extrabold uppercase">Email</span>';
                if (ch === 'whatsapp') return '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-extrabold uppercase">WhatsApp</span>';
                return '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-extrabold uppercase">Nota interna</span>';
            };

            let html = oppPill;
            let lastDay = '';

            for (const m of this.messages) {
                const day = fmtDayLabel(m.created_at);
                if (day && day !== lastDay) {
                    lastDay = day;
                    html += `
                        <div class="flex items-center gap-3 my-2">
                            <div class="flex-1 h-px bg-slate-200"></div>
                            <span class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">${esc(day)}</span>
                            <div class="flex-1 h-px bg-slate-200"></div>
                        </div>
                    `;
                }

                const isInbound = m.direction === 'inbound';
                const isNote = m.channel === 'note';
                const isEmail = m.channel === 'email';

                if (isEmail) {
                    html += `
                        <div class="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-2">
                            <div class="flex items-center justify-between gap-2">
                                <div class="flex items-center gap-2 min-w-0">
                                    <div class="w-7 h-7 rounded-full bg-indigo-50 text-indigo-700 font-extrabold text-[10px] flex items-center justify-center shrink-0">${esc(getInitials(m.sender_name || 'CRM'))}</div>
                                    <div class="min-w-0">
                                        <p class="text-xs font-extrabold text-slate-900 truncate">${esc(m.subject || 'Correo electrónico')}</p>
                                        <p class="text-[10px] text-slate-500">${esc(m.sender_name || 'Agente')} · ${channelBadge('email')}</p>
                                    </div>
                                </div>
                                <span class="text-[10px] text-slate-400 shrink-0">${esc(fmtTime(m.created_at))}</span>
                            </div>
                            <div class="text-xs text-slate-700 whitespace-pre-line leading-relaxed pt-1 border-t border-slate-100">${esc(m.body)}</div>
                            ${m.status === 'failed' ? `<p class="text-[10px] text-rose-600 font-bold">Error de envío: ${esc(m.error_message || 'No entregado')}</p>` : ''}
                        </div>
                    `;
                    continue;
                }

                if (isNote) {
                    html += `
                        <div class="bg-amber-50/80 border border-amber-200 rounded-xl p-3 space-y-1">
                            <div class="flex items-center justify-between gap-2">
                                <div class="flex items-center gap-1.5">
                                    ${channelBadge('note')}
                                    <span class="text-[10px] font-bold text-amber-900">${esc(m.sender_name || 'Equipo')}</span>
                                </div>
                                <span class="text-[10px] text-amber-700/70">${esc(fmtTime(m.created_at))}</span>
                            </div>
                            <p class="text-xs text-amber-950 whitespace-pre-line">${esc(m.body)}</p>
                        </div>
                    `;
                    continue;
                }

                html += `
                    <div class="flex ${isInbound ? 'justify-start' : 'justify-end'}">
                        <div class="max-w-[85%] rounded-2xl px-3.5 py-2.5 shadow-sm space-y-1 ${isInbound ? 'bg-white border border-slate-200 text-slate-800 rounded-tl-sm' : 'bg-[#0176d3] text-white rounded-tr-sm'}">
                            <div class="flex items-center justify-between gap-3">
                                <span class="text-[10px] font-bold ${isInbound ? 'text-slate-500' : 'text-sky-100'}">${esc(m.sender_name || (isInbound ? l.name : 'Agente'))}</span>
                                ${channelBadge(m.channel)}
                            </div>
                            <p class="text-xs whitespace-pre-line leading-relaxed">${esc(m.body)}</p>
                            <div class="flex items-center justify-end gap-1.5 text-[10px] ${isInbound ? 'text-slate-400' : 'text-sky-100/85'}">
                                <span>${esc(fmtTime(m.created_at))}</span>
                                ${m.status === 'failed' ? '<span class="text-rose-200 font-bold">· Error</span>' : ''}
                            </div>
                        </div>
                    </div>
                `;
            }

            container.innerHTML = html;
            container.scrollTop = container.scrollHeight;
        },

        setComposerChannel(ch) {
            this.composerChannel = ['messenger', 'email', 'whatsapp', 'note'].includes(ch) ? ch : 'note';
            const l = this.lead || {};

            document.querySelectorAll('[data-c360-ch]').forEach(btn => {
                const active = btn.getAttribute('data-c360-ch') === this.composerChannel;
                btn.className = active
                    ? 'px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-white text-[#0176d3] shadow-sm transition-all'
                    : 'px-2.5 py-1 rounded-lg text-[11px] font-bold text-slate-500 hover:text-slate-800 transition-all';
            });

            const subj = document.getElementById('c360-msg-subject');
            if (subj) subj.classList.toggle('hidden', this.composerChannel !== 'email');

            const hint = document.getElementById('c360-channel-hint');
            if (hint) {
                if (this.composerChannel === 'email') {
                    hint.textContent = l.email ? `Para: ${l.email}` : 'Sin correo registrado';
                } else if (this.composerChannel === 'messenger') {
                    hint.textContent = l.messenger_psid ? 'Responder vía Facebook Messenger' : 'Requiere mensaje previo por Messenger';
                } else if (this.composerChannel === 'whatsapp') {
                    hint.textContent = l.phone ? `Abre WhatsApp (${l.phone}) y registra historial` : 'Sin teléfono registrado';
                } else {
                    hint.textContent = 'Visible solo para tu equipo';
                }
            }

            document.getElementById('c360-msg-error')?.classList.add('hidden');
        },

        async sendMessage() {
            if (!this.leadId) return;
            const bodyEl = document.getElementById('c360-msg-body');
            const subjEl = document.getElementById('c360-msg-subject');
            const errEl = document.getElementById('c360-msg-error');
            const btn = document.getElementById('btn-c360-send-msg');

            const body = String(bodyEl?.value || '').trim();
            const subject = String(subjEl?.value || '').trim();
            if (!body) return;

            if (errEl) errEl.classList.add('hidden');
            if (btn) {
                btn.disabled = true;
                btn.textContent = 'Enviando...';
            }

            try {
                const res = await fetch(`/api/conversations/${encodeURIComponent(this.leadId)}/messages`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        channel: this.composerChannel,
                        subject,
                        body
                    })
                });
                const data = await res.json();

                if (data.messageRecord) {
                    this.messages.push(data.messageRecord);
                    this.renderMessages();
                }

                if (!data.success) {
                    if (errEl) {
                        errEl.textContent = data.error || 'No se pudo enviar el mensaje.';
                        errEl.classList.remove('hidden');
                    }
                    return;
                }

                if (bodyEl) bodyEl.value = '';
                if (subjEl) subjEl.value = '';

                if (data.waUrl) {
                    window.open(data.waUrl, '_blank', 'noopener,noreferrer');
                }
                if (typeof global.App?.showToast === 'function') global.App.showToast('Mensaje registrado');
            } catch (err) {
                if (errEl) {
                    errEl.textContent = 'Error de conexión al enviar el mensaje.';
                    errEl.classList.remove('hidden');
                }
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = '<i data-lucide="send" class="w-3.5 h-3.5"></i> Enviar';
                }
                if (typeof global.lucide !== 'undefined') global.lucide.createIcons();
            }
        },

        renderActivities() {
            const list = document.getElementById('c360-activities-list');
            if (!list) return;

            const attrFirst = document.getElementById('c360-attr-first');
            const attrLast = document.getElementById('c360-attr-last');
            if (attrFirst) attrFirst.textContent = this.attributionSummary?.firstSource || this.lead?.source || 'Directo';
            if (attrLast) attrLast.textContent = this.attributionSummary?.latestSource || this.lead?.source || 'Directo';

            if (!this.activities.length) {
                list.innerHTML = '<p class="text-xs text-slate-400 text-center py-8">Sin actividad registrada todavía.</p>';
                return;
            }

            const iconForType = (type) => {
                if (type === 'form_submitted') return { bg: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: 'file-text' };
                if (type === 'page_visited') return { bg: 'bg-violet-50 text-violet-700 border-violet-200', icon: 'globe' };
                if (type === 'salesforce_synced') return { bg: 'bg-sky-50 text-[#0176d3] border-sky-200', icon: 'cloud' };
                if (type === 'appointment') return { bg: 'bg-amber-50 text-amber-700 border-amber-200', icon: 'calendar' };
                if (type === 'workflow') return { bg: 'bg-indigo-50 text-indigo-700 border-indigo-200', icon: 'zap' };
                return { bg: 'bg-blue-50 text-blue-700 border-blue-200', icon: 'user-plus' };
            };

            let html = '';
            let lastDay = '';

            this.activities.forEach((act, idx) => {
                const day = fmtDayLabel(act.timestamp);
                if (day && day !== lastDay) {
                    lastDay = day;
                    html += `<p class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 pt-1">${esc(day)}</p>`;
                }

                const style = iconForType(act.type);
                const clickable = Boolean(act.hasModal && act.detailModal);

                html += `
                    <div class="flex items-start gap-2.5">
                        <div class="w-7 h-7 rounded-lg border ${style.bg} flex items-center justify-center shrink-0 mt-0.5">
                            <i data-lucide="${style.icon}" class="w-3.5 h-3.5"></i>
                        </div>
                        <div class="flex-1 min-w-0 p-2.5 rounded-xl border ${clickable ? 'border-slate-200 hover:border-blue-400 hover:bg-blue-50/30 cursor-pointer transition-all' : 'border-slate-100 bg-slate-50/70'} space-y-1" ${clickable ? `onclick="Contact360UI.openActivityModal(${idx})"` : ''}>
                            <div class="flex items-center justify-between gap-2">
                                <p class="text-xs font-extrabold ${clickable ? 'text-[#0176d3] hover:underline' : 'text-slate-800'} truncate">${esc(act.title)}</p>
                                ${clickable ? '<span class="text-[10px] font-bold text-[#0176d3] shrink-0">Ver ↗</span>' : ''}
                            </div>
                            ${act.source ? `<p class="text-[10px] font-semibold text-blue-700 bg-blue-50/70 px-2 py-0.5 rounded inline-block">Fuente: ${esc(act.source)}</p>` : ''}
                            ${act.campaign ? `<p class="text-[11px] text-slate-600 leading-snug break-words"><span class="font-semibold text-slate-500">Campaña:</span> ${esc(act.campaign)}</p>` : ''}
                            ${act.subtitle ? `<p class="text-[11px] text-slate-700 font-medium leading-snug break-words">${esc(act.subtitle)}</p>` : ''}
                            <div class="flex items-center justify-between gap-2 pt-0.5 text-[10px] text-slate-400">
                                <span class="truncate max-w-[130px] text-blue-600/80">${esc(act.path || '')}</span>
                                <span class="shrink-0">${esc(fmtTime(act.timestamp))}</span>
                            </div>
                        </div>
                    </div>
                `;
            });

            list.innerHTML = html;
        },

        openActivityModal(activityIdx) {
            const act = this.activities[activityIdx];
            if (!act || !act.detailModal) return;

            const modal = document.getElementById('modal-c360-activity-detail');
            const body = document.getElementById('c360-activity-modal-body');
            if (!modal || !body) return;

            const dm = act.detailModal;

            const renderTable = (rows) => {
                if (!rows || !rows.length) return '';
                return `
                    <div class="border border-slate-200 rounded-xl overflow-hidden">
                        <table class="w-full text-left border-collapse">
                            <tbody class="divide-y divide-slate-200">
                                ${rows.map(r => {
                                    const valStr = String(r.value ?? '');
                                    const isUrl = /^https?:\/\//i.test(valStr) || valStr.startsWith('/api/sites/assets/');
                                    const valHtml = isUrl
                                        ? `<a href="${esc(valStr)}" target="_blank" rel="noopener noreferrer" class="text-[#0176d3] underline break-all">${esc(valStr)}</a>`
                                        : `<span class="break-words">${esc(valStr)}</span>`;
                                    return `
                                        <tr class="hover:bg-slate-50/70">
                                            <td class="w-1/3 px-4 py-2.5 font-semibold text-slate-600 bg-slate-50/70 border-r border-slate-200 align-top">${esc(r.label)}</td>
                                            <td class="w-2/3 px-4 py-2.5 text-slate-800 font-medium align-top break-all">${valHtml}</td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    </div>
                `;
            };

            let sections = '';

            if (Array.isArray(dm.responses) && dm.responses.length) {
                sections += `
                    <div class="space-y-2">
                        <h4 class="text-xs font-extrabold text-slate-800">${esc(dm.heading || 'Detalles del envío del formulario')}</h4>
                        ${renderTable(dm.responses)}
                    </div>
                `;
            }

            if (Array.isArray(dm.pageDetails) && dm.pageDetails.length) {
                sections += `
                    <div class="space-y-2">
                        <h4 class="text-xs font-extrabold text-slate-800">Detalles de la página y Atribución</h4>
                        ${renderTable(dm.pageDetails)}
                    </div>
                `;
            }

            if (Array.isArray(dm.eventData) && dm.eventData.length) {
                const formattedEvent = dm.eventData.map(row => ({
                    label: row.label,
                    value: row.label.toLowerCase().includes('creado') ? fmtDateTime(row.value) || row.value : row.value
                }));
                sections += `
                    <div class="space-y-2">
                        <h4 class="text-xs font-extrabold text-slate-800">Datos de eventos</h4>
                        ${renderTable(formattedEvent)}
                    </div>
                `;
            }

            body.innerHTML = sections || '<p class="text-xs text-slate-400 text-center py-8">No hay detalles adicionales registrados para este evento.</p>';
            modal.classList.remove('hidden');
            if (typeof global.lucide !== 'undefined') global.lucide.createIcons();
        },

        closeActivityModal() {
            document.getElementById('modal-c360-activity-detail')?.classList.add('hidden');
        }
    };

    global.Contact360UI = Contact360UI;
})(window);