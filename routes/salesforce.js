const express = require('express');
const router = express.Router();
const { pool } = require('../db');
const {
    getTenantSalesforceConfig,
    sanitizeConfigForClient,
    saveTenantSalesforceConfig,
    deleteTenantSalesforceConfig,
    fetchSalesforceRestMetadata,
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
        const raw = await getTenantSalesforceConfig(req.session.user.tenantId);
        if (!raw) {
            return res.json({ connected: false, config: null });
        }
        const safeConfig = sanitizeConfigForClient(raw);
        const connected = Boolean(
            safeConfig.enabled &&
            (safeConfig.capabilities.webToLead || safeConfig.capabilities.opportunity)
        );
        return res.json({
            connected,
            config: safeConfig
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
            message: 'Configuración de Salesforce guardada correctamente.',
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

// Descubrir etapas reales (StageName) y campos de Account / Opportunity desde la org del cliente
router.post('/rest/describe', requireAuth, async (req, res) => {
    try {
        const meta = await fetchSalesforceRestMetadata(req.session.user.tenantId, req.body || {});
        return res.json({
            success: true,
            ...meta
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err.message || 'No se pudo conectar con la API REST de Salesforce.'
        });
    }
});

router.post('/test', requireAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const userEmail = req.session.user.email || 'prueba@stelafunnels.com';
        const mode = ['web_to_lead', 'opportunity'].includes(req.body?.mode) ? req.body.mode : undefined;
        const stageName = req.body?.stageName ? String(req.body.stageName).trim() : undefined;
        const debug = Boolean(req.body?.debug);
        const debugEmail = (req.body?.debugEmail || userEmail).trim();

        const testLead = {
            name: 'Prueba Stelafunnels',
            email: userEmail,
            phone: '+34 600 000 000',
            value: 0,
            source: 'Landing (Prueba Conexión)',
            attribution: { site_name: 'Prueba Stelafunnels', offer_purpose: 'Verificación Salesforce' },
            custom_data: {
                direccion_vivienda: 'Calle Real 42, San Fernando',
                valor_vivienda: 185000,
                habitaciones: 3,
                _notas_crm: 'Registro de prueba enviado desde Stelafunnels CRM.'
            }
        };

        const result = await sendLeadToSalesforce(tenantId, testLead, {
            mode,
            stageName,
            isTest: true,
            debug,
            debugEmail
        });

        if (!result.success) {
            return res.status(400).json({
                success: false,
                error: result.error || result.reason || 'No se pudo enviar la prueba a Salesforce.'
            });
        }

        const successMsg = result.mode === 'opportunity'
            ? `Prueba enviada con éxito. Se creó la Cuenta (${result.accountId}) y la Oportunidad (${result.opportunityId}) en etapa "${result.stageName}".`
            : (debug
                ? `Lead de prueba enviado en modo depuración. Revisa tus Candidatos en Salesforce y el correo ${debugEmail}.`
                : 'Lead de prueba enviado con éxito. Revisa la pestaña Candidatos (Leads) en tu Salesforce.');

        return res.json({
            success: true,
            mode: result.mode,
            accountId: result.accountId || null,
            opportunityId: result.opportunityId || null,
            contactId: result.contactId || null,
            stageName: result.stageName || null,
            message: successMsg,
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
        const mode = ['web_to_lead', 'opportunity'].includes(req.body?.mode) ? req.body.mode : undefined;
        const stageName = req.body?.stageName ? String(req.body.stageName).trim() : undefined;
        const createContact = req.body?.createContact !== undefined ? Boolean(req.body.createContact) : undefined;

        const result = await sendLeadToSalesforce(tenantId, lead, {
            mode,
            stageName,
            createContact,
            isTest: false,
            debug: Boolean(req.body?.debug),
            debugEmail: req.body?.debugEmail
        });

        if (!result.success) {
            return res.status(400).json({
                success: false,
                error: result.error || result.reason || 'No se pudo enviar el registro a Salesforce.',
                lead: result.lead || lead
            });
        }

        const msg = result.mode === 'opportunity'
            ? `Enviado a Salesforce como Cuenta (${result.accountId}) + Oportunidad en etapa "${result.stageName}".`
            : 'Lead enviado correctamente al objeto Candidato (Lead) de Salesforce.';

        return res.json({
            success: true,
            mode: result.mode,
            accountId: result.accountId || null,
            opportunityId: result.opportunityId || null,
            contactId: result.contactId || null,
            stageName: result.stageName || null,
            message: msg,
            mapped: result.mapped,
            lead: result.lead || lead
        });
    } catch (err) {
        console.error('Error enviando lead manual a Salesforce:', err);
        return res.status(500).json({ success: false, error: 'Error interno al enviar a Salesforce.' });
    }
});

module.exports = router;