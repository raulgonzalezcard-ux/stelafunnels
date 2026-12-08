(function (global) {
    'use strict';

    const THEMES = {
        general: {
            key: 'general',
            slug: 'General',
            label: 'Estándar',
            badgeText: 'CRM SALES',
            isStandard: true,
            primary: '#2563eb',
            primaryHover: '#1d4ed8',
            onPrimary: '#ffffff',
            softBg: '#eff6ff',
            softBorder: '#bfdbfe',
            softText: '#1d4ed8',
            panelFrom: '#081233',
            panelVia: '#0e1f52',
            panelTo: '#070e26',
            glowA: 'rgba(59, 130, 246, 0.22)',
            glowB: 'rgba(16, 185, 129, 0.16)'
        },
        real_estate: {
            key: 'real_estate',
            slug: 'Inmobiliaria',
            label: 'Inmobiliaria',
            badgeText: 'INMOBILIARIA',
            isStandard: false,
            primary: '#60ac7c',
            primaryHover: '#4f9669',
            onPrimary: '#ffffff',
            softBg: '#edf7f1',
            softBorder: '#b7dec5',
            softText: '#2f6e47',
            panelFrom: '#0c2418',
            panelVia: '#153b27',
            panelTo: '#091a11',
            glowA: 'rgba(96, 172, 124, 0.28)',
            glowB: 'rgba(52, 211, 153, 0.16)'
        },
        legal_consulting: {
            key: 'legal_consulting',
            slug: 'Juridico',
            label: 'Jurídico',
            badgeText: 'JURÍDICO',
            isStandard: false,
            primary: '#6677bf',
            primaryHover: '#5364ab',
            onPrimary: '#ffffff',
            softBg: '#eef0fa',
            softBorder: '#c5cce9',
            softText: '#3e4d8f',
            panelFrom: '#101533',
            panelVia: '#1d2552',
            panelTo: '#0b0f26',
            glowA: 'rgba(102, 119, 191, 0.30)',
            glowB: 'rgba(129, 140, 248, 0.18)'
        },
        aesthetic_beauty: {
            key: 'aesthetic_beauty',
            slug: 'Bienestar',
            label: 'Bienestar',
            badgeText: 'BIENESTAR',
            isStandard: false,
            primary: '#fbda4a',
            primaryHover: '#e8c531',
            onPrimary: '#1e293b',
            softBg: '#fefae6',
            softBorder: '#f7e594',
            softText: '#8a6b08',
            panelFrom: '#261e08',
            panelVia: '#3d300d',
            panelTo: '#1a1405',
            glowA: 'rgba(251, 218, 74, 0.26)',
            glowB: 'rgba(250, 204, 21, 0.16)'
        },
        education_coaching: {
            key: 'education_coaching',
            slug: 'Formacion',
            label: 'Formación',
            badgeText: 'FORMACIÓN',
            isStandard: false,
            primary: '#f8b069',
            primaryHover: '#e89b4f',
            onPrimary: '#1e293b',
            softBg: '#fef5eb',
            softBorder: '#fad6b1',
            softText: '#9c5614',
            panelFrom: '#291708',
            panelVia: '#42260d',
            panelTo: '#1c1005',
            glowA: 'rgba(248, 176, 105, 0.28)',
            glowB: 'rgba(251, 146, 60, 0.16)'
        },
        local_services: {
            key: 'local_services',
            slug: 'Construccion',
            label: 'Construcción',
            badgeText: 'CONSTRUCCIÓN',
            isStandard: false,
            primary: '#f96867',
            primaryHover: '#e45251',
            onPrimary: '#ffffff',
            softBg: '#fff0f0',
            softBorder: '#fcc2c1',
            softText: '#b52b2a',
            panelFrom: '#290d0e',
            panelVia: '#451617',
            panelTo: '#1c090a',
            glowA: 'rgba(249, 104, 103, 0.28)',
            glowB: 'rgba(248, 113, 113, 0.16)'
        },
        health_clinic: {
            key: 'health_clinic',
            slug: 'Dental',
            label: 'Dental',
            badgeText: 'DENTAL',
            isStandard: false,
            primary: '#86d1ee',
            primaryHover: '#66bfe2',
            onPrimary: '#0f172a',
            softBg: '#eef9fd',
            softBorder: '#bee6f6',
            softText: '#146685',
            panelFrom: '#08202b',
            panelVia: '#0f3647',
            panelTo: '#06171f',
            glowA: 'rgba(134, 209, 238, 0.28)',
            glowB: 'rgba(56, 189, 248, 0.16)'
        }
    };

    const ALIASES = {
        general: 'general',
        estandar: 'general',
        standard: 'general',
        real_estate: 'real_estate',
        inmobiliaria: 'real_estate',
        legal_consulting: 'legal_consulting',
        juridico: 'legal_consulting',
        legal: 'legal_consulting',
        aesthetic_beauty: 'aesthetic_beauty',
        bienestar: 'aesthetic_beauty',
        wellness: 'aesthetic_beauty',
        education_coaching: 'education_coaching',
        formacion: 'education_coaching',
        educacion: 'education_coaching',
        local_services: 'local_services',
        construccion: 'local_services',
        construction: 'local_services',
        health_clinic: 'health_clinic',
        dental: 'health_clinic',
        clinica: 'health_clinic'
    };

    function cleanToken(str) {
        return String(str || '')
            .trim()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9_]+/g, '');
    }

    function normalizeKey(raw) {
        if (!raw) return 'general';
        if (THEMES[raw]) return raw;
        const token = cleanToken(raw);
        return ALIASES[token] || 'general';
    }

    function getTheme(industryKey) {
        return THEMES[normalizeKey(industryKey)] || THEMES.general;
    }

    function resolveSectorFromPathname(pathname) {
        const parts = String(pathname || '').split('/').filter(Boolean);
        if (!parts.length) return null;
        const token = cleanToken(decodeURIComponent(parts[0]));
        return ALIASES[token] || null;
    }

    function resolveFromQuery(search) {
        const params = new URLSearchParams(search || '');
        const raw = params.get('sector') || params.get('industry');
        if (!raw) return null;
        return normalizeKey(raw);
    }

    let svgUid = 0;

    function getIconSvg(color, size, waveColor) {
        const s = Number(size) || 36;
        const fill = color || '#2563eb';
        const stroke = waveColor || '#ffffff';
        const clipId = 'stela-wave-clip-' + (++svgUid);
        return `
            <svg width="${s}" height="${s}" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <defs>
                    <clipPath id="${clipId}">
                        <circle cx="50" cy="50" r="48" />
                    </clipPath>
                </defs>
                <g clip-path="url(#${clipId})">
                    <circle cx="50" cy="50" r="48" fill="${fill}" />
                    <path d="M-8 56 C24 38, 76 34, 88 70 C92 82, 86 96, 80 106" stroke="${stroke}" stroke-width="6.5" stroke-linecap="round" fill="none" />
                    <path d="M-8 71 C24 54, 66 53, 74 82 C77 92, 74 100, 69 108" stroke="${stroke}" stroke-width="6.5" stroke-linecap="round" fill="none" />
                    <path d="M-6 86 C20 72, 54 73, 59 96 C61 103, 59 108, 56 112" stroke="${stroke}" stroke-width="6.5" stroke-linecap="round" fill="none" />
                </g>
            </svg>
        `;
    }

    function getLoginLogoSvg(industryKey, height) {
        const t = getTheme(industryKey);
        const h = Number(height) || 56;

        if (t.isStandard) {
            return `
                <div class="inline-flex items-center gap-3 select-none">
                    ${getIconSvg(t.primary, Math.round(h * 0.92), '#ffffff')}
                    <div class="leading-none">
                        <div style="font-size:${Math.round(h * 0.62)}px; color:#0f172a; letter-spacing:-0.04em;" class="font-extrabold">stela</div>
                        <div style="font-size:${Math.round(h * 0.19)}px; color:${t.primary}; letter-spacing:0.24em;" class="font-extrabold uppercase mt-0.5">FUNNELS</div>
                    </div>
                </div>
            `;
        }

        const pillTextColor = '#ffffff';
        const pillHeight = Math.round(h * 0.86);
        const pillFont = Math.max(12, Math.round(h * 0.24));

        return `
            <div class="inline-flex items-center gap-3 select-none">
                ${getIconSvg(t.primary, Math.round(h * 0.96), '#ffffff')}
                <div style="
                    background:${t.primary};
                    color:${pillTextColor};
                    height:${pillHeight}px;
                    min-width:${Math.round(h * 3.1)}px;
                    padding:0 ${Math.round(h * 0.42)}px;
                    border-radius:8px 26px 8px 8px;
                    font-size:${pillFont}px;
                    letter-spacing:0.06em;
                    text-shadow:0 1px 1px rgba(15,23,42,0.16);
                " class="inline-flex items-center justify-center font-bold uppercase shadow-sm">
                    ${t.badgeText}
                </div>
            </div>
        `;
    }

    function getSectorPillHtml(industryKey) {
        const t = getTheme(industryKey);
        if (t.isStandard) {
            return `<span class="px-2 py-0.5 rounded-md text-[9px] font-extrabold uppercase tracking-wider bg-slate-700 text-slate-200">ESTÁNDAR</span>`;
        }
        return `
            <span style="
                background:${t.primary};
                color:${t.onPrimary};
                border-radius:4px 10px 4px 4px;
            " class="px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider inline-block">
                ${t.badgeText}
            </span>
        `;
    }

    function updateFavicon(t) {
        try {
            const svg = getIconSvg(t.primary, 64, '#ffffff').trim();
            const encoded = 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
            let link = document.querySelector("link[rel~='icon']");
            if (!link) {
                link = document.createElement('link');
                link.rel = 'icon';
                document.head.appendChild(link);
            }
            link.href = encoded;
        } catch (e) {}
    }

    function ensureStyleTag() {
        let style = document.getElementById('stela-theme-styles');
        if (!style) {
            style = document.createElement('style');
            style.id = 'stela-theme-styles';
            document.head.appendChild(style);
        }
        style.textContent = `
            .stela-btn-primary {
                background-color: var(--stela-primary) !important;
                color: var(--stela-on-primary) !important;
            }
            .stela-btn-primary:hover {
                background-color: var(--stela-primary-hover) !important;
            }
            .stela-avatar-primary {
                background-color: var(--stela-primary) !important;
                color: var(--stela-on-primary) !important;
            }
            .stela-badge-soft {
                background-color: var(--stela-soft-bg) !important;
                border-color: var(--stela-soft-border) !important;
                color: var(--stela-soft-text) !important;
            }
            .stela-text-soft {
                color: var(--stela-soft-text) !important;
            }
            .stela-nav-active {
                color: #ffffff !important;
                background-color: rgba(255, 255, 255, 0.08) !important;
                border-left: 4px solid var(--stela-primary) !important;
            }
            .stela-login-visual {
                background-image: linear-gradient(135deg, var(--stela-panel-from), var(--stela-panel-via), var(--stela-panel-to)) !important;
            }
            .stela-glow-a {
                background-color: var(--stela-glow-a) !important;
            }
            .stela-glow-b {
                background-color: var(--stela-glow-b) !important;
            }
            .stela-border-accent {
                border-color: var(--stela-primary) !important;
            }
            .stela-spinner {
                border-top-color: var(--stela-primary) !important;
            }
        `;
    }

    function apply(industryKey) {
        const t = getTheme(industryKey);
        const root = document.documentElement;
        root.style.setProperty('--stela-primary', t.primary);
        root.style.setProperty('--stela-primary-hover', t.primaryHover);
        root.style.setProperty('--stela-on-primary', t.onPrimary);
        root.style.setProperty('--stela-soft-bg', t.softBg);
        root.style.setProperty('--stela-soft-border', t.softBorder);
        root.style.setProperty('--stela-soft-text', t.softText);
        root.style.setProperty('--stela-panel-from', t.panelFrom);
        root.style.setProperty('--stela-panel-via', t.panelVia);
        root.style.setProperty('--stela-panel-to', t.panelTo);
        root.style.setProperty('--stela-glow-a', t.glowA);
        root.style.setProperty('--stela-glow-b', t.glowB);
        root.dataset.stelaSector = t.key;

        ensureStyleTag();
        updateFavicon(t);

        const loginLogoSlot = document.getElementById('login-brand-logo');
        if (loginLogoSlot) {
            loginLogoSlot.innerHTML = getLoginLogoSvg(t.key, 58);
        }

        const sidebarIconSlot = document.getElementById('sidebar-brand-icon');
        if (sidebarIconSlot) {
            sidebarIconSlot.innerHTML = getIconSvg(t.primary, 34, '#ffffff');
        }

        const sidebarSectorLabel = document.getElementById('sidebar-brand-sector');
        if (sidebarSectorLabel) {
            sidebarSectorLabel.textContent = t.isStandard ? 'CRM SALES' : `CRM · ${t.badgeText}`;
            sidebarSectorLabel.style.color = t.primary;
        }

        const sidebarPillSlot = document.getElementById('sidebar-sector-pill');
        if (sidebarPillSlot) {
            sidebarPillSlot.innerHTML = getSectorPillHtml(t.key);
        }

        const headerBrandIcon = document.getElementById('header-brand-icon');
        if (headerBrandIcon) {
            headerBrandIcon.innerHTML = getIconSvg(t.primary, 36, '#ffffff');
        }

        const headerSectorPill = document.getElementById('header-sector-pill');
        if (headerSectorPill) {
            headerSectorPill.innerHTML = getSectorPillHtml(t.key);
        }

        const loginFunnelDot = document.getElementById('login-suite-dot');
        if (loginFunnelDot) {
            loginFunnelDot.style.backgroundColor = t.primary;
        }

        const loginSuiteText = document.getElementById('login-suite-label');
        if (loginSuiteText) {
            loginSuiteText.textContent = t.isStandard
                ? 'Suite Comercial All-in-One'
                : `Suite Comercial · ${t.label}`;
        }

        if (!t.isStandard) {
            document.title = `Stelafunnels ${t.label} | CRM`;
        }

        return t;
    }

    function getCrmHomeUrl(user) {
        if (!user || !user.tenantId) return '/';
        const t = getTheme(user.industry);
        return `/${encodeURIComponent(t.slug)}/${encodeURIComponent(user.tenantId)}/mod_launchpad`;
    }

    function getSectorOptions() {
        return [
            { value: 'real_estate', label: 'Inmobiliaria' },
            { value: 'legal_consulting', label: 'Jurídico' },
            { value: 'aesthetic_beauty', label: 'Bienestar' },
            { value: 'education_coaching', label: 'Formación' },
            { value: 'local_services', label: 'Construcción' },
            { value: 'health_clinic', label: 'Dental' },
            { value: 'general', label: 'Estándar / Otro Sector' }
        ];
    }

    global.StelaTheme = {
        THEMES,
        normalizeKey,
        getTheme,
        resolveSectorFromPathname,
        resolveFromQuery,
        getIconSvg,
        getLoginLogoSvg,
        getSectorPillHtml,
        apply,
        getCrmHomeUrl,
        getSectorOptions
    };
})(window);