const { pool, encryptToken, decryptToken } = require('../db');

const DEFAULT_SF_ACTION = 'https://webto.salesforce.com/servlet/servlet.WebToLead?encoding=UTF-8';
const DEFAULT_RET_URL = 'https://www.stelafunnels.com/';
const DEFAULT_SF_API_VERSION = 'v59.0';

function decodeHtmlEntities(str) {
    return String(str || '')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>');
}

function normalizeOrgId(raw) {
    const clean = String(raw || '').trim();
    return /^00D[a-zA-Z0-9]{12,15}$/.test(clean) ? clean : '';
}

function validateSalesforceActionUrl(rawUrl, fallbackOrgId = '') {
    let candidate = decodeHtmlEntities(String(rawUrl || '').trim());
    if (!candidate) {
        candidate = fallbackOrgId
            ? `${DEFAULT_SF_ACTION}&orgId=${encodeURIComponent(fallbackOrgId)}`
            : DEFAULT_SF_ACTION;
    }

    let parsed;
    try {
        parsed = new URL(candidate);
    } catch {
        throw new Error('La URL del formulario Web-to-Lead no es válida.');
    }

    if (parsed.protocol !== 'https:') {
        throw new Error('La URL de Salesforce debe usar HTTPS.');
    }

    const host = parsed.hostname.toLowerCase();
    const isAllowedHost =
        host === 'webto.salesforce.com' ||
        host === 'test.salesforce.com' ||
        host.endsWith('.salesforce.com') ||
        host.endsWith('.force.com');

    if (!isAllowedHost) {
        throw new Error('El dominio del formulario debe pertenecer a Salesforce (*.salesforce.com o *.force.com).');
    }

    if (!parsed.pathname.toLowerCase().includes('webtolead')) {
        throw new Error('La URL debe apuntar al endpoint WebToLead de Salesforce.');
    }

    if (!parsed.searchParams.get('encoding')) {
        parsed.searchParams.set('encoding', 'UTF-8');
    }
    if (fallbackOrgId && !parsed.searchParams.get('orgId')) {
        parsed.searchParams.set('orgId', fallbackOrgId);
    }

    return parsed.toString();
}

function validateSalesforceLoginUrl(rawUrl) {
    const clean = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!clean) return '';

    let parsed;
    try {
        parsed = new URL(clean);
    } catch {
        throw new Error('La URL de instancia de Salesforce (Mi Dominio) no es válida. Ejemplo: https://tuempresa.my.salesforce.com');
    }

    if (parsed.protocol !== 'https:') {
        throw new Error('La URL de instancia de Salesforce debe usar HTTPS.');
    }

    const host = parsed.hostname.toLowerCase();
    const isAllowedHost =
        host === 'login.salesforce.com' ||
        host === 'test.salesforce.com' ||
        host.endsWith('.salesforce.com') ||
        host.endsWith('.force.com');

    if (!isAllowedHost) {
        throw new Error('La URL de instancia debe pertenecer a Salesforce (*.salesforce.com o *.force.com).');
    }

    return `${parsed.protocol}//${parsed.host}`;
}

