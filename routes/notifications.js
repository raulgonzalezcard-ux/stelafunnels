const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { pool } = require('../db');

let notificationsSchemaReady = false;

function makeId(prefix) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

async function ensureNotificationsSchema() {
    if (notificationsSchemaReady) return;

    await pool.query(`
        CREATE TABLE IF NOT EXISTS crm_notifications (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            category TEXT NOT NULL DEFAULT 'meta_lead',
            title TEXT NOT NULL,
            body TEXT DEFAULT '',
            target_view TEXT DEFAULT 'pipeline',
            target_id TEXT DEFAULT '',
            external_key TEXT,
            is_read BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMPTZ DEFAULT NOW()
        );
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_crm_notifications_tenant_created
        ON crm_notifications(tenant_id, created_at DESC);
    `);

    await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_notifications_external_unique
        ON crm_notifications(tenant_id, external_key)
        WHERE external_key IS NOT NULL;
    `);

    notificationsSchemaReady = true;
}

async function createNotification(
    tenantId,
    {
        category = 'meta_lead',
        title = 'Nueva notificación',
        body = '',
        targetView = 'pipeline',
        targetId = '',
        externalKey = null,
        createdAt = null
    } = {}
) {
    if (!tenantId || !title) return null;
    try {
        await ensureNotificationsSchema();
        const id = makeId('ntf');
        const ts = createdAt ? new Date(createdAt) : new Date();
        const finalDate = Number.isNaN(ts.getTime()) ? new Date() : ts;

        const res = await pool.query(
            `INSERT INTO crm_notifications (
                id, tenant_id, category, title, body, target_view, target_id, external_key, is_read, created_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE, $9)
             ON CONFLICT (tenant_id, external_key) WHERE external_key IS NOT NULL DO NOTHING
             RETURNING *`,
            [
                id,
                tenantId,
                String(category || 'meta_lead').trim(),
                String(title).trim().slice(0, 180),
                String(body || '').trim().slice(0, 320),
                String(targetView || 'pipeline').trim(),
                String(targetId || '').trim(),
                externalKey ? String(externalKey).trim() : null,
                finalDate
            ]
        );
        return res.rows[0] || null;
    } catch (err) {
        console.warn('Aviso guardando notificación:', err.message);
        return null;
    }
}

async function syncRecentTenantNotifications(tenantId) {
    await ensureNotificationsSchema();

    // 1. Sincronizar oportunidades recientes de Meta / Landings / Google
    const leadsRes = await pool.query(
        `SELECT id, name, phone, email, source, attribution, meta_leadgen_id, created_at
         FROM leads
         WHERE tenant_id = $1
         ORDER BY created_at DESC
         LIMIT 20`,
        [tenantId]
    );

    for (const l of leadsRes.rows) {
        const src = String(l.source || '').toLowerCase();
        const isMessengerOnly = src.includes('messenger');
        if (isMessengerOnly) continue;

        const isGoogle = src.includes('google');
        const isMeta = Boolean(
            l.meta_leadgen_id ||
            src.includes('meta') ||
            src.includes('facebook') ||
            src.includes('fb') ||
            String(l.attribution?.ad_source || '').toLowerCase() === 'facebook' ||
            String(l.attribution?.utm_source || '').toLowerCase().includes('facebook')
        );

        const category = isGoogle ? 'google' : 'meta_lead';
        const originTag = isGoogle
            ? 'Google'
            : (isMeta ? 'Meta Ads' : (l.source || 'Landing Page'));
        const contactInfo = [l.phone, l.email].filter(Boolean).join(' · ');

        await createNotification(tenantId, {
            category,
            title: `Nueva oportunidad (${originTag}): ${l.name}`,
            body: contactInfo || `Origen: ${l.source || 'CRM'}`,
            targetView: 'pipeline',
            targetId: l.id,
            externalKey: `lead:${l.id}`,
            createdAt: l.created_at
        });
    }

    // 2. Sincronizar mensajes entrantes recientes de Facebook Messenger
    const msgRes = await pool.query(
        `SELECT m.id, m.lead_id, m.sender_name, m.body, m.created_at, l.name AS lead_name
         FROM crm_messages m
         JOIN leads l ON l.id = m.lead_id
         WHERE m.tenant_id = $1
           AND m.direction = 'inbound'
           AND m.channel = 'messenger'
         ORDER BY m.created_at DESC
         LIMIT 20`,
        [tenantId]
    );

    for (const m of msgRes.rows) {
        await createNotification(tenantId, {
            category: 'messenger',
            title: `Messenger · ${m.sender_name || m.lead_name || 'Cliente'}`,
            body: m.body || 'Nuevo mensaje entrante',
            targetView: 'conversations',
            targetId: m.lead_id,
            externalKey: `msg:${m.id}`,
            createdAt: m.created_at
        });
    }

    // 3. Sincronizar estado de conexión de Google Account si existe
    const gRes = await pool.query(
        `SELECT metadata, updated_at
         FROM tenant_integrations
         WHERE tenant_id = $1 AND provider = 'google'
         LIMIT 1`,
        [tenantId]
    );
    if (gRes.rows.length > 0) {
        const meta = gRes.rows[0].metadata || {};
        const gEmail = meta.email || 'Cuenta vinculada';
        const tsKey = gRes.rows[0].updated_at ? new Date(gRes.rows[0].updated_at).toISOString().slice(0, 16) : 'active';
        await createNotification(tenantId, {
            category: 'google',
            title: 'Google Account conectado',
            body: `Cuenta sincronizada: ${gEmail}`,
            targetView: 'launchpad',
            targetId: '',
            externalKey: `google:${tsKey}`,
            createdAt: gRes.rows[0].updated_at
        });
    }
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

// ==========================================
// 1. LISTAR NOTIFICACIONES UNIFICADAS (META + MESSENGER + GOOGLE)
// ==========================================
router.get('/', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        await syncRecentTenantNotifications(tenantId);

        const listRes = await pool.query(
            `SELECT * FROM crm_notifications
             WHERE tenant_id = $1
             ORDER BY created_at DESC
             LIMIT 40`,
            [tenantId]
        );

        const items = listRes.rows;
        const unreadItems = items.filter((n) => !n.is_read);
        const counts = {
            all: unreadItems.length,
            meta_lead: unreadItems.filter((n) => n.category === 'meta_lead').length,
            messenger: unreadItems.filter((n) => n.category === 'messenger').length,
            google: unreadItems.filter((n) => n.category === 'google').length
        };

        res.json({
            success: true,
            notifications: items,
            unreadCount: unreadItems.length,
            counts
        });
    } catch (err) {
        console.error('Error listando notificaciones:', err);
        res.status(500).json({ success: false, error: 'No se pudieron cargar las notificaciones.' });
    }
});

// ==========================================
// 2. MARCAR UNA NOTIFICACIÓN COMO LEÍDA
// ==========================================
router.patch('/:id/read', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        await ensureNotificationsSchema();

        await pool.query(
            `UPDATE crm_notifications
             SET is_read = TRUE
             WHERE id = $1 AND tenant_id = $2`,
            [req.params.id, tenantId]
        );

        res.json({ success: true });
    } catch (err) {
        console.error('Error marcando notificación como leída:', err);
        res.status(500).json({ success: false, error: 'No se pudo actualizar la notificación.' });
    }
});

// ==========================================
// 3. MARCAR TODAS COMO LEÍDAS
// ==========================================
router.post('/read-all', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        await ensureNotificationsSchema();

        await pool.query(
            `UPDATE crm_notifications
             SET is_read = TRUE
             WHERE tenant_id = $1 AND is_read = FALSE`,
            [tenantId]
        );

        res.json({ success: true });
    } catch (err) {
        console.error('Error marcando todas las notificaciones como leídas:', err);
        res.status(500).json({ success: false, error: 'No se pudieron marcar como leídas.' });
    }
});

router.createNotification = createNotification;
router.ensureNotificationsSchema = ensureNotificationsSchema;

module.exports = router;