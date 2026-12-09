const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const {
    ensureTenantDefaultWorkflows,
    sendTestWorkflowEmail
} = require('../services/automations');

const requireClientAuth = (req, res, next) => {
    if (!req.session || !req.session.user || !req.session.user.tenantId) {
        return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
    }
    if (req.session.user.status === 'suspended') {
        return res.status(403).json({ success: false, error: 'Cuenta suspendida.' });
    }
    return next();
};

// ==========================================
// 1. LISTAR REGLAS Y LOGS DEL CLIENTE
// ==========================================
router.get('/', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { workflows, tenant } = await ensureTenantDefaultWorkflows(tenantId);

        const logsRes = await pool.query(
            `SELECT l.*, w.name AS workflow_name, w.rule_key
             FROM crm_workflow_logs l
             LEFT JOIN crm_workflows w ON w.id = l.workflow_id
             WHERE l.tenant_id = $1
             ORDER BY l.created_at DESC
             LIMIT 25`,
            [tenantId]
        );

        res.json({
            success: true,
            workflows,
            logs: logsRes.rows,
            resendConfigured: Boolean(process.env.RESEND_API_KEY),
            emailFrom: process.env.EMAIL_FROM || 'Stelafunnels CRM <onboarding@resend.dev>',
            tenant
        });
    } catch (err) {
        console.error('Error cargando automatizaciones:', err);
        res.status(500).json({ success: false, error: 'Error al consultar las automatizaciones.' });
    }
});

// ==========================================
// 2. ACTIVAR O PAUSAR UNA REGLA AL INSTANTE
// ==========================================
router.patch('/:id/toggle', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;
        const isActive = Boolean(req.body.is_active);

        const updated = await pool.query(
            `UPDATE crm_workflows
             SET is_active = $1, updated_at = NOW()
             WHERE id = $2 AND tenant_id = $3
             RETURNING *`,
            [isActive, id, tenantId]
        );

        if (updated.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Regla no encontrada.' });
        }

        res.json({
            success: true,
            workflow: updated.rows[0],
            message: isActive ? 'Regla activada correctamente.' : 'Regla pausada correctamente.'
        });
    } catch (err) {
        console.error('Error cambiando estado de regla:', err);
        res.status(500).json({ success: false, error: 'No se pudo actualizar el estado de la regla.' });
    }
});

// ==========================================
// 3. GUARDAR PLANTILLA Y CONFIGURACIÓN DE UNA REGLA
// ==========================================
router.put('/:id', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;
        const { name, is_active, config } = req.body;

        const existingRes = await pool.query(
            `SELECT * FROM crm_workflows WHERE id = $1 AND tenant_id = $2`,
            [id, tenantId]
        );
        if (existingRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Regla no encontrada.' });
        }

        const prev = existingRes.rows[0];
        const prevCfg = prev.config && typeof prev.config === 'object' ? prev.config : {};
        const nextCfg = {
            ...prevCfg,
            ...(config && typeof config === 'object' ? {
                senderName: String(config.senderName ?? prevCfg.senderName ?? '').trim(),
                replyTo: String(config.replyTo ?? prevCfg.replyTo ?? '').trim(),
                recipientEmail: String(config.recipientEmail ?? prevCfg.recipientEmail ?? '').trim(),
                subject: String(config.subject ?? prevCfg.subject ?? '').trim(),
                heading: String(config.heading ?? prevCfg.heading ?? '').trim(),
                body: String(config.body ?? prevCfg.body ?? '').trim(),
                ctaText: String(config.ctaText ?? prevCfg.ctaText ?? '').trim(),
                ctaUrl: String(config.ctaUrl ?? prevCfg.ctaUrl ?? '').trim()
            } : {})
        };

        if (!nextCfg.subject || !nextCfg.body) {
            return res.status(400).json({ success: false, error: 'El asunto y el mensaje del correo son obligatorios.' });
        }

        const updated = await pool.query(
            `UPDATE crm_workflows
             SET name = $1,
                 is_active = $2,
                 config = $3::jsonb,
                 updated_at = NOW()
             WHERE id = $4 AND tenant_id = $5
             RETURNING *`,
            [
                (name || prev.name).trim(),
                typeof is_active === 'boolean' ? is_active : prev.is_active,
                JSON.stringify(nextCfg),
                id,
                tenantId
            ]
        );

        res.json({
            success: true,
            workflow: updated.rows[0],
            message: 'Configuración de automatización guardada.'
        });
    } catch (err) {
        console.error('Error guardando regla de automatización:', err);
        res.status(500).json({ success: false, error: 'No se pudo guardar la regla.' });
    }
});

// ==========================================
// 4. ENVIAR CORREO DE PRUEBA DE UNA REGLA
// ==========================================
router.post('/:id/test', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;
        const toEmail = String(req.body?.toEmail || req.session.user.email || '').trim();

        const wfRes = await pool.query(
            `SELECT * FROM crm_workflows WHERE id = $1 AND tenant_id = $2`,
            [id, tenantId]
        );
        if (wfRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Regla no encontrada.' });
        }

        const result = await sendTestWorkflowEmail(tenantId, wfRes.rows[0], toEmail);
        if (!result.sent) {
            return res.status(400).json({
                success: false,
                error: result.error || 'No se pudo enviar el correo de prueba.'
            });
        }

        res.json({
            success: true,
            message: `Correo de prueba enviado a ${result.recipient}.`
        });
    } catch (err) {
        console.error('Error enviando correo de prueba:', err);
        res.status(500).json({ success: false, error: 'Error al enviar el correo de prueba.' });
    }
});

module.exports = router;