function extractInputValue(html, fieldName) {
    const inputRegex = /<input\b[^>]*>/gi;
    const inputs = String(html || '').match(inputRegex) || [];
    const target = fieldName.toLowerCase();

    for (const tag of inputs) {
        const nameMatch = tag.match(/\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
        const foundName = (nameMatch?.[1] || nameMatch?.[2] || nameMatch?.[3] || '').trim().toLowerCase();
        if (foundName !== target) continue;

        const valMatch = tag.match(/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
        if (valMatch) {
            return decodeHtmlEntities((valMatch[1] ?? valMatch[2] ?? valMatch[3] ?? '').trim());
        }
    }
    return '';
}

function parseWebToLeadHtml(rawHtml) {
    const html = String(rawHtml || '');
    const formMatch = html.match(/<form\b[^>]*\baction\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawAction = decodeHtmlEntities((formMatch?.[1] || formMatch?.[2] || formMatch?.[3] || '').trim());

    let orgId = extractInputValue(html, 'oid');
    if (!orgId && rawAction) {
        try {
            const u = new URL(rawAction);
            orgId = u.searchParams.get('orgId') || '';
        } catch {}
    }

    const retUrl = extractInputValue(html, 'retURL') || DEFAULT_RET_URL;
    const leadSource = extractInputValue(html, 'lead_source') || 'Web';
    const debugEmail = extractInputValue(html, 'debugEmail') || '';

    return {
        actionUrl: rawAction,
        orgId: normalizeOrgId(orgId),
        retUrl,
        leadSource,
        debugEmail
    };
}

function splitFullName(fullName) {
    const clean = String(fullName || '').replace(/\s+/g, ' ').trim();
    if (!clean) {
        return { firstName: '', lastName: 'Sin Apellido' };
    }
    const parts = clean.split(' ');
    if (parts.length === 1) {
        return { firstName: '', lastName: parts[0].slice(0, 80) };
    }
    return {
        firstName: parts[0].slice(0, 40),
        lastName: parts.slice(1).join(' ').slice(0, 80)
    };
}

function resolveCompanyName(lead, config) {
    const attrSite = lead?.attribution?.site_name ? String(lead.attribution.site_name).trim() : '';
    if (attrSite) return attrSite.slice(0, 40);

    const src = String(lead?.source || '').trim();
    const parenMatch = src.match(/^(?:Landing|Meta Ads)\s*\((.+)\)$/i);
    if (parenMatch && parenMatch[1]) {
        return parenMatch[1].trim().slice(0, 40);
    }

    return String(config?.defaultCompany || 'Stelafunnels').trim().slice(0, 40) || 'Stelafunnels';
}

function buildDescription(lead) {
    const lines = [];
    const customData = lead?.custom_data && typeof lead.custom_data === 'object' ? lead.custom_data : {};
    const skipKeys = new Set(['nombre', 'name', 'email', 'correo', 'telefono', 'phone']);

    if (lead?.name) lines.push(`Cliente: ${lead.name}`);
    if (lead?.email) lines.push(`Correo: ${lead.email}`);
    if (lead?.phone) lines.push(`Teléfono: ${lead.phone}`);
    if (lead?.attribution?.site_name) lines.push(`Landing: ${lead.attribution.site_name}`);
    if (lead?.attribution?.offer_purpose) lines.push(`Oferta: ${lead.attribution.offer_purpose}`);
    if (lead?.source) lines.push(`Origen CRM: ${lead.source}`);
    if (lead?.value && Number(lead.value) > 0) {
        lines.push(`Valor estimado: ${lead.value} ${lead.currency || 'EUR'}`);
    }

    for (const [k, v] of Object.entries(customData)) {
        if (k.startsWith('_') || skipKeys.has(k.toLowerCase())) continue;
        if (v === '' || v === null || v === undefined) continue;
        const label = k.replace(/_/g, ' ');
        lines.push(`${label}: ${String(v)}`);
    }

    if (customData._notas_crm) {
        lines.push(`Notas: ${customData._notas_crm}`);
    }

    return lines.join('\n').slice(0, 3000);
}

function resolveLeadFieldValue(lead, sourceKey) {
    if (!lead || !sourceKey) return '';
    const key = String(sourceKey).trim();
    const cd = (lead.custom_data && typeof lead.custom_data === 'object') ? lead.custom_data : {};
    const attr = (lead.attribution && typeof lead.attribution === 'object') ? lead.attribution : {};

    if (key.startsWith('custom.')) {
        const rawKey = key.slice(7);
        return cd[rawKey] ?? '';
    }

    switch (key) {
        case 'name':
            return String(lead.name || '').trim();
        case 'first_name':
            return splitFullName(lead.name).firstName;
        case 'last_name':
            return splitFullName(lead.name).lastName;
        case 'email':
            return String(lead.email || '').trim();
        case 'phone':
            return String(lead.phone || '').trim();
        case 'value':
            return Number(lead.value) || 0;
        case 'source':
            return String(lead.source || 'Stelafunnels').trim();
        case 'stage':
            return String(lead.stage || '').trim();
        case 'status':
            return String(lead.status || 'Abierto').trim();
        case 'landing_name':
            return String(attr.site_name || '').trim();
        case 'offer_purpose':
            return String(attr.offer_purpose || '').trim();
        case 'utm_campaign':
            return String(attr.utm_campaign || '').trim();
        case 'utm_source':
            return String(attr.utm_source || '').trim();
        case 'notes':
            return String(cd._notas_crm || '').trim();
        case 'full_description':
            return buildDescription(lead);
        case 'direccion_vivienda': {
            const addr = String(
                cd.direccion_vivienda ||
                cd.direccion_inmueble ||
                cd.direccion ||
                cd.address ||
                cd.inmueble ||
                cd.ubicacion ||
                ''
            ).trim();
            const city = String(cd.ciudad || cd.city || cd.municipio || cd.localidad || '').trim();
            if (addr && city && !addr.toLowerCase().includes(city.toLowerCase())) {
                return `${addr}, ${city}`;
            }
            return addr || city;
        }
        case 'valor_vivienda':
            return cd.valor_vivienda ?? cd.precio_vivienda ?? cd.precio_aproximado ?? '';
        case 'habitaciones':
            return cd.habitaciones ?? cd.numero_habitaciones ?? cd.dormitorios ?? '';
        default:
            if (cd[key] !== undefined && cd[key] !== null) return cd[key];
            if (lead[key] !== undefined && lead[key] !== null) return lead[key];
            return '';
    }
}

function castSalesforceValue(rawVal, valueType = 'string') {
    if (valueType === 'boolean') {
        if (typeof rawVal === 'boolean') return rawVal;
        const s = String(rawVal ?? '').trim().toLowerCase();
        return ['true', '1', 'si', 'sí', 'yes', 'on'].includes(s);
    }
    if (valueType === 'number') {
        if (rawVal === '' || rawVal === null || rawVal === undefined) return undefined;
        const n = Number(String(rawVal).replace(/[^0-9.,-]/g, '').replace(',', '.'));
        return Number.isFinite(n) ? n : undefined;
    }
    const str = String(rawVal ?? '').trim();
    return str === '' ? undefined : str;
}

function sanitizeFieldMappings(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const object = item.object === 'Account' ? 'Account' : (item.object === 'Opportunity' ? 'Opportunity' : '');
        const sfField = String(item.sfField || '').trim();
        if (!object || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(sfField)) continue;

        const sourceType = item.sourceType === 'fixed' ? 'fixed' : 'crm_field';
        const valueType = ['boolean', 'number', 'string'].includes(item.valueType) ? item.valueType : 'string';
        out.push({
            object,
            sfField,
            sourceType,
            sourceKey: sourceType === 'crm_field' ? String(item.sourceKey || '').trim() : '',
            fixedValue: sourceType === 'fixed' ? String(item.fixedValue ?? '').trim() : '',
            valueType
        });
    }
    return out.slice(0, 60);
}

function normalizeConfigShape(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const restRaw = (raw.rest && typeof raw.rest === 'object') ? raw.rest : {};
    const webToLeadEnabled = raw.webToLeadEnabled !== undefined
        ? Boolean(raw.webToLeadEnabled && raw.orgId)
        : Boolean(raw.orgId);

    const restEnabled = Boolean(
        restRaw.enabled &&
        restRaw.loginUrl &&
        restRaw.clientId &&
        restRaw.clientSecret
    );

    const defaultMode = ['web_to_lead', 'opportunity'].includes(raw.defaultMode || raw.mode)
        ? (raw.defaultMode || raw.mode)
        : (restEnabled && !webToLeadEnabled ? 'opportunity' : 'web_to_lead');

    return {
        mode: defaultMode,
        defaultMode,
        enabled: raw.enabled !== false,
        autoSend: raw.autoSend !== false,
        webToLeadEnabled,
        orgId: raw.orgId || '',
        actionUrl: raw.actionUrl || '',
        retUrl: raw.retUrl || DEFAULT_RET_URL,
        leadSource: raw.leadSource || 'Web',
        defaultCompany: raw.defaultCompany || 'Stelafunnels',
        includeDescription: Boolean(raw.includeDescription),
        debugEmail: raw.debugEmail || '',
        rest: {
            enabled: restEnabled,
            loginUrl: restRaw.loginUrl || '',
            clientId: restRaw.clientId || '',
            clientSecret: restRaw.clientSecret || '',
            apiVersion: restRaw.apiVersion || DEFAULT_SF_API_VERSION,
            stageName: restRaw.stageName || 'Noticia',
            closeDays: Number.isFinite(Number(restRaw.closeDays)) ? Math.max(1, Math.min(365, Number(restRaw.closeDays))) : 30,
            createContact: Boolean(restRaw.createContact),
            namingMode: restRaw.namingMode === 'autocode' ? 'autocode' : 'client_name',
            codePrefix: String(restRaw.codePrefix || 'NOTICIA').trim().toUpperCase().slice(0, 24) || 'NOTICIA',
            codeCounter: Math.max(1, parseInt(restRaw.codeCounter, 10) || 1),
            includeDescription: restRaw.includeDescription !== false,
            cachedStages: Array.isArray(restRaw.cachedStages) ? restRaw.cachedStages : [],
            fieldMappings: sanitizeFieldMappings(restRaw.fieldMappings)
        },
        updatedAt: raw.updatedAt || null
    };
}

function isWebToLeadReady(config) {
    return Boolean(config && config.enabled && config.webToLeadEnabled && config.orgId);
}

function isRestReady(config) {
    return Boolean(
        config &&
        config.enabled &&
        config.rest &&
        config.rest.enabled &&
        config.rest.loginUrl &&
        config.rest.clientId &&
        config.rest.clientSecret
    );
}

function sanitizeConfigForClient(config) {
    if (!config) return null;
    const normalized = normalizeConfigShape(config);
    return {
        ...normalized,
        capabilities: {
            webToLead: isWebToLeadReady(normalized),
            opportunity: isRestReady(normalized)
        },
        rest: {
            ...normalized.rest,
            hasClientSecret: Boolean(normalized.rest.clientSecret),
            clientSecret: ''
        }
    };
}

async function getTenantSalesforceConfig(tenantId) {
    const res = await pool.query(
        `SELECT access_token, updated_at
         FROM tenant_integrations
         WHERE tenant_id = $1 AND provider = 'salesforce'`,
        [tenantId]
    );
    if (res.rows.length === 0) return null;

    try {
        const decrypted = decryptToken(res.rows[0].access_token);
        const parsed = JSON.parse(decrypted);
        return normalizeConfigShape({
            ...parsed,
            updatedAt: res.rows[0].updated_at
        });
    } catch (err) {
        console.error('Error leyendo configuración Salesforce:', err);
        return null;
    }
}

async function persistRawConfig(tenantId, configObj) {
    await pool.query(
        `INSERT INTO tenant_integrations (tenant_id, provider, access_token, updated_at)
         VALUES ($1, 'salesforce', $2, NOW())
         ON CONFLICT (tenant_id, provider) DO UPDATE SET
            access_token = EXCLUDED.access_token,
            updated_at = NOW()`,
        [tenantId, encryptToken(JSON.stringify(configObj))]
    );
}

async function saveTenantSalesforceConfig(tenantId, rawConfig = {}) {
    const existing = await getTenantSalesforceConfig(tenantId);

    // 1. Bloque Web-to-Lead (100 % retrocompatible con el formulario original)
    let parsedHtml = { actionUrl: '', orgId: '', retUrl: '', leadSource: '', debugEmail: '' };
    if (rawConfig.htmlSnippet && String(rawConfig.htmlSnippet).trim()) {
        parsedHtml = parseWebToLeadHtml(rawConfig.htmlSnippet);
    }

    const incomingWtlExplicit = rawConfig.webToLeadEnabled !== undefined;
    const rawOrgInput = rawConfig.orgId !== undefined ? rawConfig.orgId : (parsedHtml.orgId || existing?.orgId || '');
    const orgId = normalizeOrgId(rawOrgInput || parsedHtml.orgId);

    // 2. Bloque REST API (Account + Opportunity / Noticias)
    const restIn = (rawConfig.rest && typeof rawConfig.rest === 'object') ? rawConfig.rest : {};
    const prevRest = existing?.rest || {};

    const restRequested = rawConfig.rest !== undefined
        ? Boolean(restIn.enabled)
        : Boolean(prevRest.enabled);

    const loginUrlRaw = restIn.loginUrl !== undefined ? restIn.loginUrl : (prevRest.loginUrl || '');
    const loginUrl = loginUrlRaw ? validateSalesforceLoginUrl(loginUrlRaw) : '';
    const clientId = String(restIn.clientId !== undefined ? restIn.clientId : (prevRest.clientId || '')).trim();
    const clientSecret = restIn.clearSecret
        ? ''
        : String((restIn.clientSecret && String(restIn.clientSecret).trim()) ? restIn.clientSecret : (prevRest.clientSecret || '')).trim();

    if (restRequested) {
        if (!loginUrl) {
            throw new Error('Para activar el modo Noticias / Oportunidades debes indicar la URL de tu instancia Salesforce (ej. https://tuempresa.my.salesforce.com).');
        }
        if (!clientId || !clientSecret) {
            throw new Error('Para activar el modo Noticias / Oportunidades debes indicar tu Client ID y Client Secret de la Connected App de Salesforce.');
        }
    }

    const webToLeadEnabled = incomingWtlExplicit
        ? Boolean(rawConfig.webToLeadEnabled)
        : (Boolean(orgId) || !restRequested);

    if (webToLeadEnabled && !orgId) {
        throw new Error('No se detectó un Org ID válido de Salesforce para Web-to-Lead (debe empezar por 00D y tener 15 o 18 caracteres).');
    }

    if (!webToLeadEnabled && !restRequested) {
        throw new Error('Debes activar al menos un método de conexión: Candidatos (Web-to-Lead) o Noticias / Oportunidades (API REST).');
    }

    const actionUrl = webToLeadEnabled
        ? validateSalesforceActionUrl(
            rawConfig.actionUrl !== undefined ? rawConfig.actionUrl : (parsedHtml.actionUrl || existing?.actionUrl || ''),
            orgId
        )
        : (existing?.actionUrl || '');

    let defaultMode = rawConfig.defaultMode || rawConfig.mode || existing?.defaultMode || (restRequested && !webToLeadEnabled ? 'opportunity' : 'web_to_lead');
    if (defaultMode === 'opportunity' && !restRequested && webToLeadEnabled) defaultMode = 'web_to_lead';
    if (defaultMode === 'web_to_lead' && !webToLeadEnabled && restRequested) defaultMode = 'opportunity';

    const cachedStages = Array.isArray(restIn.cachedStages)
        ? restIn.cachedStages
        : (Array.isArray(prevRest.cachedStages) ? prevRest.cachedStages : []);

    const fieldMappings = restIn.fieldMappings !== undefined
        ? sanitizeFieldMappings(restIn.fieldMappings)
        : sanitizeFieldMappings(prevRest.fieldMappings || []);

    const config = normalizeConfigShape({
        mode: defaultMode,
        defaultMode,
        enabled: rawConfig.enabled !== false,
        autoSend: rawConfig.autoSend !== undefined ? Boolean(rawConfig.autoSend) : (existing ? existing.autoSend : true),
        webToLeadEnabled,
        orgId: webToLeadEnabled ? orgId : (existing?.orgId || ''),
        actionUrl,
        retUrl: String(rawConfig.retUrl || parsedHtml.retUrl || existing?.retUrl || DEFAULT_RET_URL).trim() || DEFAULT_RET_URL,
        leadSource: String(rawConfig.leadSource || parsedHtml.leadSource || existing?.leadSource || 'Web').trim().slice(0, 40) || 'Web',
        defaultCompany: String(rawConfig.defaultCompany || existing?.defaultCompany || 'Stelafunnels').trim().slice(0, 40) || 'Stelafunnels',
        includeDescription: rawConfig.includeDescription !== undefined ? Boolean(rawConfig.includeDescription) : Boolean(existing?.includeDescription),
        debugEmail: String(rawConfig.debugEmail !== undefined ? rawConfig.debugEmail : (parsedHtml.debugEmail || existing?.debugEmail || '')).trim(),
        rest: {
            enabled: restRequested,
            loginUrl,
            clientId,
            clientSecret,
            apiVersion: String(restIn.apiVersion || prevRest.apiVersion || DEFAULT_SF_API_VERSION).trim() || DEFAULT_SF_API_VERSION,
            stageName: String(restIn.stageName !== undefined ? restIn.stageName : (prevRest.stageName || 'Noticia')).trim().slice(0, 80) || 'Noticia',
            closeDays: restIn.closeDays !== undefined ? Number(restIn.closeDays) : (prevRest.closeDays ?? 30),
            createContact: restIn.createContact !== undefined ? Boolean(restIn.createContact) : Boolean(prevRest.createContact),
            namingMode: restIn.namingMode || prevRest.namingMode || 'client_name',
            codePrefix: restIn.codePrefix !== undefined ? restIn.codePrefix : (prevRest.codePrefix || 'NOTICIA'),
            codeCounter: prevRest.codeCounter || 1,
            includeDescription: restIn.includeDescription !== undefined ? Boolean(restIn.includeDescription) : (prevRest.includeDescription !== false),
            cachedStages,
            fieldMappings
        }
    });

    await persistRawConfig(tenantId, config);
    return sanitizeConfigForClient(config);
}

async function deleteTenantSalesforceConfig(tenantId) {
    await pool.query(
        `DELETE FROM tenant_integrations WHERE tenant_id = $1 AND provider = 'salesforce'`,
        [tenantId]
    );
}

async function markLeadSalesforceStatus(tenantId, leadId, { synced, errorMsg = null, mode = null, accountId = null, opportunityId = null, contactId = null, stageName = null }) {
    if (!leadId) return null;
    const patch = synced
        ? {
            _sf_synced: true,
            _sf_synced_at: new Date().toISOString(),
            _sf_error: '',
            ...(mode ? { _sf_mode: mode } : {}),
            ...(accountId ? { _sf_account_id: accountId } : {}),
            ...(opportunityId ? { _sf_opportunity_id: opportunityId } : {}),
            ...(contactId ? { _sf_contact_id: contactId } : {}),
            ...(stageName ? { _sf_stage_name: stageName } : {})
        }
        : {
            _sf_synced: false,
            _sf_error: String(errorMsg || 'Error desconocido').slice(0, 240)
        };

    const updated = await pool.query(
        `UPDATE leads
         SET custom_data = COALESCE(custom_data, '{}'::jsonb) || $1::jsonb
         WHERE id = $2 AND tenant_id = $3
         RETURNING *`,
        [JSON.stringify(patch), leadId, tenantId]
    );
    return updated.rows[0] || null;
}

// =========================================================================
// MOTOR 1: WEB-TO-LEAD (CANDIDATO / LEAD ESTÁNDAR - 100 % CONSERVADO)
// =========================================================================
async function sendWebToLeadToSalesforce(tenantId, lead, config, options = {}) {
    if (!isWebToLeadReady(config)) {
        return { success: false, skipped: true, error: 'Web-to-Lead no está configurado en Launchpad.' };
    }

    const { firstName, lastName } = splitFullName(lead?.name);
    const company = resolveCompanyName(lead, config);
    const email = String(lead?.email || '').trim().slice(0, 80);
    const phone = String(lead?.phone || '').trim().slice(0, 40);

    const params = new URLSearchParams();
    params.set('oid', config.orgId);
    params.set('retURL', config.retUrl || DEFAULT_RET_URL);
    params.set('encoding', 'UTF-8');
    if (firstName) params.set('first_name', firstName);
    params.set('last_name', lastName);
    if (phone) params.set('phone', phone);
    if (email) params.set('email', email);
    params.set('company', company);
    if (config.leadSource) params.set('lead_source', config.leadSource);

    if (config.includeDescription) {
        const desc = buildDescription(lead);
        if (desc) params.set('description', desc);
    }

    const debugEmail = String(options.debugEmail || config.debugEmail || '').trim();
    if (options.debug && debugEmail) {
        params.set('debug', '1');
        params.set('debugEmail', debugEmail);
    }

    const controller = new AbortController();
    const timeoutMs = Number(options.timeoutMs) || 6500;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(config.actionUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'User-Agent': 'Stelafunnels-CRM/1.0'
            },
            body: params.toString(),
            redirect: 'manual',
            signal: controller.signal
        });

        const isProcessed = response.headers.get('is-processed') || '';
        const rejectedBySf = isProcessed.toLowerCase().startsWith('false');
        const okStatus = response.status >= 200 && response.status < 400;

        if (!okStatus || rejectedBySf) {
            const errMsg = rejectedBySf
                ? `Salesforce rechazó el lead: ${isProcessed}`
                : `Salesforce respondió HTTP ${response.status}`;

            let updatedLead = null;
            if (!options.isTest && lead?.id) {
                updatedLead = await markLeadSalesforceStatus(tenantId, lead.id, { synced: false, errorMsg: errMsg });
            }
            return { success: false, mode: 'web_to_lead', error: errMsg, lead: updatedLead };
        }

        let updatedLead = null;
        if (!options.isTest && lead?.id) {
            updatedLead = await markLeadSalesforceStatus(tenantId, lead.id, {
                synced: true,
                mode: 'web_to_lead'
            });
        }

        return {
            success: true,
            mode: 'web_to_lead',
            status: response.status,
            isProcessed: isProcessed || 'true',
            mapped: { first_name: firstName, last_name: lastName, phone, email, company, lead_source: config.leadSource },
            lead: updatedLead
        };
    } catch (err) {
        const errMsg = err.name === 'AbortError'
            ? 'Tiempo de espera agotado conectando con Salesforce.'
            : (err.message || 'Error de red al enviar a Salesforce.');

        let updatedLead = null;
        if (!options.isTest && lead?.id) {
            updatedLead = await markLeadSalesforceStatus(tenantId, lead.id, { synced: false, errorMsg: errMsg });
        }
        return { success: false, mode: 'web_to_lead', error: errMsg, lead: updatedLead };
    } finally {
        clearTimeout(timer);
    }
}

