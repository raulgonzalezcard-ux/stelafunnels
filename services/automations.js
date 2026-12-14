const crypto = require('crypto');
const { pool } = require('../db');

let ResendClient = null;
try {
    const { Resend } = require('resend');
    ResendClient = Resend;
} catch (e) {
    ResendClient = null;
}

const SECTOR_META = {
    real_estate: { label: 'Inmobiliaria', color: '#60ac7c', onColor: '#ffffff' },
    legal_consulting: { label: 'Jurídico', color: '#6677bf', onColor: '#ffffff' },
    aesthetic_beauty: { label: 'Bienestar', color: '#fbda4a', onColor: '#1e293b' },
    education_coaching: { label: 'Formación', color: '#f8b069', onColor: '#1e293b' },
    local_services: { label: 'Construcción', color: '#f96867', onColor: '#ffffff' },
    health_clinic: { label: 'Dental', color: '#86d1ee', onColor: '#0f172a' },
    general: { label: 'CRM', color: '#2563eb', onColor: '#ffffff' }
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
    const address = extractEmailAddress(baseFrom);
    return `${cleanName} <${address}>`;
}

function renderTemplate(template, vars = {}) {
    return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
        const val = vars[key.toLowerCase()];
        return val !== undefined && val !== null ? String(val) : '';
    });
}

function buildEmailHtml({ title, bodyText, companyName, industry, ctaText, ctaUrl, details = [] }) {
    const sector = SECTOR_META[industry] || SECTOR_META.general;
    const paragraphsHtml = escHtml(bodyText)
        .split(/\r?\n/)
        .map((line) => (line.trim() ? `<p style="margin:0 0 12px 0; font-size:14px; color:#334155; line-height:1.6;">${line}</p>` : '<div style="height:8px;"></div>'))
        .join('');

    const detailsHtml = details.length > 0
        ? `<div style="margin:18px 0; padding:14px 16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px;">
            ${details.map(([lbl, val]) => `
                <p style="margin:0 0 6px 0; font-size:12px; color:#334155;">
                    <strong style="color:#0f172a;">${escHtml(lbl)}:</strong> ${escHtml(val)}
                </p>
            `).join('')}
           </div>`
        : '';

    const cleanCtaUrl = String(ctaUrl || '').trim();
    const cleanCtaText = String(ctaText || '').trim();
    const ctaHtml = cleanCtaUrl && /^https?:\/\//i.test(cleanCtaUrl) && cleanCtaText
        ? `<div style="text-align:center; margin:24px 0 12px 0;">
               <a href="${escHtml(cleanCtaUrl)}" style="display:inline-block; background:${sector.color}; color:${sector.onColor}; text-decoration:none; font-weight:700; font-size:13px; padding:12px 24px; border-radius:10px;">
                   ${escHtml(cleanCtaText)}
               </a>
           </div>`
        : '';

    return `
        <div style="font-family: Arial, Helvetica, sans-serif; max-width: 560px; margin: 0 auto; padding: 26px; border: 1px solid #e2e8f0; border-radius: 16px; background:#ffffff; color: #0f172a;">
            <div style="border-left: 4px solid ${sector.color}; padding-left: 12px; margin-bottom: 18px;">
                <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1px; font-weight: 800; color: #64748b;">
                    ${escHtml(companyName || 'Stelafunnels')}
                </div>
                <h2 style="margin: 4px 0 0 0; font-size: 20px; color: #0f172a;">${escHtml(title)}</h2>
            </div>
            ${paragraphsHtml}
            ${detailsHtml}
            ${ctaHtml}
            <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 22px 0 14px 0;">
            <p style="font-size: 11px; color: #94a3b8; margin: 0;">
                Enviado automáticamente por ${escHtml(companyName || 'Stelafunnels CRM')}.
            </p>
        </div>
    `;
}

async function getTenantContext(tenantId) {
    const res = await pool.query(
        `SELECT t.id, t.name, t.industry, u.email AS admin_email
         FROM tenants t
         LEFT JOIN users u ON u.tenant_id = t.id AND u.role = 'admin'
         WHERE t.id = $1
         LIMIT 1`,
        [tenantId]
    );
    const row = res.rows[0] || {};
    return {
        tenantId,
        companyName: row.name || 'Nuestra Empresa',
        industry: row.industry || 'general',
        adminEmail: row.admin_email || ''
    };
}

