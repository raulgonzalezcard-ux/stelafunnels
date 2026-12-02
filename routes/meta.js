const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const router = express.Router();
const { pool, encryptToken, decryptToken } = require('../db');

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

<<<<<<< HEAD
router.post('/select-page', requireAuth, async (req, res) => {
    const { pageId, pageAccessToken, pageName } = req.body;
    const tenantId = req.session.user.tenantId;
=======
// =========================================================================
// 📊 1.2. OBTENER LEADS DE SQLITE PARA EL PIPELINE COMERCIAL
// =========================================================================
router.get('/leads', requireAuth, (req, res) => {
    db.all(`SELECT * FROM leads ORDER BY created_at DESC`, [], (err, rows) => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, leads: rows });
    });
});

// =========================================================================
// 📥 RECIBIR LEADS DESDE LAS LANDING PAGES (SITIOS / EMBUDOS)
// =========================================================================
router.post('/leads', requireAuth, (req, res) => {
    const { name, email, phone, value, source, stage, notes } = req.body;
    
    if (!name || (!phone && !email)) {
        return res.status(400).json({ success: false, error: "El nombre y al menos un método de contacto son obligatorios." });
    }

    const leadId = 'lead_' + Date.now();
    const leadValue = parseInt(value) || 150000;
    const leadStage = stage || 'lead_entrante';
    const leadSource = source || 'Landing Page';
    const leadTags = JSON.stringify(['Sitio Web', notes ? notes : 'Formulario Web']);

    db.run(
        `INSERT INTO leads (id, name, email, phone, value, stage, source, status, tags) VALUES (?, ?, ?, ?, ?, ?, ?, 'Abierto', ?)`,
        [leadId, name, email || 'sin_correo@stelafunnels.com', phone || 'Sin teléfono', leadValue, leadStage, leadSource, leadTags],
        function(err) {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            console.log(`✅ ¡Nuevo lead captado desde la Landing Page: ${name} (${phone})!`);
            res.json({ success: true, message: "¡Lead capturado con éxito!", leadId });
        }
    );
});

// =========================================================================
// 🎯 1.1. SELECCIONAR PÁGINA Y SUSCRIBIR WEBHOOKS DE LEADS (DINÁMICO POR USUARIO)
// =========================================================================
router.post('/select-page', requireAuth, async (req, res) => {
    const { pageId, pageAccessToken } = req.body;
    const userId = req.session.user.id; // 👈 Identifica al usuario actual en sesión
>>>>>>> 38d992d46cc8319715adaf2910359917acea33ea

    if (!pageId) {
        return res.status(400).json({ success: false, error: 'El ID de la página es obligatorio.' });
    }

    try {
<<<<<<< HEAD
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
=======
        db.get(`SELECT meta_access_token FROM users WHERE id = ?`, [userId], async (err, row) => {
            const tokenToUse = pageAccessToken || (row ? row.meta_access_token : null);

            // Suscribe la página a los webhooks de Meta usando el token del cliente específico
            const subscribeUrl = `https://graph.facebook.com/v19.0/${pageId}/subscribed_apps?subscribed_fields=leadgen&access_token=${tokenToUse}`;
            const subscribeResp = await fetch(subscribeUrl, { method: 'POST' });
            const subData = await subscribeResp.json();

            if (subData.error) {
                return res.status(400).json({ success: false, error: subData.error.message });
            }

            // Guarda el ID de la página seleccionada en la sesión del usuario actual
            req.session.selectedPageId = pageId;

            res.json({ success: true, message: 'Página vinculada con éxito', subData });
        });
    } catch (error) {
        res.status(500).json({ success: false, error: 'Error al conectar con la API de Meta.' });
    }
});

// =========================================================================
// 🔔 WEBHOOK DE ENTRADA: Verificación y Recepción de LeadGen de Meta
// =========================================================================

// 1. Verificación Inicial del Webhook por Meta (GET)
router.get('/webhook', (req, res) => {
    const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || 'stelafunnels_secret_token';

    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode && token) {
        if (mode === 'subscribe' && token === VERIFY_TOKEN) {
            console.log('✅ Webhook de Meta verificado correctamente con el servidor!');
            return res.status(200).send(challenge);
        } else {
            return res.sendStatus(403);
>>>>>>> 38d992d46cc8319715adaf2910359917acea33ea
        }

        const subscribeUrl = `https://graph.facebook.com/${META_API_VERSION}/${pageId}/subscribed_apps?subscribed_fields=leadgen&access_token=${encodeURIComponent(finalPageToken)}`;
        const subscribeResp = await fetch(subscribeUrl, { method: 'POST' });
        const subData = await subscribeResp.json();

        if (subData.error) {
            return res.status(400).json({ success: false, error: subData.error.message });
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

        req.session.selectedPageId = pageId;
        res.json({ success: true, message: 'Página vinculada y suscrita en producción.', subData });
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
        res.status(500).json({ success: false, error: 'Error al consultar leads.' });
    }
});

router.post('/leads', async (req, res) => {
    try {
        const {
            name, email, phone, value, source, stage, notes,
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
        const attribution = { utm_source, utm_campaign, utm_medium, utm_content, fbclid, fbc, fbp };
        const tags = ['Landing Page'];
        if (notes) tags.push(notes);

        await pool.query(
            `INSERT INTO leads (
                id, tenant_id, funnel_id, name, email, phone, value,
                stage, source, status, tags, custom_data, attribution
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Abierto', $10::jsonb, $11::jsonb, $12::jsonb)`,
            [
                leadId,
                resolvedTenantId,
                funnelId || null,
                name.trim(),
                email || null,
                phone || null,
                leadValue,
                stage || 'lead_entrante',
                source || (utm_source ? `Paid Social (${utm_source})` : 'Landing Page'),
                JSON.stringify(tags),
                JSON.stringify(customData || {}),
                JSON.stringify(attribution)
            ]
        );

        res.status(201).json({ success: true, message: 'Lead capturado con éxito.', leadId });
    } catch (err) {
        console.error('Error guardando lead:', err);
        res.status(500).json({ success: false, error: 'Error interno al registrar el lead.' });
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
