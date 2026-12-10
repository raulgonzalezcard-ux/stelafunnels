const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const router = express.Router();
const { pool, decryptToken } = require('../db');

const META_API_VERSION = process.env.META_API_VERSION || 'v25.0';

let ResendClient = null;
try {
    const { Resend } = require('resend');
    ResendClient = Resend;
} catch (e) {
    ResendClient = null;
}

const SECTOR_META = {
    real_estate: { slug: 'Inmobiliaria', label: 'Inmobiliaria', color: '#60ac7c', onColor: '#ffffff' },
    legal_consulting: { slug: 'Juridico', label: 'Jurídico', color: '#6677bf', onColor: '#ffffff' },
    aesthetic_beauty: { slug: 'Bienestar', label: 'Bienestar', color: '#fbda4a', onColor: '#1e293b' },
    education_coaching: { slug: 'Formacion', label: 'Formación', color: '#f8b069', onColor: '#1e293b' },
    local_services: { slug: 'Construccion', label: 'Construcción', color: '#f96867', onColor: '#ffffff' },
    health_clinic: { slug: 'Dental', label: 'Dental', color: '#86d1ee', onColor: '#0f172a' },
    general: { slug: 'General', label: 'Estándar', color: '#2563eb', onColor: '#ffffff' }
};

function getSectorMeta(industry) {
    return SECTOR_META[industry] || SECTOR_META.general;
}

function buildClientAccessUrl(baseAppUrl, industry, tenantId) {
    const base = (baseAppUrl || 'https://www.stelafunnels.com').replace(/\/$/, '');
    const meta = getSectorMeta(industry);
    return `${base}/${encodeURIComponent(meta.slug)}/${encodeURIComponent(tenantId)}`;
}

const requireSuperadmin = (req, res, next) => {
    if (!req.session || !req.session.user || !req.session.user.tenantId) {
        return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
    }
    if (req.session.user.role !== 'superadmin') {
        return res.status(403).json({ success: false, error: 'Acceso restringido a Superadministrador.' });
    }
    return next();
};

async function destroyTenantSessions(tenantId) {
    try {
        await pool.query(
            `DELETE FROM user_sessions WHERE sess::jsonb -> 'user' ->> 'tenantId' = $1`,
            [tenantId]
        );
    } catch (err) {
        console.warn('No se pudieron limpiar sesiones de user_sessions:', err.message);
    }
}

async function pauseActiveMetaCampaignsForTenant(tenantId) {
    const summary = { attempted: 0, paused: 0, warnings: [] };
    try {
        const campsRes = await pool.query(
            `SELECT id, meta_campaign_id, name
             FROM crm_ad_campaigns
             WHERE tenant_id = $1 AND UPPER(COALESCE(status, '')) = 'ACTIVE' AND meta_campaign_id IS NOT NULL`,
            [tenantId]
        );
        if (campsRes.rows.length === 0) return summary;

        const tokenRes = await pool.query(
            `SELECT access_token FROM tenant_integrations WHERE tenant_id = $1 AND provider = 'meta'`,
            [tenantId]
        );
        const token = tokenRes.rows[0] ? decryptToken(tokenRes.rows[0].access_token) : null;
        if (!token) {
            summary.warnings.push('No hay token de Meta activo para pausar campañas remotas.');
            return summary;
        }

        for (const camp of campsRes.rows) {
            summary.attempted++;
            try {
                const body = new URLSearchParams({
                    status: 'PAUSED',
                    access_token: token
                });
                const resp = await fetch(
                    `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(camp.meta_campaign_id)}`,
                    { method: 'POST', body }
                );
                const data = await resp.json();
                if (resp.ok && !data.error) {
                    summary.paused++;
                    await pool.query(
                        `UPDATE crm_ad_campaigns SET status = 'PAUSED', updated_at = NOW() WHERE id = $1`,
                        [camp.id]
                    );
                } else {
                    summary.warnings.push(`Campaña "${camp.name}": ${data.error?.message || 'Error en Meta'}`);
                }
            } catch (e) {
                summary.warnings.push(`Campaña "${camp.name}": ${e.message}`);
            }
        }
    } catch (err) {
        summary.warnings.push(`Error consultando campañas Meta: ${err.message}`);
    }
    return summary;
}

