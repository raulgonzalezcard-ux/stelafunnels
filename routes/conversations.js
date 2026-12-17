const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { pool, decryptToken } = require('../db');

let ResendClient = null;
try {
    const { Resend } = require('resend');
    ResendClient = Resend;
} catch (e) {
    ResendClient = null;
}

const META_API_VERSION = process.env.META_API_VERSION || 'v25.0';
let conversationsSchemaReady = false;

async function ensureConversationsSchema() {
    if (conversationsSchemaReady) return;

    await pool.query(`
        ALTER TABLE leads
        ADD COLUMN IF NOT EXISTS messenger_psid TEXT,
        ADD COLUMN IF NOT EXISTS messenger_page_id TEXT,
        ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS unread_count INTEGER DEFAULT 0;
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS crm_messages (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
            direction TEXT NOT NULL DEFAULT 'outbound',
            channel TEXT NOT NULL DEFAULT 'note',
            sender_name TEXT DEFAULT '',
            subject TEXT DEFAULT '',
            body TEXT NOT NULL,
            external_id TEXT,
            status TEXT DEFAULT 'sent',
            error_message TEXT,
            metadata JSONB DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ DEFAULT NOW()
        );
    `);

    await pool.query(`CREATE INDEX IF NOT EXISTS idx_leads_messenger_psid ON leads(tenant_id, messenger_page_id, messenger_psid);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_crm_messages_tenant_lead ON crm_messages(tenant_id, lead_id, created_at ASC);`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_messages_external_unique ON crm_messages(tenant_id, external_id) WHERE external_id IS NOT NULL;`);

    conversationsSchemaReady = true;
}

const requireClientAuth = (req, res, next) => {
    if (!req.session || !req.session.user || !req.session.user.tenantId) {
        return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
    }
    if (req.session.user.status === 'suspended') {
        return res.status(403).json({ success: false, error: 'Cuenta suspendida.' });
    }
    return next();
};

function makeId(prefix) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

function escHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function extractEmailAddress(rawFrom) {
    const str = String(rawFrom || '').trim();
    const angleMatch = str.match(/<([^>]+)>/);
    if (angleMatch && angleMatch[1]) return angleMatch[1].trim();
    return str || 'no-reply@stelafunnels.com';
}

function buildFromHeader(senderName) {
    const baseFrom = ((process.env.EMAIL_FROM && !process.env.EMAIL_FROM.includes('resend.dev')) ? process.env.EMAIL_FROM : 'StelaFunnels CRM <no-reply@stelafunnels.com>');
    const cleanName = String(senderName || '').replace(/[\r\n<>"]/g, '').trim();
    if (!cleanName) return baseFrom;
    return `${cleanName} <${extractEmailAddress(baseFrom)}>`;
}

async function resolvePageToken(tenantId, pageId) {
    const mpRes = await pool.query(
        `SELECT page_access_token FROM meta_pages WHERE tenant_id = $1 AND page_id = $2 LIMIT 1`,
        [tenantId, pageId]
    );
    if (mpRes.rows.length > 0 && mpRes.rows[0].page_access_token) {
        return decryptToken(mpRes.rows[0].page_access_token);
    }

    const intRes = await pool.query(
        `SELECT access_token FROM tenant_integrations WHERE tenant_id = $1 AND provider = 'meta' LIMIT 1`,
        [tenantId]
    );
    if (intRes.rows.length === 0) return null;

    const userToken = decryptToken(intRes.rows[0].access_token);
    if (!userToken) return null;

    const resp = await fetch(`https://graph.facebook.com/${META_API_VERSION}/me/accounts?fields=id,access_token&access_token=${encodeURIComponent(userToken)}`);
    const data = await resp.json();
    const page = (data.data || []).find((p) => p.id === pageId);
    return page?.access_token || null;
}

// ==========================================
// 1. LISTAR CONVERSACIONES CON ÚLTIMO MENSAJE
// ==========================================
router.get('/', requireClientAuth, async (req, res) => {
    try {
        await ensureConversationsSchema();
        const tenantId = req.session.user.tenantId;

        const convRes = await pool.query(
            `SELECT l.id, l.name, l.email, l.phone, l.stage, l.status, l.source,
                    l.messenger_psid, l.messenger_page_id, COALESCE(l.unread_count, 0) AS unread_count,
                    l.last_message_at, l.created_at,
                    lm.body AS last_message_body,
                    lm.channel AS last_message_channel,
                    lm.direction AS last_message_direction,
                    lm.created_at AS last_message_created_at
             FROM leads l
             LEFT JOIN LATERAL (
                 SELECT body, channel, direction, created_at
                 FROM crm_messages
                 WHERE lead_id = l.id AND tenant_id = $1
                 ORDER BY created_at DESC
                 LIMIT 1
             ) lm ON TRUE
             WHERE l.tenant_id = $1
             ORDER BY COALESCE(l.last_message_at, lm.created_at, l.created_at) DESC`,
            [tenantId]
        );

        const pagesRes = await pool.query(
            `SELECT page_id, page_name, is_subscribed FROM meta_pages WHERE tenant_id = $1`,
            [tenantId]
        );

        const metaIntRes = await pool.query(
            `SELECT 1 FROM tenant_integrations WHERE tenant_id = $1 AND provider = 'meta' LIMIT 1`,
            [tenantId]
        );

        res.json({
            success: true,
            conversations: convRes.rows,
            linkedPages: pagesRes.rows,
            metaConnected: metaIntRes.rows.length > 0,
            resendConfigured: Boolean(process.env.RESEND_API_KEY)
        });
    } catch (err) {
        console.error('Error listando conversaciones:', err);
        res.status(500).json({
            success: false,
            error: `Error al consultar conversaciones: ${err.message || 'Error SQL'}`
        });
    }
});

// ==========================================
// 2. OBTENER HISTORIAL DE MENSAJES DE UN LEAD
// ==========================================
router.get('/:leadId/messages', requireClientAuth, async (req, res) => {
    try {
        await ensureConversationsSchema();
        const tenantId = req.session.user.tenantId;
        const { leadId } = req.params;

        const leadRes = await pool.query(
            `SELECT id, name, email, phone, stage, status, source,
                    messenger_psid, messenger_page_id, COALESCE(unread_count, 0) AS unread_count, custom_data
             FROM leads
             WHERE id = $1 AND tenant_id = $2`,
            [leadId, tenantId]
        );

        if (leadRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Contacto no encontrado.' });
        }

        const lead = leadRes.rows[0];

        if (Number(lead.unread_count || 0) > 0) {
            await pool.query(
                `UPDATE leads SET unread_count = 0 WHERE id = $1 AND tenant_id = $2`,
                [leadId, tenantId]
            );
            lead.unread_count = 0;
        }

        await pool.query(
            `UPDATE crm_notifications
             SET is_read = TRUE
             WHERE tenant_id = $1 AND category = 'messenger' AND target_id = $2 AND is_read = FALSE`,
            [tenantId, leadId]
        ).catch(() => {});

        const msgsRes = await pool.query(
            `SELECT * FROM crm_messages
             WHERE tenant_id = $1 AND lead_id = $2
             ORDER BY created_at ASC`,
            [tenantId, leadId]
        );

        const lastInboundMessenger = [...msgsRes.rows]
            .reverse()
            .find((m) => m.channel === 'messenger' && m.direction === 'inbound');

        let messengerWindowOpen = false;
        if (lastInboundMessenger && lastInboundMessenger.created_at) {
            const diffMs = Date.now() - new Date(lastInboundMessenger.created_at).getTime();
            messengerWindowOpen = diffMs < 24 * 60 * 60 * 1000;
        }

        res.json({
            success: true,
            lead,
            messages: msgsRes.rows,
            messengerWindowOpen
        });
    } catch (err) {
        console.error('Error consultando mensajes del lead:', err);
        res.status(500).json({
            success: false,
            error: `Error al cargar el historial del chat: ${err.message || 'Error SQL'}`
        });
    }
});

// ==========================================
// 3. ENVIAR MENSAJE (MESSENGER / EMAIL / WHATSAPP / NOTA)
// ==========================================
router.post('/:leadId/messages', requireClientAuth, async (req, res) => {
    try {
        await ensureConversationsSchema();
        const tenantId = req.session.user.tenantId;
        const senderName = req.session.user.name || 'Agente CRM';
        const senderEmail = req.session.user.email || '';
        const { leadId } = req.params;

        const channel = ['messenger', 'email', 'whatsapp', 'note'].includes(req.body.channel)
            ? req.body.channel
            : 'note';
        const body = String(req.body.body || '').trim();
        const subject = String(req.body.subject || '').trim();

        if (!body) {
            return res.status(400).json({ success: false, error: 'Escribe un mensaje antes de enviar.' });
        }

        const leadRes = await pool.query(
            `SELECT * FROM leads WHERE id = $1 AND tenant_id = $2`,
            [leadId, tenantId]
        );
        if (leadRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Contacto no encontrado.' });
        }
        const lead = leadRes.rows[0];

        let externalId = null;
        let status = 'sent';
        let errorMessage = null;
        let waUrl = null;
        let finalSubject = subject;

        // CANAL 1: FACEBOOK MESSENGER SEND API
        if (channel === 'messenger') {
            if (!lead.messenger_psid || !lead.messenger_page_id) {
                return res.status(400).json({
                    success: false,
                    error: 'Este contacto todavía no ha escrito por Facebook Messenger. Usa Email, WhatsApp o Nota interna.'
                });
            }

            const pageToken = await resolvePageToken(tenantId, lead.messenger_page_id);
            if (!pageToken) {
                return res.status(400).json({
                    success: false,
                    error: 'No se encontró un token válido de la Página de Facebook. Vuelve a vincular tu Página en Conversaciones o Launchpad.'
                });
            }

            const sendResp = await fetch(
                `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(lead.messenger_page_id)}/messages?access_token=${encodeURIComponent(pageToken)}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        recipient: { id: lead.messenger_psid },
                        messaging_type: 'RESPONSE',
                        message: { text: body }
                    })
                }
            );
            const sendData = await sendResp.json();

            if (sendData.error) {
                status = 'failed';
                errorMessage = sendData.error.message || 'Meta rechazó el envío del mensaje por Messenger.';
            } else {
                externalId = sendData.message_id || null;
            }
        }

        // CANAL 2: EMAIL REAL VÍA RESEND
        if (channel === 'email') {
            if (!lead.email || !lead.email.includes('@')) {
                return res.status(400).json({
                    success: false,
                    error: 'Este contacto no tiene un correo electrónico registrado.'
                });
            }
            if (!process.env.RESEND_API_KEY || !ResendClient) {
                return res.status(400).json({
                    success: false,
                    error: 'RESEND_API_KEY no está configurada en Coolify.'
                });
            }

            finalSubject = subject || `Mensaje de ${senderName}`;
            const paragraphsHtml = escHtml(body)
                .split(/\r?\n/)
                .map((line) => (line.trim() ? `<p style="margin:0 0 10px 0; font-size:14px; color:#334155; line-height:1.6;">${line}</p>` : '<div style="height:8px;"></div>'))
                .join('');

            const html = `
                <div style="font-family: Arial, Helvetica, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 14px; background:#ffffff; color:#0f172a;">
                    <p style="margin:0 0 14px 0; font-size:12px; font-weight:700; color:#64748b; text-transform:uppercase; letter-spacing:0.8px;">${escHtml(senderName)}</p>
                    ${paragraphsHtml}
                    <hr style="border:none; border-top:1px solid #e2e8f0; margin:20px 0 12px 0;">
                    <p style="margin:0; font-size:11px; color:#94a3b8;">Enviado desde ${escHtml(senderName)} · Stelafunnels CRM</p>
                </div>
            `;

            try {
                const resend = new ResendClient(process.env.RESEND_API_KEY);
                const payload = {
                    from: buildFromHeader(senderName),
                    to: [lead.email],
                    subject: finalSubject,
                    html
                };
                if (senderEmail && senderEmail.includes('@')) {
                    payload.replyTo = senderEmail;
                }
                const { data, error } = await resend.emails.send(payload);
                if (error) {
                    status = 'failed';
                    errorMessage = error.message || 'Resend rechazó el correo.';
                } else {
                    externalId = data?.id || null;
                }
            } catch (mailErr) {
                status = 'failed';
                errorMessage = mailErr.message || 'Error enviando correo.';
            }
        }

        // CANAL 3: WHATSAPP (REGISTRA EN HISTORIAL + DEVUELVE ENLACE PRE-RELLENADO)
        if (channel === 'whatsapp') {
            const cleanPhone = String(lead.phone || '').replace(/[^0-9]/g, '');
            if (!cleanPhone) {
                return res.status(400).json({
                    success: false,
                    error: 'Este contacto no tiene teléfono registrado para WhatsApp.'
                });
            }
            waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(body)}`;
        }

        const inserted = await pool.query(
            `INSERT INTO crm_messages (
                id, tenant_id, lead_id, direction, channel, sender_name,
                subject, body, external_id, status, error_message
             ) VALUES ($1, $2, $3, 'outbound', $4, $5, $6, $7, $8, $9, $10)
             RETURNING *`,
            [
                makeId('msg'),
                tenantId,
                leadId,
                channel,
                senderName,
                finalSubject || '',
                body,
                externalId,
                status,
                errorMessage
            ]
        );

        await pool.query(
            `UPDATE leads SET last_message_at = NOW(), unread_count = 0 WHERE id = $1 AND tenant_id = $2`,
            [leadId, tenantId]
        );

        if (status === 'failed') {
            return res.status(400).json({
                success: false,
                error: errorMessage,
                messageRecord: inserted.rows[0]
            });
        }

        res.status(201).json({
            success: true,
            messageRecord: inserted.rows[0],
            waUrl
        });
    } catch (err) {
        console.error('Error enviando mensaje:', err);
        res.status(500).json({
            success: false,
            error: `Error interno al enviar el mensaje: ${err.message || 'Error SQL'}`
        });
    }
});

module.exports = router;