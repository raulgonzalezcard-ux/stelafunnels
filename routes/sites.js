const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const router = express.Router();
const { pool } = require('../db');
const { syncLeadToSalesforceIfAuto } = require('../services/salesforce');
const { runLeadCreatedWorkflows } = require('../services/automations');
const {
    getSectorCatalogPresets,
    getSectorTemplatePresets,
    buildSiteFromTemplate
} = require('../services/siteTemplates');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
});

const INTERNAL_ATTR_KEYS = new Set([
    '_utm_source', '_utm_medium', '_utm_campaign', '_utm_content', '_utm_term', '_utm_id',
    '_campaign_id', '_adset_id', '_ad_id', '_fbclid', '_gclid', '_fbc', '_fbp',
    '_page_url', '_page_title', '_referrer', '_timezone', '_visited_at', '_submission_id',
    '_form_snapshot'
]);

const requireClientAuth = (req, res, next) => {
    if (!req.session || !req.session.user || !req.session.user.tenantId) {
        return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
    }
    if (req.session.user.status === 'suspended') {
        return res.status(403).json({ success: false, error: 'Cuenta suspendida.' });
    }
    return next();
};

function toSlug(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
}

function makeId(prefix) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

async function generateUniqueSlug(client, baseSlug) {
    let clean = toSlug(baseSlug);
    if (!clean) clean = 'pagina-' + crypto.randomBytes(3).toString('hex');
    const dup = await client.query(`SELECT id FROM crm_sites WHERE slug = $1`, [clean]);
    if (dup.rows.length === 0) return clean;
    return `${clean}-${crypto.randomBytes(2).toString('hex')}`;
}

async function ensureTenantCatalogsAndTemplates(tenantId) {
    const tenantRes = await pool.query(
        `SELECT id, name, industry, phone, contact_email, address, city, logo_url,
                COALESCE(sites_templates_seeded, FALSE) AS sites_templates_seeded
         FROM tenants
         WHERE id = $1`,
        [tenantId]
    );
    const tenant = tenantRes.rows[0];
    if (!tenant) return { tenant: null, catalogs: [] };

    let catRes = await pool.query(
        `SELECT * FROM crm_site_catalogs
         WHERE tenant_id = $1
         ORDER BY sort_order ASC, created_at ASC`,
        [tenantId]
    );
    let catalogs = catRes.rows;

    // 1. Crear catálogos fijos del sector si el cliente aún no tiene ninguno
    if (catalogs.length === 0) {
        const presets = getSectorCatalogPresets(tenant.industry);
        for (let i = 0; i < presets.length; i++) {
            const catId = makeId('cat');
            const inserted = await pool.query(
                `INSERT INTO crm_site_catalogs (id, tenant_id, name, description, is_default, sort_order)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 RETURNING *`,
                [catId, tenantId, presets[i].name, presets[i].description || '', i === 0, i]
            );
            catalogs.push(inserted.rows[0]);
        }
    }

    const defaultCatalogId = catalogs[0]?.id || null;

    // 2. Asignar automáticamente cualquier landing ya existente sin catálogo al catálogo principal (ej. Captación)
    if (defaultCatalogId) {
        await pool.query(
            `UPDATE crm_sites
             SET catalog_id = $1
             WHERE tenant_id = $2 AND catalog_id IS NULL`,
            [defaultCatalogId, tenantId]
        );
    }

    // 3. Crear una única vez las 3 plantillas estándar del sector con las propiedades del cliente
    if (!tenant.sites_templates_seeded && defaultCatalogId) {
        const templates = getSectorTemplatePresets(tenant.industry, tenant);
        const existingKeysRes = await pool.query(
            `SELECT template_key FROM crm_sites WHERE tenant_id = $1 AND COALESCE(template_key, '') <> ''`,
            [tenantId]
        );
        const existingKeys = new Set(existingKeysRes.rows.map((r) => r.template_key));

        for (const tpl of templates) {
            if (existingKeys.has(tpl.template_key)) continue;
            const targetCatalog = catalogs[tpl.catalogIndex] || catalogs[0];
            const siteData = buildSiteFromTemplate(tpl, tenant, targetCatalog?.id || defaultCatalogId);
            const uniqueSlug = await generateUniqueSlug(pool, siteData.slugBase);
            const siteId = makeId('sit');

            await pool.query(
                `INSERT INTO crm_sites (
                    id, tenant_id, catalog_id, template_key, is_standard_template,
                    name, slug, offer_purpose, status,
                    design_config, content_config, form_fields
                 ) VALUES ($1, $2, $3, $4, TRUE, $5, $6, $7, 'published', $8::jsonb, $9::jsonb, $10::jsonb)`,
                [
                    siteId,
                    tenantId,
                    siteData.catalog_id,
                    siteData.template_key,
                    siteData.name,
                    uniqueSlug,
                    siteData.offer_purpose,
                    JSON.stringify(siteData.design_config),
                    JSON.stringify(siteData.content_config),
                    JSON.stringify(siteData.form_fields)
                ]
            );
        }

        await pool.query(
            `UPDATE tenants SET sites_templates_seeded = TRUE WHERE id = $1`,
            [tenantId]
        );
    }

    return { tenant, catalogs };
}

