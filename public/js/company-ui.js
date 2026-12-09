const CompanyUI = {
    data: null,

    showFeedback(msg, type = 'success') {
        const box = document.getElementById('comp-feedback');
        if (!box) return;
        const styles = {
            success: 'p-3 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200',
            error: 'p-3 rounded-xl text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200',
            info: 'p-3 rounded-xl text-xs font-semibold bg-sky-50 text-sky-800 border border-sky-200'
        };
        box.className = styles[type] || styles.info;
        box.textContent = msg;
        box.classList.remove('hidden');
    },

    hideFeedback() {
        document.getElementById('comp-feedback')?.classList.add('hidden');
    },

    updateLogoPreview(url) {
        const box = document.getElementById('comp-logo-preview');
        if (!box) return;
        const clean = String(url || '').trim();
        if (clean) {
            box.innerHTML = `<img src="${escHtml(clean)}" alt="Logo empresa" class="w-full h-full object-contain p-1.5" onerror="this.parentElement.innerHTML='<span class=\\'text-[10px] text-rose-500 font-bold\\'>Error URL</span>'">`;
        } else {
            box.innerHTML = '<i data-lucide="building-2" class="w-7 h-7 text-slate-400"></i>';
            if (typeof lucide !== 'undefined') lucide.createIcons();
        }
    },

    async load() {
        this.hideFeedback();
        try {
            const res = await fetch('/api/company/profile');
            const data = await res.json();
            if (!data.success || !data.company) {
                this.showFeedback(data.error || 'No se pudieron cargar los datos de la empresa.', 'error');
                return;
            }

            const c = data.company;
            this.data = c;

            const setVal = (id, val) => {
                const el = document.getElementById(id);
                if (el) el.value = val ?? '';
            };

            setVal('comp-name', c.name || '');
            setVal('comp-legal-name', c.legal_name || '');
            setVal('comp-tax-id', c.tax_id || '');
            setVal('comp-phone', c.phone || '');
            setVal('comp-email', c.contact_email || window.currentUser?.email || '');
            setVal('comp-website', c.website || '');
            setVal('comp-address', c.address || '');
            setVal('comp-city', c.city || '');
            setVal('comp-postal-code', c.postal_code || '');
            setVal('comp-country', c.country || 'ES');
            setVal('comp-currency', c.currency || 'EUR');
            setVal('comp-timezone', c.timezone || 'Europe/Madrid');
            setVal('comp-logo-url', c.logo_url || '');
            setVal('comp-dsa-beneficiary', c.dsa_beneficiary || c.legal_name || c.name || '');
            setVal('comp-dsa-payer', c.dsa_payer || c.legal_name || c.name || '');

            this.updateLogoPreview(c.logo_url);

            const idBadge = document.getElementById('comp-tenant-id-badge');
            if (idBadge) idBadge.textContent = c.id || window.currentUser?.tenantId || '';

            const planBadge = document.getElementById('comp-plan-badge');
            if (planBadge) {
                if (c.current_period_end) {
                    const endDate = new Date(c.current_period_end);
                    const dateStr = Number.isNaN(endDate.getTime()) ? '' : endDate.toLocaleDateString('es-ES');
                    planBadge.textContent = dateStr ? `Contrato activo hasta ${dateStr}` : 'Contrato activo';
                } else {
                    planBadge.textContent = 'Suscripción activa';
                }
            }
        } catch (err) {
            this.showFeedback('Error de conexión al consultar los datos de tu empresa.', 'error');
        }
    },

    async uploadLogo(event) {
        const file = event.target.files?.[0];
        if (!file) return;

        const btn = document.getElementById('btn-comp-upload-logo');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Subiendo...';
        }

        try {
            const fd = new FormData();
            fd.append('image', file);

            const res = await fetch('/api/sites/upload', {
                method: 'POST',
                body: fd
            });
            const data = await res.json();

            if (!data.success || !data.url) {
                this.showFeedback(data.error || 'No se pudo subir el logotipo.', 'error');
                return;
            }

            const input = document.getElementById('comp-logo-url');
            if (input) input.value = data.url;
            this.updateLogoPreview(data.url);
            App.showToast('Logotipo cargado. Pulsa Guardar cambios.');
        } catch (err) {
            this.showFeedback('Error de conexión al subir la imagen.', 'error');
        } finally {
            event.target.value = '';
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Subir imagen';
            }
        }
    },

    clearLogo() {
        const input = document.getElementById('comp-logo-url');
        if (input) input.value = '';
        this.updateLogoPreview('');
    },

    async save(e) {
        if (e) e.preventDefault();
        this.hideFeedback();

        const btn = document.getElementById('btn-comp-save');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Guardando...';
        }

        try {
            const payload = {
                name: document.getElementById('comp-name')?.value.trim() || '',
                legal_name: document.getElementById('comp-legal-name')?.value.trim() || '',
                tax_id: document.getElementById('comp-tax-id')?.value.trim() || '',
                phone: document.getElementById('comp-phone')?.value.trim() || '',
                contact_email: document.getElementById('comp-email')?.value.trim() || '',
                website: document.getElementById('comp-website')?.value.trim() || '',
                address: document.getElementById('comp-address')?.value.trim() || '',
                city: document.getElementById('comp-city')?.value.trim() || '',
                postal_code: document.getElementById('comp-postal-code')?.value.trim() || '',
                country: document.getElementById('comp-country')?.value || 'ES',
                currency: document.getElementById('comp-currency')?.value || 'EUR',
                timezone: document.getElementById('comp-timezone')?.value || 'Europe/Madrid',
                logo_url: document.getElementById('comp-logo-url')?.value.trim() || '',
                dsa_beneficiary: document.getElementById('comp-dsa-beneficiary')?.value.trim() || '',
                dsa_payer: document.getElementById('comp-dsa-payer')?.value.trim() || ''
            };

            const res = await fetch('/api/company/profile', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json();

            if (!data.success) {
                this.showFeedback(data.error || 'No se pudieron guardar los cambios.', 'error');
                return;
            }

            this.data = data.company;

            // Actualizar nombre comercial y moneda en la sesión local y sidebar
            if (window.currentUser) {
                window.currentUser.companyName = data.company.name;
                window.currentUser.currency = data.company.currency || window.currentUser.currency;
            }
            const tenantEl = document.getElementById('sidebar-tenant-name');
            const bizEl = document.getElementById('public-funnel-business');
            if (tenantEl && data.company?.name) tenantEl.innerText = data.company.name;
            if (bizEl && data.company?.name) bizEl.innerText = data.company.name;

            this.showFeedback('Datos de la empresa guardados y sincronizados correctamente.', 'success');
            App.showToast('Datos de empresa guardados');
        } catch (err) {
            this.showFeedback('Error de conexión al guardar los datos de la empresa.', 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Guardar cambios de empresa';
            }
        }
    }
};