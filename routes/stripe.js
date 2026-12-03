const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const router = express.Router();
const { pool } = require('../db');

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_PRICE_ID_ANNUAL = process.env.STRIPE_PRICE_ID_ANNUAL || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const STRIPE_API_VERSION = '2024-06-20';

function getBaseUrl(req) {
    return (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

async function stripeRequest(endpoint, params = {}) {
    if (!STRIPE_SECRET_KEY) {
        throw new Error('Falta STRIPE_SECRET_KEY en las variables de entorno.');
    }

    const body = new URLSearchParams();
    for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null) {
            body.append(key, String(val));
        }
    }

    const response = await fetch(`https://api.stripe.com/v1${endpoint}`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Stripe-Version': STRIPE_API_VERSION
        },
        body: body.toString()
    });

    const data = await response.json();
    if (!response.ok || data.error) {
        throw new Error(data.error?.message || 'Error comunicándose con Stripe.');
    }
    return data;
}

function verifyStripeSignature(rawBody, signatureHeader, secret) {
    if (!rawBody || !signatureHeader || !secret) return false;
    const elements = String(signatureHeader).split(',');
    let timestamp = null;
    const signatures = [];

    for (const item of elements) {
        const [k, v] = item.split('=');
        if (k === 't') timestamp = v;
        if (k === 'v1') signatures.push(v);
    }

    if (!timestamp || signatures.length === 0) return false;

    const payloadToSign = `${timestamp}.${rawBody.toString('utf8')}`;
    const expectedSig = crypto
        .createHmac('sha256', secret)
        .update(payloadToSign, 'utf8')
        .digest('hex');

    return signatures.some((sig) => {
        if (sig.length !== expectedSig.length) return false;
        return crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(expectedSig, 'hex'));
    });
}

router.post('/create-checkout-session', async (req, res) => {
    try {
        const { email, companyName, priceId } = req.body;
        const selectedPrice = priceId || STRIPE_PRICE_ID_ANNUAL;

        if (!selectedPrice) {
            return res.status(400).json({
                success: false,
                error: 'Falta STRIPE_PRICE_ID_ANNUAL en las variables de entorno.'
            });
        }

        const baseUrl = getBaseUrl(req);
        const sessionParams = {
            mode: 'subscription',
            'line_items[0][price]': selectedPrice,
            'line_items[0][quantity]': 1,
            success_url: `${baseUrl}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${baseUrl}/?checkout=cancelled`,
            allow_promotion_codes: 'true',
            'metadata[plan_type]': 'annual'
        };

        if (email) sessionParams.customer_email = String(email).trim().toLowerCase();
        if (companyName) sessionParams['metadata[company_name]'] = String(companyName).trim();

        const checkoutSession = await stripeRequest('/checkout/sessions', sessionParams);
        res.json({ success: true, url: checkoutSession.url, id: checkoutSession.id });
    } catch (err) {
        console.error('Error creando sesión de Stripe:', err);
        res.status(500).json({ success: false, error: err.message || 'No se pudo iniciar el pago.' });
    }
});

router.post('/portal', async (req, res) => {
    try {
        if (!req.session || !req.session.user || !req.session.user.tenantId) {
            return res.status(401).json({ success: false, error: 'Inicia sesión para gestionar tu suscripción.' });
        }

        const tenantRes = await pool.query(
            'SELECT stripe_customer_id FROM tenants WHERE id = $1',
            [req.session.user.tenantId]
        );
        const customerId = tenantRes.rows[0]?.stripe_customer_id;

        if (!customerId) {
            return res.status(400).json({
                success: false,
                error: 'Esta cuenta no tiene una suscripción vinculada en Stripe.'
            });
        }

        const portalSession = await stripeRequest('/billing_portal/sessions', {
            customer: customerId,
            return_url: getBaseUrl(req)
        });

        res.json({ success: true, url: portalSession.url });
    } catch (err) {
        console.error('Error abriendo portal de Stripe:', err);
        res.status(500).json({ success: false, error: err.message || 'No se pudo abrir el portal de facturación.' });
    }
});

