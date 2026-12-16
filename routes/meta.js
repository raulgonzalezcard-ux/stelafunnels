const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const router = express.Router();
const { pool, encryptToken, decryptToken } = require('../db');
const { syncLeadToSalesforceIfAuto } = require('../services/salesforce');

const META_API_VERSION = process.env.META_API_VERSION || 'v25.0';

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 250 * 1024 * 1024 }
});

const requireAuth = (req, res, next) => {
    if (req.session && req.session.user && req.session.user.tenantId) {
        return next();
    }
    return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión en el CRM.' });
};

async function getTenantMetaToken(tenantId) {
    const res = await pool.query(
        `SELECT access_token FROM tenant_integrations WHERE tenant_id = $1 AND provider = 'meta'`,
        [tenantId]
    );
    if (res.rows.length === 0) return null;
    return decryptToken(res.rows[0].access_token);
}

async function getPageTokenForTenant(tenantId, pageId) {
    const res = await pool.query(
        `SELECT page_access_token FROM meta_pages WHERE tenant_id = $1 AND page_id = $2`,
        [tenantId, pageId]
    );
    if (res.rows.length === 0) return null;
    return decryptToken(res.rows[0].page_access_token);
}

router.get('/status', requireAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const token = await getTenantMetaToken(tenantId);
        const pagesRes = await pool.query(
            `SELECT page_id, page_name, is_subscribed FROM meta_pages WHERE tenant_id = $1`,
            [tenantId]
        );
        res.json({
            connected: Boolean(token),
            linkedPages: pagesRes.rows
        });
    } catch (err) {
        res.status(500).json({ connected: false, error: 'Error verificando estado de Meta.' });
    }
});

router.get('/pages', requireAuth, async (req, res) => {
    try {
        const userToken = await getTenantMetaToken(req.session.user.tenantId);
        if (!userToken) {
            return res.status(401).json({
                success: false,
                error: 'Tu cuenta de Meta no está conectada. Conéctala desde el Launchpad.'
            });
        }

        const url = `https://graph.facebook.com/${META_API_VERSION}/me/accounts?fields=id,name,access_token,category&access_token=${encodeURIComponent(userToken)}`;
        const response = await fetch(url);
        const data = await response.json();

        if (data.error) {
            return res.status(400).json({ success: false, error: data.error.message });
        }

        res.json({ success: true, pages: data.data || [] });
    } catch (error) {
        console.error('Error listando páginas Meta:', error);
        res.status(500).json({ success: false, error: 'Error interno al consultar páginas de Meta.' });
    }
});

