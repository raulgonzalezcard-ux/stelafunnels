const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { pool, decryptToken } = require('../db');

const META_API_VERSION = process.env.META_API_VERSION || 'v25.0';

function verifyMetaSignature(req) {
    const appSecret = process.env.FACEBOOK_APP_SECRET;
    const signature = req.get('X-Hub-Signature-256');
    if (!appSecret || !signature || !req.rawBody) return false;

    const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(req.rawBody).digest('hex');
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
}

router.get('/', (req, res) => {
    const verifyToken = process.env.WEBHOOK_VERIFY_TOKEN || process.env.META_VERIFY_TOKEN;
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode === 'subscribe' && verifyToken && token === verifyToken) {
        console.log('Webhook de Meta verificado en produccion.');
        return res.status(200).send(challenge);
    }
    return res.sendStatus(403);
});

router.post('/', async (req, res) => {
    if (!verifyMetaSignature(req)) {
        console.error('Firma X-Hub-Signature-256 invalida en webhook de Meta.');
        return res.sendStatus(403);
    }

    const body = req.body;
    if (body.object !== 'page') {
        return res.sendStatus(404);
    }

    res.status(200).send('EVENT_RECEIVED');

    if (!Array.isArray(body.entry)) return;

    for (const entry of body.entry) {
        if (!Array.isArray(entry.changes)) continue;

        for (const change of entry.changes) {
            if (change.field !== 'leadgen') continue;

            const { leadgen_id: leadgenId, page_id: pageId, ad_id: adId, form_id: formId } = change.value || {};
            if (!leadgenId || !pageId) continue;

            try {
                const pageRes = await pool.query(
                    `SELECT mp.tenant_id, mp.page_access_token, t.currency
                     FROM meta_pages mp
                     JOIN tenants t ON t.id = mp.tenant_id
                     WHERE mp.page_id = $1 AND mp.is_subscribed = TRUE`,
                    [pageId]
                );

                if (pageRes.rows.length === 0) {
                    console.warn(`Lead recibido para page_id ${pageId} sin tenant vinculado.`);
                    continue;
                }

                const { tenant_id: tenantId, page_access_token: encryptedPageToken, currency } = pageRes.rows[0];
                const pageToken = decryptToken(encryptedPageToken);

                const graphUrl = `https://graph.facebook.com/${META_API_VERSION}/${leadgenId}?fields=id,created_time,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,field_data&access_token=${encodeURIComponent(pageToken)}`;
                const fbResp = await fetch(graphUrl);
                const metaData = await fbResp.json();

                if (metaData.error) {
                    console.error(`Error Graph API leyendo lead ${leadgenId}:`, metaData.error.message);
                    continue;
                }

                let name = '';
                let firstName = '';
                let lastName = '';
                let email = null;
                let phone = null;
                const customData = {};

                for (const field of metaData.field_data || []) {
                    const fname = (field.name || '').toLowerCase();
                    const fval = Array.isArray(field.values) ? field.values[0] : null;
                    if (!fval) continue;

                    if (fname === 'full_name' || fname === 'nombre_completo') name = fval;
                    else if (fname === 'first_name' || fname === 'nombre') firstName = fval;
                    else if (fname === 'last_name' || fname === 'apellidos') lastName = fval;
                    else if (fname.includes('email') || fname.includes('correo')) email = fval;
                    else if (fname.includes('phone') || fname.includes('telefono') || fname.includes('whatsapp')) phone = fval;
                    else customData[field.name] = fval;
                }

                const finalName = name || `${firstName} ${lastName}`.trim() || email || phone || `Lead ${leadgenId}`;
                const attribution = {
                    source: 'Paid Social',
                    ad_source: 'facebook',
                    page_id: pageId,
                    form_id: formId || metaData.form_id || null,
                    ad_id: adId || metaData.ad_id || null,
                    ad_name: metaData.ad_name || null,
                    adset_id: metaData.adset_id || null,
                    adset_name: metaData.adset_name || null,
                    campaign_id: metaData.campaign_id || null,
                    campaign_name: metaData.campaign_name || null
                };

                await pool.query(
                    `INSERT INTO leads (
                        id, tenant_id, name, email, phone, value, currency,
                        stage, source, status, tags, custom_data, attribution, meta_leadgen_id
                    ) VALUES ($1, $2, $3, $4, $5, 0, $6, 'lead_entrante', 'Facebook Lead Ads', 'Abierto', $7::jsonb, $8::jsonb, $9::jsonb, $10)
                    ON CONFLICT (meta_leadgen_id) DO NOTHING`,
                    [
                        `lead_${leadgenId}`,
                        tenantId,
                        finalName,
                        email,
                        phone,
                        currency || 'EUR',
                        JSON.stringify(['Meta Lead Ads']),
                        JSON.stringify(customData),
                        JSON.stringify(attribution),
                        leadgenId
                    ]
                );

                console.log(`Lead real "${finalName}" guardado en tenant ${tenantId}`);
            } catch (err) {
                console.error(`Error procesando lead ${leadgenId}:`, err);
            }
        }
    }
});

module.exports = router;