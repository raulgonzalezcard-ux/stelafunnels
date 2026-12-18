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
// 2B. VISTA 360° COMPLETA DEL CONTACTO + TIMELINE DE ACTIVIDAD
// ==========================================
router.get('/:leadId/detail-360', requireClientAuth, async (req, res) => {
    try {
        await ensureConversationsSchema();
        const tenantId = req.session.user.tenantId;
        const { leadId } = req.params;

        const leadRes = await pool.query(
            `SELECT * FROM leads WHERE id = $1 AND tenant_id = $2`,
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

        const [msgsRes, apptsRes, wfLogsRes] = await Promise.all([
            pool.query(
                `SELECT * FROM crm_messages
                 WHERE tenant_id = $1 AND lead_id = $2
                 ORDER BY created_at ASC`,
                [tenantId, leadId]
            ),
            pool.query(
                `SELECT id, title, start_time, end_time, status, notes, created_at
                 FROM crm_appointments
                 WHERE tenant_id = $1 AND lead_id = $2
                 ORDER BY start_time DESC
                 LIMIT 20`,
                [tenantId, leadId]
            ).catch(() => ({ rows: [] })),
            pool.query(
                `SELECT id, workflow_name, action_type, status, details, created_at
                 FROM crm_workflow_logs
                 WHERE tenant_id = $1 AND lead_id = $2
                 ORDER BY created_at DESC
                 LIMIT 25`,
                [tenantId, leadId]
            ).catch(() => ({ rows: [] }))
        ]);

        const messages = msgsRes.rows || [];
        const lastInboundMessenger = [...messages]
            .reverse()
            .find((m) => m.channel === 'messenger' && m.direction === 'inbound');

        let messengerWindowOpen = false;
        if (lastInboundMessenger && lastInboundMessenger.created_at) {
            messengerWindowOpen = (Date.now() - new Date(lastInboundMessenger.created_at).getTime()) < 24 * 60 * 60 * 1000;
        }

        const attr = (lead.attribution && typeof lead.attribution === 'object') ? lead.attribution : {};
        const cd = (lead.custom_data && typeof lead.custom_data === 'object') ? lead.custom_data : {};

        // Construir tabla limpia de respuestas del formulario (para Modal Detalles de la Actividad)
        let formResponses = Array.isArray(attr.form_responses) ? attr.form_responses : [];
        if (formResponses.length === 0) {
            const built = [];
            for (const [k, v] of Object.entries(cd)) {
                if (k.startsWith('_') || v === '' || v === null || v === undefined) continue;
                built.push({ key: k, label: k.replace(/_/g, ' '), value: String(v) });
            }
            if (lead.name && !built.some((r) => r.key.toLowerCase().includes('nombre') || r.key === 'name')) {
                built.push({ key: 'name', label: 'Nombre', value: lead.name });
            }
            if (lead.phone && !built.some((r) => r.key.toLowerCase().includes('tel') || r.key === 'phone')) {
                built.push({ key: 'phone', label: 'Teléfono', value: lead.phone });
            }
            if (lead.email && !built.some((r) => r.key.toLowerCase().includes('email') || r.key.toLowerCase().includes('correo'))) {
                built.push({ key: 'email', label: 'Correo electrónico', value: lead.email });
            }
            formResponses = built;
        }
        if (attr.timezone && !formResponses.some((r) => r.key === 'timezone')) {
            formResponses = [...formResponses, { key: 'timezone', label: 'Zona horaria (Timezone)', value: attr.timezone }];
        }

        const sourceChannel = attr.source_channel
            || (attr.fbclid || String(attr.utm_source || '').toLowerCase().includes('facebook') || String(lead.source || '').toLowerCase().includes('meta')
                ? 'Paid Social'
                : (attr.utm_source || lead.source || 'Directo / Manual'));

        const slugPath = attr.site_slug ? `/p/${attr.site_slug}` : '';
        const siteLabel = attr.site_name || lead.source || 'Formulario CRM';
        const campaignLabel = attr.utm_campaign || attr.offer_purpose || '';

        const pageDetails = [
            { label: 'Utm Term', value: attr.utm_term || '' },
            { label: 'Medium / Adset Id', value: attr.adset_id || '' },
            { label: 'Content / Ad Id', value: attr.ad_id || '' },
            { label: 'Utm Id', value: attr.utm_id || '' },
            { label: 'Campaign Id', value: attr.campaign_id || '' },
            { label: 'Ad Source', value: attr.ad_source || '' },
            { label: 'Utm Source', value: attr.utm_source || '' },
            { label: 'Utm Medium', value: attr.utm_medium || '' },
            { label: 'Utm Campaign', value: attr.utm_campaign || '' },
            { label: 'Utm Content', value: attr.utm_content || '' },
            { label: 'Fbclid', value: attr.fbclid || '' },
            { label: 'Gclid', value: attr.gclid || '' },
            { label: 'Fbc', value: attr.fbc || '' },
            { label: 'Fbp', value: attr.fbp || '' },
            { label: 'Source', value: sourceChannel },
            { label: 'URL de entrada', value: attr.page_url || slugPath },
            { label: 'Referrer', value: attr.referrer || '' }
        ].filter((row) => row.value && String(row.value).trim() !== '');

        const eventData = [
            { label: 'Landing / Encuesta ID', value: attr.site_id || lead.funnel_id || '' },
            { label: 'Nombre de Landing / Encuesta', value: attr.site_name || '' },
            { label: 'Catálogo', value: attr.catalog_name || '' },
            { label: 'Oferta / Propósito', value: attr.offer_purpose || '' },
            { label: 'Submission ID', value: attr.submission_id || lead.id },
            { label: 'Título de página', value: attr.page_title || attr.site_name || '' },
            { label: 'Contacto creado en', value: attr.submitted_at || lead.created_at || '' }
        ].filter((row) => row.value && String(row.value).trim() !== '');

        const activities = [];

        // 1. Actividad: Contacto creado
        activities.push({
            id: `act_created_${lead.id}`,
            type: 'contact_created',
            title: 'Contacto creado',
            source: sourceChannel,
            campaign: campaignLabel,
            subtitle: `Desde: ${siteLabel}`,
            path: slugPath,
            pageUrl: attr.page_url || slugPath,
            timestamp: lead.created_at,
            hasModal: false
        });

        // 2. Actividad: Encuesta / Formulario enviado (abre Modal "Detalles de la actividad")
        if (attr.site_id || attr.submission_id || formResponses.length > 0) {
            activities.push({
                id: `act_form_${lead.id}`,
                type: 'form_submitted',
                title: 'Encuesta / Formulario enviado',
                source: sourceChannel,
                campaign: campaignLabel,
                subtitle: siteLabel,
                path: slugPath,
                pageUrl: attr.page_url || slugPath,
                timestamp: attr.submitted_at || lead.created_at,
                hasModal: true,
                detailModal: {
                    heading: `Detalles del envío: ${siteLabel}`,
                    responses: formResponses,
                    pageDetails,
                    eventData
                }
            });
        }

        // 3. Actividad: Página visitada
        if (attr.page_url || attr.site_slug) {
            activities.push({
                id: `act_visit_${lead.id}`,
                type: 'page_visited',
                title: 'Página visitada',
                source: sourceChannel,
                campaign: campaignLabel,
                subtitle: attr.page_title || siteLabel,
                path: slugPath || attr.page_url,
                pageUrl: attr.page_url || slugPath,
                timestamp: attr.visited_at || lead.created_at,
                hasModal: true,
                detailModal: {
                    heading: `Detalles de visita: ${attr.page_title || siteLabel}`,
                    responses: [],
                    pageDetails,
                    eventData
                }
            });
        }

        // 4. Actividad: Sincronización con Salesforce
        if (cd._sf_synced) {
            const sfType = cd._sf_mode === 'opportunity'
                ? `Noticia / Oportunidad (${cd._sf_stage_name || 'Opportunity'})`
                : 'Candidato (Web-to-Lead)';
            activities.push({
                id: `act_sf_${lead.id}`,
                type: 'salesforce_synced',
                title: 'Enviado a Salesforce',
                source: sfType,
                campaign: cd._sf_opportunity_id ? `Opportunity ID: ${cd._sf_opportunity_id}` : '',
                subtitle: cd._sf_account_id ? `Account ID: ${cd._sf_account_id}` : 'Sincronización confirmada',
                path: '',
                timestamp: cd._sf_synced_at || lead.created_at,
                hasModal: false
            });
        }

        // 5. Actividad: Citas agendadas
        for (const ap of (apptsRes.rows || [])) {
            activities.push({
                id: `act_appt_${ap.id}`,
                type: 'appointment',
                title: `Cita: ${ap.title || 'Reunión agendada'}`,
                source: ap.status || 'Programada',
                campaign: ap.notes || '',
                subtitle: ap.start_time ? `Inicio: ${ap.start_time}` : '',
                path: '',
                timestamp: ap.created_at || ap.start_time,
                hasModal: false
            });
        }

        // 6. Actividad: Automatizaciones ejecutadas
        for (const wf of (wfLogsRes.rows || [])) {
            activities.push({
                id: `act_wf_${wf.id}`,
                type: 'workflow',
                title: `Automatización: ${wf.workflow_name || wf.action_type || 'Workflow'}`,
                source: wf.status || 'Ejecutado',
                campaign: typeof wf.details === 'string' ? wf.details : '',
                subtitle: wf.action_type || '',
                path: '',
                timestamp: wf.created_at,
                hasModal: false
            });
        }

        activities.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

        res.json({
            success: true,
            lead,
            messages,
            messengerWindowOpen,
            activities,
            attributionSummary: {
                firstSource: sourceChannel,
                latestSource: sourceChannel,
                campaign: campaignLabel,
                siteName: siteLabel
            },
            resendConfigured: Boolean(process.env.RESEND_API_KEY)
        });
    } catch (err) {
        console.error('Error cargando ficha 360 del contacto:', err);
        res.status(500).json({
            success: false,
            error: `Error al cargar la vista 360 del contacto: ${err.message || 'Error SQL'}`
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