router.post('/select-page', requireAuth, async (req, res) => {
    const { pageId, pageAccessToken, pageName } = req.body;
    const tenantId = req.session.user.tenantId;

    if (!pageId) {
        return res.status(400).json({ success: false, error: 'El ID de la página es obligatorio.' });
    }

    try {
        let finalPageToken = pageAccessToken;
        let finalPageName = pageName || 'Página de Facebook';

        if (!finalPageToken) {
            const userToken = await getTenantMetaToken(tenantId);
            if (!userToken) {
                return res.status(401).json({ success: false, error: 'Cuenta de Meta no conectada.' });
            }
            const accResp = await fetch(`https://graph.facebook.com/${META_API_VERSION}/me/accounts?access_token=${encodeURIComponent(userToken)}`);
            const accData = await accResp.json();
            const found = (accData.data || []).find((p) => p.id === pageId);
            if (!found || !found.access_token) {
                return res.status(404).json({ success: false, error: 'No se encontró acceso a la página seleccionada.' });
            }
            finalPageToken = found.access_token;
            finalPageName = found.name || finalPageName;
        }

        const fullFields = 'leadgen,messages,messaging_postbacks';
        let subscribeResp = await fetch(
            `https://graph.facebook.com/${META_API_VERSION}/${pageId}/subscribed_apps?subscribed_fields=${encodeURIComponent(fullFields)}&access_token=${encodeURIComponent(finalPageToken)}`,
            { method: 'POST' }
        );
        let subData = await subscribeResp.json();
        let messengerSubscribed = !subData.error;
        let messengerWarning = null;

        if (subData.error) {
            messengerWarning = subData.error.message;
            subscribeResp = await fetch(
                `https://graph.facebook.com/${META_API_VERSION}/${pageId}/subscribed_apps?subscribed_fields=leadgen&access_token=${encodeURIComponent(finalPageToken)}`,
                { method: 'POST' }
            );
            subData = await subscribeResp.json();
            if (subData.error) {
                return res.status(400).json({ success: false, error: subData.error.message });
            }
        }

        await pool.query(
            `INSERT INTO meta_pages (page_id, tenant_id, page_name, page_access_token, is_subscribed, updated_at)
             VALUES ($1, $2, $3, $4, TRUE, NOW())
             ON CONFLICT (page_id) DO UPDATE SET
                tenant_id = EXCLUDED.tenant_id,
                page_name = EXCLUDED.page_name,
                page_access_token = EXCLUDED.page_access_token,
                is_subscribed = TRUE,
                updated_at = NOW()`,
            [pageId, tenantId, finalPageName, encryptToken(finalPageToken)]
        );

        await pool.query(
            `UPDATE tenants
             SET default_meta_page_id = $1,
                 default_meta_page_name = $2
             WHERE id = $3`,
            [pageId, finalPageName, tenantId]
        );

        req.session.selectedPageId = pageId;
        res.json({
            success: true,
            messengerSubscribed,
            messengerWarning,
            message: messengerSubscribed
                ? 'Página vinculada y suscrita a Lead Ads y Facebook Messenger.'
                : 'Página vinculada a Lead Ads. Para recibir mensajes de Messenger añade el permiso pages_messaging en Meta.',
            subData
        });
    } catch (error) {
        console.error('Error en select-page:', error);
        res.status(500).json({ success: false, error: 'Error al vincular la página con Meta.' });
    }
});

