const CompanyUI = {
    data: null,

    escapeSafe(str) {
        if (typeof escHtml === 'function') return escHtml(str);
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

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

    showPasswordFeedback(msg, type = 'success') {
        const box = document.getElementById('comp-pass-feedback');
        if (!box) return;
        const styles = {
            success: 'p-3 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200',
            error: 'p-3 rounded-xl text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200'
        };
        box.className = styles[type] || styles.success;
        box.textContent = msg;
        box.classList.remove('hidden');
    },

    applyUserFooterName(companyName) {
        const cleanName = String(companyName || window.currentUser?.companyName || window.currentUser?.name || 'Mi Empresa').trim();
        const nameEl = document.getElementById('user-name-display');
        if (nameEl && cleanName) {
            nameEl.textContent = cleanName;
        }

        const avatarEl = document.getElementById('user-avatar-container');
        if (avatarEl && !avatarEl.querySelector('img') && cleanName) {
            const initials = cleanName
                .split(/\s+/)
                .filter(Boolean)
                .map(w => w[0])
                .join('')
                .substring(0, 2)
                .toUpperCase();
            if (initials) avatarEl.textContent = initials;
        }
    },

    applySidebarBrand(companyName, logoUrl) {
        const tenantEl = document.getElementById('sidebar-tenant-name');
        if (!tenantEl) return;

        const cleanName = String(companyName || window.currentUser?.companyName || window.currentUser?.name || 'Mi Empresa').trim();
        const cleanLogo = String(logoUrl ?? window.currentUser?.logoUrl ?? '').trim();

        if (cleanLogo) {
            tenantEl.innerHTML = '';
            const wrap = document.createElement('div');
            wrap.className = 'mt-1 w-full flex items-center justify-start bg-transparent';

            const img = document.createElement('img');
            img.src = cleanLogo;
            img.alt = cleanName;
            img.title = cleanName;
            img.className = 'max-h-11 max-w-full w-auto object-contain bg-transparent';
            img.onerror = () => {
                tenantEl.textContent = cleanName;
            };

            wrap.appendChild(img);
            tenantEl.appendChild(wrap);
        } else {
            tenantEl.textContent = cleanName;
        }
    },

    applyFiscalLock(isLocked) {
        const locked = Boolean(isLocked);
        const legalInput = document.getElementById('comp-legal-name');
        const taxInput = document.getElementById('comp-tax-id');

        const editableCls = 'w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2.5 outline-none focus:bg-white focus:border-slate-600';
        const lockedCls = 'w-full text-xs bg-slate-100 border border-slate-200 text-slate-500 rounded-xl p-2.5 outline-none cursor-not-allowed select-all';

        if (legalInput) {
            legalInput.readOnly = locked;
            legalInput.className = locked ? lockedCls : editableCls;
            legalInput.title = locked ? 'Campo protegido por contrato PDF. Contacta con soporte para modificarlo.' : '';
        }

        if (taxInput) {
            taxInput.readOnly = locked;
            taxInput.className = locked ? `${lockedCls} font-mono` : `${editableCls} font-mono`;
            taxInput.title = locked ? 'Campo protegido por contrato PDF. Contacta con soporte para modificarlo.' : '';
        }

        const existingBanner = document.getElementById('comp-fiscal-lock-notice');
        if (locked) {
            if (!existingBanner && legalInput) {
                const container = legalInput.closest('.p-5');
                if (container) {
                    const notice = document.createElement('div');
                    notice.id = 'comp-fiscal-lock-notice';
                    notice.className = 'sm:col-span-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800 flex items-center gap-2';
                    notice.innerHTML = `
                        <span class="font-extrabold">🔒 Datos fiscales protegidos por contrato:</span>
                        <span>La <strong>Razón Social Legal</strong> y el <strong>CIF / NIF</strong> quedan en modo solo lectura al existir un contrato PDF activo. Si necesitas modificarlos, solicítalo a administración.</span>
                    `;
                    container.prepend(notice);
                }
            }
        } else if (existingBanner) {
            existingBanner.remove();
        }
    },

    updateLogoPreview(url) {
        const box = document.getElementById('comp-logo-preview');
        if (!box) return;
        const clean = String(url || '').trim();
        if (clean) {
            box.innerHTML = `<img src="${this.escapeSafe(clean)}" alt="Logo empresa" class="w-full h-full object-contain p-1.5 bg-transparent" onerror="this.parentElement.innerHTML='<span class=\\'text-[10px] text-rose-500 font-bold\\'>Error URL</span>'">`;
        } else {
            box.innerHTML = '<i data-lucide="building-2" class="w-7 h-7 text-slate-400"></i>';
            if (typeof lucide !== 'undefined') lucide.createIcons();
        }
    },

    renderContractAction(company) {
        const planBadge = document.getElementById('comp-plan-badge');
        if (!planBadge) return;

        const existingBtn = document.getElementById('comp-view-contract-btn');
        if (existingBtn) existingBtn.remove();

        if (company && company.has_contract) {
            const link = document.createElement('a');
            link.id = 'comp-view-contract-btn';
            link.href = '/api/company/contract';
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.className = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold bg-slate-900 text-white hover:bg-slate-700 transition-all';
            link.textContent = 'Ver mi contrato PDF';
            planBadge.insertAdjacentElement('afterend', link);
        }
    },

    async load() {
        this.hideFeedback();
        document.getElementById('comp-pass-feedback')?.classList.add('hidden');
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
            this.applySidebarBrand(c.name, c.logo_url);
            this.applyUserFooterName(c.name);
            this.applyFiscalLock(Boolean(c.has_contract));

            const idBadge = document.getElementById('comp-tenant-id-badge');
            if (idBadge) idBadge.textContent = c.id || window.currentUser?.tenantId || '';

            const planBadge = document.getElementById('comp-plan-badge');
            if (planBadge) {
                if (c.is_demo) {
                    planBadge.textContent = 'Cuenta Demo / Desarrollo';
                } else if (c.current_period_end) {
                    const endDate = new Date(c.current_period_end);
                    const dateStr = Number.isNaN(endDate.getTime()) ? '' : endDate.toLocaleDateString('es-ES');
                    planBadge.textContent = dateStr ? `Contrato activo hasta ${dateStr}` : 'Contrato activo';
                } else {
                    planBadge.textContent = 'Suscripción activa';
                }
            }

            this.renderContractAction(c);
        } catch (err) {
            this.showFeedback('Error de conexión al consultar los datos de tu empresa.', 'error');
        }
    },

    async uploadLogo(event) {
        const file = event.target.files?.[0];
        if (!file) return;

        this.hideFeedback();

        if (file.size > 5 * 1024 * 1024) {
            this.showFeedback('La imagen supera el límite de 5 MB. Comprímela e inténtalo de nuevo.', 'error');
            event.target.value = '';
            return;
        }

        const btn = document.getElementById('btn-comp-upload-logo');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Subiendo...';
        }

        try {
            const fd = new FormData();
            fd.append('logo', file);

            const res = await fetch('/api/company/logo', {
                method: 'POST',
                body: fd
            });

            let data = null;
            try {
                data = await res.json();
            } catch {
                data = { success: false, error: `Respuesta inesperada del servidor (HTTP ${res.status}).` };
            }

            if (!res.ok || !data.success || !data.url) {
                this.showFeedback(data.error || 'No se pudo subir el logotipo.', 'error');
                return;
            }

            const input = document.getElementById('comp-logo-url');
            if (input) input.value = data.url;
            this.updateLogoPreview(data.url);
            this.applySidebarBrand(document.getElementById('comp-name')?.value || this.data?.name, data.url);
            if (typeof App !== 'undefined' && App.showToast) {
                App.showToast('Logotipo cargado. Pulsa Guardar cambios.');
            }
            if (typeof NotificationsUI !== 'undefined') NotificationsUI.load(false);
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
        this.applySidebarBrand(document.getElementById('comp-name')?.value || this.data?.name, '');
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

            if (!res.ok || !data.success) {
                const detail = data.detail ? ` (${data.detail})` : '';
                this.showFeedback((data.error || 'No se pudieron guardar los cambios.') + detail, 'error');
                return;
            }

            this.data = { ...(this.data || {}), ...data.company };

            const legalEl = document.getElementById('comp-legal-name');
            const taxEl = document.getElementById('comp-tax-id');
            if (legalEl) legalEl.value = data.company.legal_name || '';
            if (taxEl) taxEl.value = data.company.tax_id || '';

            if (window.currentUser) {
                window.currentUser.name = data.company.name;
                window.currentUser.companyName = data.company.name;
                window.currentUser.logoUrl = data.company.logo_url || '';
                window.currentUser.currency = data.company.currency || window.currentUser.currency;
            }

            this.applySidebarBrand(data.company.name, data.company.logo_url);
            this.applyUserFooterName(data.company.name);
            this.applyFiscalLock(Boolean(data.company.has_contract));

            const bizEl = document.getElementById('public-funnel-business');
            if (bizEl && data.company?.name) bizEl.innerText = data.company.name;

            this.showFeedback('Datos de la empresa guardados y sincronizados correctamente.', 'success');
            if (typeof App !== 'undefined' && App.showToast) {
                App.showToast('Datos de empresa guardados');
            }
            if (typeof NotificationsUI !== 'undefined') NotificationsUI.load(false);
        } catch (err) {
            this.showFeedback('Error de conexión al guardar los datos de la empresa.', 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Guardar cambios de empresa';
            }
        }
    },

    async changePassword(e) {
        if (e) e.preventDefault();
        const box = document.getElementById('comp-pass-feedback');
        if (box) box.classList.add('hidden');

        const currentPassword = document.getElementById('comp-pass-current')?.value || '';
        const newPassword = document.getElementById('comp-pass-new')?.value || '';
        const confirmPassword = document.getElementById('comp-pass-confirm')?.value || '';

        if (!currentPassword || !newPassword || !confirmPassword) {
            this.showPasswordFeedback('Completa los tres campos de contraseña.', 'error');
            return;
        }
        if (newPassword.length < 6) {
            this.showPasswordFeedback('La nueva contraseña debe tener al menos 6 caracteres.', 'error');
            return;
        }
        if (newPassword !== confirmPassword) {
            this.showPasswordFeedback('La nueva contraseña y su confirmación no coinciden.', 'error');
            return;
        }

        const btn = document.getElementById('btn-comp-pass-save');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Actualizando...';
        }

        try {
            const res = await fetch('/api/company/password', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ currentPassword, newPassword, confirmPassword })
            });
            const data = await res.json();

            if (!res.ok || !data.success) {
                this.showPasswordFeedback(data.error || 'No se pudo cambiar la contraseña.', 'error');
                return;
            }

            document.getElementById('comp-pass-current').value = '';
            document.getElementById('comp-pass-new').value = '';
            document.getElementById('comp-pass-confirm').value = '';

            this.showPasswordFeedback(data.message || 'Contraseña actualizada correctamente.', 'success');
            if (typeof App !== 'undefined' && App.showToast) {
                App.showToast('Contraseña actualizada');
            }
            if (typeof NotificationsUI !== 'undefined') NotificationsUI.load(false);
        } catch (err) {
            this.showPasswordFeedback('Error de conexión al cambiar la contraseña.', 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Actualizar contraseña';
            }
        }
    },

    async syncSidebarFromSession() {
        try {
            if (window.currentUser && (window.currentUser.logoUrl || window.currentUser.companyName)) {
                const name = window.currentUser.companyName || window.currentUser.name;
                this.applySidebarBrand(name, window.currentUser.logoUrl || '');
                this.applyUserFooterName(name);
                return;
            }
            const res = await fetch('/api/user-session');
            const data = await res.json();
            if (data.loggedIn && data.user) {
                const name = data.user.companyName || data.user.name;
                this.applySidebarBrand(name, data.user.logoUrl || '');
                this.applyUserFooterName(name);
            }
        } catch {}
    }
};

window.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => CompanyUI.syncSidebarFromSession(), 450);
});