async function ensureTenantDefaultWorkflows(tenantId) {
    const ctx = await getTenantContext(tenantId);

    const defaults = [
        {
            rule_key: 'lead_welcome_email',
            name: 'Confirmación automática al lead',
            description: 'Envía un correo de bienvenida y confirmación inmediato al contacto que rellena tu formulario.',
            trigger_type: 'form_submitted',
            action_type: 'send_email_lead',
            is_active: true,
            config: {
                senderName: ctx.companyName,
                replyTo: ctx.adminEmail,
                subject: '¡Hemos recibido tu solicitud en {{empresa}}!',
                heading: '¡Gracias por contactarnos, {{nombre}}!',
                body: 'Hola {{nombre}},\n\nHemos recibido correctamente tus datos desde {{landing}}.\n\nNuestro equipo ya está revisando tu solicitud y nos pondremos en contacto contigo muy pronto.\n\nUn saludo,\nEl equipo de {{empresa}}',
                ctaText: '',
                ctaUrl: ''
            }
        },
        {
            rule_key: 'owner_new_lead_alert',
            name: 'Aviso instantáneo al equipo',
            description: 'Notifica por correo a tu empresa cada vez que entra un nuevo lead desde una landing page.',
            trigger_type: 'form_submitted',
            action_type: 'send_email_owner',
            is_active: false,
            config: {
                senderName: 'Alertas Stelafunnels',
                recipientEmail: ctx.adminEmail,
                replyTo: '',
                subject: 'Nuevo lead captado: {{nombre}} ({{landing}})',
                heading: 'Nuevo Lead en tu CRM',
                body: 'Acaba de registrarse un nuevo contacto desde {{landing}}.\n\nRevisa sus datos abajo y contacta lo antes posible para maximizar la conversión.',
                ctaText: '',
                ctaUrl: ''
            }
        }
    ];

    for (const def of defaults) {
        await pool.query(
            `INSERT INTO crm_workflows (
                id, tenant_id, rule_key, name, description,
                trigger_type, action_type, is_active, config
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
             ON CONFLICT (tenant_id, rule_key) DO NOTHING`,
            [
                makeId('wf'),
                tenantId,
                def.rule_key,
                def.name,
                def.description,
                def.trigger_type,
                def.action_type,
                def.is_active,
                JSON.stringify(def.config)
            ]
        );
    }

    const listRes = await pool.query(
        `SELECT * FROM crm_workflows
         WHERE tenant_id = $1
         ORDER BY CASE WHEN rule_key = 'lead_welcome_email' THEN 0 ELSE 1 END, created_at ASC`,
        [tenantId]
    );
    return { workflows: listRes.rows, tenant: ctx };
}

async function sendViaResend({ to, from, replyTo, subject, html }) {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey || !ResendClient) {
        return {
            sent: false,
            error: 'RESEND_API_KEY no está configurada en las variables de entorno.'
        };
    }

    try {
        const resend = new ResendClient(apiKey);
        const payload = {
            from,
            to: [to],
            subject,
            html
        };
        if (replyTo && replyTo.includes('@')) {
            payload.replyTo = replyTo;
        }

        const { data, error } = await resend.emails.send(payload);
        if (error) {
            return { sent: false, error: error.message || 'Resend rechazó el envío del correo.' };
        }
        return { sent: true, id: data?.id || null, error: null };
    } catch (err) {
        return { sent: false, error: err.message || 'Error inesperado enviando correo.' };
    }
}