router.get('/leads', requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT * FROM leads WHERE tenant_id = $1 ORDER BY created_at DESC`,
            [req.session.user.tenantId]
        );
        res.json({ success: true, leads: result.rows });
    } catch (err) {
        console.error('Error consultando leads:', err);
        res.status(500).json({ success: false, error: 'Error al consultar leads.' });
    }
});

router.post('/leads', async (req, res) => {
    try {
        const {
            name, email, phone, value, source, stage, status, notes, tags: bodyTags,
            funnelId, tenantId: bodyTenantId, customData,
            utm_source, utm_campaign, utm_medium, utm_content, fbclid, fbc, fbp
        } = req.body;

        if (!name || (!phone && !email)) {
            return res.status(400).json({
                success: false,
                error: 'El nombre y al menos un medio de contacto (teléfono o correo) son obligatorios.'
            });
        }

        let resolvedTenantId = req.session?.user?.tenantId || null;
        if (!resolvedTenantId && funnelId) {
            const funnelRes = await pool.query('SELECT tenant_id FROM funnels WHERE id = $1', [funnelId]);
            if (funnelRes.rows.length > 0) resolvedTenantId = funnelRes.rows[0].tenant_id;
        }
        if (!resolvedTenantId && bodyTenantId) {
            const tenantRes = await pool.query('SELECT id FROM tenants WHERE id = $1', [bodyTenantId]);
            if (tenantRes.rows.length > 0) resolvedTenantId = tenantRes.rows[0].id;
        }

        if (!resolvedTenantId) {
            return res.status(400).json({ success: false, error: 'No se pudo identificar la empresa destino del lead.' });
        }

        const leadId = 'lead_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
        const leadValue = Number.isFinite(Number(value)) ? Number(value) : 0;
        const allowedStatuses = ['Abierto', 'Ganado', 'Perdido'];
        const finalStatus = allowedStatuses.includes(status) ? status : 'Abierto';
        const currency = req.session?.user?.currency || 'EUR';
        const attribution = { utm_source, utm_campaign, utm_medium, utm_content, fbclid, fbc, fbp };

        let finalTags = Array.isArray(bodyTags)
            ? bodyTags.map(t => String(t).trim()).filter(Boolean)
            : [req.session?.user?.tenantId ? (source || 'Manual') : 'Landing Page'];

        const finalCustomData = (customData && typeof customData === 'object') ? { ...customData } : {};
        if (notes && String(notes).trim()) {
            finalCustomData._notas_crm = String(notes).trim();
        }

        const inserted = await pool.query(
            `INSERT INTO leads (
                id, tenant_id, funnel_id, name, email, phone, value, currency,
                stage, source, status, tags, custom_data, attribution
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::jsonb, $14::jsonb)
            RETURNING *`,
            [
                leadId,
                resolvedTenantId,
                funnelId || null,
                name.trim(),
                email ? email.trim() : null,
                phone ? phone.trim() : null,
                leadValue,
                currency,
                stage || 'lead_entrante',
                source || (utm_source ? `Paid Social (${utm_source})` : 'Landing Page'),
                finalStatus,
                JSON.stringify(finalTags),
                JSON.stringify(finalCustomData),
                JSON.stringify(attribution)
            ]
        );

        let finalLead = inserted.rows[0];
        if (finalLead && finalLead.stage === 'lead_entrante') {
            const sfResult = await syncLeadToSalesforceIfAuto(resolvedTenantId, finalLead, { timeoutMs: 4500 });
            if (sfResult && sfResult.lead) {
                finalLead = sfResult.lead;
            }
        }

        res.status(201).json({
            success: true,
            message: 'Lead capturado con éxito.',
            leadId,
            lead: finalLead
        });
    } catch (err) {
        console.error('Error guardando lead:', err);
        res.status(500).json({ success: false, error: 'Error interno al registrar el lead.' });
    }
});

router.put('/leads/:id', requireAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;
        const { name, email, phone, value, source, stage, status, tags, notes, customData } = req.body;

        const existingRes = await pool.query(
            `SELECT * FROM leads WHERE id = $1 AND tenant_id = $2`,
            [id, tenantId]
        );
        if (existingRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Oportunidad no encontrada.' });
        }

        const current = existingRes.rows[0];
        const allowedStatuses = ['Abierto', 'Ganado', 'Perdido'];
        const finalStatus = status && allowedStatuses.includes(status) ? status : (current.status || 'Abierto');
        const finalValue = value !== undefined && Number.isFinite(Number(value)) ? Number(value) : Number(current.value || 0);
        const finalTags = Array.isArray(tags)
            ? tags.map(t => String(t).trim()).filter(Boolean)
            : (Array.isArray(current.tags) ? current.tags : []);

        const mergedCustomData = {
            ...(current.custom_data && typeof current.custom_data === 'object' ? current.custom_data : {}),
            ...(customData && typeof customData === 'object' ? customData : {})
        };
        if (notes !== undefined) {
            mergedCustomData._notas_crm = String(notes || '').trim();
        }

        const updated = await pool.query(
            `UPDATE leads
             SET name = $1,
                 email = $2,
                 phone = $3,
                 value = $4,
                 source = $5,
                 stage = $6,
                 status = $7,
                 tags = $8::jsonb,
                 custom_data = $9::jsonb
             WHERE id = $10 AND tenant_id = $11
             RETURNING *`,
            [
                name !== undefined ? String(name).trim() : current.name,
                email !== undefined ? (String(email).trim() || null) : current.email,
                phone !== undefined ? (String(phone).trim() || null) : current.phone,
                finalValue,
                source !== undefined ? String(source).trim() : current.source,
                stage !== undefined ? String(stage).trim() : current.stage,
                finalStatus,
                JSON.stringify(finalTags),
                JSON.stringify(mergedCustomData),
                id,
                tenantId
            ]
        );

        res.json({ success: true, lead: updated.rows[0] });
    } catch (err) {
        console.error('Error actualizando lead:', err);
        res.status(500).json({ success: false, error: 'Error interno al actualizar la oportunidad.' });
    }
});

router.patch('/leads/:id/stage', requireAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;
        const { stage, status } = req.body;

        const allowedStatuses = ['Abierto', 'Ganado', 'Perdido'];
        const hasValidStatus = status && allowedStatuses.includes(status);

        if (!stage && !hasValidStatus) {
            return res.status(400).json({ success: false, error: 'Debes indicar una fase o estado válido.' });
        }

        const updated = await pool.query(
            `UPDATE leads
             SET stage = COALESCE($1, stage),
                 status = COALESCE($2, status)
             WHERE id = $3 AND tenant_id = $4
             RETURNING *`,
            [stage || null, hasValidStatus ? status : null, id, tenantId]
        );

        if (updated.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Oportunidad no encontrada.' });
        }

        res.json({ success: true, lead: updated.rows[0] });
    } catch (err) {
        console.error('Error cambiando fase del lead:', err);
        res.status(500).json({ success: false, error: 'Error al mover la oportunidad.' });
    }
});

router.delete('/leads/:id', requireAuth, async (req, res) => {
    try {
        const deleted = await pool.query(
            `DELETE FROM leads WHERE id = $1 AND tenant_id = $2 RETURNING id`,
            [req.params.id, req.session.user.tenantId]
        );
        if (deleted.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Oportunidad no encontrada.' });
        }
        res.json({ success: true, id: req.params.id });
    } catch (err) {
        console.error('Error eliminando lead:', err);
        res.status(500).json({ success: false, error: 'Error al eliminar la oportunidad.' });
    }
});

router.post('/post', requireAuth, async (req, res) => {
    try {
        const { pageId, pageToken, message, link } = req.body;
        const token = pageToken || await getPageTokenForTenant(req.session.user.tenantId, pageId);
        if (!pageId || !token || !message) {
            return res.status(400).json({ success: false, error: 'Faltan parámetros obligatorios (pageId, message).' });
        }

        const payload = { message, access_token: token };
        if (link) payload.link = link;

        const response = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${pageId}/feed`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await response.json();
        if (data.error) return res.status(400).json({ success: false, error: data.error.message });

        res.json({ success: true, message: '¡Publicado con éxito!', postId: data.id });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Error interno al publicar.' });
    }
});