// =========================================================================
// MOTOR 2: API REST OAUTH2 (ACCOUNT + OPPORTUNITY / NOTICIAS)
// =========================================================================
async function requestSalesforceOAuthToken(restCfg, timeoutMs = 10000) {
    const loginUrl = validateSalesforceLoginUrl(restCfg.loginUrl);
    if (!loginUrl || !restCfg.clientId || !restCfg.clientSecret) {
        throw new Error('Faltan credenciales de API REST de Salesforce (URL de instancia, Client ID o Client Secret).');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const res = await fetch(`${loginUrl}/services/oauth2/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'client_credentials',
                client_id: restCfg.clientId,
                client_secret: restCfg.clientSecret
            }),
            signal: controller.signal
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.access_token) {
            throw new Error(`Error de autenticación en Salesforce: ${data.error_description || data.error || res.statusText}`);
        }

        return {
            accessToken: data.access_token,
            instanceUrl: String(data.instance_url || loginUrl).replace(/\/+$/, '')
        };
    } finally {
        clearTimeout(timer);
    }
}

async function fetchSalesforceRestMetadata(tenantId, overrideRest = {}) {
    const existing = await getTenantSalesforceConfig(tenantId);
    const prevRest = existing?.rest || {};

    const mergedRest = {
        loginUrl: String(overrideRest.loginUrl || prevRest.loginUrl || '').trim(),
        clientId: String(overrideRest.clientId || prevRest.clientId || '').trim(),
        clientSecret: String((overrideRest.clientSecret && String(overrideRest.clientSecret).trim())
            ? overrideRest.clientSecret
            : (prevRest.clientSecret || '')).trim(),
        apiVersion: String(overrideRest.apiVersion || prevRest.apiVersion || DEFAULT_SF_API_VERSION).trim() || DEFAULT_SF_API_VERSION
    };

    const { accessToken, instanceUrl } = await requestSalesforceOAuthToken(mergedRest, 12000);
    const headers = { Authorization: `Bearer ${accessToken}` };

    const [oppRes, accRes] = await Promise.all([
        fetch(`${instanceUrl}/services/data/${mergedRest.apiVersion}/sobjects/Opportunity/describe`, { headers }),
        fetch(`${instanceUrl}/services/data/${mergedRest.apiVersion}/sobjects/Account/describe`, { headers })
    ]);

    const oppDesc = await oppRes.json().catch(() => ({}));
    const accDesc = await accRes.json().catch(() => ({}));

    if (!oppRes.ok) {
        const msg = Array.isArray(oppDesc) ? oppDesc[0]?.message : oppDesc.message;
        throw new Error(`No se pudo consultar el objeto Opportunity en Salesforce: ${msg || oppRes.statusText}`);
    }
    if (!accRes.ok) {
        const msg = Array.isArray(accDesc) ? accDesc[0]?.message : accDesc.message;
        throw new Error(`No se pudo consultar el objeto Account en Salesforce: ${msg || accRes.statusText}`);
    }

    const oppFieldsRaw = Array.isArray(oppDesc.fields) ? oppDesc.fields : [];
    const accFieldsRaw = Array.isArray(accDesc.fields) ? accDesc.fields : [];

    const stageField = oppFieldsRaw.find(f => f.name === 'StageName');
    const stages = (stageField?.picklistValues || [])
        .filter(pv => pv.active !== false)
        .map(pv => ({ value: pv.value, label: pv.label || pv.value }));

    const simplifyFields = (arr) => arr
        .filter(f => f.createable)
        .map(f => ({
            name: f.name,
            label: f.label || f.name,
            type: f.type || 'string',
            custom: Boolean(f.custom),
            required: Boolean(!f.nillable && !f.defaultedOnCreate)
        }))
        .sort((a, b) => {
            if (a.custom !== b.custom) return a.custom ? -1 : 1;
            return a.label.localeCompare(b.label, 'es');
        });

    const accountFields = simplifyFields(accFieldsRaw);
    const opportunityFields = simplifyFields(oppFieldsRaw);

    const accFieldSet = new Set(accountFields.map(f => f.name));
    const oppFieldSet = new Set(opportunityFields.map(f => f.name));

    const xtucasaPresetMatches = {
        account: ['Nombre_del_Vendedor__c', 'Correo_Electr_nico__c'].filter(f => accFieldSet.has(f)),
        opportunity: ['Inmuebles__c', 'Noticias__c', 'Noticias_Web__c'].filter(f => oppFieldSet.has(f))
    };

    return {
        instanceUrl,
        apiVersion: mergedRest.apiVersion,
        stages,
        accountFields,
        opportunityFields,
        xtucasaPresetMatches
    };
}

function generateAutoCode(prefix = 'NOTICIA', counter = 1) {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    const seq = String(Math.max(1, parseInt(counter, 10) || 1)).padStart(2, '0');
    const cleanPrefix = String(prefix || 'NOTICIA').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'NOTICIA';
    return `${cleanPrefix}-${yy}${mm}${dd}-${hh}${min}-${seq}`;
}

async function sendOpportunityToSalesforce(tenantId, lead, config, options = {}) {
    if (!isRestReady(config)) {
        return {
            success: false,
            skipped: true,
            mode: 'opportunity',
            error: 'El modo Noticias / Oportunidades (API REST) no está configurado en Launchpad.'
        };
    }

    const rest = config.rest;
    const timeoutMs = Math.max(Number(options.timeoutMs) || 12000, 10000);
    const targetStage = String(options.stageName || rest.stageName || 'Noticia').trim() || 'Noticia';
    const shouldCreateContact = options.createContact !== undefined ? Boolean(options.createContact) : Boolean(rest.createContact);
    const namingMode = options.namingMode || rest.namingMode || 'client_name';

    const autoCode = generateAutoCode(rest.codePrefix, rest.codeCounter);
    const clientName = String(lead?.name || 'Cliente Stelafunnels').trim();
    const siteName = lead?.attribution?.site_name ? String(lead.attribution.site_name).trim() : '';

    const accountName = namingMode === 'autocode'
        ? autoCode
        : clientName.slice(0, 120);

    const oppName = namingMode === 'autocode'
        ? autoCode
        : (siteName ? `${clientName} - ${siteName}` : clientName).slice(0, 120);

    const closeDateObj = new Date();
    closeDateObj.setDate(closeDateObj.getDate() + (Number(rest.closeDays) || 30));
    const closeDate = closeDateObj.toISOString().split('T')[0];

    const accountBody = {
        Name: accountName,
        ...(lead?.phone ? { Phone: String(lead.phone).trim().slice(0, 40) } : {})
    };

    const opportunityBody = {
        Name: oppName,
        StageName: targetStage,
        CloseDate: closeDate
    };

    if (lead?.value && Number(lead.value) > 0) {
        opportunityBody.Amount = Number(lead.value);
    }

    if (rest.includeDescription !== false) {
        const desc = buildDescription(lead);
        if (desc) opportunityBody.Description = desc;
    }

    // Aplicar mapeos de campos personalizados / estándar configurados por el cliente
    const mappings = Array.isArray(rest.fieldMappings) ? rest.fieldMappings : [];
    for (const m of mappings) {
        const rawVal = m.sourceType === 'fixed'
            ? m.fixedValue
            : resolveLeadFieldValue(lead, m.sourceKey);
        const casted = castSalesforceValue(rawVal, m.valueType);
        if (casted === undefined) continue;

        if (m.object === 'Account') {
            accountBody[m.sfField] = casted;
        } else if (m.object === 'Opportunity') {
            opportunityBody[m.sfField] = casted;
        }
    }

    try {
        const { accessToken, instanceUrl } = await requestSalesforceOAuthToken(rest, timeoutMs);
        const apiHeaders = {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        };

        // 1. Crear Account
        const accRes = await fetch(`${instanceUrl}/services/data/${rest.apiVersion}/sobjects/Account/`, {
            method: 'POST',
            headers: apiHeaders,
            body: JSON.stringify(accountBody)
        });
        const accData = await accRes.json().catch(() => ({}));
        if (!accRes.ok || !accData.id) {
            const errMsg = Array.isArray(accData) ? accData[0]?.message : (accData.message || accRes.statusText);
            throw new Error(`Error al crear Cuenta (Account) en Salesforce: ${errMsg}`);
        }

        const accountId = accData.id;

        // 2. Opcional: crear Contact estándar enlazado (ideal para licencias sin campo Email en Account)
        let contactId = null;
        if (shouldCreateContact) {
            try {
                const { firstName, lastName } = splitFullName(clientName);
                const contactBody = {
                    AccountId: accountId,
                    LastName: lastName,
                    ...(firstName ? { FirstName: firstName } : {}),
                    ...(lead?.email ? { Email: String(lead.email).trim().slice(0, 80) } : {}),
                    ...(lead?.phone ? { Phone: String(lead.phone).trim().slice(0, 40) } : {})
                };
                const cRes = await fetch(`${instanceUrl}/services/data/${rest.apiVersion}/sobjects/Contact/`, {
                    method: 'POST',
                    headers: apiHeaders,
                    body: JSON.stringify(contactBody)
                });
                const cData = await cRes.json().catch(() => ({}));
                if (cRes.ok && cData.id) contactId = cData.id;
            } catch (contactErr) {
                console.warn('Aviso creando Contact opcional en Salesforce:', contactErr.message);
            }
        }

        // 3. Crear Opportunity enlazada al Account
        opportunityBody.AccountId = accountId;
        const oppRes = await fetch(`${instanceUrl}/services/data/${rest.apiVersion}/sobjects/Opportunity/`, {
            method: 'POST',
            headers: apiHeaders,
            body: JSON.stringify(opportunityBody)
        });
        const oppData = await oppRes.json().catch(() => ({}));
        if (!oppRes.ok || !oppData.id) {
            const errMsg = Array.isArray(oppData) ? oppData[0]?.message : (oppData.message || oppRes.statusText);
            throw new Error(`Cuenta creada (${accountId}), pero falló la Oportunidad (StageName "${targetStage}"): ${errMsg}`);
        }

        const opportunityId = oppData.id;

        // Incrementar contador autonumérico si corresponde
        if (!options.isTest && namingMode === 'autocode') {
            try {
                const nextConfig = {
                    ...config,
                    rest: { ...config.rest, codeCounter: (Number(rest.codeCounter) || 1) + 1 }
                };
                await persistRawConfig(tenantId, nextConfig);
            } catch (cntErr) {
                console.warn('No se pudo incrementar contador autonumérico Salesforce:', cntErr.message);
            }
        }

        let updatedLead = null;
        if (!options.isTest && lead?.id) {
            updatedLead = await markLeadSalesforceStatus(tenantId, lead.id, {
                synced: true,
                mode: 'opportunity',
                accountId,
                opportunityId,
                contactId,
                stageName: targetStage
            });
        }

        return {
            success: true,
            mode: 'opportunity',
            accountId,
            opportunityId,
            contactId,
            stageName: targetStage,
            mapped: { account: accountBody, opportunity: opportunityBody },
            lead: updatedLead
        };
    } catch (err) {
        const errMsg = err.name === 'AbortError'
            ? 'Tiempo de espera agotado conectando con la API de Salesforce.'
            : (err.message || 'Error enviando Cuenta y Oportunidad a Salesforce.');

        let updatedLead = null;
        if (!options.isTest && lead?.id) {
            updatedLead = await markLeadSalesforceStatus(tenantId, lead.id, { synced: false, errorMsg: errMsg });
        }
        return { success: false, mode: 'opportunity', error: errMsg, lead: updatedLead };
    }
}

// =========================================================================
// DISPATCHER UNIFICADO (RESPETA MODO ELEGIDO O MODO POR DEFECTO)
// =========================================================================
async function sendLeadToSalesforce(tenantId, lead, options = {}) {
    const config = options.configOverride || await getTenantSalesforceConfig(tenantId);
    if (!config || !config.enabled || (!isWebToLeadReady(config) && !isRestReady(config))) {
        return { success: false, skipped: true, reason: 'Salesforce no está configurado o está desactivado.' };
    }

    if (options.onlyIfAuto && !config.autoSend) {
        return { success: false, skipped: true, reason: 'Envío automático desactivado (modo manual).' };
    }

    const requestedMode = ['web_to_lead', 'opportunity'].includes(options.mode)
        ? options.mode
        : (config.defaultMode || config.mode || 'web_to_lead');

    if (requestedMode === 'opportunity') {
        if (isRestReady(config)) {
            return sendOpportunityToSalesforce(tenantId, lead, config, options);
        }
        if (options.mode === 'opportunity') {
            return { success: false, mode: 'opportunity', error: 'El modo Noticias / Oportunidades (API REST) no está activado en tu configuración de Salesforce.' };
        }
    }

    if (requestedMode === 'web_to_lead') {
        if (isWebToLeadReady(config)) {
            return sendWebToLeadToSalesforce(tenantId, lead, config, options);
        }
        if (options.mode === 'web_to_lead') {
            return { success: false, mode: 'web_to_lead', error: 'El modo Candidatos (Web-to-Lead) no está activado en tu configuración de Salesforce.' };
        }
    }

    // Fallback si el modo por defecto no estaba listo pero el otro sí
    if (isRestReady(config)) {
        return sendOpportunityToSalesforce(tenantId, lead, config, options);
    }
    return sendWebToLeadToSalesforce(tenantId, lead, config, options);
}

async function syncLeadToSalesforceIfAuto(tenantId, lead, options = {}) {
    try {
        return await sendLeadToSalesforce(tenantId, lead, {
            ...options,
            onlyIfAuto: true
        });
    } catch (err) {
        console.error('Error silencioso en syncLeadToSalesforceIfAuto:', err);
        return { success: false, error: err.message };
    }
}

module.exports = {
    parseWebToLeadHtml,
    getTenantSalesforceConfig,
    sanitizeConfigForClient,
    saveTenantSalesforceConfig,
    deleteTenantSalesforceConfig,
    fetchSalesforceRestMetadata,
    sendLeadToSalesforce,
    syncLeadToSalesforceIfAuto
};