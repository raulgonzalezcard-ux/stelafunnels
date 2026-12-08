const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const {
    getTenantSalesforceConfig,
    saveTenantSalesforceConfig,
    deleteTenantSalesforceConfig,
    sendLeadToSalesforce
} = require('../services/salesforce');

const requireAuth = (req, res, next) => {
    if (req.session && req.session.user && req.session.user.tenantId) {
        if (req.session.user.status === 'suspended') {
            return res.status(403).json({ success: false, error: 'Cuenta suspendida.' });
        }
        return next();
    }
    return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
};

router.get('/status', requireAuth, async (req, res) => {
    try {
        const config = await getTenantSalesforceConfig(req.session.user.tenantId);
        if (!config) {
            return res.json({ connected: false, config: null });
        }
        return res.json({
            connected: Boolean(config.enabled && config.orgId),
            config
        });
    } catch (err) {
        console.error('Error consultando estado de Salesforce:', err);
        return res.status(500).json({ connected: false, error: 'Error consultando configuración de Salesforce.' });
    }
});

router.post('/config', requireAuth, async (req, res) => {
    try {
        const saved = await saveTenantSalesforceConfig(req.session.user.tenantId, req.body || {});
        return res.json({
            success: true,
            message: 'Integración con Salesforce Web-to-Lead guardada correctamente.',
            config: saved
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err.message || 'No se pudo guardar la configuración de Salesforce.'
        });
    }
});

router.delete('/config', requireAuth, async (req, res) => {
    try {
        await deleteTenantSalesforceConfig(req.session.user.tenantId);
        return res.json({ success: true, message: 'Salesforce desconectado.' });
    } catch (err) {
        console.error('Error desconectando Salesforce:', err);
        return res.status(500).json({ success: false, error: 'Error al desconectar Salesforce.' });
    }
});

router.post('/test', requireAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const userEmail = req.session.user.email || 'prueba@stelafunnels.com';
        const debug = Boolean(req.body?.debug);
        const debugEmail = (req.body?.debugEmail || userEmail).trim();

        const testLead = {
            name: 'Prueba Stelafunnels',
            email: userEmail,
            phone: '+34 600 000 000',
            source: 'Landing (Prueba Conexión)',
            attribution: { site_name: 'Prueba Stelafunnels', offer_purpose: 'Verificación Web-to-Lead' },
            custom_data: { _notas_crm: 'Lead de prueba enviado desde Stelafunnels CRM.' }
        };

        const result = await sendLeadToSalesforce(tenantId, testLead, {
            isTest: true,
            debug,
            debugEmail
        });

        if (!result.success) {
            return res.status(400).json({
                success: false,
                error: result.error || result.reason || 'No se pudo enviar el lead de prueba.'
            });
        }

        return res.json({
            success: true,
            message: debug
                ? `Lead de prueba enviado en modo depuración. Revisa tus Candidatos en Salesforce y el correo ${debugEmail}.`
                : 'Lead de prueba enviado con éxito. Revisa la pestaña Candidatos (Leads) en tu Salesforce.',
            mapped: result.mapped
        });
    } catch (err) {
        console.error('Error en prueba Salesforce:', err);
        return res.status(500).json({ success: false, error: 'Error interno al enviar prueba a Salesforce.' });
    }
});

router.post('/leads/:leadId/send', requireAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { leadId } = req.params;

        const found = await pool.query(
            `SELECT * FROM leads WHERE id = $1 AND tenant_id = $2`,
            [leadId, tenantId]
        );
        if (found.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Lead no encontrado.' });
        }

        const lead = found.rows[0];
        const result = await sendLeadToSalesforce(tenantId, lead, {
            isTest: false,
            debug: Boolean(req.body?.debug),
            debugEmail: req.body?.debugEmail
        });

        if (!result.success) {
            return res.status(400).json({
                success: false,
                error: result.error || result.reason || 'No se pudo enviar el lead a Salesforce.',
                lead: result.lead || lead
            });
        }

        return res.json({
            success: true,
            message: 'Lead enviado correctamente al objeto Candidato (Lead) de Salesforce.',
            mapped: result.mapped,
            lead: result.lead || lead
        });
    } catch (err) {
        console.error('Error enviando lead manual a Salesforce:', err);
        return res.status(500).json({ success: false, error: 'Error interno al enviar el lead a Salesforce.' });
    }
});

module.exports = router;