router.post('/photo', requireAuth, async (req, res) => {
    try {
        const { pageId, pageToken, imageUrl, caption } = req.body;
        const token = pageToken || await getPageTokenForTenant(req.session.user.tenantId, pageId);
        if (!pageId || !token || !imageUrl) {
            return res.status(400).json({ success: false, error: 'Faltan parámetros obligatorios.' });
        }

        const response = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${pageId}/photos`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: imageUrl, caption: caption || '', access_token: token })
        });
        const data = await response.json();
        if (data.error) return res.status(400).json({ success: false, error: data.error.message });

        res.json({ success: true, message: '¡Fotografía publicada con éxito!', photoId: data.id });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Error interno al subir la imagen.' });
    }
});

router.post('/video', requireAuth, upload.single('video'), async (req, res) => {
    try {
        const { pageId, pageToken, videoUrl, title, description, landingUrl } = req.body;
        const token = pageToken || await getPageTokenForTenant(req.session.user.tenantId, pageId);

        if (!pageId || !token || (!req.file && !videoUrl)) {
            return res.status(400).json({ success: false, error: 'Debes indicar pageId y adjuntar un video o videoUrl.' });
        }

        let videoBlob;
        let filename = 'video.mp4';

        if (req.file) {
            videoBlob = new Blob([req.file.buffer], { type: req.file.mimetype || 'video/mp4' });
            filename = req.file.originalname || 'video.mp4';
        } else {
            const videoResponse = await fetch(videoUrl);
            if (!videoResponse.ok) {
                return res.status(400).json({ success: false, error: 'No se pudo descargar el video desde la URL.' });
            }
            const buffer = Buffer.from(await videoResponse.arrayBuffer());
            videoBlob = new Blob([buffer], { type: 'video/mp4' });
        }

        const fullDescription = [description || '', landingUrl ? `\n\n👉 Más información aquí: ${landingUrl}` : ''].join('').trim();

        const formData = new FormData();
        formData.append('source', videoBlob, filename);
        if (title) formData.append('title', title);
        formData.append('description', fullDescription);
        formData.append('access_token', token);

        const response = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${pageId}/videos`, {
            method: 'POST',
            body: formData
        });
        const data = await response.json();

        if (data.error) return res.status(400).json({ success: false, error: data.error.message });
        res.json({ success: true, message: '¡Video publicado con éxito en Meta!', videoId: data.id });
    } catch (error) {
        console.error('Error subiendo video a Meta:', error);
        res.status(500).json({ success: false, error: 'Error interno al subir el video.' });
    }
});

module.exports = router;