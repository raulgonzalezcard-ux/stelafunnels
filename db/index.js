const { Pool } = require('pg');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
    console.error('ERROR: Falta la variable de entorno DATABASE_URL para PostgreSQL.');
}

const useSSL =
    process.env.DB_SSL === 'true' ||
    (connectionString && connectionString.includes('sslmode=require'));

const pool = new Pool({
    connectionString,
    ssl: useSSL ? { rejectUnauthorized: false } : false,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
});

pool.on('error', (err) => {
    console.error('Error inesperado en el pool de PostgreSQL:', err);
});

const ENCRYPTION_KEY_SOURCE =
    process.env.TOKEN_ENCRYPTION_KEY ||
    process.env.SESSION_SECRET ||
    'stelafunnels_default_32_byte_key_2026!';

const AES_KEY = crypto.createHash('sha256').update(ENCRYPTION_KEY_SOURCE).digest();

function encryptToken(plainText) {
    if (!plainText) return null;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', AES_KEY, iv);
    const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptToken(payload) {
    if (!payload) return null;
    const parts = String(payload).split(':');
    if (parts.length !== 3) return payload;
    try {
        const iv = Buffer.from(parts[0], 'hex');
        const authTag = Buffer.from(parts[1], 'hex');
        const encryptedText = Buffer.from(parts[2], 'hex');
        const decipher = crypto.createDecipheriv('aes-256-gcm', AES_KEY, iv);
        decipher.setAuthTag(authTag);
        const decrypted = Buffer.concat([decipher.update(encryptedText), decipher.final()]);
        return decrypted.toString('utf8');
    } catch (err) {
        console.error('Error al descifrar token:', err.message);
        return null;
    }
}

async function logTenantAudit(
    tenantId,
    { actorRole = 'client', actorEmail = '', action = 'updated', summary = '', changes = [] } = {}
) {
    if (!tenantId) return;
    try {
        const id = 'aud_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
        await pool.query(
            `INSERT INTO crm_tenant_audit_logs (
                id, tenant_id, actor_role, actor_email, action, summary, changes
             ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
            [
                id,
                tenantId,
                String(actorRole || 'client').trim(),
                String(actorEmail || '').trim(),
                String(action || 'updated').trim(),
                String(summary || '').trim(),
                JSON.stringify(Array.isArray(changes) ? changes : [])
            ]
        );
    } catch (err) {
        console.warn('No se pudo registrar auditoría de empresa:', err.message);
    }
}

async function ensureSuperadmin(client) {
    const email = (process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
    const rawPassword = process.env.SUPERADMIN_PASSWORD || '';
    if (!email || !rawPassword) {
        console.log('SUPERADMIN_EMAIL o SUPERADMIN_PASSWORD no configurados aún; omitiendo creación automática.');
        return;
    }

    const superTenantId = 'ten_superadmin_root';
    await client.query(
        `INSERT INTO tenants (id, name, slug, industry, subscription_status, plan_type)
         VALUES ($1, 'Stelafunnels Superadmin', 'stelafunnels-superadmin', 'platform', 'active', 'annual')
         ON CONFLICT (id) DO UPDATE SET
            subscription_status = 'active',
            plan_type = 'annual'`,
        [superTenantId]
    );

    const hashedPassword = await bcrypt.hash(rawPassword, 12);
    const existing = await client.query('SELECT id FROM users WHERE LOWER(TRIM(email)) = $1', [email]);

    if (existing.rows.length > 0) {
        await client.query(
            `UPDATE users
             SET tenant_id = $1,
                 password = $2,
                 role = 'superadmin',
                 status = 'active'
             WHERE LOWER(TRIM(email)) = $3`,
            [superTenantId, hashedPassword, email]
        );
    } else {
        const userId = 'usr_superadmin_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
        await client.query(
            `INSERT INTO users (id, tenant_id, name, email, password, role, status)
             VALUES ($1, $2, 'Super Administrador', $3, $4, 'superadmin', 'active')`,
            [userId, superTenantId, email, hashedPassword]
        );
    }

    console.log(`Superadmin verificado para ${email}`);
}

async function initDatabase() {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        await client.query(`
            CREATE TABLE IF NOT EXISTS tenants (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                slug TEXT UNIQUE NOT NULL,
                industry TEXT DEFAULT 'general',
                country TEXT DEFAULT 'ES',
                currency TEXT DEFAULT 'EUR',
                timezone TEXT DEFAULT 'Europe/Madrid',
                subscription_status TEXT DEFAULT 'active',
                plan_type TEXT DEFAULT 'annual',
                stripe_customer_id TEXT,
                stripe_subscription_id TEXT,
                current_period_end TIMESTAMPTZ,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            ALTER TABLE tenants
            ADD COLUMN IF NOT EXISTS plan_type TEXT DEFAULT 'annual',
            ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT,
            ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT,
            ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS legal_name TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS tax_id TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS phone TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS contact_email TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS website TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS address TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS city TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS postal_code TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS logo_url TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS logo_updated_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS profile_updated_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS dsa_beneficiary TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS dsa_payer TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS is_demo BOOLEAN DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS contract_years INTEGER DEFAULT 1,
            ADD COLUMN IF NOT EXISTS contract_filename TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS contract_uploaded_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS default_meta_page_id TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS default_meta_page_name TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS default_meta_ad_account_id TEXT DEFAULT '';
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS crm_tenant_contracts (
                tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
                filename TEXT NOT NULL,
                mime_type TEXT NOT NULL DEFAULT 'application/pdf',
                file_size INTEGER DEFAULT 0,
                is_test_contract BOOLEAN DEFAULT FALSE,
                file_data BYTEA NOT NULL,
                uploaded_by TEXT DEFAULT '',
                uploaded_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS crm_tenant_audit_logs (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                actor_role TEXT NOT NULL DEFAULT 'client',
                actor_email TEXT DEFAULT '',
                action TEXT NOT NULL,
                summary TEXT DEFAULT '',
                changes JSONB DEFAULT '[]'::jsonb,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                password TEXT NOT NULL,
                role TEXT DEFAULT 'admin',
                status TEXT DEFAULT 'active',
                activation_code TEXT,
                activation_code_sent_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            ALTER TABLE users
            ADD COLUMN IF NOT EXISTS activation_code TEXT,
            ADD COLUMN IF NOT EXISTS activation_code_sent_at TIMESTAMPTZ;
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS leads (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                funnel_id TEXT,
                name TEXT NOT NULL,
                email TEXT,
                phone TEXT,
                value NUMERIC DEFAULT 0,
                currency TEXT DEFAULT 'EUR',
                stage TEXT DEFAULT 'lead_entrante',
                source TEXT DEFAULT 'Web',
                status TEXT DEFAULT 'Abierto',
                tags JSONB DEFAULT '[]'::jsonb,
                custom_data JSONB DEFAULT '{}'::jsonb,
                attribution JSONB DEFAULT '{}'::jsonb,
                meta_leadgen_id TEXT UNIQUE,
                messenger_psid TEXT,
                messenger_page_id TEXT,
                last_message_at TIMESTAMPTZ,
                unread_count INTEGER DEFAULT 0,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            ALTER TABLE leads
            ADD COLUMN IF NOT EXISTS funnel_id TEXT,
            ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'EUR',
            ADD COLUMN IF NOT EXISTS tags JSONB DEFAULT '[]'::jsonb,
            ADD COLUMN IF NOT EXISTS custom_data JSONB DEFAULT '{}'::jsonb,
            ADD COLUMN IF NOT EXISTS attribution JSONB DEFAULT '{}'::jsonb,
            ADD COLUMN IF NOT EXISTS messenger_psid TEXT,
            ADD COLUMN IF NOT EXISTS messenger_page_id TEXT,
            ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS unread_count INTEGER DEFAULT 0;
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS funnels (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                slug TEXT,
                url TEXT,
                steps INTEGER DEFAULT 1,
                status TEXT DEFAULT 'Publicado',
                html_content TEXT,
                updated TEXT DEFAULT 'Hoy',
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS meta_pages (
                page_id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                page_name TEXT,
                page_access_token TEXT NOT NULL,
                is_subscribed BOOLEAN DEFAULT TRUE,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS tenant_integrations (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                provider TEXT NOT NULL,
                access_token TEXT NOT NULL,
                refresh_token TEXT,
                expires_at TIMESTAMPTZ,
                metadata JSONB DEFAULT '{}'::jsonb,
                updated_at TIMESTAMPTZ DEFAULT NOW(),
                UNIQUE(tenant_id, provider)
            );
        `);

        await client.query(`
            ALTER TABLE tenant_integrations
            ADD COLUMN IF NOT EXISTS refresh_token TEXT,
            ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb,
            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS custom_values (
                id SERIAL PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                key TEXT NOT NULL,
                label TEXT NOT NULL,
                value TEXT,
                folder TEXT DEFAULT 'General',
                updated_at TIMESTAMPTZ DEFAULT NOW(),
                UNIQUE(tenant_id, key)
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS crm_objects (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                key TEXT NOT NULL,
                name_singular TEXT NOT NULL,
                name_plural TEXT NOT NULL,
                description TEXT DEFAULT '',
                is_standard BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                UNIQUE(tenant_id, key)
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS crm_object_fields (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                object_id TEXT NOT NULL REFERENCES crm_objects(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                field_key TEXT NOT NULL,
                field_type TEXT NOT NULL,
                folder TEXT DEFAULT 'General',
                options JSONB DEFAULT '[]'::jsonb,
                is_required BOOLEAN DEFAULT FALSE,
                placeholder TEXT DEFAULT '',
                created_at TIMESTAMPTZ DEFAULT NOW(),
                UNIQUE(tenant_id, object_id, field_key)
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS crm_sites (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                slug TEXT UNIQUE NOT NULL,
                offer_purpose TEXT DEFAULT '',
                status TEXT DEFAULT 'published',
                design_config JSONB DEFAULT '{}'::jsonb,
                content_config JSONB DEFAULT '{}'::jsonb,
                form_fields JSONB DEFAULT '[]'::jsonb,
                views_count INTEGER DEFAULT 0,
                leads_count INTEGER DEFAULT 0,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            ALTER TABLE tenants
            ADD COLUMN IF NOT EXISTS sites_templates_seeded BOOLEAN DEFAULT FALSE;
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS crm_site_catalogs (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                description TEXT DEFAULT '',
                is_default BOOLEAN DEFAULT FALSE,
                sort_order INTEGER DEFAULT 0,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            ALTER TABLE crm_sites
            ADD COLUMN IF NOT EXISTS catalog_id TEXT REFERENCES crm_site_catalogs(id) ON DELETE SET NULL,
            ADD COLUMN IF NOT EXISTS template_key TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS is_standard_template BOOLEAN DEFAULT FALSE;
        `);

        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_site_catalogs_tenant_id ON crm_site_catalogs(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_sites_catalog_id ON crm_sites(catalog_id);`);

        await client.query(`
            CREATE TABLE IF NOT EXISTS site_assets (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                filename TEXT,
                mime_type TEXT,
                file_data BYTEA NOT NULL,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS crm_ad_campaigns (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                site_id TEXT REFERENCES crm_sites(id) ON DELETE SET NULL,
                ad_account_id TEXT NOT NULL,
                page_id TEXT NOT NULL,
                page_name TEXT,
                meta_campaign_id TEXT,
                meta_adset_id TEXT,
                meta_creative_id TEXT,
                meta_ad_id TEXT,
                meta_video_id TEXT,
                name TEXT NOT NULL,
                objective TEXT DEFAULT 'OUTCOME_LEADS',
                special_ad_category TEXT DEFAULT 'NONE',
                daily_budget NUMERIC DEFAULT 10,
                currency TEXT DEFAULT 'EUR',
                status TEXT DEFAULT 'PAUSED',
                landing_url TEXT NOT NULL,
                cta_type TEXT DEFAULT 'LEARN_MORE',
                primary_text TEXT,
                headline TEXT,
                description TEXT,
                location_label TEXT,
                advertiser_name TEXT,
                metrics JSONB DEFAULT '{}'::jsonb,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            ALTER TABLE crm_ad_campaigns
            ADD COLUMN IF NOT EXISTS payment_method_label TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS payment_account_name TEXT DEFAULT '',
            ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMPTZ;
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS crm_workflows (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                rule_key TEXT NOT NULL,
                name TEXT NOT NULL,
                description TEXT DEFAULT '',
                trigger_type TEXT DEFAULT 'form_submitted',
                action_type TEXT DEFAULT 'send_email_lead',
                is_active BOOLEAN DEFAULT TRUE,
                config JSONB DEFAULT '{}'::jsonb,
                runs_count INTEGER DEFAULT 0,
                last_run_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW(),
                UNIQUE(tenant_id, rule_key)
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS crm_workflow_logs (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                workflow_id TEXT REFERENCES crm_workflows(id) ON DELETE CASCADE,
                lead_id TEXT,
                recipient TEXT,
                subject TEXT,
                status TEXT DEFAULT 'sent',
                error_message TEXT,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`
            CREATE TABLE IF NOT EXISTS crm_messages (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
                lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
                direction TEXT NOT NULL DEFAULT 'outbound',
                channel TEXT NOT NULL DEFAULT 'note',
                sender_name TEXT DEFAULT '',
                subject TEXT DEFAULT '',
                body TEXT NOT NULL,
                external_id TEXT,
                status TEXT DEFAULT 'sent',
                error_message TEXT,
                metadata JSONB DEFAULT '{}'::jsonb,
                created_at TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await client.query(`CREATE INDEX IF NOT EXISTS idx_users_tenant_id ON users(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_leads_tenant_id ON leads(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_leads_created_at ON leads(created_at DESC);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_leads_messenger_psid ON leads(tenant_id, messenger_page_id, messenger_psid);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_funnels_tenant_id ON funnels(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_meta_pages_tenant_id ON meta_pages(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_objects_tenant_id ON crm_objects(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_object_fields_tenant_id ON crm_object_fields(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_object_fields_object_id ON crm_object_fields(object_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_sites_tenant_id ON crm_sites(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_sites_slug ON crm_sites(slug);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_site_assets_tenant_id ON site_assets(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_ad_campaigns_tenant_id ON crm_ad_campaigns(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_workflows_tenant_id ON crm_workflows(tenant_id);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_workflow_logs_tenant_id ON crm_workflow_logs(tenant_id, created_at DESC);`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_messages_tenant_lead ON crm_messages(tenant_id, lead_id, created_at ASC);`);
        await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_messages_external_unique ON crm_messages(tenant_id, external_id) WHERE external_id IS NOT NULL;`);
        await client.query(`CREATE INDEX IF NOT EXISTS idx_crm_tenant_audit_logs_tenant ON crm_tenant_audit_logs(tenant_id, created_at DESC);`);

        await ensureSuperadmin(client);

        await client.query('COMMIT');
        console.log('Esquema PostgreSQL multi-tenant inicializado.');
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('Error inicializando esquema PostgreSQL:', err);
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    pool,
    initDatabase,
    encryptToken,
    decryptToken,
    logTenantAudit
};