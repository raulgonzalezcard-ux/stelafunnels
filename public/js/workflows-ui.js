const WorkflowsUI = {
    workflows: [],
    logs: [],
    selectedId: null,
    resendConfigured: false,
    emailFrom: '',
    tenant: null,
    lastFocusedField: 'wf-edit-body',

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

    formatDate(iso) {
        if (!iso) return 'Nunca';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '-';
        return d.toLocaleString('es-ES', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit'
        });
    },

    showEditorFeedback(msg, type = 'success') {
        const box = document.getElementById('wf-editor-feedback');
        if (!box) return;
        if (type === 'success') {
            box.className = 'p-3 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200';
        } else if (type === 'info') {
            box.className = 'p-3 rounded-xl text-xs font-semibold bg-blue-50 text-blue-800 border border-blue-200';
        } else {
            box.className = 'p-3 rounded-xl text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200';
        }
        box.textContent = msg;
        box.classList.remove('hidden');
    },

    hideEditorFeedback() {
        document.getElementById('wf-editor-feedback')?.classList.add('hidden');
    },

    async load() {
        const listBox = document.getElementById('wf-rules-list');
        if (listBox && this.workflows.length === 0) {
            listBox.innerHTML = '<div class="p-6 text-center text-xs text-slate-400">Cargando reglas de automatización...</div>';
        }

        try {
            const res = await fetch('/api/automations');
            const data = await res.json();
            if (!data.success) {
                if (listBox) {
                    listBox.innerHTML = `<div class="p-6 text-center text-xs text-rose-600 font-semibold">${this.esc(data.error || 'No se pudieron cargar las automatizaciones.')}</div>`;
                }
                return;
            }

            this.workflows = Array.isArray(data.workflows) ? data.workflows : [];
            this.logs = Array.isArray(data.logs) ? data.logs : [];
            this.resendConfigured = Boolean(data.resendConfigured);
            this.emailFrom = data.emailFrom || '';
            this.tenant = data.tenant || null;

            if (!this.selectedId || !this.workflows.some((w) => w.id === this.selectedId)) {
                this.selectedId = this.workflows[0]?.id || null;
            }

            this.renderStatusBanner();
            this.renderFlowDiagram();
            this.renderRulesList();
            this.renderEditor();
            this.renderLogs();

            if (typeof lucide !== 'undefined') lucide.createIcons();
        } catch (err) {
            console.error('Error cargando Workflow Builder:', err);
            if (listBox) {
                listBox.innerHTML = '<div class="p-6 text-center text-xs text-rose-600 font-semibold">Error de conexión al cargar automatizaciones.</div>';
            }
        }
    },

    renderStatusBanner() {
        const banner = document.getElementById('wf-resend-banner');
        if (!banner) return;

        if (!this.resendConfigured) {
            banner.className = 'p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3';
            banner.innerHTML = `
                <div class="flex items-center gap-3">
                    <div class="w-9 h-9 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                        <i data-lucide="alert-triangle" class="w-5 h-5"></i>
                    </div>
                    <div>
                        <p class="text-xs font-extrabold text-amber-950">Falta configurar RESEND_API_KEY en el servidor</p>
                        <p class="text-[11px] text-amber-800">Puedes configurar y activar tus reglas aquí, pero los correos solo saldrán cuando RESEND_API_KEY esté activa en Coolify.</p>
                    </div>
                </div>`;
        } else {
            banner.className = 'p-3.5 px-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 flex flex-wrap items-center justify-between gap-3';
            banner.innerHTML = `
                <div class="flex items-center gap-2.5">
                    <span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
                    <p class="text-xs font-bold text-emerald-900">
                        Motor de correo Resend activo · Remitente base: <span class="font-mono text-[11px]">${this.esc(this.emailFrom)}</span>
                    </p>
                </div>
                <span class="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-white text-emerald-700 border border-emerald-200">
                    Envío automático listo
                </span>`;
        }
    },

    renderFlowDiagram() {
        const container = document.getElementById('wf-visual-flow');
        if (!container) return;

        const welcomeRule = this.workflows.find((w) => w.rule_key === 'lead_welcome_email');
        const ownerRule = this.workflows.find((w) => w.rule_key === 'owner_new_lead_alert');
        const sfConnected = typeof Store !== 'undefined' && Boolean(Store.sfConnected);

        const badge = (active, labelOn = 'ACTIVA', labelOff = 'PAUSADA') => active
            ? `<span class="text-[9px] font-black bg-emerald-500 text-white px-2 py-0.5 rounded-full uppercase tracking-wider">${labelOn}</span>`
            : `<span class="text-[9px] font-black bg-slate-400 text-white px-2 py-0.5 rounded-full uppercase tracking-wider">${labelOff}</span>`;

        container.innerHTML = `
            <div class="flex flex-col lg:flex-row items-center justify-center gap-3 w-full">
                <div class="w-full lg:w-52 bg-amber-50 border-2 border-amber-300 p-3.5 rounded-xl text-center shadow-sm">
                    <span class="text-[9px] font-black bg-amber-500 text-white px-2 py-0.5 rounded-full uppercase">Disparador</span>
                    <h4 class="text-xs font-black text-slate-800 mt-1.5">Formulario Enviado</h4>
                    <p class="text-[10px] text-slate-500 mt-0.5">Landing Page (/p/:slug)</p>
                </div>

                <i data-lucide="arrow-right" class="w-4 h-4 text-slate-300 hidden lg:block shrink-0"></i>

                <div class="w-full lg:w-48 bg-white border-2 border-slate-200 p-3.5 rounded-xl text-center shadow-sm">
                    <span class="text-[9px] font-black bg-slate-800 text-white px-2 py-0.5 rounded-full uppercase">CRM</span>
                    <h4 class="text-xs font-black text-slate-800 mt-1.5">Crear Lead</h4>
                    <p class="text-[10px] text-slate-500 mt-0.5">Fase: Lead Entrante</p>
                </div>

                <i data-lucide="arrow-right" class="w-4 h-4 text-slate-300 hidden lg:block shrink-0"></i>

                ${welcomeRule ? `
                    <button type="button" onclick="WorkflowsUI.selectRule('${welcomeRule.id}')" class="w-full lg:w-56 text-center p-3.5 rounded-xl shadow-sm transition-all border-2 ${this.selectedId === welcomeRule.id ? 'border-blue-600 bg-blue-50/70' : (welcomeRule.is_active ? 'border-emerald-300 bg-emerald-50/50 hover:border-emerald-400' : 'border-slate-200 bg-slate-50 opacity-75 hover:opacity-100')}">
                        ${badge(welcomeRule.is_active)}
                        <h4 class="text-xs font-black text-slate-800 mt-1.5">Bienvenida al Lead</h4>
                        <p class="text-[10px] text-slate-500 mt-0.5">Correo vía Resend</p>
                    </button>
                ` : ''}

                ${ownerRule ? `
                    <i data-lucide="arrow-right" class="w-4 h-4 text-slate-300 hidden lg:block shrink-0"></i>
                    <button type="button" onclick="WorkflowsUI.selectRule('${ownerRule.id}')" class="w-full lg:w-52 text-center p-3.5 rounded-xl shadow-sm transition-all border-2 ${this.selectedId === ownerRule.id ? 'border-blue-600 bg-blue-50/70' : (ownerRule.is_active ? 'border-emerald-300 bg-emerald-50/50 hover:border-emerald-400' : 'border-slate-200 bg-slate-50 opacity-75 hover:opacity-100')}">
                        ${badge(ownerRule.is_active)}
                        <h4 class="text-xs font-black text-slate-800 mt-1.5">Aviso al Equipo</h4>
                        <p class="text-[10px] text-slate-500 mt-0.5">Alerta interna por email</p>
                    </button>
                ` : ''}

                <i data-lucide="arrow-right" class="w-4 h-4 text-slate-300 hidden lg:block shrink-0"></i>

                <div class="w-full lg:w-48 ${sfConnected ? 'bg-sky-50 border-sky-300' : 'bg-slate-50 border-slate-200 opacity-70'} border-2 p-3.5 rounded-xl text-center shadow-sm">
                    ${badge(sfConnected, 'CONECTADO', 'OPCIONAL')}
                    <h4 class="text-xs font-black text-slate-800 mt-1.5">Salesforce Lead</h4>
                    <p class="text-[10px] text-slate-500 mt-0.5">Web-to-Lead</p>
                </div>
            </div>
        `;
    },

    renderRulesList() {
        const listBox = document.getElementById('wf-rules-list');
        if (!listBox) return;

        if (this.workflows.length === 0) {
            listBox.innerHTML = '<div class="p-6 text-center text-xs text-slate-400">No hay reglas configuradas todavía.</div>';
            return;
        }

        listBox.innerHTML = this.workflows.map((wf) => {
            const isSelected = wf.id === this.selectedId;
            const isLeadEmail = wf.action_type === 'send_email_lead';
            return `
                <div onclick="WorkflowsUI.selectRule('${wf.id}')" class="p-4 rounded-2xl border-2 cursor-pointer transition-all ${isSelected ? 'border-blue-600 bg-blue-50/40 shadow-sm' : 'border-slate-200 bg-white hover:border-slate-300'}">
                    <div class="flex items-start justify-between gap-3">
                        <div class="flex items-start gap-3 min-w-0">
                            <div class="w-9 h-9 rounded-xl ${isLeadEmail ? 'bg-blue-100 text-blue-600' : 'bg-indigo-100 text-indigo-600'} flex items-center justify-center shrink-0">
                                <i data-lucide="${isLeadEmail ? 'mail-check' : 'bell-ring'}" class="w-4 h-4"></i>
                            </div>
                            <div class="min-w-0">
                                <h4 class="text-xs font-extrabold text-slate-900 truncate">${this.esc(wf.name)}</h4>
                                <p class="text-[11px] text-slate-500 mt-0.5 leading-snug">${this.esc(wf.description)}</p>
                            </div>
                        </div>

                        <button type="button"
                                onclick="event.stopPropagation(); WorkflowsUI.toggleRule('${wf.id}', ${!wf.is_active})"
                                title="${wf.is_active ? 'Pausar regla' : 'Activar regla'}"
                                class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${wf.is_active ? 'bg-emerald-500' : 'bg-slate-300'}">
                            <span class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${wf.is_active ? 'translate-x-6' : 'translate-x-1'}"></span>
                        </button>
                    </div>

                    <div class="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[10px]">
                        <span class="font-extrabold uppercase tracking-wider ${wf.is_active ? 'text-emerald-600' : 'text-slate-400'}">
                            ${wf.is_active ? '● Activa' : '○ Pausada'}
                        </span>
                        <span class="text-slate-400 font-semibold">
                            ${Number(wf.runs_count || 0)} envíos · Último: ${this.formatDate(wf.last_run_at)}
                        </span>
                    </div>
                </div>
            `;
        }).join('');
    },

    selectRule(id) {
        this.selectedId = id;
        this.hideEditorFeedback();
        this.renderFlowDiagram();
        this.renderRulesList();
        this.renderEditor();
        if (typeof lucide !== 'undefined') lucide.createIcons();
    },

    async toggleRule(id, nextActive) {
        const wf = this.workflows.find((w) => w.id === id);
        if (!wf) return;

        const prev = wf.is_active;
        wf.is_active = nextActive;
        this.renderFlowDiagram();
        this.renderRulesList();
        if (this.selectedId === id) {
            const chk = document.getElementById('wf-edit-active');
            if (chk) chk.checked = nextActive;
        }

        try {
            const res = await fetch(`/api/automations/${encodeURIComponent(id)}/toggle`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ is_active: nextActive })
            });
            const data = await res.json();
            if (!data.success) {
                wf.is_active = prev;
                this.renderFlowDiagram();
                this.renderRulesList();
                this.showEditorFeedback(data.error || 'No se pudo cambiar el estado.', 'error');
                return;
            }
            if (data.workflow) {
                const idx = this.workflows.findIndex((w) => w.id === id);
                if (idx !== -1) this.workflows[idx] = data.workflow;
            }
            this.renderFlowDiagram();
            this.renderRulesList();
            this.toast(nextActive ? 'Regla activada' : 'Regla pausada');
            if (typeof lucide !== 'undefined') lucide.createIcons();
        } catch (err) {
            wf.is_active = prev;
            this.renderFlowDiagram();
            this.renderRulesList();
            this.showEditorFeedback('Error de conexión cambiando el estado de la regla.', 'error');
        }
    },

    renderEditor() {
        const wf = this.workflows.find((w) => w.id === this.selectedId);
        const editorWrap = document.getElementById('wf-editor-card');
        if (!editorWrap) return;

        if (!wf) {
            editorWrap.classList.add('hidden');
            return;
        }
        editorWrap.classList.remove('hidden');

        const cfg = wf.config && typeof wf.config === 'object' ? wf.config : {};
        const isOwnerRule = wf.action_type === 'send_email_owner';

        document.getElementById('wf-editor-title').textContent = wf.name;
        document.getElementById('wf-editor-subtitle').textContent = isOwnerRule
            ? 'Destinatario: el correo de tu equipo / negocio indicado abajo.'
            : 'Destinatario: automáticamente el correo que el lead escribió en el formulario.';

        document.getElementById('wf-edit-active').checked = Boolean(wf.is_active);
        document.getElementById('wf-edit-sender').value = cfg.senderName || this.tenant?.companyName || '';
        document.getElementById('wf-edit-replyto').value = cfg.replyTo || this.tenant?.adminEmail || '';
        document.getElementById('wf-edit-subject').value = cfg.subject || '';
        document.getElementById('wf-edit-heading').value = cfg.heading || '';
        document.getElementById('wf-edit-body').value = cfg.body || '';
        document.getElementById('wf-edit-cta-text').value = cfg.ctaText || '';
        document.getElementById('wf-edit-cta-url').value = cfg.ctaUrl || '';

        const recipientWrap = document.getElementById('wf-edit-recipient-wrap');
        const recipientInput = document.getElementById('wf-edit-recipient');
        if (recipientWrap && recipientInput) {
            recipientWrap.classList.toggle('hidden', !isOwnerRule);
            recipientInput.value = cfg.recipientEmail || this.tenant?.adminEmail || '';
        }

        const testEmailInput = document.getElementById('wf-test-email');
        if (testEmailInput && !testEmailInput.value) {
            testEmailInput.value = window.currentUser?.email || this.tenant?.adminEmail || '';
        }

        this.updateLivePreview();
    },

    insertVariable(token) {
        const target = document.getElementById(this.lastFocusedField) || document.getElementById('wf-edit-body');
        if (!target) return;

        const start = target.selectionStart ?? target.value.length;
        const end = target.selectionEnd ?? target.value.length;
        target.value = target.value.slice(0, start) + token + target.value.slice(end);
        target.focus();
        target.setSelectionRange(start + token.length, start + token.length);
        this.updateLivePreview();
    },

    interpolateSample(str) {
        const sample = {
            nombre: 'Laura Martínez',
            email: 'laura@ejemplo.com',
            telefono: '+34 600 123 456',
            empresa: this.tenant?.companyName || window.currentUser?.name || 'Tu Empresa',
            landing: 'Landing Valoración Gratuita',
            oferta: 'Valoración sin compromiso',
            origen: 'Meta Ads'
        };
        return String(str || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, k) => sample[k.toLowerCase()] ?? '');
    },

    updateLivePreview() {
        const subj = this.interpolateSample(document.getElementById('wf-edit-subject')?.value || '');
        const head = this.interpolateSample(document.getElementById('wf-edit-heading')?.value || '');
        const body = this.interpolateSample(document.getElementById('wf-edit-body')?.value || '');
        const sender = document.getElementById('wf-edit-sender')?.value || this.tenant?.companyName || 'Stelafunnels';
        const ctaText = this.interpolateSample(document.getElementById('wf-edit-cta-text')?.value || '');
        const ctaUrl = (document.getElementById('wf-edit-cta-url')?.value || '').trim();

        const pSender = document.getElementById('wf-preview-sender');
        const pSubj = document.getElementById('wf-preview-subject');
        const pHead = document.getElementById('wf-preview-heading');
        const pBody = document.getElementById('wf-preview-body');
        const pCta = document.getElementById('wf-preview-cta');

        if (pSender) pSender.textContent = sender;
        if (pSubj) pSubj.textContent = subj || '(Sin asunto)';
        if (pHead) pHead.textContent = head || subj || 'Confirmación';
        if (pBody) pBody.textContent = body;
        if (pCta) {
            if (ctaText && /^https?:\/\//i.test(ctaUrl)) {
                pCta.textContent = ctaText;
                pCta.classList.remove('hidden');
            } else {
                pCta.classList.add('hidden');
            }
        }
    },

    async saveCurrentRule(e) {
        if (e) e.preventDefault();
        if (!this.selectedId) return false;

        this.hideEditorFeedback();
        const btn = document.getElementById('btn-wf-save');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Guardando...';
        }

        try {
            const payload = {
                is_active: document.getElementById('wf-edit-active').checked,
                config: {
                    senderName: document.getElementById('wf-edit-sender').value.trim(),
                    replyTo: document.getElementById('wf-edit-replyto').value.trim(),
                    recipientEmail: document.getElementById('wf-edit-recipient')?.value.trim() || '',
                    subject: document.getElementById('wf-edit-subject').value.trim(),
                    heading: document.getElementById('wf-edit-heading').value.trim(),
                    body: document.getElementById('wf-edit-body').value.trim(),
                    ctaText: document.getElementById('wf-edit-cta-text').value.trim(),
                    ctaUrl: document.getElementById('wf-edit-cta-url').value.trim()
                }
            };

            const res = await fetch(`/api/automations/${encodeURIComponent(this.selectedId)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json();

            if (!data.success) {
                this.showEditorFeedback(data.error || 'No se pudo guardar la regla.', 'error');
                return false;
            }

            if (data.workflow) {
                const idx = this.workflows.findIndex((w) => w.id === this.selectedId);
                if (idx !== -1) this.workflows[idx] = data.workflow;
            }

            this.renderFlowDiagram();
            this.renderRulesList();
            this.showEditorFeedback(data.message || 'Regla guardada correctamente.', 'success');
            this.toast('Automatización guardada');
            if (typeof lucide !== 'undefined') lucide.createIcons();
            return true;
        } catch (err) {
            this.showEditorFeedback('Error de conexión al guardar la regla.', 'error');
            return false;
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Guardar regla';
            }
        }
    },

    async sendTest() {
        if (!this.selectedId) return;
        const toEmail = document.getElementById('wf-test-email')?.value.trim() || '';
        if (!toEmail || !toEmail.includes('@')) {
            this.showEditorFeedback('Escribe un correo electrónico válido para recibir la prueba.', 'error');
            return;
        }

        const saved = await this.saveCurrentRule(null);
        if (!saved) return;

        const btn = document.getElementById('btn-wf-test');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Enviando...';
        }

        try {
            const res = await fetch(`/api/automations/${encodeURIComponent(this.selectedId)}/test`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ toEmail })
            });
            const data = await res.json();

            if (!data.success) {
                this.showEditorFeedback(data.error || 'No se pudo enviar el correo de prueba.', 'error');
                await this.load();
                return;
            }

            this.showEditorFeedback(data.message || `Correo de prueba enviado a ${toEmail}.`, 'success');
            this.toast('Correo de prueba enviado');
            await this.load();
        } catch (err) {
            this.showEditorFeedback('Error de conexión al enviar correo de prueba.', 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Enviar prueba';
            }
        }
    },

    renderLogs() {
        const tbody = document.getElementById('wf-logs-tbody');
        if (!tbody) return;

        if (this.logs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-6 text-center text-xs text-slate-400">Todavía no hay correos registrados. Envía una prueba o completa una landing para ver el historial aquí.</td></tr>';
            return;
        }

        tbody.innerHTML = this.logs.map((log) => {
            const badgeHtml = log.status === 'sent'
                ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Enviado</span>'
                : log.status === 'skipped'
                    ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">Omitido</span>'
                    : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">Error</span>';

            return `
                <tr class="hover:bg-slate-50/70">
                    <td class="p-3 whitespace-nowrap text-slate-500">${this.formatDate(log.created_at)}</td>
                    <td class="p-3 font-bold text-slate-800">${this.esc(log.workflow_name || 'Regla')}</td>
                    <td class="p-3 font-mono text-[11px] text-slate-600">${this.esc(log.recipient || '-')}</td>
                    <td class="p-3 text-slate-700">
                        <p class="font-semibold truncate max-w-[260px]">${this.esc(log.subject || '-')}</p>
                        ${log.error_message ? `<p class="text-[10px] text-rose-600 mt-0.5">${this.esc(log.error_message)}</p>` : ''}
                    </td>
                    <td class="p-3 text-right">${badgeHtml}</td>
                </tr>
            `;
        }).join('');
    }
};