router.post('/webhook', async (req, res) => {
    if (!STRIPE_WEBHOOK_SECRET) {
        console.error('Falta STRIPE_WEBHOOK_SECRET.');
        return res.status(500).send('Webhook secret missing');
    }

    const sigHeader = req.headers['stripe-signature'];
    const isValid = verifyStripeSignature(req.rawBody, sigHeader, STRIPE_WEBHOOK_SECRET);
    if (!isValid) {
        return res.status(400).send('Invalid signature');
    }

    let event;
    try {
        event = JSON.parse(req.rawBody.toString('utf8'));
    } catch {
        return res.status(400).send('Invalid JSON');
    }

    const client = await pool.connect();
    try {
        if (event.type === 'checkout.session.completed') {
            const sessionObj = event.data.object;
            const customerEmail = (
                sessionObj.customer_details?.email ||
                sessionObj.customer_email ||
                ''
            ).trim().toLowerCase();

            const companyName = (
                sessionObj.metadata?.company_name ||
                sessionObj.customer_details?.name ||
                (customerEmail ? customerEmail.split('@')[0] : 'Nueva Empresa')
            ).trim();

            const customerId = sessionObj.customer || null;
            const subscriptionId = sessionObj.subscription || null;

            await client.query('BEGIN');

            if (customerEmail) {
                const existingUser = await client.query(
                    'SELECT id, tenant_id FROM users WHERE email = $1',
                    [customerEmail]
                );

                if (existingUser.rows.length > 0) {
                    const existingTenantId = existingUser.rows[0].tenant_id;
                    await client.query(
                        `UPDATE tenants
                         SET subscription_status = 'active',
                             plan_type = 'annual',
                             stripe_customer_id = COALESCE($1, stripe_customer_id),
                             stripe_subscription_id = COALESCE($2, stripe_subscription_id)
                         WHERE id = $3`,
                        [customerId, subscriptionId, existingTenantId]
                    );
                    await client.query(
                        `UPDATE users SET status = 'active' WHERE tenant_id = $1`,
                        [existingTenantId]
                    );
                } else {
                    const tenantId = 'ten_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
                    const userId = 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
                    const slug = companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + tenantId.slice(-4);
                    const tempPassword = crypto.randomBytes(12).toString('base64url');
                    const hashedPassword = await bcrypt.hash(tempPassword, 12);

                    await client.query(
                        `INSERT INTO tenants (
                            id, name, slug, subscription_status, plan_type,
                            stripe_customer_id, stripe_subscription_id
                         ) VALUES ($1, $2, $3, 'active', 'annual', $4, $5)`,
                        [tenantId, companyName, slug, customerId, subscriptionId]
                    );

                    await client.query(
                        `INSERT INTO users (id, tenant_id, name, email, password, role, status)
                         VALUES ($1, $2, $3, $4, $5, 'admin', 'active')`,
                        [userId, tenantId, companyName, customerEmail, hashedPassword]
                    );

                    await client.query(
                        `INSERT INTO custom_values (tenant_id, key, label, value, folder) VALUES
                         ($1, 'nombre_de_negocio', 'Nombre de Negocio', $2, 'Empresa'),
                         ($1, 'correo_empresa', 'Correo Empresa', $3, 'Empresa')`,
                        [tenantId, companyName, customerEmail]
                    );
                }
            }

            await client.query('COMMIT');
        } else if (
            event.type === 'customer.subscription.deleted' ||
            event.type === 'invoice.payment_failed'
        ) {
            const obj = event.data.object;
            const customerId = obj.customer || null;
            const subscriptionId = obj.subscription || obj.id || null;

            await client.query('BEGIN');
            const updated = await client.query(
                `UPDATE tenants
                 SET subscription_status = 'suspended'
                 WHERE ($1::text IS NOT NULL AND stripe_customer_id = $1)
                    OR ($2::text IS NOT NULL AND stripe_subscription_id = $2)
                 RETURNING id`,
                [customerId, subscriptionId]
            );

            for (const row of updated.rows) {
                await client.query(
                    `UPDATE users SET status = 'suspended' WHERE tenant_id = $1`,
                    [row.id]
                );
            }
            await client.query('COMMIT');
        } else if (event.type === 'invoice.paid') {
            const invoice = event.data.object;
            const customerId = invoice.customer || null;
            const subscriptionId = invoice.subscription || null;
            const periodEndTs = invoice.lines?.data?.[0]?.period?.end
                ? new Date(invoice.lines.data[0].period.end * 1000).toISOString()
                : null;

            await client.query('BEGIN');
            const updated = await client.query(
                `UPDATE tenants
                 SET subscription_status = 'active',
                     current_period_end = COALESCE($3::timestamptz, current_period_end)
                 WHERE ($1::text IS NOT NULL AND stripe_customer_id = $1)
                    OR ($2::text IS NOT NULL AND stripe_subscription_id = $2)
                 RETURNING id`,
                [customerId, subscriptionId, periodEndTs]
            );

            for (const row of updated.rows) {
                await client.query(
                    `UPDATE users SET status = 'active' WHERE tenant_id = $1`,
                    [row.id]
                );
            }
            await client.query('COMMIT');
        }

        res.json({ received: true });
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error procesando webhook de Stripe:', err);
        res.status(500).json({ error: 'Webhook processing error' });
    } finally {
        client.release();
    }
});

module.exports = router;