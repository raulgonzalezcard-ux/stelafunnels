const { pool, encryptToken, decryptToken } = require('../db');

const DEFAULT_SF_ACTION = 'https://webto.salesforce.com/servlet/servlet.WebToLead?encoding=UTF-8';
const DEFAULT_RET_URL = 'https://www.stelafunnels.com/';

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
        // En Salesforce "Apellidos" (last_name) es obligatorio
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

    if (lead?.attribution?.offer_purpose) {
        lines.push(`Oferta: ${lead.attribution.offer_purpose}`);
    }
    if (lead?.source) {
        lines.push(`Origen CRM: ${lead.source}`);
    }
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
        return {
            ...parsed,
            updatedAt: res.rows[0].updated_at
        };
    } catch (err) {
        console.error('Error leyendo configuración Salesforce:', err);
        return null;
    }
}

async function saveTenantSalesforceConfig(tenantId, rawConfig) {
    let parsedHtml = { actionUrl: '', orgId: '', retUrl: '', leadSource: '', debugEmail: '' };
    if (rawConfig.htmlSnippet && String(rawConfig.htmlSnippet).trim()) {
        parsedHtml = parseWebToLeadHtml(rawConfig.htmlSnippet);
    }

    const orgId = normalizeOrgId(rawConfig.orgId || parsedHtml.orgId);
    if (!orgId) {
        throw new Error('No se detectó un Org ID válido de Salesforce (debe empezar por 00D y tener 15 o 18 caracteres).');
    }

    const actionUrl = validateSalesforceActionUrl(rawConfig.actionUrl || parsedHtml.actionUrl, orgId);
    const config = {
        mode: 'web_to_lead',
        enabled: rawConfig.enabled !== false,
        autoSend: rawConfig.autoSend !== false,
        orgId,
        actionUrl,
        retUrl: String(rawConfig.retUrl || parsedHtml.retUrl || DEFAULT_RET_URL).trim() || DEFAULT_RET_URL,
        leadSource: String(rawConfig.leadSource || parsedHtml.leadSource || 'Web').trim().slice(0, 40) || 'Web',
        defaultCompany: String(rawConfig.defaultCompany || 'Stelafunnels').trim().slice(0, 40) || 'Stelafunnels',
        includeDescription: Boolean(rawConfig.includeDescription),
        debugEmail: String(rawConfig.debugEmail || parsedHtml.debugEmail || '').trim()
    };

    await pool.query(
        `INSERT INTO tenant_integrations (tenant_id, provider, access_token, updated_at)
         VALUES ($1, 'salesforce', $2, NOW())
         ON CONFLICT (tenant_id, provider) DO UPDATE SET
            access_token = EXCLUDED.access_token,
            updated_at = NOW()`,
        [tenantId, encryptToken(JSON.stringify(config))]
    );

    return config;
}

async function deleteTenantSalesforceConfig(tenantId) {
    await pool.query(
        `DELETE FROM tenant_integrations WHERE tenant_id = $1 AND provider = 'salesforce'`,
        [tenantId]
    );
}

async function markLeadSalesforceStatus(tenantId, leadId, { synced, errorMsg = null }) {
    if (!leadId) return null;
    const patch = synced
        ? { _sf_synced: true, _sf_synced_at: new Date().toISOString(), _sf_error: '' }
        : { _sf_synced: false, _sf_error: String(errorMsg || 'Error desconocido').slice(0, 240) };

    const updated = await pool.query(
        `UPDATE leads
         SET custom_data = COALESCE(custom_data, '{}'::jsonb) || $1::jsonb
         WHERE id = $2 AND tenant_id = $3
         RETURNING *`,
        [JSON.stringify(patch), leadId, tenantId]
    );
    return updated.rows[0] || null;
}

async function sendLeadToSalesforce(tenantId, lead, options = {}) {
    const config = options.configOverride || await getTenantSalesforceConfig(tenantId);
    if (!config || !config.enabled || !config.orgId) {
        return { success: false, skipped: true, reason: 'Salesforce no está configurado o está desactivado.' };
    }

    if (options.onlyIfAuto && !config.autoSend) {
        return { success: false, skipped: true, reason: 'Envío automático desactivado (modo manual).' };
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
            return { success: false, error: errMsg, lead: updatedLead };
        }

        let updatedLead = null;
        if (!options.isTest && lead?.id) {
            updatedLead = await markLeadSalesforceStatus(tenantId, lead.id, { synced: true });
        }

        return {
            success: true,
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
        return { success: false, error: errMsg, lead: updatedLead };
    } finally {
        clearTimeout(timer);
    }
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
    saveTenantSalesforceConfig,
    deleteTenantSalesforceConfig,
    sendLeadToSalesforce,
    syncLeadToSalesforceIfAuto
};