// ==========================================
// 1. SERVIR IMÁGENES PUBLICAMENTE (LOGOS, FONDOS, ADJUNTOS)
// ==========================================
router.get('/assets/:assetId', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT mime_type, file_data FROM site_assets WHERE id = $1`,
            [req.params.assetId]
        );
        if (result.rows.length === 0) {
            return res.status(404).send('Imagen no encontrada');
        }
        const { mime_type, file_data } = result.rows[0];
        res.setHeader('Content-Type', mime_type || 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        return res.send(file_data);
    } catch (err) {
        console.error('Error sirviendo imagen:', err);
        return res.status(500).send('Error cargando imagen');
    }
});

// ==========================================
// 2. SUBIR IMAGEN DESDE EL EDITOR (LOGO O FONDO)
// ==========================================
router.post('/upload', requireClientAuth, upload.single('image'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, error: 'No se recibió ninguna imagen.' });
        }
        if (!req.file.mimetype.startsWith('image/')) {
            return res.status(400).json({ success: false, error: 'Solo se permiten archivos de imagen.' });
        }

        const assetId = makeId('ast');
        await pool.query(
            `INSERT INTO site_assets (id, tenant_id, filename, mime_type, file_data)
             VALUES ($1, $2, $3, $4, $5)`,
            [assetId, req.session.user.tenantId, req.file.originalname || 'imagen', req.file.mimetype, req.file.buffer]
        );

        res.json({
            success: true,
            assetId,
            url: `/api/sites/assets/${assetId}`
        });
    } catch (err) {
        console.error('Error subiendo imagen:', err);
        res.status(500).json({ success: false, error: 'Error al subir la imagen.' });
    }
});

// ==========================================
// 3. RUTAS PÚBLICAS DE LANDING PAGE (/p/:slug)
// ==========================================
router.get('/public/:slug', async (req, res) => {
    try {
        const slug = toSlug(req.params.slug);
        const result = await pool.query(
            `SELECT s.*, t.name AS tenant_name, t.currency AS tenant_currency, t.subscription_status
             FROM crm_sites s
             JOIN tenants t ON t.id = s.tenant_id
             WHERE s.slug = $1`,
            [slug]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Esta página no existe.' });
        }

        const site = result.rows[0];
        if (site.subscription_status === 'suspended' || site.status !== 'published') {
            return res.status(404).json({ success: false, error: 'Esta página no está publicada actualmente.' });
        }

        await pool.query(`UPDATE crm_sites SET views_count = views_count + 1 WHERE id = $1`, [site.id]);

        res.json({
            success: true,
            site: {
                id: site.id,
                name: site.name,
                slug: site.slug,
                offer_purpose: site.offer_purpose,
                tenant_name: site.tenant_name,
                tenant_currency: site.tenant_currency || 'EUR',
                design_config: site.design_config || {},
                content_config: site.content_config || {},
                form_fields: Array.isArray(site.form_fields) ? site.form_fields : [],
                calendar_slug: String(site.content_config?.calendarSlug || site.design_config?.calendarSlug || '').trim()
            }
        });
    } catch (err) {
        console.error('Error cargando landing pública:', err);
        res.status(500).json({ success: false, error: 'Error interno al cargar la página.' });
    }
});

router.post('/public/:slug/submit', upload.any(), async (req, res) => {
    try {
        const slug = toSlug(req.params.slug);
        const siteRes = await pool.query(
            `SELECT s.*, c.name AS catalog_name, t.name AS tenant_name, t.currency AS tenant_currency, t.subscription_status
             FROM crm_sites s
             JOIN tenants t ON t.id = s.tenant_id
             LEFT JOIN crm_site_catalogs c ON c.id = s.catalog_id
             WHERE s.slug = $1`,
            [slug]
        );

        if (siteRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Landing page no encontrada.' });
        }

        const site = siteRes.rows[0];
        if (site.subscription_status === 'suspended' || site.status !== 'published') {
            return res.status(403).json({ success: false, error: 'Esta campaña no está activa.' });
        }

        const rawBody = req.body || {};
        const customData = {};

        for (const [k, v] of Object.entries(rawBody)) {
            if (!INTERNAL_ATTR_KEYS.has(k)) {
                customData[k] = v;
            }
        }

        // Guardar archivos de tipo imagen enviados por el visitante en site_assets
        const files = Array.isArray(req.files) ? req.files : [];
        for (const f of files) {
            if (f.mimetype && f.mimetype.startsWith('image/')) {
                const assetId = makeId('ast');
                await pool.query(
                    `INSERT INTO site_assets (id, tenant_id, filename, mime_type, file_data)
                     VALUES ($1, $2, $3, $4, $5)`,
                    [assetId, site.tenant_id, f.originalname || 'adjunto', f.mimetype, f.buffer]
                );
                customData[f.fieldname] = `/api/sites/assets/${assetId}`;
            }
        }

        // Mapear automáticamente campos principales al lead del CRM
        const configuredFields = Array.isArray(site.form_fields) ? site.form_fields : [];
        let firstName = '';
        let lastName = '';
        let leadEmail = '';
        let leadPhone = '';
        let leadValue = 0;

        for (const fld of configuredFields) {
            const val = customData[fld.field_key];
            if (!val) continue;

            const k = String(fld.field_key || '').toLowerCase();
            if (!leadEmail && (fld.field_type === 'email' || k.includes('email') || k.includes('correo'))) {
                leadEmail = String(val).trim();
            } else if (!leadPhone && (fld.field_type === 'phone' || k.includes('tel') || k.includes('phone') || k.includes('whatsapp'))) {
                leadPhone = String(val).trim();
            } else if (!lastName && (k.includes('apellido') || k.includes('lastname') || k.includes('surname'))) {
                lastName = String(val).trim();
            } else if (!firstName && (k.includes('nombre') || k.includes('name'))) {
                firstName = String(val).trim();
            } else if (!leadValue && fld.field_type === 'currency') {
                const parsed = parseFloat(String(val).replace(/[^0-9.,]/g, '').replace(',', '.'));
                if (!Number.isNaN(parsed)) leadValue = parsed;
            }
        }

        let leadName = [firstName, lastName].filter(Boolean).join(' ').trim();
        if (!leadName) {
            leadName = [rawBody.nombre || rawBody.name, rawBody.apellidos].filter(Boolean).join(' ').trim() || leadEmail || leadPhone || 'Lead desde Landing';
        }

        const infoNotes = String(customData.notas_informativas || customData.notas || '').trim();
        if (infoNotes && !customData._notas_crm) {
            customData._notas_crm = infoNotes;
        }

        // Construir snapshot legible de respuestas del formulario (para Modal Detalles de la Actividad)
        let formResponses = [];
        if (rawBody._form_snapshot) {
            try {
                const parsedSnap = JSON.parse(rawBody._form_snapshot);
                if (Array.isArray(parsedSnap)) {
                    formResponses = parsedSnap
                        .filter((item) => item && item.key && item.value !== undefined && String(item.value).trim() !== '')
                        .map((item) => ({
                            key: String(item.key),
                            label: String(item.label || item.key),
                            value: String(customData[item.key] || item.value)
                        }));
                }
            } catch (e) {}
        }
        if (formResponses.length === 0) {
            const labelByKey = new Map(configuredFields.map((f) => [f.field_key, f.name || f.field_key]));
            for (const [k, v] of Object.entries(customData)) {
                if (k.startsWith('_') || v === '' || v === null || v === undefined) continue;
                formResponses.push({
                    key: k,
                    label: labelByKey.get(k) || k.replace(/_/g, ' '),
                    value: String(v)
                });
            }
        }

        const utmSource = String(rawBody._utm_source || '').trim();
        const utmMedium = String(rawBody._utm_medium || '').trim();
        const utmCampaign = String(rawBody._utm_campaign || '').trim();
        const utmContent = String(rawBody._utm_content || '').trim();
        const utmTerm = String(rawBody._utm_term || '').trim();
        const utmId = String(rawBody._utm_id || '').trim();
        const fbclid = String(rawBody._fbclid || '').trim();
        const gclid = String(rawBody._gclid || '').trim();
        const lowerUtm = utmSource.toLowerCase();

        const isMetaPaid = Boolean(fbclid || lowerUtm.includes('fb') || lowerUtm.includes('facebook') || lowerUtm.includes('instagram') || lowerUtm.includes('meta') || lowerUtm.includes('ig'));
        const isGooglePaid = Boolean(gclid || lowerUtm.includes('google') || lowerUtm.includes('adwords'));
        const sourceChannel = isMetaPaid
            ? 'Paid Social'
            : (isGooglePaid ? 'Paid Search' : (utmSource ? utmSource : 'Landing Page'));
        const adSource = isMetaPaid
            ? (lowerUtm.includes('instagram') || lowerUtm === 'ig' ? 'instagram' : 'facebook')
            : (isGooglePaid ? 'google' : (utmSource || ''));

        const submissionId = String(rawBody._submission_id || crypto.randomUUID()).trim();
        const submittedAt = new Date().toISOString();

        const attribution = {
            site_id: site.id,
            site_name: site.name,
            site_slug: site.slug,
            catalog_name: site.catalog_name || '',
            offer_purpose: site.offer_purpose || '',
            source_channel: sourceChannel,
            ad_source: adSource,
            utm_source: utmSource,
            utm_medium: utmMedium,
            utm_campaign: utmCampaign,
            utm_content: utmContent,
            utm_term: utmTerm,
            utm_id: utmId,
            campaign_id: String(rawBody._campaign_id || utmId || '').trim(),
            adset_id: String(rawBody._adset_id || '').trim(),
            ad_id: String(rawBody._ad_id || '').trim(),
            fbclid,
            gclid,
            fbc: String(rawBody._fbc || '').trim(),
            fbp: String(rawBody._fbp || '').trim(),
            page_url: String(rawBody._page_url || '').trim().slice(0, 1200),
            page_title: String(rawBody._page_title || site.name || '').trim().slice(0, 240),
            referrer: String(rawBody._referrer || '').trim().slice(0, 600),
            timezone: String(rawBody._timezone || '').trim().slice(0, 120),
            visited_at: String(rawBody._visited_at || '').trim() || submittedAt,
            submission_id: submissionId,
            submitted_at: submittedAt,
            form_responses: formResponses
        };

        const sourceLabel = isMetaPaid
            ? `Meta Ads (${site.name})`
            : (isGooglePaid ? `Google Ads (${site.name})` : `Landing (${site.name})`);

        const leadId = makeId('lead');
        const tags = [site.name];
        if (site.catalog_name) tags.push(site.catalog_name);
        if (site.offer_purpose) tags.push(site.offer_purpose);

        const insertedLeadRes = await pool.query(
            `INSERT INTO leads (
                id, tenant_id, funnel_id, name, email, phone, value, currency,
                stage, source, status, tags, custom_data, attribution
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'lead_entrante', $9, 'Abierto', $10::jsonb, $11::jsonb, $12::jsonb)
             RETURNING *`,
            [
                leadId,
                site.tenant_id,
                site.id,
                leadName,
                leadEmail || null,
                leadPhone || null,
                leadValue || 0,
                site.tenant_currency || 'EUR',
                sourceLabel,
                JSON.stringify(tags),
                JSON.stringify(customData),
                JSON.stringify(attribution)
            ]
        );

        await pool.query(`UPDATE crm_sites SET leads_count = leads_count + 1 WHERE id = $1`, [site.id]);

        // Envío automático en segundo plano a Salesforce y ejecución de Workflows
        const createdLead = insertedLeadRes.rows[0];
        if (createdLead) {
            syncLeadToSalesforceIfAuto(site.tenant_id, createdLead).catch((sfErr) => {
                console.error('Error enviando lead de landing a Salesforce:', sfErr);
            });
            runLeadCreatedWorkflows(site.tenant_id, createdLead, {
                siteName: site.name,
                offerPurpose: site.offer_purpose || '',
                tenantName: site.tenant_name || ''
            }).catch((wfErr) => {
                console.error('Error ejecutando automatizaciones de nuevo lead:', wfErr);
            });
        }

        const linkedCalSlug = String(site.content_config?.calendarSlug || site.design_config?.calendarSlug || '').trim();
        res.status(201).json({
            success: true,
            leadId,
            calendarSlug: linkedCalSlug,
            message: 'Datos enviados correctamente.'
        });
    } catch (err) {
        console.error('Error guardando lead de landing:', err);
        res.status(500).json({ success: false, error: 'Error al procesar el formulario.' });
    }
});

// ==========================================
// 4. CATÁLOGOS DE LANDING PAGES (CRUD EDITABLE)
// ==========================================
router.post('/catalogs', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const name = String(req.body?.name || '').trim();
        const description = String(req.body?.description || '').trim();
        if (!name) {
            return res.status(400).json({ success: false, error: 'El nombre del catálogo es obligatorio.' });
        }

        const countRes = await pool.query(
            `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM crm_site_catalogs WHERE tenant_id = $1`,
            [tenantId]
        );
        const catId = makeId('cat');
        const inserted = await pool.query(
            `INSERT INTO crm_site_catalogs (id, tenant_id, name, description, is_default, sort_order)
             VALUES ($1, $2, $3, $4, FALSE, $5)
             RETURNING *`,
            [catId, tenantId, name, description, countRes.rows[0]?.next_order || 0]
        );

        res.status(201).json({ success: true, catalog: inserted.rows[0] });
    } catch (err) {
        console.error('Error creando catálogo:', err);
        res.status(500).json({ success: false, error: 'No se pudo crear el catálogo.' });
    }
});

router.put('/catalogs/:catalogId', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { catalogId } = req.params;
        const name = String(req.body?.name || '').trim();
        const description = req.body?.description !== undefined ? String(req.body.description).trim() : undefined;

        if (!name) {
            return res.status(400).json({ success: false, error: 'El nombre del catálogo es obligatorio.' });
        }

        const updated = await pool.query(
            `UPDATE crm_site_catalogs
             SET name = $1,
                 description = COALESCE($2, description),
                 updated_at = NOW()
             WHERE id = $3 AND tenant_id = $4
             RETURNING *`,
            [name, description === undefined ? null : description, catalogId, tenantId]
        );
        if (updated.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Catálogo no encontrado.' });
        }

        res.json({ success: true, catalog: updated.rows[0] });
    } catch (err) {
        console.error('Error actualizando catálogo:', err);
        res.status(500).json({ success: false, error: 'No se pudo actualizar el catálogo.' });
    }
});

router.delete('/catalogs/:catalogId', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { catalogId } = req.params;

        const allCats = await pool.query(
            `SELECT id FROM crm_site_catalogs WHERE tenant_id = $1 ORDER BY sort_order ASC, created_at ASC`,
            [tenantId]
        );
        if (allCats.rows.length <= 1) {
            return res.status(400).json({ success: false, error: 'Debes mantener al menos un catálogo activo.' });
        }

        const fallbackCat = allCats.rows.find((c) => c.id !== catalogId);
        if (fallbackCat) {
            await pool.query(
                `UPDATE crm_sites SET catalog_id = $1 WHERE tenant_id = $2 AND catalog_id = $3`,
                [fallbackCat.id, tenantId, catalogId]
            );
        }

        const deleted = await pool.query(
            `DELETE FROM crm_site_catalogs WHERE id = $1 AND tenant_id = $2 RETURNING id`,
            [catalogId, tenantId]
        );
        if (deleted.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Catálogo no encontrado.' });
        }

        res.json({ success: true, reassignedTo: fallbackCat?.id || null });
    } catch (err) {
        console.error('Error eliminando catálogo:', err);
        res.status(500).json({ success: false, error: 'No se pudo eliminar el catálogo.' });
    }
});

// ==========================================
// 5. CREAR LANDING DESDE PLANTILLA ESTÁNDAR O DUPLICAR
// ==========================================
router.post('/from-template', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const templateKey = String(req.body?.templateKey || '').trim();
        const requestedCatalogId = String(req.body?.catalogId || '').trim() || null;

        const { tenant, catalogs } = await ensureTenantCatalogsAndTemplates(tenantId);
        if (!tenant) return res.status(404).json({ success: false, error: 'Empresa no encontrada.' });

        const templates = getSectorTemplatePresets(tenant.industry, tenant);
        const tpl = templates.find((t) => t.template_key === templateKey);
        if (!tpl) {
            return res.status(404).json({ success: false, error: 'Plantilla estándar no encontrada.' });
        }

        const validCatalogId = catalogs.some((c) => c.id === requestedCatalogId)
            ? requestedCatalogId
            : (catalogs[tpl.catalogIndex]?.id || catalogs[0]?.id || null);

        const siteData = buildSiteFromTemplate(tpl, tenant, validCatalogId);
        const uniqueSlug = await generateUniqueSlug(pool, siteData.slugBase);
        const siteId = makeId('sit');

        const inserted = await pool.query(
            `INSERT INTO crm_sites (
                id, tenant_id, catalog_id, template_key, is_standard_template,
                name, slug, offer_purpose, status,
                design_config, content_config, form_fields
             ) VALUES ($1, $2, $3, $4, TRUE, $5, $6, $7, 'published', $8::jsonb, $9::jsonb, $10::jsonb)
             RETURNING *`,
            [
                siteId,
                tenantId,
                siteData.catalog_id,
                siteData.template_key,
                siteData.name,
                uniqueSlug,
                siteData.offer_purpose,
                JSON.stringify(siteData.design_config),
                JSON.stringify(siteData.content_config),
                JSON.stringify(siteData.form_fields)
            ]
        );

        res.status(201).json({ success: true, site: inserted.rows[0] });
    } catch (err) {
        console.error('Error creando landing desde plantilla:', err);
        res.status(500).json({ success: false, error: 'No se pudo crear la landing desde la plantilla.' });
    }
});

router.post('/:siteId/duplicate', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const found = await pool.query(
            `SELECT * FROM crm_sites WHERE id = $1 AND tenant_id = $2`,
            [req.params.siteId, tenantId]
        );
        if (found.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Sitio no encontrado.' });
        }
        const src = found.rows[0];
        const newId = makeId('sit');
        const newName = `${src.name} (Copia)`;
        const newSlug = await generateUniqueSlug(pool, `${src.slug}-copia`);

        const inserted = await pool.query(
            `INSERT INTO crm_sites (
                id, tenant_id, catalog_id, template_key, is_standard_template,
                name, slug, offer_purpose, status,
                design_config, content_config, form_fields
             ) VALUES ($1, $2, $3, '', FALSE, $4, $5, $6, 'draft', $7::jsonb, $8::jsonb, $9::jsonb)
             RETURNING *`,
            [
                newId,
                tenantId,
                src.catalog_id || null,
                newName,
                newSlug,
                src.offer_purpose || '',
                JSON.stringify(src.design_config || {}),
                JSON.stringify(src.content_config || {}),
                JSON.stringify(Array.isArray(src.form_fields) ? src.form_fields : [])
            ]
        );

        res.status(201).json({ success: true, site: inserted.rows[0] });
    } catch (err) {
        console.error('Error duplicando sitio:', err);
        res.status(500).json({ success: false, error: 'No se pudo duplicar la landing.' });
    }
});

// ==========================================
// 6. CRUD PRIVADO DE SITIOS (PANEL DEL CLIENTE)
// ==========================================
router.get('/', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { tenant, catalogs } = await ensureTenantCatalogsAndTemplates(tenantId);

        const result = await pool.query(
            `SELECT s.*, c.name AS catalog_name
             FROM crm_sites s
             LEFT JOIN crm_site_catalogs c ON c.id = s.catalog_id
             WHERE s.tenant_id = $1
             ORDER BY s.is_standard_template DESC, s.updated_at DESC`,
            [tenantId]
        );

        const templates = tenant ? getSectorTemplatePresets(tenant.industry, tenant).map((t) => ({
            template_key: t.template_key,
            name: t.name,
            offer_purpose: t.offer_purpose,
            badge: t.badge,
            headline: t.headline,
            subheadline: t.subheadline,
            benefits: t.benefits,
            ctaText: t.ctaText,
            catalogIndex: t.catalogIndex
        })) : [];

        res.json({
            success: true,
            sites: result.rows,
            catalogs,
            templates,
            industry: tenant?.industry || 'general',
            tenantProfile: tenant ? {
                name: tenant.name || '',
                phone: tenant.phone || '',
                contact_email: tenant.contact_email || '',
                address: [tenant.address, tenant.city].filter(Boolean).join(', '),
                city: tenant.city || '',
                logo_url: tenant.logo_url || ''
            } : {}
        });
    } catch (err) {
        console.error('Error listando sitios:', err);
        res.status(500).json({ success: false, error: 'Error al consultar tus sitios.' });
    }
});

router.post('/', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { name, slug, offer_purpose, status, catalog_id, design_config, content_config, form_fields } = req.body;

        if (!name) {
            return res.status(400).json({ success: false, error: 'El nombre de la landing page es obligatorio.' });
        }

        const cleanSlug = await generateUniqueSlug(pool, slug || name);
        let finalCatalogId = catalog_id || null;
        if (!finalCatalogId) {
            const firstCat = await pool.query(
                `SELECT id FROM crm_site_catalogs WHERE tenant_id = $1 ORDER BY sort_order ASC, created_at ASC LIMIT 1`,
                [tenantId]
            );
            finalCatalogId = firstCat.rows[0]?.id || null;
        }

        const id = makeId('sit');
        const inserted = await pool.query(
            `INSERT INTO crm_sites (
                id, tenant_id, catalog_id, name, slug, offer_purpose, status,
                design_config, content_config, form_fields
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb)
             RETURNING *`,
            [
                id,
                tenantId,
                finalCatalogId,
                name.trim(),
                cleanSlug,
                (offer_purpose || '').trim(),
                status === 'draft' ? 'draft' : 'published',
                JSON.stringify(design_config || {}),
                JSON.stringify(content_config || {}),
                JSON.stringify(Array.isArray(form_fields) ? form_fields : [])
            ]
        );

        res.status(201).json({ success: true, site: inserted.rows[0] });
    } catch (err) {
        console.error('Error creando sitio:', err);
        res.status(500).json({ success: false, error: 'Error al crear el sitio.' });
    }
});

router.put('/:siteId', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { siteId } = req.params;
        const { name, slug, offer_purpose, status, catalog_id, design_config, content_config, form_fields } = req.body;

        if (!name) {
            return res.status(400).json({ success: false, error: 'El nombre es obligatorio.' });
        }

        let cleanSlug = toSlug(slug || name);
        if (!cleanSlug) {
            return res.status(400).json({ success: false, error: 'El enlace (slug) no es válido.' });
        }

        const dup = await pool.query(
            `SELECT id FROM crm_sites WHERE slug = $1 AND id <> $2`,
            [cleanSlug, siteId]
        );
        if (dup.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'Ese enlace URL ya está en uso. Elige otro.' });
        }

        const updated = await pool.query(
            `UPDATE crm_sites
             SET name = $1,
                 slug = $2,
                 offer_purpose = $3,
                 status = $4,
                 catalog_id = COALESCE($5, catalog_id),
                 design_config = $6::jsonb,
                 content_config = $7::jsonb,
                 form_fields = $8::jsonb,
                 updated_at = NOW()
             WHERE id = $9 AND tenant_id = $10
             RETURNING *`,
            [
                name.trim(),
                cleanSlug,
                (offer_purpose || '').trim(),
                status === 'draft' ? 'draft' : 'published',
                catalog_id || null,
                JSON.stringify(design_config || {}),
                JSON.stringify(content_config || {}),
                JSON.stringify(Array.isArray(form_fields) ? form_fields : []),
                siteId,
                tenantId
            ]
        );

        if (updated.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Sitio no encontrado.' });
        }

        res.json({ success: true, site: updated.rows[0] });
    } catch (err) {
        console.error('Error actualizando sitio:', err);
        res.status(500).json({ success: false, error: 'Error al guardar los cambios.' });
    }
});

router.delete('/:siteId', requireClientAuth, async (req, res) => {
    try {
        const deleted = await pool.query(
            `DELETE FROM crm_sites WHERE id = $1 AND tenant_id = $2 RETURNING id`,
            [req.params.siteId, req.session.user.tenantId]
        );
        if (deleted.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Sitio no encontrado.' });
        }
        res.json({ success: true });
    } catch (err) {
        console.error('Error eliminando sitio:', err);
        res.status(500).json({ success: false, error: 'Error al eliminar el sitio.' });
    }
});

module.exports = router;