async function unsubscribeMetaPagesInGraph(tenantId) {
    const summary = { pagesFound: 0, unsubscribed: 0, warnings: [] };
    try {
        const pagesRes = await pool.query(
            `SELECT page_id, page_name, page_access_token
             FROM meta_pages
             WHERE tenant_id = $1`,
            [tenantId]
        );
        summary.pagesFound = pagesRes.rows.length;

        for (const page of pagesRes.rows) {
            const pageToken = decryptToken(page.page_access_token);
            if (!pageToken) continue;
            try {
                const resp = await fetch(
                    `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(page.page_id)}/subscribed_apps` +
                    `?access_token=${encodeURIComponent(pageToken)}`,
                    { method: 'DELETE' }
                );
                const data = await resp.json();
                if (resp.ok && !data.error) {
                    summary.unsubscribed++;
                } else {
                    summary.warnings.push(`Página "${page.page_name || page.page_id}": ${data.error?.message || 'No se pudo desuscribir'}`);
                }
            } catch (e) {
                summary.warnings.push(`Página "${page.page_name || page.page_id}": ${e.message}`);
            }
        }
    } catch (err) {
        summary.warnings.push(`Error consultando páginas Meta: ${err.message}`);
    }
    return summary;
}

async function sendActivationCodeEmail({ toEmail, companyName, code, appUrl, tenantId, industry }) {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey || !ResendClient) {
        return {
            sent: false,
            error: 'RESEND_API_KEY no configurada en Coolify. Copia el código manualmente y envíalo al cliente.'
        };
    }

    const fromAddress = process.env.EMAIL_FROM || 'Stelafunnels CRM <onboarding@resend.dev>';
    const sector = getSectorMeta(industry);
    const loginLink = buildClientAccessUrl(appUrl, industry, tenantId);
    const sectorBadgeHtml = industry && industry !== 'general'
        ? `<span style="display:inline-block; background:${sector.color}; color:${sector.onColor}; font-size:11px; font-weight:800; letter-spacing:1px; text-transform:uppercase; padding:5px 12px; border-radius:6px 14px 6px 6px; margin-bottom:12px;">${sector.label}</span>`
        : '';

    try {
        const resend = new ResendClient(apiKey);
        const { error } = await resend.emails.send({
            from: fromAddress,
            to: [toEmail],
            subject: `Tu acceso a Stelafunnels ${sector.label !== 'Estándar' ? sector.label : 'CRM'} ha sido aprobado`,
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 540px; margin: 0 auto; padding: 26px; border: 1px solid #e2e8f0; border-radius: 16px; color: #0f172a;">
                    ${sectorBadgeHtml}
                    <h2 style="margin: 0 0 8px 0; color: #0b1538;">¡Tu acceso a Stelafunnels CRM ha sido aprobado!</h2>
                    <p style="font-size: 14px; color: #475569; line-height: 1.5;">
                        Hola <strong>${companyName}</strong>, hemos confirmado tu contrato y pago. Usa el siguiente código de verificación para activar tu cuenta de inmediato:
                    </p>
                    <div style="margin: 22px 0; padding: 18px; background: #f1f5f9; border-radius: 12px; text-align: center; border-left: 5px solid ${sector.color};">
                        <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #64748b; font-weight: bold; margin-bottom: 6px;">Código de verificación</div>
                        <span style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #0f172a;">${code}</span>
                    </div>
                    <div style="margin: 18px 0; padding: 14px 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; font-size: 12px; color: #334155;">
                        <p style="margin: 0 0 6px 0;"><strong>ID único de tu CRM:</strong> <span style="font-family: monospace; color: #0f172a;">${tenantId}</span></p>
                        <p style="margin: 0;"><strong>Tu enlace directo personalizado:</strong><br>
                            <a href="${loginLink}" style="color: ${sector.color === '#fbda4a' ? '#92400e' : sector.color}; font-weight: bold; word-break: break-all;">${loginLink}</a>
                        </p>
                    </div>
                    <div style="text-align: center; margin: 22px 0;">
                        <a href="${loginLink}" style="display:inline-block; background:${sector.color}; color:${sector.onColor}; text-decoration:none; font-weight:800; font-size:13px; padding:12px 24px; border-radius:10px;">
                            Entrar y Activar mi CRM
                        </a>
                    </div>
                    <p style="font-size: 12px; color: #64748b; line-height: 1.5;">
                        Al abrir tu enlace, pulsa en <strong>Activar cuenta</strong> (o inicia sesión con tu correo) e introduce el código de 6 dígitos.
                    </p>
                    <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;">
                    <p style="font-size: 11px; color: #94a3b8; margin: 0;">Stelafunnels CRM · Soporte técnico: 613 95 36 78</p>
                </div>
            `
        });

        if (error) {
            console.error('Error enviando correo con Resend:', error);
            return { sent: false, error: error.message || 'Resend rechazó el envío.' };
        }
        return { sent: true, error: null };
    } catch (err) {
        console.error('Excepción enviando correo con Resend:', err);
        return { sent: false, error: err.message || 'No se pudo enviar el correo.' };
    }
}

router.get('/tenants', requireSuperadmin, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT t.id, t.name, t.slug, t.industry, t.country, t.currency,
                    t.subscription_status, t.plan_type, t.stripe_customer_id,
                    t.stripe_subscription_id, t.current_period_end, t.created_at,
                    u.id AS admin_user_id, u.email AS admin_email, u.status AS user_status,
                    u.activation_code, u.activation_code_sent_at,
                    (SELECT COUNT(*)::int FROM leads l WHERE l.tenant_id = t.id) AS leads_count,
                    (SELECT COUNT(*)::int FROM crm_sites s WHERE s.tenant_id = t.id) AS sites_count,
                    (SELECT COUNT(*)::int FROM crm_ad_campaigns c WHERE c.tenant_id = t.id AND UPPER(COALESCE(c.status, '')) = 'ACTIVE') AS active_campaigns_count,
                    (SELECT COUNT(*)::int FROM meta_pages mp WHERE mp.tenant_id = t.id) AS meta_pages_count,
                    EXISTS(SELECT 1 FROM tenant_integrations ti WHERE ti.tenant_id = t.id AND ti.provider = 'meta') AS meta_connected
             FROM tenants t
             LEFT JOIN users u ON u.tenant_id = t.id AND u.role = 'admin'
             WHERE t.id <> 'ten_superadmin_root'
             ORDER BY
                CASE WHEN t.subscription_status = 'pending' THEN 0 ELSE 1 END,
                t.created_at DESC`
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
        const finalIndustry = SECTOR_META[industry] ? industry : 'general';
        const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + tenantId.slice(-4);
        const hashedPassword = await bcrypt.hash(password, 12);

        await client.query(
            `INSERT INTO tenants (
                id, name, slug, industry, country, currency, contact_email,
                subscription_status, plan_type, current_period_end
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', $8, NOW() + INTERVAL '1 year')`,
            [
                tenantId,
                cleanName,
                slug,
                finalIndustry,
                country || 'ES',
                currency || 'EUR',
                normalizedEmail,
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

        const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
        const accessUrl = buildClientAccessUrl(appUrl, finalIndustry, tenantId);

        res.status(201).json({
            success: true,
            message: 'Cuenta de cliente creada y activada por 1 año.',
            tenant: {
                id: tenantId,
                name: cleanName,
                email: normalizedEmail,
                industry: finalIndustry,
                accessUrl,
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

router.patch('/tenants/:tenantId/industry', requireSuperadmin, async (req, res) => {
    try {
        const { tenantId } = req.params;
        const { industry } = req.body;

        if (!SECTOR_META[industry]) {
            return res.status(400).json({ success: false, error: 'Sector no válido.' });
        }

        const updated = await pool.query(
            `UPDATE tenants SET industry = $1 WHERE id = $2 RETURNING id, name, industry`,
            [industry, tenantId]
        );

        if (updated.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
        res.json({
            success: true,
            tenantId,
            industry,
            accessUrl: buildClientAccessUrl(appUrl, industry, tenantId)
        });
    } catch (err) {
        console.error('Error actualizando sector del cliente:', err);
        res.status(500).json({ success: false, error: 'Error al actualizar el sector.' });
    }
});

router.post('/tenants/:tenantId/approve', requireSuperadmin, async (req, res) => {
    const client = await pool.connect();
    try {
        const { tenantId } = req.params;

        const found = await client.query(
            `SELECT t.id, t.name, t.industry, u.id AS user_id, u.email
             FROM tenants t
             JOIN users u ON u.tenant_id = t.id AND u.role = 'admin'
             WHERE t.id = $1`,
            [tenantId]
        );

        if (found.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        const record = found.rows[0];
        const activationCode = crypto.randomInt(100000, 999999).toString();

        await client.query('BEGIN');

        await client.query(
            `UPDATE tenants
             SET plan_type = COALESCE(plan_type, 'annual'),
                 current_period_end = GREATEST(COALESCE(current_period_end, NOW()), NOW()) + INTERVAL '1 year'
             WHERE id = $1`,
            [tenantId]
        );

        await client.query(
            `UPDATE users
             SET activation_code = $1,
                 activation_code_sent_at = NOW()
             WHERE tenant_id = $2 AND role = 'admin'`,
            [activationCode, tenantId]
        );

        await client.query('COMMIT');

        const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
        const accessUrl = buildClientAccessUrl(appUrl, record.industry, tenantId);
        const mailResult = await sendActivationCodeEmail({
            toEmail: record.email,
            companyName: record.name,
            code: activationCode,
            appUrl,
            tenantId,
            industry: record.industry
        });

        res.json({
            success: true,
            tenantId,
            companyName: record.name,
            industry: record.industry || 'general',
            accessUrl,
            email: record.email,
            activationCode,
            emailSent: mailResult.sent,
            emailError: mailResult.error
        });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error aprobando cliente y generando código:', err);
        res.status(500).json({ success: false, error: 'Error al aprobar la cuenta y generar el código.' });
    } finally {
        client.release();
    }
});

router.patch('/tenants/:tenantId/status', requireSuperadmin, async (req, res) => {
    const client = await pool.connect();
    try {
        const { tenantId } = req.params;
        const { status, pauseMetaCampaigns, disconnectMeta } = req.body;

        if (tenantId === 'ten_superadmin_root') {
            return res.status(400).json({ success: false, error: 'No se puede modificar el estado del SuperAdmin.' });
        }

        if (!['active', 'suspended'].includes(status)) {
            return res.status(400).json({ success: false, error: 'Estado inválido (usa active o suspended).' });
        }

        let metaPauseSummary = null;
        let metaDisconnectSummary = null;

        if (status === 'suspended') {
            if (pauseMetaCampaigns) {
                metaPauseSummary = await pauseActiveMetaCampaignsForTenant(tenantId);
            }
            if (disconnectMeta) {
                metaDisconnectSummary = await unsubscribeMetaPagesInGraph(tenantId);
            }
        }

        await client.query('BEGIN');

        const updatedTenant = await client.query(
            `UPDATE tenants
             SET subscription_status = $1,
                 current_period_end = CASE
                     WHEN $1 = 'active' AND current_period_end IS NULL THEN NOW() + INTERVAL '1 year'
                     ELSE current_period_end
                 END
             WHERE id = $2
             RETURNING id, subscription_status`,
            [status, tenantId]
        );

        if (updatedTenant.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        await client.query(
            `UPDATE users
             SET status = $1,
                 activation_code = CASE WHEN $1 = 'active' THEN NULL ELSE activation_code END
             WHERE tenant_id = $2`,
            [status, tenantId]
        );

        if (status === 'suspended' && disconnectMeta) {
            await client.query(`DELETE FROM meta_pages WHERE tenant_id = $1`, [tenantId]);
            await client.query(`DELETE FROM tenant_integrations WHERE tenant_id = $1 AND provider = 'meta'`, [tenantId]);
            if (metaDisconnectSummary) metaDisconnectSummary.disconnected = true;
        }

        await client.query('COMMIT');

        if (status === 'suspended') {
            await destroyTenantSessions(tenantId);
        }

        res.json({ success: true, tenantId, status, metaPauseSummary, metaDisconnectSummary });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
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
            `UPDATE users SET status = 'active', activation_code = NULL WHERE tenant_id = $1`,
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

router.delete('/tenants/:tenantId', requireSuperadmin, async (req, res) => {
    const client = await pool.connect();
    try {
        const { tenantId } = req.params;
        const { pauseMetaCampaigns = true, confirmText = '' } = req.body || {};

        if (tenantId === 'ten_superadmin_root') {
            return res.status(400).json({ success: false, error: 'No se puede eliminar la cuenta maestra SuperAdmin.' });
        }

        if (String(confirmText).trim().toUpperCase() !== 'ELIMINAR') {
            return res.status(400).json({ success: false, error: 'Debes escribir ELIMINAR para confirmar el borrado definitivo.' });
        }

        const existing = await pool.query('SELECT id, name FROM tenants WHERE id = $1', [tenantId]);
        if (existing.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        const companyName = existing.rows[0].name;

        let metaPauseSummary = null;
        if (pauseMetaCampaigns) {
            metaPauseSummary = await pauseActiveMetaCampaignsForTenant(tenantId);
        }

        // Siempre desuscribir páginas de Meta en Graph API antes del borrado en cascada
        const metaDisconnectSummary = await unsubscribeMetaPagesInGraph(tenantId);
        metaDisconnectSummary.disconnected = true;

        await client.query('BEGIN');
        await client.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
        await client.query('COMMIT');

        await destroyTenantSessions(tenantId);

        res.json({
            success: true,
            tenantId,
            companyName,
            metaPauseSummary,
            metaDisconnectSummary,
            message: `Empresa "${companyName}" eliminada permanentemente del sistema.`
        });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error eliminando cliente:', err);
        res.status(500).json({ success: false, error: 'Error interno al eliminar la empresa.' });
    } finally {
        client.release();
    }
});

module.exports = router;