async function logWorkflowRun({ tenantId, workflowId, leadId, recipient, subject, status, errorMessage }) {
    await pool.query(
        `INSERT INTO crm_workflow_logs (
            id, tenant_id, workflow_id, lead_id, recipient, subject, status, error_message
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
            makeId('wfl'),
            tenantId,
            workflowId,
            leadId || null,
            recipient || '',
            subject || '',
            status,
            errorMessage || null
        ]
    );

    if (status === 'sent') {
        await pool.query(
            `UPDATE crm_workflows
             SET runs_count = runs_count + 1,
                 last_run_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1`,
            [workflowId]
        );
    }
}

async function runLeadCreatedWorkflows(tenantId, lead, extra = {}) {
    if (!tenantId || !lead) return;

    const { workflows, tenant } = await ensureTenantDefaultWorkflows(tenantId);
    const activeWorkflows = workflows.filter((w) => w.is_active && w.trigger_type === 'form_submitted');
    if (activeWorkflows.length === 0) return;

    const vars = {
        nombre: lead.name || 'Cliente',
        email: lead.email || '',
        telefono: lead.phone || 'No indicado',
        empresa: extra.tenantName || tenant.companyName || 'Nuestra Empresa',
        landing: extra.siteName || lead.attribution?.site_name || lead.source || 'nuestro formulario web',
        oferta: extra.offerPurpose || lead.attribution?.offer_purpose || extra.siteName || 'nuestra oferta',
        origen: lead.source || 'Landing Page'
    };

    for (const wf of activeWorkflows) {
        const cfg = wf.config && typeof wf.config === 'object' ? wf.config : {};
        const subject = renderTemplate(cfg.subject || 'Confirmación de solicitud', vars);
        const heading = renderTemplate(cfg.heading || subject, vars);
        const bodyText = renderTemplate(cfg.body || '', vars);

        if (wf.action_type === 'send_email_lead') {
            const leadEmail = String(lead.email || '').trim();
            if (!leadEmail || !leadEmail.includes('@')) {
                await logWorkflowRun({
                    tenantId,
                    workflowId: wf.id,
                    leadId: lead.id,
                    recipient: '(sin correo)',
                    subject,
                    status: 'skipped',
                    errorMessage: 'El contacto no dejó dirección de correo en el formulario.'
                });
                continue;
            }

            const html = buildEmailHtml({
                title: heading,
                bodyText,
                companyName: vars.empresa,
                industry: tenant.industry,
                ctaText: renderTemplate(cfg.ctaText || '', vars),
                ctaUrl: renderTemplate(cfg.ctaUrl || '', vars)
            });

            const result = await sendViaResend({
                to: leadEmail,
                from: buildFromHeader(cfg.senderName || vars.empresa),
                replyTo: cfg.replyTo || tenant.adminEmail,
                subject,
                html
            });

            await logWorkflowRun({
                tenantId,
                workflowId: wf.id,
                leadId: lead.id,
                recipient: leadEmail,
                subject,
                status: result.sent ? 'sent' : 'failed',
                errorMessage: result.error
            });
        } else if (wf.action_type === 'send_email_owner') {
            const targetOwnerEmail = String(cfg.recipientEmail || tenant.adminEmail || '').trim();
            if (!targetOwnerEmail || !targetOwnerEmail.includes('@')) {
                await logWorkflowRun({
                    tenantId,
                    workflowId: wf.id,
                    leadId: lead.id,
                    recipient: '(sin destino)',
                    subject,
                    status: 'skipped',
                    errorMessage: 'No hay correo de destino configurado para el aviso al equipo.'
                });
                continue;
            }

            const details = [
                ['Nombre', vars.nombre],
                ['Correo', vars.email || 'No indicado'],
                ['Teléfono', vars.telefono],
                ['Landing / Origen', `${vars.landing} (${vars.origen})`],
                ['ID de Lead', lead.id]
            ];

            const html = buildEmailHtml({
                title: heading,
                bodyText,
                companyName: vars.empresa,
                industry: tenant.industry,
                details,
                ctaText: renderTemplate(cfg.ctaText || '', vars),
                ctaUrl: renderTemplate(cfg.ctaUrl || '', vars)
            });

            const result = await sendViaResend({
                to: targetOwnerEmail,
                from: buildFromHeader(cfg.senderName || 'Alertas Stelafunnels'),
                replyTo: lead.email || cfg.replyTo || tenant.adminEmail,
                subject,
                html
            });

            await logWorkflowRun({
                tenantId,
                workflowId: wf.id,
                leadId: lead.id,
                recipient: targetOwnerEmail,
                subject,
                status: result.sent ? 'sent' : 'failed',
                errorMessage: result.error
            });
        }
    }
}

async function sendTestWorkflowEmail(tenantId, workflow, toEmail) {
    const tenant = await getTenantContext(tenantId);
    const recipient = String(toEmail || tenant.adminEmail || '').trim();
    if (!recipient || !recipient.includes('@')) {
        return { sent: false, error: 'Indica un correo de destino válido para enviar la prueba.' };
    }

    const cfg = workflow.config && typeof workflow.config === 'object' ? workflow.config : {};
    const sampleVars = {
        nombre: 'Carlos (Prueba)',
        email: recipient,
        telefono: '+34 600 123 456',
        empresa: tenant.companyName,
        landing: 'Landing de Ejemplo',
        oferta: 'Valoración Gratuita',
        origen: 'Meta Ads (Prueba)'
    };

    const subject = `[PRUEBA] ${renderTemplate(cfg.subject || workflow.name, sampleVars)}`;
    const heading = renderTemplate(cfg.heading || workflow.name, sampleVars);
    const bodyText = renderTemplate(cfg.body || '', sampleVars);

    const details = workflow.action_type === 'send_email_owner'
        ? [
            ['Nombre', sampleVars.nombre],
            ['Correo', sampleVars.email],
            ['Teléfono', sampleVars.telefono],
            ['Origen', sampleVars.origen]
        ]
        : [];

    const html = buildEmailHtml({
        title: heading,
        bodyText,
        companyName: tenant.companyName,
        industry: tenant.industry,
        details,
        ctaText: renderTemplate(cfg.ctaText || '', sampleVars),
        ctaUrl: renderTemplate(cfg.ctaUrl || '', sampleVars)
    });

    const result = await sendViaResend({
        to: recipient,
        from: buildFromHeader(cfg.senderName || tenant.companyName),
        replyTo: cfg.replyTo || tenant.adminEmail,
        subject,
        html
    });

    await logWorkflowRun({
        tenantId,
        workflowId: workflow.id,
        leadId: null,
        recipient,
        subject,
        status: result.sent ? 'sent' : 'failed',
        errorMessage: result.error
    });

    return { ...result, recipient, subject };
}

module.exports = {
    ensureTenantDefaultWorkflows,
    runLeadCreatedWorkflows,
    sendTestWorkflowEmail
};