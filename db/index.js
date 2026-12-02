const { Pool } = require('pg');
const crypto = require('crypto');

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false
});

pool.on('error', (err) => {
    console.error('Error en PostgreSQL:', err);
});

function getEncryptionKey() {
    const rawKey = process.env.TOKEN_ENCRYPTION_KEY || process.env.SESSION_SECRET || 'stelafunnels_fallback_key';
    return crypto.createHash('sha256').update(rawKey).digest();
}

function encryptToken(plainText) {
    if (!plainText) return null;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
    let encrypted = cipher.update(plainText, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag().toString('hex');
    return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

function decryptToken(cipherText) {
    if (!cipherText) return null;
    const parts = cipherText.split(':');
    if (parts.length !== 3) return cipherText;
    const [ivHex, authTagHex, encrypted] = parts;
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
}

async function initDatabase() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS tenants (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            slug TEXT UNIQUE,
            industry TEXT DEFAULT 'general',
            country TEXT DEFAULT 'ES',
            currency TEXT DEFAULT 'EUR',
            timezone TEXT DEFAULT 'Europe/Madrid',
            language TEXT DEFAULT 'es',
            stripe_customer_id TEXT,
            stripe_subscription_id TEXT,
            subscription_status TEXT DEFAULT 'active',
            plan TEXT DEFAULT 'pro',
            created_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            role TEXT DEFAULT 'admin',
            status TEXT DEFAULT 'active',
            created_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS tenant_integrations (
            tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            provider TEXT NOT NULL,
            access_token TEXT NOT NULL,
            refresh_token TEXT,
            ad_account_id TEXT,
            pixel_id TEXT,
            updated_at TIMESTAMPTZ DEFAULT NOW(),
            PRIMARY KEY (tenant_id, provider)
        );

        CREATE TABLE IF NOT EXISTS meta_pages (
            page_id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            page_name TEXT,
            page_access_token TEXT NOT NULL,
            is_subscribed BOOLEAN DEFAULT TRUE,
            updated_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS funnels (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            slug TEXT,
            url TEXT NOT NULL,
            steps INTEGER DEFAULT 1,
            html_content TEXT,
            status TEXT DEFAULT 'published',
            updated TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS leads (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            user_id TEXT,
            funnel_id TEXT,
            name TEXT NOT NULL,
            email TEXT,
            phone TEXT,
            value NUMERIC(12, 2) DEFAULT 0,
            currency TEXT DEFAULT 'EUR',
            stage TEXT DEFAULT 'lead_entrante',
            source TEXT DEFAULT 'Directo',
            status TEXT DEFAULT 'Abierto',
            tags JSONB DEFAULT '[]'::jsonb,
            custom_data JSONB DEFAULT '{}'::jsonb,
            attribution JSONB DEFAULT '{}'::jsonb,
            meta_leadgen_id TEXT UNIQUE,
            created_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS custom_values (
            id SERIAL PRIMARY KEY,
            tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            key TEXT NOT NULL,
            label TEXT NOT NULL,
            value TEXT DEFAULT '',
            folder TEXT DEFAULT 'General',
            UNIQUE (tenant_id, key)
        );

        CREATE TABLE IF NOT EXISTS custom_fields (
            id SERIAL PRIMARY KEY,
            tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            entity TEXT NOT NULL,
            field_key TEXT NOT NULL,
            label TEXT NOT NULL,
            field_type TEXT DEFAULT 'text',
            folder TEXT DEFAULT 'General',
            options JSONB DEFAULT '[]'::jsonb,
            UNIQUE (tenant_id, entity, field_key)
        );

        CREATE TABLE IF NOT EXISTS campaigns (
            id TEXT PRIMARY KEY,
            tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
            meta_campaign_id TEXT UNIQUE,
            name TEXT NOT NULL,
            funnel_id TEXT,
            objective TEXT,
            daily_budget NUMERIC(12, 2) DEFAULT 0,
            status TEXT DEFAULT 'PAUSED',
            metrics JSONB DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_leads_tenant_created ON leads(tenant_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_funnels_tenant ON funnels(tenant_id);
        CREATE INDEX IF NOT EXISTS idx_meta_pages_tenant ON meta_pages(tenant_id);
    `);

    console.log('Esquema PostgreSQL multi-tenant inicializado.');
}

module.exports = {
    pool,
    initDatabase,
    encryptToken,
    decryptToken
};