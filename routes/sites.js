const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const router = express.Router();
const { pool } = require('../db');
const { syncLeadToSalesforceIfAuto } = require('../services/salesforce');
const { runLeadCreatedWorkflows } = require('../services/automations');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
});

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
                form_fields: Array.isArray(site.form_fields) ? site.form_fields : []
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
            `SELECT s.*, t.name AS tenant_name, t.currency AS tenant_currency, t.subscription_status
             FROM crm_sites s
             JOIN tenants t ON t.id = s.tenant_id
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
            if (!k.startsWith('_utm_') && k !== '_fbclid') {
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
        let leadName = '';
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
            } else if (!leadName && (k.includes('nombre') || k.includes('name'))) {
                leadName = String(val).trim();
            } else if (!leadValue && fld.field_type === 'currency') {
                const parsed = parseFloat(String(val).replace(/[^0-9.,]/g, '').replace(',', '.'));
                if (!Number.isNaN(parsed)) leadValue = parsed;
            }
        }

        if (!leadName) {
            leadName = rawBody.nombre || rawBody.name || leadEmail || leadPhone || 'Lead desde Landing';
        }

        const attribution = {
            site_id: site.id,
            site_name: site.name,
            site_slug: site.slug,
            offer_purpose: site.offer_purpose || '',
            utm_source: rawBody._utm_source || '',
            utm_medium: rawBody._utm_medium || '',
            utm_campaign: rawBody._utm_campaign || '',
            fbclid: rawBody._fbclid || ''
        };

        const sourceLabel = rawBody._fbclid || (rawBody._utm_source || '').toLowerCase().includes('fb') || (rawBody._utm_source || '').toLowerCase().includes('facebook')
            ? `Meta Ads (${site.name})`
            : `Landing (${site.name})`;

        const leadId = makeId('lead');
        const tags = [site.name];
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

        // Envío automático en segundo plano a Salesforce y ejecución de Workflows (Resend)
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

        res.status(201).json({
            success: true,
            leadId,
            message: 'Datos enviados correctamente.'
        });
    } catch (err) {
        console.error('Error guardando lead de landing:', err);
        res.status(500).json({ success: false, error: 'Error al procesar el formulario.' });
    }
});

// ==========================================
// 4. CRUD PRIVADO DE SITIOS (PANEL DEL CLIENTE)
// ==========================================
router.get('/', requireClientAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT * FROM crm_sites
             WHERE tenant_id = $1
             ORDER BY updated_at DESC`,
            [req.session.user.tenantId]
        );
        res.json({ success: true, sites: result.rows });
    } catch (err) {
        console.error('Error listando sitios:', err);
        res.status(500).json({ success: false, error: 'Error al consultar tus sitios.' });
    }
});

router.post('/', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { name, slug, offer_purpose, status, design_config, content_config, form_fields } = req.body;

        if (!name) {
            return res.status(400).json({ success: false, error: 'El nombre de la landing page es obligatorio.' });
        }

        let cleanSlug = toSlug(slug || name);
        if (!cleanSlug) cleanSlug = 'pagina-' + crypto.randomBytes(3).toString('hex');

        const dup = await pool.query(`SELECT id FROM crm_sites WHERE slug = $1`, [cleanSlug]);
        if (dup.rows.length > 0) {
            cleanSlug = `${cleanSlug}-${crypto.randomBytes(2).toString('hex')}`;
        }

        const id = makeId('sit');
        const inserted = await pool.query(
            `INSERT INTO crm_sites (
                id, tenant_id, name, slug, offer_purpose, status,
                design_config, content_config, form_fields
             ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb)
             RETURNING *`,
            [
                id,
                tenantId,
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
        const { name, slug, offer_purpose, status, design_config, content_config, form_fields } = req.body;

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
                 design_config = $5::jsonb,
                 content_config = $6::jsonb,
                 form_fields = $7::jsonb,
                 updated_at = NOW()
             WHERE id = $8 AND tenant_id = $9
             RETURNING *`,
            [
                name.trim(),
                cleanSlug,
                (offer_purpose || '').trim(),
                status === 'draft' ? 'draft' : 'published',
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