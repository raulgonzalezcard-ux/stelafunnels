const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { pool, decryptToken } = require('../db');
const { createNotification } = require('./notifications');

const META_API_VERSION = process.env.META_API_VERSION || 'v25.0';

function makeId(prefix) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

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

async function fetchMessengerProfile(psid, pageToken) {
    if (!psid || !pageToken) return null;
    try {
        const url = `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(psid)}?fields=first_name,last_name,name,profile_pic&access_token=${encodeURIComponent(pageToken)}`;
        const resp = await fetch(url);
        const data = await resp.json();
        if (data && !data.error) {
            const fullName = data.name || `${data.first_name || ''} ${data.last_name || ''}`.trim();
            return {
                name: fullName || null,
                profilePic: data.profile_pic || null
            };
        }
    } catch (err) {
        console.warn(`No se pudo consultar perfil Messenger ${psid}:`, err.message);
    }
    return null;
}

async function handleMessengerEvent(entryPageId, event) {
    const msg = event.message;
    const postback = event.postback;
    if (!msg && !postback) return;

    const isEcho = Boolean(msg && msg.is_echo);
    const pageId = isEcho ? (event.sender?.id || entryPageId) : (event.recipient?.id || entryPageId);
    const psid = isEcho ? event.recipient?.id : event.sender?.id;

    if (!pageId || !psid) return;

    const pageRes = await pool.query(
        `SELECT mp.tenant_id, mp.page_name, mp.page_access_token, t.currency
         FROM meta_pages mp
         JOIN tenants t ON t.id = mp.tenant_id
         WHERE mp.page_id = $1
         LIMIT 1`,
        [pageId]
    );

    if (pageRes.rows.length === 0) {
        console.warn(`Mensaje de Messenger recibido para page_id ${pageId} sin tenant vinculado.`);
        return;
    }

    const { tenant_id: tenantId, page_name: pageName, page_access_token: encToken, currency } = pageRes.rows[0];
    const pageToken = decryptToken(encToken);

    const externalId = msg?.mid || null;
    if (externalId) {
        const dup = await pool.query(
            `SELECT id FROM crm_messages WHERE tenant_id = $1 AND external_id = $2 LIMIT 1`,
            [tenantId, externalId]
        );
        if (dup.rows.length > 0) return;
    }

    let bodyText = '';
    const attachments = [];

    if (msg) {
        if (msg.text) bodyText = String(msg.text).trim();
        if (Array.isArray(msg.attachments)) {
            for (const att of msg.attachments) {
                attachments.push({
                    type: att.type || 'file',
                    url: att.payload?.url || ''
                });
            }
            if (!bodyText && attachments.length > 0) {
                const labels = {
                    image: '[Imagen adjunta]',
                    video: '[Vídeo adjunto]',
                    audio: '[Audio adjunto]',
                    file: '[Archivo adjunto]',
                    location: '[Ubicación compartida]'
                };
                bodyText = attachments.map((a) => labels[a.type] || '[Archivo adjunto]').join(' ');
            }
        }
    } else if (postback) {
        bodyText = String(postback.title || postback.payload || '[Botón pulsado]').trim();
    }

    if (!bodyText) return;

    let leadRes = await pool.query(
        `SELECT * FROM leads
         WHERE tenant_id = $1 AND messenger_page_id = $2 AND messenger_psid = $3
         LIMIT 1`,
        [tenantId, pageId, psid]
    );

    let lead = leadRes.rows[0] || null;

    if (!lead) {
        const profile = await fetchMessengerProfile(psid, pageToken);
        const leadName = profile?.name || `Cliente Messenger ${String(psid).slice(-4)}`;
        const leadId = makeId('lead');

        const customData = {};
        if (profile?.profilePic) customData._messenger_avatar = profile.profilePic;

        const attribution = {
            source: 'Messenger',
            ad_source: 'facebook_messenger',
            page_id: pageId,
            page_name: pageName || 'Página de Facebook',
            messenger_psid: psid
        };

        const inserted = await pool.query(
            `INSERT INTO leads (
                id, tenant_id, name, value, currency, stage, source, status,
                tags, custom_data, attribution, messenger_psid, messenger_page_id,
                last_message_at, unread_count
             ) VALUES (
                $1, $2, $3, 0, $4, 'lead_entrante', $5, 'Abierto',
                $6::jsonb, $7::jsonb, $8::jsonb, $9, $10,
                NOW(), $11
             )
             RETURNING *`,
            [
                leadId,
                tenantId,
                leadName,
                currency || 'EUR',
                `Messenger (${pageName || 'Facebook'})`,
                JSON.stringify(['Messenger']),
                JSON.stringify(customData),
                JSON.stringify(attribution),
                psid,
                pageId,
                isEcho ? 0 : 1
            ]
        );
        lead = inserted.rows[0];
    } else {
        await pool.query(
            `UPDATE leads
             SET last_message_at = NOW(),
                 unread_count = unread_count + $1
             WHERE id = $2`,
            [isEcho ? 0 : 1, lead.id]
        );
    }

    const msgTimestamp = event.timestamp ? new Date(Number(event.timestamp)) : new Date();
    const finalMsgDate = Number.isNaN(msgTimestamp.getTime()) ? new Date() : msgTimestamp;
    const msgId = makeId('msg');

    await pool.query(
        `INSERT INTO crm_messages (
            id, tenant_id, lead_id, direction, channel, sender_name,
            body, external_id, status, metadata, created_at
         ) VALUES ($1, $2, $3, $4, 'messenger', $5, $6, $7, $8, $9::jsonb, $10)
         ON CONFLICT DO NOTHING`,
        [
            msgId,
            tenantId,
            lead.id,
            isEcho ? 'outbound' : 'inbound',
            isEcho ? (pageName || 'Página de Facebook') : lead.name,
            bodyText,
            externalId,
            isEcho ? 'sent' : 'received',
            JSON.stringify({ pageId, psid, attachments, isEcho }),
            finalMsgDate
        ]
    );

    if (!isEcho) {
        await createNotification(tenantId, {
            category: 'messenger',
            title: `Messenger · ${lead.name}`,
            body: bodyText,
            targetView: 'conversations',
            targetId: lead.id,
            externalKey: `msg:${msgId}`,
            createdAt: finalMsgDate
        });
    }

    console.log(`Mensaje Messenger (${isEcho ? 'echo' : 'entrante'}) guardado para lead ${lead.id} en tenant ${tenantId}`);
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
        // 1. EVENTOS DE FACEBOOK MESSENGER (entry.messaging)
        if (Array.isArray(entry.messaging)) {
            for (const event of entry.messaging) {
                try {
                    await handleMessengerEvent(entry.id, event);
                } catch (err) {
                    console.error('Error procesando evento de Messenger:', err);
                }
            }
        }

        // 2. EVENTOS DE FACEBOOK LEAD ADS (entry.changes -> leadgen)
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

                const leadId = `lead_${leadgenId}`;
                await pool.query(
                    `INSERT INTO leads (
                        id, tenant_id, name, email, phone, value, currency,
                        stage, source, status, tags, custom_data, attribution, meta_leadgen_id
                    ) VALUES ($1, $2, $3, $4, $5, 0, $6, 'lead_entrante', 'Facebook Lead Ads', 'Abierto', $7::jsonb, $8::jsonb, $9::jsonb, $10)
                    ON CONFLICT (meta_leadgen_id) DO NOTHING`,
                    [
                        leadId,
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

                await createNotification(tenantId, {
                    category: 'meta_lead',
                    title: `Nueva oportunidad (Meta Ads): ${finalName}`,
                    body: [phone, email, metaData.campaign_name].filter(Boolean).join(' · ') || 'Lead captado desde Meta Ads',
                    targetView: 'pipeline',
                    targetId: leadId,
                    externalKey: `lead:${leadId}`,
                    createdAt: metaData.created_time || new Date()
                });

                console.log(`Lead real "${finalName}" guardado en tenant ${tenantId}`);
            } catch (err) {
                console.error(`Error procesando lead ${leadgenId}:`, err);
            }
        }
    }
});

module.exports = router;