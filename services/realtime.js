const { pool } = require('../db');

const clientsByTenant = new Map();
let listenerClient = null;
let listenerStarting = false;
let reconnectTimer = null;

function publishTenantEvent(tenantId, type, payload = {}) {
    if (!tenantId || !type) return;
    const clients = clientsByTenant.get(String(tenantId));
    if (!clients || clients.size === 0) return;

    const frame = `event: ${type}\ndata: ${JSON.stringify({ ...payload, type, ts: Date.now() })}\n\n`;
    for (const res of Array.from(clients)) {
        try {
            res.write(frame);
        } catch (err) {
            clients.delete(res);
        }
    }
    if (clients.size === 0) {
        clientsByTenant.delete(String(tenantId));
    }
}

function attachClient(req, res, tenantId) {
    const key = String(tenantId);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
    }

    if (!clientsByTenant.has(key)) {
        clientsByTenant.set(key, new Set());
    }
    const bucket = clientsByTenant.get(key);
    bucket.add(res);

    try {
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
    } catch (e) {}

    const heartbeat = setInterval(() => {
        try {
            res.write(': ping\n\n');
        } catch (e) {
            clearInterval(heartbeat);
            bucket.delete(res);
        }
    }, 20000);

    req.on('close', () => {
        clearInterval(heartbeat);
        bucket.delete(res);
        if (bucket.size === 0) {
            clientsByTenant.delete(key);
        }
    });
}

async function ensureRealtimeDbTriggers() {
    await pool.query(`
        CREATE OR REPLACE FUNCTION stela_notify_realtime() RETURNS trigger AS $$
        DECLARE
            target_tenant TEXT;
            target_id TEXT;
            ev_type TEXT;
        BEGIN
            BEGIN
                ev_type := COALESCE(TG_ARGV[0], 'update');
                IF TG_OP = 'DELETE' THEN
                    target_tenant := OLD.tenant_id;
                    target_id := OLD.id;
                ELSE
                    target_tenant := NEW.tenant_id;
                    target_id := NEW.id;
                END IF;

                IF target_tenant IS NOT NULL THEN
                    PERFORM pg_notify(
                        'stela_realtime',
                        json_build_object(
                            'tenantId', target_tenant,
                            'type', ev_type,
                            'op', TG_OP,
                            'id', target_id
                        )::text
                    );
                END IF;
            EXCEPTION WHEN OTHERS THEN
                NULL;
            END;
            IF TG_OP = 'DELETE' THEN
                RETURN OLD;
            END IF;
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
    `);

    await pool.query(`
        DO $$
        BEGIN
            IF to_regclass('public.leads') IS NOT NULL THEN
                DROP TRIGGER IF EXISTS trg_stela_realtime_leads ON leads;
                CREATE TRIGGER trg_stela_realtime_leads
                AFTER INSERT OR UPDATE OR DELETE ON leads
                FOR EACH ROW EXECUTE FUNCTION stela_notify_realtime('lead_changed');
            END IF;

            IF to_regclass('public.crm_messages') IS NOT NULL THEN
                DROP TRIGGER IF EXISTS trg_stela_realtime_messages ON crm_messages;
                CREATE TRIGGER trg_stela_realtime_messages
                AFTER INSERT ON crm_messages
                FOR EACH ROW EXECUTE FUNCTION stela_notify_realtime('message');
            END IF;

            IF to_regclass('public.crm_notifications') IS NOT NULL THEN
                DROP TRIGGER IF EXISTS trg_stela_realtime_notifications ON crm_notifications;
                CREATE TRIGGER trg_stela_realtime_notifications
                AFTER INSERT ON crm_notifications
                FOR EACH ROW EXECUTE FUNCTION stela_notify_realtime('notification');
            END IF;
        END $$;
    `);
}

function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        startPgListener().catch(() => {});
    }, 5000);
}

async function startPgListener() {
    if (listenerStarting || listenerClient) return;
    listenerStarting = true;

    try {
        await ensureRealtimeDbTriggers();
        const client = await pool.connect();
        listenerClient = client;

        client.on('notification', (msg) => {
            if (msg.channel !== 'stela_realtime' || !msg.payload) return;
            try {
                const data = JSON.parse(msg.payload);
                if (data && data.tenantId && data.type) {
                    publishTenantEvent(data.tenantId, data.type, data);
                }
            } catch (e) {}
        });

        const cleanup = () => {
            if (listenerClient === client) {
                listenerClient = null;
            }
            try {
                client.release(true);
            } catch (e) {}
            scheduleReconnect();
        };

        client.on('error', (err) => {
            console.warn('Aviso reconectando canal realtime PostgreSQL:', err.message);
            cleanup();
        });
        client.on('end', cleanup);

        await client.query('LISTEN stela_realtime');
        console.log('Canal en tiempo real (SSE + PostgreSQL LISTEN) activo.');
    } catch (err) {
        console.warn('No se pudo iniciar listener realtime (se reintentará):', err.message);
        scheduleReconnect();
    } finally {
        listenerStarting = false;
    }
}

function initRealtime() {
    startPgListener().catch(() => {});
}

module.exports = {
    attachClient,
    publishTenantEvent,
    initRealtime,
    ensureRealtimeDbTriggers
};