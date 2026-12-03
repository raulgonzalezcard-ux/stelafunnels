const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const router = express.Router();
const { pool } = require('../db');

const requireSuperadmin = (req, res, next) => {
    if (!req.session || !req.session.user || !req.session.user.tenantId) {
        return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
    }
    if (req.session.user.role !== 'superadmin') {
        return res.status(403).json({ success: false, error: 'Acceso restringido a Superadministrador.' });
    }
    return next();
};

router.get('/tenants', requireSuperadmin, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT t.id, t.name, t.slug, t.industry, t.country, t.currency,
                    t.subscription_status, t.plan_type, t.stripe_customer_id,
                    t.stripe_subscription_id, t.current_period_end, t.created_at,
                    u.id AS admin_user_id, u.email AS admin_email, u.status AS user_status
             FROM tenants t
             LEFT JOIN users u ON u.tenant_id = t.id AND u.role = 'admin'
             WHERE t.id <> 'ten_superadmin_root'
             ORDER BY t.created_at DESC`
        );
        res.json({ success: true, tenants: result.rows });
    } catch (err) {
        console.error('Error listando clientes en superadmin:', err);
        res.status(500).json({ success: false, error: 'Error al consultar clientes.' });
    }
});

router.post('/tenants', requireSuperadmin, async (req, res) => {
    const client = await pool.connect();
    try {
        const { companyName, email, password, industry, country, currency, planType } = req.body;

        if (!companyName || !email || !password) {
            return res.status(400).json({
                success: false,
                error: 'Nombre de empresa, correo y contraseña inicial son obligatorios.'
            });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const existingUser = await client.query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
        if (existingUser.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'Ese correo ya está registrado.' });
        }

        await client.query('BEGIN');

        const tenantId = 'ten_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
        const userId = 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
        const cleanName = companyName.trim();
        const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + tenantId.slice(-4);
        const hashedPassword = await bcrypt.hash(password, 12);

        await client.query(
            `INSERT INTO tenants (
                id, name, slug, industry, country, currency,
                subscription_status, plan_type, current_period_end
             ) VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, NOW() + INTERVAL '1 year')`,
            [
                tenantId,
                cleanName,
                slug,
                industry || 'general',
                country || 'ES',
                currency || 'EUR',
                planType || 'annual'
            ]
        );

        await client.query(
            `INSERT INTO users (id, tenant_id, name, email, password, role, status)
             VALUES ($1, $2, $3, $4, $5, 'admin', 'active')`,
            [userId, tenantId, cleanName, normalizedEmail, hashedPassword]
        );

        await client.query(
            `INSERT INTO custom_values (tenant_id, key, label, value, folder) VALUES
             ($1, 'nombre_de_negocio', 'Nombre de Negocio', $2, 'Empresa'),
             ($1, 'correo_empresa', 'Correo Empresa', $3, 'Empresa')`,
            [tenantId, cleanName, normalizedEmail]
        );

        await client.query('COMMIT');

        res.status(201).json({
            success: true,
            message: 'Cuenta de cliente creada y activada por 1 año.',
            tenant: {
                id: tenantId,
                name: cleanName,
                email: normalizedEmail,
                subscription_status: 'active',
                plan_type: planType || 'annual'
            }
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error creando cliente en superadmin:', err);
        res.status(500).json({ success: false, error: 'Error interno al crear la cuenta.' });
    } finally {
        client.release();
    }
});

router.patch('/tenants/:tenantId/status', requireSuperadmin, async (req, res) => {
    const client = await pool.connect();
    try {
        const { tenantId } = req.params;
        const { status } = req.body;

        if (!['active', 'suspended'].includes(status)) {
            return res.status(400).json({ success: false, error: 'Estado inválido (usa active o suspended).' });
        }

        await client.query('BEGIN');

        const updatedTenant = await client.query(
            `UPDATE tenants SET subscription_status = $1 WHERE id = $2 RETURNING id, subscription_status`,
            [status, tenantId]
        );

        if (updatedTenant.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        await client.query(
            `UPDATE users SET status = $1 WHERE tenant_id = $2`,
            [status, tenantId]
        );

        await client.query('COMMIT');
        res.json({ success: true, tenantId, status });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error actualizando estado del cliente:', err);
        res.status(500).json({ success: false, error: 'Error al cambiar el estado del cliente.' });
    } finally {
        client.release();
    }
});

router.post('/tenants/:tenantId/renew', requireSuperadmin, async (req, res) => {
    const client = await pool.connect();
    try {
        const { tenantId } = req.params;
        await client.query('BEGIN');

        const renewed = await client.query(
            `UPDATE tenants
             SET subscription_status = 'active',
                 plan_type = 'annual',
                 current_period_end = GREATEST(COALESCE(current_period_end, NOW()), NOW()) + INTERVAL '1 year'
             WHERE id = $1
             RETURNING id, current_period_end`,
            [tenantId]
        );

        if (renewed.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        await client.query(
            `UPDATE users SET status = 'active' WHERE tenant_id = $1`,
            [tenantId]
        );

        await client.query('COMMIT');
        res.json({
            success: true,
            tenantId,
            current_period_end: renewed.rows[0].current_period_end
        });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error renovando suscripción anual:', err);
        res.status(500).json({ success: false, error: 'Error al renovar el contrato anual.' });
    } finally {
        client.release();
    }
});

module.exports = router;