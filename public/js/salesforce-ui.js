(function (global) {
    'use strict';

    const SF_ACTIVATION_WHATSAPP = '34613953678';
    const SF_ACTIVATION_PHONE_LABEL = '+34 613 95 36 78';

    const BASE_CRM_FIELDS = [
        { key: 'name', label: 'Nombre completo del cliente' },
        { key: 'first_name', label: 'Nombre (pila)' },
        { key: 'last_name', label: 'Apellidos' },
        { key: 'email', label: 'Correo electrónico' },
        { key: 'phone', label: 'Teléfono' },
        { key: 'direccion_vivienda', label: 'Dirección / Inmueble (combinado)' },
        { key: 'valor_vivienda', label: 'Valor / Precio vivienda' },
        { key: 'habitaciones', label: 'Nº de habitaciones' },
        { key: 'value', label: 'Valor comercial de la oportunidad' },
        { key: 'source', label: 'Origen / Canal' },
        { key: 'landing_name', label: 'Nombre de la Landing Page' },
        { key: 'offer_purpose', label: 'Oferta / Propósito' },
        { key: 'utm_campaign', label: 'UTM Campaign (Meta Ads)' },
        { key: 'utm_source', label: 'UTM Source' },
        { key: 'notes', label: 'Notas comerciales CRM' },
        { key: 'full_description', label: 'Resumen completo (todos los campos)' }
    ];

    function sfEsc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function sfFmtDateTime(iso) {
        if (typeof global.formatDateTimeShort === 'function') return global.formatDateTimeShort(iso);
        if (!iso) return '';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        return d.toLocaleString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    }

    function getClientContextForSupport() {
        const u = global.currentUser || global.Store?.user || {};
        let tenantId = u.tenantId || u.tenant_id || '';
        if (!tenantId) {
            const m = window.location.pathname.match(/\/(ten_[a-zA-Z0-9_-]+)/);
            if (m) tenantId = m[1];
        }
        const company = u.tenantName || u.companyName || u.name || 'Mi empresa';
        const email = u.email || '';
        return { company, tenantId, email };
    }

    const SalesforceUI = {
        activeTab: 'web_to_lead',
        featureEnabled: false,
        crmCustomFields: [],
        sfMetadata: {
            stages: [],
            accountFields: [],
            opportunityFields: [],
            xtucasaPresetMatches: null
        },
        fieldMappings: [],
        chooserMode: 'web_to_lead',

        ensureActivationModal() {
            if (document.getElementById('modal-sf-activation-locked')) return;
            const wrapper = document.createElement('div');
            wrapper.id = 'modal-sf-activation-locked';
            wrapper.className = 'fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-[135] hidden flex items-center justify-center p-4';
            wrapper.onclick = (e) => {
                if (e.target === wrapper) this.closeActivationModal();
            };
            wrapper.innerHTML = `
                <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden text-left">
                    <div class="p-5 bg-gradient-to-r from-[#0f172a] via-[#032d60] to-[#0176d3] text-white flex items-center justify-between gap-3">
                        <div class="flex items-center gap-3 min-w-0">
                            <div class="w-10 h-10 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                                <i data-lucide="lock" class="w-5 h-5 text-sky-200"></i>
                            </div>
                            <div class="min-w-0">
                                <span class="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-400/20 text-amber-200 border border-amber-300/30">
                                    Módulo Add-on Premium
                                </span>
                                <h3 class="text-sm font-extrabold mt-1 truncate">Activar Integración con Salesforce CRM</h3>
                            </div>
                        </div>
                        <button type="button" onclick="SalesforceUI.closeActivationModal()" class="p-1.5 rounded-lg text-white/75 hover:text-white hover:bg-white/10 transition-colors">
                            <i data-lucide="x" class="w-5 h-5"></i>
                        </button>
                    </div>

                    <div class="p-5 space-y-4 text-xs text-slate-700">
                        <p class="leading-relaxed">
                            La conexión oficial con <strong>Salesforce CRM</strong> (Web-to-Lead y Noticias / Oportunidades por API REST) se activa bajo solicitud desde administración. Elige la opción que aplica a tu empresa:
                        </p>

                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div class="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200 space-y-1">
                                <div class="flex items-center gap-1.5 font-extrabold text-sky-950">
                                    <i data-lucide="shopping-bag" class="w-4 h-4 text-[#0176d3]"></i>
                                    <span>1. No tengo Salesforce</span>
                                </div>
                                <p class="text-[11px] text-slate-600 leading-relaxed">
                                    Te asesoramos para contratar la licencia adecuada de Salesforce y dejamos tu integración lista.
                                </p>
                            </div>
                            <div class="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-1">
                                <div class="flex items-center gap-1.5 font-extrabold text-emerald-950">
                                    <i data-lucide="key-round" class="w-4 h-4 text-emerald-600"></i>
                                    <span>2. Ya tengo licencia</span>
                                </div>
                                <p class="text-[11px] text-slate-600 leading-relaxed">
                                    Abona la activación del conector y desbloqueamos el botón <strong>Conectar</strong> en tu CRM al instante.
                                </p>
                            </div>
                        </div>

                        <div id="sf-act-client-ref" class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2"></div>

                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                            <button type="button" onclick="SalesforceUI.openSupportCalendarFromActivation()" class="w-full py-3 px-4 rounded-xl bg-[#0176d3] hover:bg-[#015ba3] text-white font-extrabold text-xs shadow-sm transition-all flex items-center justify-center gap-2">
                                <i data-lucide="calendar" class="w-4 h-4"></i>
                                <span>Agendar en Calendario</span>
                            </button>
                            <a id="sf-act-whatsapp-link" href="#" target="_blank" rel="noopener noreferrer" class="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-sm transition-all flex items-center justify-center gap-2">
                                <i data-lucide="message-circle" class="w-4 h-4"></i>
                                <span>Consulta por WhatsApp</span>
                            </a>
                        </div>
                        <p class="text-[10px] text-center text-slate-400">
                            Atención rápida por WhatsApp: ${SF_ACTIVATION_PHONE_LABEL} · Activación gestionada desde StelaFunnels
                        </p>
                    </div>
                </div>
            `;
            document.body.appendChild(wrapper);
        },

        openActivationModal() {
            this.ensureActivationModal();
            const ctx = getClientContextForSupport();
            const refBox = document.getElementById('sf-act-client-ref');
            if (refBox) {
                refBox.innerHTML = `
                    <span>Empresa: <strong class="text-slate-800">${sfEsc(ctx.company)}</strong></span>
                    ${ctx.tenantId ? `<span class="font-mono text-[10px] bg-white px-2 py-0.5 rounded border border-slate-200 text-slate-600">ID: ${sfEsc(ctx.tenantId)}</span>` : ''}
                `;
            }

            const waMsg = `Hola equipo StelaFunnels, quiero información para activar el módulo de Salesforce CRM en nuestra cuenta.\nEmpresa: ${ctx.company}${ctx.tenantId ? `\nID CRM: ${ctx.tenantId}` : ''}${ctx.email ? `\nCorreo: ${ctx.email}` : ''}`;
            const waLink = document.getElementById('sf-act-whatsapp-link');
            if (waLink) {
                waLink.href = `https://wa.me/${SF_ACTIVATION_WHATSAPP}?text=${encodeURIComponent(waMsg)}`;
            }

            document.getElementById('modal-sf-activation-locked')?.classList.remove('hidden');
            if (typeof global.lucide !== 'undefined') global.lucide.createIcons();
        },

        closeActivationModal() {
            document.getElementById('modal-sf-activation-locked')?.classList.add('hidden');
        },

        openSupportCalendarFromActivation() {
            this.closeActivationModal();

            if (global.CalendarUI && typeof global.CalendarUI.openSupportModal === 'function') {
                global.CalendarUI.openSupportModal();
                return;
            }
            if (global.App && typeof global.App.openSupportCalendar === 'function') {
                global.App.openSupportCalendar();
                return;
            }
            if (global.App && typeof global.App.openSupportModal === 'function') {
                global.App.openSupportModal();
                return;
            }

            // Reutiliza el botón "Agendar Soporte" existente en el menú lateral para abrir tu calendario actual
            const candidates = document.querySelectorAll('aside button, aside a, nav button, nav a');
            for (const el of candidates) {
                const txt = (el.textContent || '').trim().toLowerCase();
                if (txt.includes('agendar soporte')) {
                    el.click();
                    return;
                }
            }

            window.open('/c/soporte', '_blank', 'noopener,noreferrer');
        },

        syncContact360SalesforceVisibility(isEnabled) {
            const btnDesktop = document.getElementById('btn-c360-send-sf');
            if (btnDesktop && btnDesktop.parentElement) {
                btnDesktop.parentElement.style.display = isEnabled ? '' : 'none';
            }
            const statusMob = document.getElementById('c360-sf-status-mobile');
            if (statusMob && statusMob.parentElement) {
                statusMob.parentElement.style.display = isEnabled ? '' : 'none';
            }
        },

        applyLaunchpadLockVisual(actionBox, isLocked) {
            if (!actionBox) return;
            const rowCard = actionBox.parentElement;
            if (!rowCard) return;

            const leftContent = rowCard.firstElementChild;
            const existingWm = rowCard.querySelector('[data-sf-watermark="1"]');

            if (isLocked) {
                rowCard.classList.add('relative', 'overflow-hidden', 'bg-slate-50/90', 'border-dashed');
                if (leftContent && leftContent !== actionBox) {
                    leftContent.classList.add('opacity-50', 'grayscale', 'select-none');
                }
                if (!existingWm) {
                    const wm = document.createElement('div');
                    wm.setAttribute('data-sf-watermark', '1');
                    wm.className = 'pointer-events-none select-none absolute inset-0 flex items-center justify-center overflow-hidden';
                    wm.innerHTML = '<span class="text-[11px] sm:text-xs font-black uppercase tracking-[0.35em] text-slate-400/35 -rotate-6 whitespace-nowrap">MÓDULO INHABILITADO · SOLICITAR ACTIVACIÓN</span>';
                    rowCard.appendChild(wm);
                }
                actionBox.classList.add('relative', 'z-10');
            } else {
                rowCard.classList.remove('relative', 'overflow-hidden', 'bg-slate-50/90', 'border-dashed');
                if (leftContent && leftContent !== actionBox) {
                    leftContent.classList.remove('opacity-50', 'grayscale', 'select-none');
                }
                if (existingWm) existingWm.remove();
            }
        },

        ensureConfigModalMarkup() {
            const modal = document.getElementById('modal-salesforce-dom');
            if (!modal || modal.dataset.dualReady === '1') return;
            modal.dataset.dualReady = '1';

            modal.innerHTML = `
                <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden text-left">
                    <div class="p-5 bg-gradient-to-r from-[#032d60] to-[#0176d3] text-white flex items-center justify-between shrink-0">
                        <div class="flex items-center gap-3 min-w-0">
                            <div class="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                                <i data-lucide="cloud" class="w-5 h-5 text-sky-200"></i>
                            </div>
                            <div class="min-w-0">
                                <h3 class="text-sm font-extrabold tracking-tight truncate">Conectar Salesforce CRM (Dual)</h3>
                                <p class="text-[11px] text-sky-100/90 truncate">Elige Candidatos (Web-to-Lead), Noticias / Oportunidades (API REST) o ambos a la vez</p>
                            </div>
                        </div>
                        <button type="button" onclick="SalesforceUI.closeModal()" class="text-white/75 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors">
                            <i data-lucide="x" class="w-5 h-5"></i>
                        </button>
                    </div>

                    <!-- Pestañas de modalidad -->
                    <div class="px-5 pt-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                        <div class="flex items-center gap-2">
                            <button type="button" id="sf-tab-wtl" onclick="SalesforceUI.switchTab('web_to_lead')" class="px-3.5 py-2 rounded-t-xl text-xs font-extrabold border-b-2 border-[#0176d3] text-[#0176d3] bg-white transition-all">
                                1. Candidatos (Web-to-Lead)
                            </button>
                            <button type="button" id="sf-tab-opp" onclick="SalesforceUI.switchTab('opportunity')" class="px-3.5 py-2 rounded-t-xl text-xs font-bold border-b-2 border-transparent text-slate-500 hover:text-slate-800 transition-all">
                                2. Noticias / Oportunidades (API REST)
                            </button>
                        </div>
                        <div class="pb-2 flex items-center gap-2 text-[11px]">
                            <span class="font-bold text-slate-500">Envío por defecto:</span>
                            <select id="sf-default-mode" class="text-[11px] font-bold bg-white border border-slate-200 rounded-lg px-2 py-1 text-slate-800 outline-none focus:border-[#0176d3]">
                                <option value="web_to_lead">Lead (Web-to-Lead)</option>
                                <option value="opportunity">Noticia / Oportunidad (API)</option>
                            </select>
                        </div>
                    </div>

                    <form onsubmit="SalesforceUI.saveConfig(event)" class="p-5 overflow-y-auto custom-scrollbar space-y-4 text-xs flex-1">
                        <!-- PANEL 1: WEB-TO-LEAD -->
                        <div id="sf-panel-wtl" class="space-y-4">
                            <label class="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                                <div>
                                    <p class="text-xs font-extrabold text-slate-900">Habilitar modo Candidatos (Web-to-Lead)</p>
                                    <p class="text-[11px] text-slate-500">Compatible con cualquier licencia de Salesforce (Starter, Pro, Professional, Enterprise y Unlimited).</p>
                                </div>
                                <input type="checkbox" id="sf-wtl-enabled" checked class="w-4 h-4 rounded text-[#0176d3] shrink-0">
                            </label>

                            <div class="p-4 rounded-xl bg-sky-50/70 border border-sky-200 space-y-2.5">
                                <div class="flex flex-wrap items-center justify-between gap-2">
                                    <label class="text-[11px] font-extrabold text-sky-950 uppercase tracking-wider">Pega tu código HTML Web-to-Lead de Salesforce (Opcional)</label>
                                    <button type="button" onclick="SalesforceUI.extractFromSnippet(true)" class="bg-[#0176d3] hover:bg-[#015ba3] text-white text-[11px] font-bold px-3 py-1.5 rounded-lg transition-all">
                                        Detectar datos del HTML
                                    </button>
                                </div>
                                <textarea id="sf-html-snippet" rows="3" oninput="SalesforceUI.extractFromSnippet(false)" placeholder="Pega el bloque <form action=&quot;https://webto.salesforce.com/...&quot;> generado por Salesforce..." class="w-full font-mono text-[11px] bg-white border border-sky-200 rounded-xl p-3 outline-none focus:border-[#0176d3]"></textarea>
                            </div>

                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">ID de Organización Salesforce (oid)</label>
                                    <input type="text" id="sf-org-id" placeholder="Ej. 00DWV00000BjtoR" class="w-full font-mono text-xs border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                </div>
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Origen del Candidato (lead_source)</label>
                                    <input type="text" id="sf-lead-source" value="Web" placeholder="Web" class="w-full text-xs border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                </div>
                            </div>

                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">URL del formulario Web-to-Lead (action)</label>
                                <input type="url" id="sf-action-url" placeholder="https://webto.salesforce.com/servlet/servlet.WebToLead?encoding=UTF-8&orgId=..." class="w-full font-mono text-[11px] border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                            </div>

                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Compañía por defecto</label>
                                    <input type="text" id="sf-default-company" value="Stelafunnels" maxlength="40" class="w-full text-xs border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                </div>
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Correo para depuración (debugEmail)</label>
                                    <input type="email" id="sf-debug-email" placeholder="tu@correo.com" class="w-full text-xs border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                </div>
                            </div>

                            <div class="space-y-2">
                                <label class="flex items-start gap-2.5 cursor-pointer">
                                    <input type="checkbox" id="sf-include-desc" class="mt-0.5 w-4 h-4 rounded text-[#0176d3]">
                                    <span class="text-xs text-slate-700">Enviar campos dinámicos y notas al campo <strong>Descripción</strong> del Lead.</span>
                                </label>
                                <label class="flex items-start gap-2.5 cursor-pointer">
                                    <input type="checkbox" id="sf-test-debug" class="mt-0.5 w-4 h-4 rounded text-[#0176d3]">
                                    <span class="text-xs text-slate-700">Activar <strong>debug=1</strong> al enviar Lead de prueba.</span>
                                </label>
                            </div>
                        </div>

                        <!-- PANEL 2: API REST (ACCOUNT + OPPORTUNITY / NOTICIAS) -->
                        <div id="sf-panel-opp" class="hidden space-y-4">
                            <label class="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200 cursor-pointer">
                                <div>
                                    <p class="text-xs font-extrabold text-emerald-950">Habilitar modo Noticias / Oportunidades (Account + Opportunity)</p>
                                    <p class="text-[11px] text-emerald-900/80">Crea la Cuenta y la Oportunidad enlazada en la etapa elegida (ej. "Noticia") mediante OAuth2 Client Credentials.</p>
                                </div>
                                <input type="checkbox" id="sf-rest-enabled" class="w-4 h-4 rounded text-emerald-600 shrink-0">
                            </label>

                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <div class="sm:col-span-2">
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">URL de Instancia Salesforce (Mi Dominio) *</label>
                                    <input type="url" id="sf-rest-login-url" placeholder="https://tuempresa.my.salesforce.com" class="w-full font-mono text-xs border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                </div>
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Client ID (Connected App) *</label>
                                    <input type="text" id="sf-rest-client-id" autocomplete="off" placeholder="3MVG9..." class="w-full font-mono text-[11px] border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                </div>
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Client Secret *</label>
                                    <input type="password" id="sf-rest-client-secret" autocomplete="new-password" placeholder="Introduce Client Secret..." class="w-full font-mono text-[11px] border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                    <p id="sf-rest-secret-hint" class="hidden text-[10px] text-emerald-700 font-semibold mt-1">✓ Secret guardado cifrado. Déjalo vacío para mantener el actual.</p>
                                </div>
                            </div>

                            <div class="p-3.5 rounded-xl bg-sky-50/80 border border-sky-200 flex flex-wrap items-center justify-between gap-2">
                                <div class="text-[11px] text-sky-950">
                                    <strong>Detectar etapas y campos reales:</strong> conecta con tu Salesforce para listar los <code>StageName</code> exactos y tus campos <code>__c</code>.
                                </div>
                                <button type="button" id="btn-sf-describe" onclick="SalesforceUI.loadSalesforceMetadata()" class="bg-[#0176d3] hover:bg-[#015ba3] text-white text-[11px] font-extrabold px-3.5 py-2 rounded-xl shadow-sm transition-all shrink-0">
                                    Conectar y cargar etapas/campos
                                </button>
                            </div>

                            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                                <div class="sm:col-span-2">
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Etapa de Oportunidad (StageName) *</label>
                                    <div class="flex gap-2">
                                        <select id="sf-rest-stage-select" onchange="SalesforceUI.onStageSelectChange(this.value)" class="hidden flex-1 text-xs font-bold bg-white border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]"></select>
                                        <input type="text" id="sf-rest-stage-input" value="Noticia" placeholder="Ej. Noticia, Prospecting..." class="flex-1 text-xs font-bold border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                    </div>
                                </div>
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Cierre estimado (días)</label>
                                    <input type="number" id="sf-rest-close-days" min="1" max="365" value="30" class="w-full text-xs border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                </div>
                            </div>

                            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Nombre de Cuenta y Oportunidad</label>
                                    <select id="sf-rest-naming-mode" onchange="SalesforceUI.toggleCodePrefix()" class="w-full text-xs font-semibold bg-white border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                        <option value="client_name">Nombre del cliente (Estándar todos los sectores)</option>
                                        <option value="autocode">Código autonumérico (ej. NOTICIA-261218-2030-01)</option>
                                    </select>
                                </div>
                                <div id="sf-rest-prefix-wrap" class="hidden">
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Prefijo del código</label>
                                    <input type="text" id="sf-rest-code-prefix" value="NOTICIA" maxlength="24" placeholder="NOTICIA" class="w-full font-mono uppercase text-xs font-bold border border-slate-200 rounded-xl p-2.5 outline-none focus:border-[#0176d3]">
                                </div>
                            </div>

                            <div class="space-y-2">
                                <label class="flex items-start gap-2.5 cursor-pointer">
                                    <input type="checkbox" id="sf-rest-create-contact" class="mt-0.5 w-4 h-4 rounded text-[#0176d3]">
                                    <span class="text-xs text-slate-700 leading-snug">
                                        Crear también un <strong>Contacto (Contact) estándar</strong> vinculado a la Cuenta (recomendado para licencias sin campo de correo personalizado en Account).
                                    </span>
                                </label>
                                <label class="flex items-start gap-2.5 cursor-pointer">
                                    <input type="checkbox" id="sf-rest-include-desc" checked class="mt-0.5 w-4 h-4 rounded text-[#0176d3]">
                                    <span class="text-xs text-slate-700 leading-snug">
                                        Incluir resumen completo (correo, teléfono, dirección y respuestas de la landing) en el campo <strong>Description</strong> de la Oportunidad.
                                    </span>
                                </label>
                            </div>

                            <!-- VINCULACIÓN DE CAMPOS PERSONALIZADOS -->
                            <div class="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                                <div class="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <p class="text-[11px] font-extrabold text-slate-900 uppercase tracking-wider">Mapeo de campos con Objetos y Campos de StelaFunnels (Opcional)</p>
                                        <p class="text-[11px] text-slate-500">Vincula campos de tus formularios/objetos o valores fijos (ej. checkboxes <code>true</code>) con campos de Account u Opportunity.</p>
                                    </div>
                                    <div class="flex items-center gap-1.5">
                                        <button type="button" onclick="SalesforceUI.applyRealEstatePreset()" class="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-extrabold px-2.5 py-1.5 rounded-lg transition-all">
                                            Preset Noticias (Inmobiliaria)
                                        </button>
                                        <button type="button" onclick="SalesforceUI.addMappingRow()" class="bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-bold px-2.5 py-1.5 rounded-lg transition-all">
                                            + Añadir campo
                                        </button>
                                    </div>
                                </div>
                                <div id="sf-mappings-list" class="space-y-2"></div>
                            </div>
                        </div>

                        <!-- CONFIGURACIÓN GLOBAL DE ENVÍO -->
                        <div class="pt-3 border-t border-slate-200">
                            <label class="flex items-start gap-2.5 cursor-pointer">
                                <input type="checkbox" id="sf-auto-send" checked class="mt-0.5 w-4 h-4 rounded text-[#0176d3]">
                                <span class="text-xs text-slate-700 leading-snug">
                                    <strong>Envío automático al entrar un nuevo lead (Lead Entrante)</strong> usando el modo por defecto seleccionado arriba.<br>
                                    <span class="text-[11px] text-slate-500">Si lo desmarcas, solo se enviarán manualmente desde la ficha (donde siempre podrás elegir Lead o Noticia antes de enviar).</span>
                                </span>
                            </label>
                        </div>

                        <div id="sf-modal-feedback" class="hidden"></div>

                        <div class="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                            <button type="button" id="btn-sf-disconnect" onclick="SalesforceUI.disconnect()" class="hidden text-xs font-bold text-rose-600 hover:bg-rose-50 px-3 py-2 rounded-xl transition-colors">
                                Desconectar todo
                            </button>
                            <div class="flex flex-wrap items-center gap-2 ml-auto">
                                <button type="button" id="btn-sf-test" onclick="SalesforceUI.sendTestLead()" class="bg-sky-50 hover:bg-sky-100 text-[#0176d3] border border-sky-200 px-3.5 py-2 rounded-xl text-xs font-bold transition-all">
                                    Enviar prueba (pestaña activa)
                                </button>
                                <button type="submit" id="btn-sf-save" class="bg-[#0176d3] hover:bg-[#015ba3] text-white px-4 py-2 rounded-xl text-xs font-extrabold shadow-sm transition-all">
                                    Guardar configuración
                                </button>
                            </div>
                        </div>
                    </form>
                </div>
            `;
        },

        ensureSendChooserModal() {
            if (document.getElementById('modal-sf-send-chooser')) return;
            const wrapper = document.createElement('div');
            wrapper.id = 'modal-sf-send-chooser';
            wrapper.className = 'fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-[130] hidden flex items-center justify-center p-4';
            wrapper.onclick = (e) => {
                if (e.target === wrapper) this.closeSendChooser();
            };
            wrapper.innerHTML = `
                <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden text-left">
                    <div class="p-4 bg-gradient-to-r from-[#032d60] to-[#0176d3] text-white flex items-center justify-between">
                        <div class="flex items-center gap-2.5">
                            <div class="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center">
                                <i data-lucide="cloud" class="w-4 h-4 text-sky-200"></i>
                            </div>
                            <div>
                                <h3 class="text-sm font-extrabold">¿Cómo deseas enviar a Salesforce?</h3>
                                <p id="sf-chooser-lead-name" class="text-[11px] text-sky-100/90 truncate max-w-[260px]">Contacto</p>
                            </div>
                        </div>
                        <button type="button" onclick="SalesforceUI.closeSendChooser()" class="p-1 rounded-lg text-white/75 hover:text-white hover:bg-white/10">
                            <i data-lucide="x" class="w-4 h-4"></i>
                        </button>
                    </div>

                    <div class="p-5 space-y-3.5 text-xs">
                        <div id="sf-chooser-dup-warning" class="hidden p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold"></div>

                        <button type="button" id="sf-choice-wtl" onclick="SalesforceUI.selectChooserMode('web_to_lead')" class="w-full text-left p-3.5 rounded-xl border-2 transition-all flex items-start gap-3">
                            <div class="w-9 h-9 rounded-xl bg-sky-50 text-[#0176d3] border border-sky-200 flex items-center justify-center shrink-0 mt-0.5">
                                <i data-lucide="user-plus" class="w-4 h-4"></i>
                            </div>
                            <div class="min-w-0 flex-1">
                                <div class="flex items-center justify-between gap-2">
                                    <p class="text-xs font-extrabold text-slate-900">Como Lead (Web-to-Lead)</p>
                                    <span id="sf-choice-wtl-badge" class="text-[10px] font-bold px-2 py-0.5 rounded-full"></span>
                                </div>
                                <p class="text-[11px] text-slate-500 mt-0.5">Envía el contacto al objeto estándar Candidato (Lead) de Salesforce.</p>
                            </div>
                        </button>

                        <button type="button" id="sf-choice-opp" onclick="SalesforceUI.selectChooserMode('opportunity')" class="w-full text-left p-3.5 rounded-xl border-2 transition-all flex items-start gap-3">
                            <div class="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0 mt-0.5">
                                <i data-lucide="briefcase" class="w-4 h-4"></i>
                            </div>
                            <div class="min-w-0 flex-1">
                                <div class="flex items-center justify-between gap-2">
                                    <p class="text-xs font-extrabold text-slate-900">Como Noticia / Oportunidad (API)</p>
                                    <span id="sf-choice-opp-badge" class="text-[10px] font-bold px-2 py-0.5 rounded-full"></span>
                                </div>
                                <p class="text-[11px] text-slate-500 mt-0.5">Crea la Cuenta (Account) y la Oportunidad enlazada con tus campos vinculados.</p>
                            </div>
                        </button>

                        <div id="sf-chooser-stage-box" class="hidden p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                            <label class="block text-[10px] font-extrabold uppercase text-slate-500">Etapa (StageName) en Salesforce</label>
                            <select id="sf-chooser-stage-select" class="hidden w-full text-xs font-bold bg-white border border-slate-200 rounded-lg p-2 outline-none focus:border-[#0176d3]"></select>
                            <input type="text" id="sf-chooser-stage-input" class="w-full text-xs font-bold bg-white border border-slate-200 rounded-lg p-2 outline-none focus:border-[#0176d3]" placeholder="Noticia">
                        </div>

                        <div id="sf-chooser-feedback" class="hidden p-2.5 rounded-xl text-xs font-semibold"></div>
                    </div>

                    <div class="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
                        <button type="button" onclick="SalesforceUI.closeSendChooser(); SalesforceUI.openModal();" class="text-[11px] font-bold text-slate-500 hover:text-slate-800">
                            Configurar conexión
                        </button>
                        <div class="flex items-center gap-2">
                            <button type="button" onclick="SalesforceUI.closeSendChooser()" class="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-100">
                                Cancelar
                            </button>
                            <button type="button" id="btn-sf-confirm-send" onclick="SalesforceUI.confirmSendActiveLead()" class="bg-[#0176d3] hover:bg-[#015ba3] text-white px-4 py-2 rounded-xl text-xs font-extrabold shadow-sm transition-all">
                                Confirmar envío
                            </button>
                        </div>
                    </div>
                </div>
            `;
            document.body.appendChild(wrapper);
        },

        switchTab(tab) {
            this.activeTab = tab === 'opportunity' ? 'opportunity' : 'web_to_lead';
            const isWtl = this.activeTab === 'web_to_lead';

            document.getElementById('sf-panel-wtl')?.classList.toggle('hidden', !isWtl);
            document.getElementById('sf-panel-opp')?.classList.toggle('hidden', isWtl);

            const tWtl = document.getElementById('sf-tab-wtl');
            const tOpp = document.getElementById('sf-tab-opp');
            if (tWtl) {
                tWtl.className = isWtl
                    ? 'px-3.5 py-2 rounded-t-xl text-xs font-extrabold border-b-2 border-[#0176d3] text-[#0176d3] bg-white transition-all'
                    : 'px-3.5 py-2 rounded-t-xl text-xs font-bold border-b-2 border-transparent text-slate-500 hover:text-slate-800 transition-all';
            }
            if (tOpp) {
                tOpp.className = !isWtl
                    ? 'px-3.5 py-2 rounded-t-xl text-xs font-extrabold border-b-2 border-emerald-600 text-emerald-700 bg-white transition-all'
                    : 'px-3.5 py-2 rounded-t-xl text-xs font-bold border-b-2 border-transparent text-slate-500 hover:text-slate-800 transition-all';
            }
            const btnTest = document.getElementById('btn-sf-test');
            if (btnTest) {
                btnTest.textContent = isWtl ? 'Enviar Lead de prueba' : 'Enviar Noticia de prueba';
            }
        },

        toggleCodePrefix() {
            const mode = document.getElementById('sf-rest-naming-mode')?.value || 'client_name';
            document.getElementById('sf-rest-prefix-wrap')?.classList.toggle('hidden', mode !== 'autocode');
        },

        onStageSelectChange(val) {
            const inp = document.getElementById('sf-rest-stage-input');
            if (inp && val) inp.value = val;
        },

        populateStageControls(stages, currentStage) {
            const sel = document.getElementById('sf-rest-stage-select');
            const inp = document.getElementById('sf-rest-stage-input');
            const list = Array.isArray(stages) ? stages : [];
            if (inp) inp.value = currentStage || 'Noticia';

            if (sel && list.length > 0) {
                sel.innerHTML = list.map(s => `<option value="${sfEsc(s.value)}">${sfEsc(s.label || s.value)}</option>`).join('');
                if (currentStage && list.some(s => s.value === currentStage)) {
                    sel.value = currentStage;
                } else {
                    const noticia = list.find(s => String(s.value).toLowerCase() === 'noticia');
                    sel.value = noticia ? noticia.value : list[0].value;
                    if (inp && !currentStage) inp.value = sel.value;
                }
                sel.classList.remove('hidden');
            } else if (sel) {
                sel.classList.add('hidden');
            }
        },

        async loadCrmObjectFields() {
            try {
                const res = await fetch('/api/objects/fields');
                const data = await res.json();
                if (data.success && Array.isArray(data.fields)) {
                    this.crmCustomFields = data.fields;
                }
            } catch (e) {
                this.crmCustomFields = [];
            }
        },

        getAllCrmSourceOptions() {
            const opts = BASE_CRM_FIELDS.map(f => ({ key: f.key, label: `[Estándar] ${f.label}` }));
            const seen = new Set(BASE_CRM_FIELDS.map(f => f.key));
            for (const f of this.crmCustomFields) {
                if (!f || !f.field_key) continue;
                const fullKey = `custom.${f.field_key}`;
                if (seen.has(fullKey)) continue;
                seen.add(fullKey);
                opts.push({
                    key: fullKey,
                    label: `[${f.object_name_plural || 'Objeto'}] ${f.name} (${f.field_key})`
                });
            }
            return opts;
        },

        renderMappingsList() {
            const container = document.getElementById('sf-mappings-list');
            if (!container) return;

            if (!this.fieldMappings.length) {
                container.innerHTML = '<div class="p-3 rounded-xl bg-white border border-dashed border-slate-300 text-[11px] text-slate-400 text-center">Sin campos extra mapeados (se usarán los campos estándar de Account y Opportunity + Descripción). Pulsa <strong>+ Añadir campo</strong> o <strong>Preset Noticias</strong> si tu Salesforce usa campos <code>__c</code>.</div>';
                return;
            }

            const crmOptions = this.getAllCrmSourceOptions();

            container.innerHTML = this.fieldMappings.map((m, idx) => {
                const sfList = m.object === 'Account'
                    ? (this.sfMetadata.accountFields || [])
                    : (this.sfMetadata.opportunityFields || []);
                const listId = `sf-dl-${idx}`;
                const dataListHtml = sfList.length
                    ? `<datalist id="${listId}">${sfList.map(f => `<option value="${sfEsc(f.name)}">${sfEsc(f.label)} (${sfEsc(f.type)})</option>`).join('')}</datalist>`
                    : '';

                const sourceControl = m.sourceType === 'fixed'
                    ? `<input type="text" value="${sfEsc(m.fixedValue || '')}" oninput="SalesforceUI.updateMapping(${idx}, 'fixedValue', this.value)" placeholder="${m.valueType === 'boolean' ? 'true / false' : 'Valor fijo...'}" class="w-full text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:border-[#0176d3]">`
                    : `<select onchange="SalesforceUI.updateMapping(${idx}, 'sourceKey', this.value)" class="w-full text-[11px] bg-white border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:border-[#0176d3]">
                        ${crmOptions.map(o => `<option value="${sfEsc(o.key)}" ${o.key === m.sourceKey ? 'selected' : ''}>${sfEsc(o.label)}</option>`).join('')}
                       </select>`;

                return `
                    <div class="p-2.5 bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                        <div class="sm:col-span-2">
                            <select onchange="SalesforceUI.updateMapping(${idx}, 'object', this.value)" class="w-full text-[11px] font-bold bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 outline-none">
                                <option value="Account" ${m.object === 'Account' ? 'selected' : ''}>Account</option>
                                <option value="Opportunity" ${m.object === 'Opportunity' ? 'selected' : ''}>Opportunity</option>
                            </select>
                        </div>
                        <div class="sm:col-span-3">
                            <input type="text" list="${listId}" value="${sfEsc(m.sfField || '')}" oninput="SalesforceUI.updateMapping(${idx}, 'sfField', this.value)" placeholder="Campo API (ej. Inmuebles__c)" class="w-full font-mono text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:bg-white focus:border-[#0176d3]">
                            ${dataListHtml}
                        </div>
                        <div class="sm:col-span-2">
                            <select onchange="SalesforceUI.updateMapping(${idx}, 'sourceType', this.value)" class="w-full text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 outline-none">
                                <option value="crm_field" ${m.sourceType !== 'fixed' ? 'selected' : ''}>Campo CRM</option>
                                <option value="fixed" ${m.sourceType === 'fixed' ? 'selected' : ''}>Valor fijo</option>
                            </select>
                        </div>
                        <div class="sm:col-span-3">${sourceControl}</div>
                        <div class="sm:col-span-1">
                            <select onchange="SalesforceUI.updateMapping(${idx}, 'valueType', this.value)" title="Tipo de dato" class="w-full text-[10px] font-bold bg-slate-50 border border-slate-200 rounded-lg px-1 py-1.5 outline-none">
                                <option value="string" ${m.valueType === 'string' ? 'selected' : ''}>Txt</option>
                                <option value="boolean" ${m.valueType === 'boolean' ? 'selected' : ''}>Bool</option>
                                <option value="number" ${m.valueType === 'number' ? 'selected' : ''}>Num</option>
                            </select>
                        </div>
                        <div class="sm:col-span-1 flex justify-end">
                            <button type="button" onclick="SalesforceUI.removeMappingRow(${idx})" title="Quitar regla" class="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 font-bold">✕</button>
                        </div>
                    </div>
                `;
            }).join('');
        },

        addMappingRow(initial = null) {
            this.fieldMappings.push(initial || {
                object: 'Opportunity',
                sfField: '',
                sourceType: 'crm_field',
                sourceKey: 'direccion_vivienda',
                fixedValue: '',
                valueType: 'string'
            });
            this.renderMappingsList();
        },

        updateMapping(idx, key, val) {
            if (!this.fieldMappings[idx]) return;
            this.fieldMappings[idx][key] = val;
            if (key === 'sourceType' || key === 'object' || key === 'valueType') {
                if (key === 'sourceType' && val === 'crm_field' && !this.fieldMappings[idx].sourceKey) {
                    this.fieldMappings[idx].sourceKey = 'name';
                }
                this.renderMappingsList();
            }
        },

        removeMappingRow(idx) {
            this.fieldMappings.splice(idx, 1);
            this.renderMappingsList();
        },

        applyRealEstatePreset() {
            const preset = [
                { object: 'Account', sfField: 'Nombre_del_Vendedor__c', sourceType: 'crm_field', sourceKey: 'name', fixedValue: '', valueType: 'string' },
                { object: 'Account', sfField: 'Correo_Electr_nico__c', sourceType: 'crm_field', sourceKey: 'email', fixedValue: '', valueType: 'string' },
                { object: 'Opportunity', sfField: 'Inmuebles__c', sourceType: 'crm_field', sourceKey: 'direccion_vivienda', fixedValue: '', valueType: 'string' },
                { object: 'Opportunity', sfField: 'Noticias__c', sourceType: 'fixed', sourceKey: '', fixedValue: 'true', valueType: 'boolean' },
                { object: 'Opportunity', sfField: 'Noticias_Web__c', sourceType: 'fixed', sourceKey: '', fixedValue: 'true', valueType: 'boolean' }
            ];
            this.fieldMappings = preset;
            const stageInput = document.getElementById('sf-rest-stage-input');
            if (stageInput) stageInput.value = 'Noticia';
            const namingSel = document.getElementById('sf-rest-naming-mode');
            if (namingSel) namingSel.value = 'autocode';
            const prefixInput = document.getElementById('sf-rest-code-prefix');
            if (prefixInput) prefixInput.value = 'NOTICIA';
            this.toggleCodePrefix();
            this.renderMappingsList();
            this.showFeedback('Preset Noticias (Inmobiliaria) cargado con código autonumérico NOTICIA y tus 5 campos personalizados. Recuerda guardar.', 'info');
        },

        async loadSalesforceMetadata() {
            const btn = document.getElementById('btn-sf-describe');
            const loginUrl = document.getElementById('sf-rest-login-url')?.value.trim() || '';
            const clientId = document.getElementById('sf-rest-client-id')?.value.trim() || '';
            const clientSecret = document.getElementById('sf-rest-client-secret')?.value.trim() || '';

            if (!loginUrl || !clientId) {
                this.showFeedback('Introduce primero la URL de instancia (Mi Dominio) y el Client ID de Salesforce.', 'error');
                return;
            }

            if (btn) {
                btn.disabled = true;
                btn.textContent = 'Conectando con Salesforce...';
            }

            try {
                const res = await fetch('/api/salesforce/rest/describe', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ loginUrl, clientId, clientSecret })
                });
                const data = await res.json();
                if (!data.success) {
                    this.showFeedback(data.error || 'No se pudo conectar con la API REST de Salesforce.', 'error');
                    return;
                }

                this.sfMetadata = {
                    stages: data.stages || [],
                    accountFields: data.accountFields || [],
                    opportunityFields: data.opportunityFields || [],
                    xtucasaPresetMatches: data.xtucasaPresetMatches || null
                };

                const currentStage = document.getElementById('sf-rest-stage-input')?.value.trim() || '';
                this.populateStageControls(this.sfMetadata.stages, currentStage);
                this.renderMappingsList();

                const stageCount = this.sfMetadata.stages.length;
                const accCount = this.sfMetadata.accountFields.length;
                const oppCount = this.sfMetadata.opportunityFields.length;
                this.showFeedback(`Conexión OAuth2 correcta (${data.instanceUrl}). Detectadas ${stageCount} etapas (StageName), ${accCount} campos en Account y ${oppCount} campos en Opportunity.`, 'success');
            } catch (err) {
                this.showFeedback('Error de red al consultar metadatos de Salesforce.', 'error');
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = 'Conectar y cargar etapas/campos';
                }
            }
        },

        showFeedback(msg, type = 'success') {
            const box = document.getElementById('sf-modal-feedback');
            if (!box) return;
            if (type === 'success') {
                box.className = 'p-3 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200';
            } else if (type === 'info') {
                box.className = 'p-3 rounded-xl text-xs font-semibold bg-sky-50 text-sky-800 border border-sky-200';
            } else {
                box.className = 'p-3 rounded-xl text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200';
            }
            box.textContent = msg;
            box.classList.remove('hidden');
        },

        hideFeedback() {
            document.getElementById('sf-modal-feedback')?.classList.add('hidden');
        },

        decodeEntities(str) {
            return String(str || '')
                .replace(/&amp;/gi, '&')
                .replace(/&quot;/gi, '"')
                .replace(/&#39;/gi, "'");
        },

        extractInputFromHtml(html, fieldName) {
            const inputs = String(html || '').match(/<input\b[^>]*>/gi) || [];
            const target = fieldName.toLowerCase();
            for (const tag of inputs) {
                const nm = tag.match(/\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
                const found = (nm?.[1] || nm?.[2] || nm?.[3] || '').trim().toLowerCase();
                if (found !== target) continue;
                const vm = tag.match(/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
                if (vm) return this.decodeEntities((vm[1] ?? vm[2] ?? vm[3] ?? '').trim());
            }
            return '';
        },

        extractFromSnippet(notifyIfEmpty = false) {
            const raw = document.getElementById('sf-html-snippet')?.value || '';
            if (!raw.trim()) {
                if (notifyIfEmpty) this.showFeedback('Pega primero el código HTML generado por Salesforce.', 'error');
                return;
            }

            const formMatch = raw.match(/<form\b[^>]*\baction\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
            const actionUrl = this.decodeEntities((formMatch?.[1] || formMatch?.[2] || formMatch?.[3] || '').trim());
            let orgId = this.extractInputFromHtml(raw, 'oid');
            if (!orgId && actionUrl) {
                try {
                    orgId = new URL(actionUrl).searchParams.get('orgId') || '';
                } catch {}
            }
            const leadSource = this.extractInputFromHtml(raw, 'lead_source');
            const debugEmail = this.extractInputFromHtml(raw, 'debugEmail');

            let detected = false;
            if (orgId) {
                document.getElementById('sf-org-id').value = orgId;
                detected = true;
            }
            if (actionUrl) {
                document.getElementById('sf-action-url').value = actionUrl;
                detected = true;
            }
            if (leadSource) {
                document.getElementById('sf-lead-source').value = leadSource;
            }
            if (debugEmail) {
                document.getElementById('sf-debug-email').value = debugEmail;
            }

            if (detected) {
                document.getElementById('sf-wtl-enabled').checked = true;
                this.showFeedback(`Datos extraídos correctamente del HTML (${orgId || 'URL detectada'}). Pulsa "Guardar configuración".`, 'info');
            } else if (notifyIfEmpty) {
                this.showFeedback('No se detectó el Org ID ni la URL en el texto pegado.', 'error');
            }
        },

        async checkStatus() {
            try {
                const res = await fetch('/api/salesforce/status');
                const data = await res.json();
                const featureEnabled = Object.prototype.hasOwnProperty.call(data, 'featureEnabled')
                    ? Boolean(data.featureEnabled)
                    : true;

                this.featureEnabled = featureEnabled;
                if (typeof global.Store !== 'undefined') {
                    global.Store.sfFeatureEnabled = featureEnabled;
                    global.Store.sfConnected = featureEnabled && Boolean(data.connected);
                    global.Store.sfConfig = featureEnabled ? (data.config || null) : null;
                }
                this.renderLaunchpadCard();
                this.syncContact360SalesforceVisibility(featureEnabled);
            } catch (e) {}
        },

        renderLaunchpadCard() {
            const actionBox = document.getElementById('sf-connection-action');
            const descEl = document.getElementById('sf-card-description');
            if (typeof global.updateLaunchpadProgress === 'function') global.updateLaunchpadProgress();
            if (!actionBox) return;

            const featureEnabled = typeof global.Store?.sfFeatureEnabled === 'boolean'
                ? global.Store.sfFeatureEnabled
                : this.featureEnabled;

            if (!featureEnabled) {
                this.applyLaunchpadLockVisual(actionBox, true);
                if (descEl) {
                    descEl.innerHTML = 'Módulo <strong>Add-on Premium</strong> inhabilitado. Contrata una licencia Salesforce o solicita la activación de tu licencia actual.';
                }
                actionBox.innerHTML = `
                    <div class="flex flex-wrap items-center justify-end gap-2">
                        <button type="button" disabled title="Módulo bloqueado. Solicita activación desde administración."
                            class="bg-slate-200 text-slate-400 font-bold text-xs px-3.5 py-2 rounded-xl cursor-not-allowed inline-flex items-center gap-1.5 select-none">
                            <i data-lucide="lock" class="w-3.5 h-3.5"></i>
                            <span>Conectar</span>
                        </button>
                        <button type="button" onclick="SalesforceUI.openActivationModal()"
                            class="bg-[#0176d3] hover:bg-[#015ba3] text-white font-extrabold text-xs px-3.5 py-2 rounded-xl shadow-sm transition-all inline-flex items-center gap-1.5">
                            <i data-lucide="sparkles" class="w-3.5 h-3.5"></i>
                            <span>Solicitar activación</span>
                        </button>
                    </div>
                `;
                if (typeof global.lucide !== 'undefined') global.lucide.createIcons();
                return;
            }

            this.applyLaunchpadLockVisual(actionBox, false);

            const connected = Boolean(global.Store?.sfConnected);
            const cfg = global.Store?.sfConfig || null;

            if (connected && cfg) {
                const caps = cfg.capabilities || {};
                const parts = [];
                if (caps.webToLead) parts.push(`Web-to-Lead (${sfEsc(cfg.orgId)})`);
                if (caps.opportunity) parts.push(`Noticias / Opportunity · Etapa: ${sfEsc(cfg.rest?.stageName || 'Noticia')}`);
                const autoTxt = cfg.autoSend ? 'Automático' : 'Manual (pregunta al enviar)';
                if (descEl) {
                    descEl.innerHTML = `Conectado: <strong>${parts.join(' + ')}</strong> · ${autoTxt}.`;
                }
                actionBox.innerHTML = `
                    <div class="flex items-center gap-2">
                        <div class="w-9 h-9 bg-emerald-600 rounded-full flex items-center justify-center text-white shadow-sm" title="Salesforce conectado">
                            <i data-lucide="check" class="w-5 h-5 stroke-[3]"></i>
                        </div>
                        <button onclick="SalesforceUI.openModal()" class="bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold px-3.5 py-2 rounded-xl transition-all shadow-sm">
                            Configurar
                        </button>
                    </div>
                `;
            } else {
                if (descEl) {
                    descEl.textContent = 'Conecta tu Salesforce como Candidatos (Web-to-Lead) o como Noticias / Oportunidades (Account + Opportunity).';
                }
                actionBox.innerHTML = `
                    <button onclick="SalesforceUI.openModal()" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-5 py-2.5 rounded-xl shadow-sm transition-all">
                        Conectar
                    </button>
                `;
            }
            if (typeof global.lucide !== 'undefined') global.lucide.createIcons();
        },

        async openModal(initialTab = null) {
            await this.checkStatus();
            if (global.Store?.sfFeatureEnabled === false) {
                this.openActivationModal();
                return;
            }

            this.ensureConfigModalMarkup();
            this.hideFeedback();
            await this.loadCrmObjectFields();

            const cfg = global.Store?.sfConfig || {};
            const rest = cfg.rest || {};
            const caps = cfg.capabilities || {};

            document.getElementById('sf-html-snippet').value = '';
            document.getElementById('sf-wtl-enabled').checked = cfg.orgId ? Boolean(cfg.webToLeadEnabled !== false) : true;
            document.getElementById('sf-org-id').value = cfg.orgId || '';
            document.getElementById('sf-action-url').value = cfg.actionUrl || '';
            document.getElementById('sf-lead-source').value = cfg.leadSource || 'Web';
            document.getElementById('sf-default-company').value = cfg.defaultCompany || 'Stelafunnels';
            document.getElementById('sf-debug-email').value = cfg.debugEmail || global.currentUser?.email || '';
            document.getElementById('sf-include-desc').checked = Boolean(cfg.includeDescription);
            document.getElementById('sf-test-debug').checked = false;

            document.getElementById('sf-rest-enabled').checked = Boolean(rest.enabled);
            document.getElementById('sf-rest-login-url').value = rest.loginUrl || '';
            document.getElementById('sf-rest-client-id').value = rest.clientId || '';
            document.getElementById('sf-rest-client-secret').value = '';
            document.getElementById('sf-rest-secret-hint')?.classList.toggle('hidden', !rest.hasClientSecret);
            document.getElementById('sf-rest-close-days').value = rest.closeDays || 30;
            document.getElementById('sf-rest-naming-mode').value = rest.namingMode || 'client_name';
            document.getElementById('sf-rest-code-prefix').value = rest.codePrefix || 'NOTICIA';
            document.getElementById('sf-rest-create-contact').checked = Boolean(rest.createContact);
            document.getElementById('sf-rest-include-desc').checked = rest.includeDescription !== false;
            this.toggleCodePrefix();

            this.sfMetadata.stages = Array.isArray(rest.cachedStages) ? rest.cachedStages : [];
            this.populateStageControls(this.sfMetadata.stages, rest.stageName || 'Noticia');

            this.fieldMappings = Array.isArray(rest.fieldMappings)
                ? rest.fieldMappings.map(m => ({ ...m }))
                : [];
            this.renderMappingsList();

            document.getElementById('sf-default-mode').value = cfg.defaultMode || (caps.opportunity && !caps.webToLead ? 'opportunity' : 'web_to_lead');
            document.getElementById('sf-auto-send').checked = cfg.autoSend !== false;

            const discBtn = document.getElementById('btn-sf-disconnect');
            if (discBtn) discBtn.classList.toggle('hidden', !global.Store?.sfConnected);

            const targetTab = initialTab || (caps.opportunity && !caps.webToLead ? 'opportunity' : 'web_to_lead');
            this.switchTab(targetTab);

            document.getElementById('modal-salesforce-dom').classList.remove('hidden');
            if (typeof global.lucide !== 'undefined') global.lucide.createIcons();
        },

        closeModal() {
            document.getElementById('modal-salesforce-dom')?.classList.add('hidden');
        },

        buildConfigPayload() {
            const stageVal = document.getElementById('sf-rest-stage-input')?.value.trim()
                || document.getElementById('sf-rest-stage-select')?.value
                || 'Noticia';

            return {
                enabled: true,
                defaultMode: document.getElementById('sf-default-mode')?.value || 'web_to_lead',
                autoSend: Boolean(document.getElementById('sf-auto-send')?.checked),
                webToLeadEnabled: Boolean(document.getElementById('sf-wtl-enabled')?.checked),
                htmlSnippet: document.getElementById('sf-html-snippet')?.value.trim() || '',
                orgId: document.getElementById('sf-org-id')?.value.trim() || '',
                actionUrl: document.getElementById('sf-action-url')?.value.trim() || '',
                leadSource: document.getElementById('sf-lead-source')?.value.trim() || 'Web',
                defaultCompany: document.getElementById('sf-default-company')?.value.trim() || 'Stelafunnels',
                debugEmail: document.getElementById('sf-debug-email')?.value.trim() || '',
                includeDescription: Boolean(document.getElementById('sf-include-desc')?.checked),
                rest: {
                    enabled: Boolean(document.getElementById('sf-rest-enabled')?.checked),
                    loginUrl: document.getElementById('sf-rest-login-url')?.value.trim() || '',
                    clientId: document.getElementById('sf-rest-client-id')?.value.trim() || '',
                    clientSecret: document.getElementById('sf-rest-client-secret')?.value.trim() || '',
                    stageName: stageVal,
                    closeDays: Number(document.getElementById('sf-rest-close-days')?.value) || 30,
                    namingMode: document.getElementById('sf-rest-naming-mode')?.value || 'client_name',
                    codePrefix: document.getElementById('sf-rest-code-prefix')?.value.trim() || 'NOTICIA',
                    createContact: Boolean(document.getElementById('sf-rest-create-contact')?.checked),
                    includeDescription: Boolean(document.getElementById('sf-rest-include-desc')?.checked),
                    cachedStages: this.sfMetadata.stages || [],
                    fieldMappings: this.fieldMappings
                }
            };
        },

        async saveConfig(e) {
            if (e) e.preventDefault();
            this.hideFeedback();

            const btn = document.getElementById('btn-sf-save');
            if (btn) {
                btn.disabled = true;
                btn.textContent = 'Guardando...';
            }

            try {
                const payload = this.buildConfigPayload();
                const res = await fetch('/api/salesforce/config', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();

                if (!data.success) {
                    this.showFeedback(data.error || 'No se pudo guardar la configuración.', 'error');
                    return false;
                }

                if (typeof global.Store !== 'undefined') {
                    global.Store.sfConnected = true;
                    global.Store.sfConfig = data.config;
                }
                document.getElementById('sf-org-id').value = data.config.orgId || '';
                document.getElementById('sf-action-url').value = data.config.actionUrl || '';
                document.getElementById('sf-rest-secret-hint')?.classList.toggle('hidden', !data.config.rest?.hasClientSecret);
                document.getElementById('btn-sf-disconnect')?.classList.remove('hidden');
                this.renderLaunchpadCard();
                this.showFeedback(data.message || 'Configuración de Salesforce guardada.', 'success');
                if (typeof global.App?.showToast === 'function') global.App.showToast('Salesforce guardado');
                return true;
            } catch (err) {
                this.showFeedback('Error de conexión al guardar la configuración.', 'error');
                return false;
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = 'Guardar configuración';
                }
            }
        },

        async sendTestLead() {
            const savedOk = await this.saveConfig(null);
            if (!savedOk) return;

            const mode = this.activeTab === 'opportunity' ? 'opportunity' : 'web_to_lead';
            const stageName = document.getElementById('sf-rest-stage-input')?.value.trim() || 'Noticia';

            const btn = document.getElementById('btn-sf-test');
            if (btn) {
                btn.disabled = true;
                btn.textContent = 'Enviando prueba...';
            }

            try {
                const res = await fetch('/api/salesforce/test', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        mode,
                        stageName,
                        debug: Boolean(document.getElementById('sf-test-debug')?.checked),
                        debugEmail: document.getElementById('sf-debug-email')?.value.trim() || ''
                    })
                });
                const data = await res.json();
                if (!data.success) {
                    this.showFeedback(data.error || 'No se pudo enviar la prueba a Salesforce.', 'error');
                    return;
                }
                this.showFeedback(data.message || 'Prueba enviada correctamente a Salesforce.', 'success');
            } catch (err) {
                this.showFeedback('Error de conexión al probar Salesforce.', 'error');
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = mode === 'opportunity' ? 'Enviar Noticia de prueba' : 'Enviar Lead de prueba';
                }
            }
        },

        async disconnect() {
            if (!confirm('¿Seguro que deseas desconectar toda la integración de Salesforce?')) return;
            try {
                const res = await fetch('/api/salesforce/config', { method: 'DELETE' });
                const data = await res.json();
                if (data.success) {
                    if (typeof global.Store !== 'undefined') {
                        global.Store.sfConnected = false;
                        global.Store.sfConfig = null;
                    }
                    this.renderLaunchpadCard();
                    this.closeModal();
                    if (typeof global.App?.showToast === 'function') global.App.showToast('Salesforce desconectado');
                }
            } catch (err) {
                this.showFeedback('Error desconectando Salesforce.', 'error');
            }
        },

        renderLeadDetailBar(lead) {
            const featureEnabled = typeof global.Store?.sfFeatureEnabled === 'boolean'
                ? global.Store.sfFeatureEnabled
                : this.featureEnabled;
            this.syncContact360SalesforceVisibility(featureEnabled);

            const statusEl = document.getElementById('detail-sf-status-text');
            const btnEl = document.getElementById('btn-detail-send-sf');
            if (!statusEl || !btnEl) return;

            const legacyBar = statusEl.closest('.rounded-xl, .rounded-2xl');
            if (!featureEnabled) {
                if (legacyBar) legacyBar.style.display = 'none';
                return;
            }
            if (legacyBar) legacyBar.style.display = '';

            const cd = lead.custom_data || {};
            const synced = Boolean(cd._sf_synced);
            const syncedAt = cd._sf_synced_at ? sfFmtDateTime(cd._sf_synced_at) : '';
            const sfMode = cd._sf_mode === 'opportunity'
                ? `Noticia / Oportunidad (${cd._sf_stage_name || 'Opportunity'})`
                : 'Candidato (Lead)';
            const sfErr = cd._sf_error || '';

            if (!global.Store?.sfConnected) {
                statusEl.innerHTML = '<span class="text-slate-500">Salesforce no configurado todavía en Launchpad.</span>';
                btnEl.innerHTML = '<i data-lucide="settings" class="w-3.5 h-3.5"></i> Conectar Salesforce';
                btnEl.className = 'bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold px-3.5 py-1.5 rounded-lg shadow-sm transition-all flex items-center gap-1.5';
            } else if (synced) {
                statusEl.innerHTML = `<span class="text-emerald-700 font-bold">✓ Enviado como ${sfEsc(sfMode)}</span>${syncedAt ? ` <span class="text-slate-500">· ${sfEsc(syncedAt)}</span>` : ''}`;
                btnEl.innerHTML = '<i data-lucide="send" class="w-3.5 h-3.5"></i> Enviar / Reenviar';
                btnEl.className = 'bg-white hover:bg-sky-100 text-sky-700 border border-sky-300 text-[11px] font-bold px-3.5 py-1.5 rounded-lg transition-all flex items-center gap-1.5';
            } else if (sfErr) {
                statusEl.innerHTML = `<span class="text-rose-600 font-bold">Error: ${sfEsc(sfErr)}</span>`;
                btnEl.innerHTML = '<i data-lucide="send" class="w-3.5 h-3.5"></i> Reintentar envío';
                btnEl.className = 'bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold px-3.5 py-1.5 rounded-lg shadow-sm transition-all flex items-center gap-1.5';
            } else {
                statusEl.innerHTML = '<span class="text-slate-600">Listo para enviar como Lead o como Noticia / Oportunidad</span>';
                btnEl.innerHTML = '<i data-lucide="send" class="w-3.5 h-3.5"></i> Enviar a Salesforce';
                btnEl.className = 'bg-[#0176d3] hover:bg-[#015ba3] text-white text-[11px] font-bold px-3.5 py-1.5 rounded-lg shadow-sm transition-all flex items-center gap-1.5';
            }
        },

        // SIEMPRE PREGUNTA ANTES DE ENVIAR: LEAD (WEB-TO-LEAD) O NOTICIA / OPORTUNIDAD (API)
        async sendActiveLead() {
            await this.checkStatus();
            if (global.Store?.sfFeatureEnabled === false) {
                this.openActivationModal();
                return;
            }
            if (!global.Store?.sfConnected) {
                this.openModal();
                return;
            }

            const id = global.Store?.activeDetailLeadId;
            const lead = (global.Store?.leads || []).find(l => l.id === id);
            if (!lead) return;

            this.ensureSendChooserModal();
            const cfg = global.Store.sfConfig || {};
            const caps = cfg.capabilities || {};

            document.getElementById('sf-chooser-lead-name').textContent = `${lead.name || 'Contacto'} (${lead.phone || lead.email || lead.id})`;
            const fb = document.getElementById('sf-chooser-feedback');
            if (fb) fb.classList.add('hidden');

            const dupBox = document.getElementById('sf-chooser-dup-warning');
            if (dupBox) {
                if (lead.custom_data?._sf_synced) {
                    const prevType = lead.custom_data._sf_mode === 'opportunity' ? 'Noticia / Oportunidad' : 'Lead';
                    dupBox.textContent = `Aviso: este contacto ya fue enviado anteriormente como ${prevType}. Si lo envías de nuevo podría duplicarse en Salesforce.`;
                    dupBox.classList.remove('hidden');
                } else {
                    dupBox.classList.add('hidden');
                }
            }

            const wtlBadge = document.getElementById('sf-choice-wtl-badge');
            const oppBadge = document.getElementById('sf-choice-opp-badge');
            if (wtlBadge) {
                wtlBadge.textContent = caps.webToLead ? 'Disponible' : 'No configurado';
                wtlBadge.className = caps.webToLead
                    ? 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-400 border border-slate-200';
            }
            if (oppBadge) {
                oppBadge.textContent = caps.opportunity ? 'Disponible' : 'No configurado';
                oppBadge.className = caps.opportunity
                    ? 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-400 border border-slate-200';
            }

            // Cargar stages en el selector del diálogo
            const stages = Array.isArray(cfg.rest?.cachedStages) ? cfg.rest.cachedStages : [];
            const stSel = document.getElementById('sf-chooser-stage-select');
            const stInp = document.getElementById('sf-chooser-stage-input');
            const defaultStage = cfg.rest?.stageName || 'Noticia';
            if (stInp) stInp.value = defaultStage;
            if (stSel && stages.length > 0) {
                stSel.innerHTML = stages.map(s => `<option value="${sfEsc(s.value)}">${sfEsc(s.label || s.value)}</option>`).join('');
                stSel.value = stages.some(s => s.value === defaultStage) ? defaultStage : stages[0].value;
                stSel.onchange = () => { if (stInp) stInp.value = stSel.value; };
                stSel.classList.remove('hidden');
            } else if (stSel) {
                stSel.classList.add('hidden');
            }

            const initialMode = (cfg.defaultMode === 'opportunity' && caps.opportunity)
                ? 'opportunity'
                : (caps.webToLead ? 'web_to_lead' : 'opportunity');
            this.selectChooserMode(initialMode);

            document.getElementById('modal-sf-send-chooser').classList.remove('hidden');
            if (typeof global.lucide !== 'undefined') global.lucide.createIcons();
        },

        selectChooserMode(mode) {
            const caps = global.Store?.sfConfig?.capabilities || {};
            if (mode === 'web_to_lead' && !caps.webToLead) {
                this.closeSendChooser();
                this.openModal('web_to_lead');
                return;
            }
            if (mode === 'opportunity' && !caps.opportunity) {
                this.closeSendChooser();
                this.openModal('opportunity');
                return;
            }

            this.chooserMode = mode;
            const bWtl = document.getElementById('sf-choice-wtl');
            const bOpp = document.getElementById('sf-choice-opp');
            if (bWtl) {
                bWtl.className = mode === 'web_to_lead'
                    ? 'w-full text-left p-3.5 rounded-xl border-2 border-[#0176d3] bg-sky-50/50 transition-all flex items-start gap-3'
                    : 'w-full text-left p-3.5 rounded-xl border-2 border-slate-200 hover:border-slate-300 bg-white transition-all flex items-start gap-3';
            }
            if (bOpp) {
                bOpp.className = mode === 'opportunity'
                    ? 'w-full text-left p-3.5 rounded-xl border-2 border-emerald-600 bg-emerald-50/50 transition-all flex items-start gap-3'
                    : 'w-full text-left p-3.5 rounded-xl border-2 border-slate-200 hover:border-slate-300 bg-white transition-all flex items-start gap-3';
            }

            document.getElementById('sf-chooser-stage-box')?.classList.toggle('hidden', mode !== 'opportunity');
            const confirmBtn = document.getElementById('btn-sf-confirm-send');
            if (confirmBtn) {
                confirmBtn.textContent = mode === 'opportunity' ? 'Enviar como Noticia / Oportunidad' : 'Enviar como Lead (Web-to-Lead)';
            }
        },

        closeSendChooser() {
            document.getElementById('modal-sf-send-chooser')?.classList.add('hidden');
        },

        async confirmSendActiveLead() {
            const id = global.Store?.activeDetailLeadId;
            if (!id) return;

            const mode = this.chooserMode || 'web_to_lead';
            const stageName = document.getElementById('sf-chooser-stage-input')?.value.trim()
                || document.getElementById('sf-chooser-stage-select')?.value
                || undefined;

            const btn = document.getElementById('btn-sf-confirm-send');
            const fb = document.getElementById('sf-chooser-feedback');
            if (fb) fb.classList.add('hidden');
            if (btn) {
                btn.disabled = true;
                btn.textContent = 'Enviando a Salesforce...';
            }

            try {
                const res = await fetch(`/api/salesforce/leads/${encodeURIComponent(id)}/send`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ mode, stageName })
                });
                const data = await res.json();

                if (data.lead && Array.isArray(global.Store?.leads)) {
                    const idx = global.Store.leads.findIndex(l => l.id === id);
                    if (idx !== -1) {
                        global.Store.leads[idx] = typeof global.normalizeLead === 'function'
                            ? global.normalizeLead(data.lead)
                            : data.lead;
                    }
                }

                const freshLead = (global.Store?.leads || []).find(l => l.id === id);
                if (freshLead) this.renderLeadDetailBar(freshLead);
                if (typeof global.App?.rerenderVisibleDataViews === 'function') {
                    global.App.rerenderVisibleDataViews();
                }

                if (!data.success) {
                    if (fb) {
                        fb.className = 'p-2.5 rounded-xl text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200';
                        fb.textContent = data.error || 'No se pudo enviar el registro a Salesforce.';
                        fb.classList.remove('hidden');
                    }
                    return;
                }

                this.closeSendChooser();
                if (typeof global.App?.showToast === 'function') {
                    global.App.showToast(mode === 'opportunity'
                        ? `Enviado a Salesforce (${data.stageName || 'Noticia'})`
                        : 'Enviado a Salesforce (Lead)');
                }
            } catch (err) {
                if (fb) {
                    fb.className = 'p-2.5 rounded-xl text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200';
                    fb.textContent = 'Error de conexión al enviar a Salesforce.';
                    fb.classList.remove('hidden');
                }
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = mode === 'opportunity' ? 'Enviar como Noticia / Oportunidad' : 'Enviar como Lead (Web-to-Lead)';
                }
                if (typeof global.lucide !== 'undefined') global.lucide.createIcons();
            }
        }
    };

    global.SalesforceUI = SalesforceUI;
})(window);