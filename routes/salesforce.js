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

let sfFeatureSchemaReady = false;

async function ensureSalesforceFeatureSchema() {
    if (sfFeatureSchemaReady) return;
    await pool.query(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS salesforce_enabled BOOLEAN;`);
    // Protege clientes que ya tenían Salesforce conectado antes de este cambio
    await pool.query(`
        UPDATE tenants t
        SET salesforce_enabled = TRUE
        WHERE salesforce_enabled IS NULL
          AND EXISTS (
              SELECT 1 FROM tenant_integrations ti
              WHERE ti.tenant_id = t.id AND ti.provider = 'salesforce'
          );
    `);
    await pool.query(`UPDATE tenants SET salesforce_enabled = FALSE WHERE salesforce_enabled IS NULL;`);
    await pool.query(`ALTER TABLE tenants ALTER COLUMN salesforce_enabled SET DEFAULT FALSE;`);
    sfFeatureSchemaReady = true;
}

async function isTenantSalesforceEnabled(tenantId) {
    await ensureSalesforceFeatureSchema();
    const res = await pool.query(
        `SELECT COALESCE(salesforce_enabled, FALSE) AS salesforce_enabled FROM tenants WHERE id = $1`,
        [tenantId]
    );
    return Boolean(res.rows[0]?.salesforce_enabled);
}

const requireAuth = (req, res, next) => {
    if (req.session && req.session.user && req.session.user.tenantId) {
        if (req.session.user.status === 'suspended') {
            return res.status(403).json({ success: false, error: 'Cuenta suspendida.' });
        }
        return next();
    }
    return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
};

const requireSalesforceFeature = async (req, res, next) => {
    try {
        const enabled = await isTenantSalesforceEnabled(req.session.user.tenantId);
        if (!enabled) {
            return res.status(403).json({
                success: false,
                featureLocked: true,
                error: 'El módulo Salesforce CRM está inhabilitado en tu cuenta. Solicita la activación para desbloquearlo.'
            });
        }
        return next();
    } catch (err) {
        console.error('Error verificando activación de Salesforce:', err);
        return res.status(500).json({ success: false, error: 'Error verificando permisos del módulo Salesforce.' });
    }
};

router.get('/status', requireAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const featureEnabled = await isTenantSalesforceEnabled(tenantId);

        if (!featureEnabled) {
            return res.json({
                featureEnabled: false,
                connected: false,
                config: null
            });
        }

        const raw = await getTenantSalesforceConfig(tenantId);
        if (!raw) {
            return res.json({
                featureEnabled: true,
                connected: false,
                config: null
            });
        }

        const safeConfig = sanitizeConfigForClient(raw);
        const connected = Boolean(
            safeConfig.enabled &&
            (safeConfig.capabilities.webToLead || safeConfig.capabilities.opportunity)
        );
        return res.json({
            featureEnabled: true,
            connected,
            config: safeConfig
        });
    } catch (err) {
        console.error('Error consultando estado de Salesforce:', err);
        return res.status(500).json({ featureEnabled: false, connected: false, error: 'Error consultando configuración de Salesforce.' });
    }
});

router.post('/config', requireAuth, requireSalesforceFeature, async (req, res) => {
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

router.delete('/config', requireAuth, requireSalesforceFeature, async (req, res) => {
    try {
        await deleteTenantSalesforceConfig(req.session.user.tenantId);
        return res.json({ success: true, message: 'Salesforce desconectado.' });
    } catch (err) {
        console.error('Error desconectando Salesforce:', err);
        return res.status(500).json({ success: false, error: 'Error al desconectar Salesforce.' });
    }
});

// Descubrir etapas reales (StageName) y campos de Account / Opportunity desde la org del cliente
router.post('/rest/describe', requireAuth, requireSalesforceFeature, async (req, res) => {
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

router.post('/test', requireAuth, requireSalesforceFeature, async (req, res) => {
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

router.post('/leads/:leadId/send', requireAuth, requireSalesforceFeature, async (req, res) => {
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