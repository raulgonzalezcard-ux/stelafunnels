require('dotenv').config();

const express = require('express');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);

const { pool, initDatabase, encryptToken, logTenantAudit } = require('./db');
const notificationsRoutes = require('./routes/notifications');
const { createNotification } = notificationsRoutes;
const { attachClient, initRealtime } = require('./services/realtime');

const app = express();
const PORT = process.env.PORT || 3000;
const META_API_VERSION = process.env.META_API_VERSION || 'v25.0';

const SESSION_MAX_AGE_DAYS = 365;
const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
const SESSION_TTL_SECONDS = SESSION_MAX_AGE_DAYS * 24 * 60 * 60;

const SECTOR_SLUGS = {
    real_estate: 'Inmobiliaria',
    legal_consulting: 'Juridico',
    aesthetic_beauty: 'Bienestar',
    education_coaching: 'Formacion',
    local_services: 'Construccion',
    health_clinic: 'Dental',
    general: 'General'
};

const COMPANY_FIELD_LABELS = {
    name: 'Nombre Comercial',
    legal_name: 'Razón Social Legal',
    tax_id: 'CIF / NIF',
    phone: 'Teléfono Comercial',
    contact_email: 'Correo de Contacto',
    website: 'Sitio Web',
    address: 'Dirección Fiscal',
    city: 'Ciudad / Municipio',
    postal_code: 'Código Postal',
    country: 'País',
    currency: 'Moneda',
    timezone: 'Zona Horaria',
    logo_url: 'Logotipo de Empresa',
    dsa_beneficiary: 'Beneficiario DSA',
    dsa_payer: 'Pagador DSA'
};

function buildTenantHomePath(industry, tenantId) {
    const slug = SECTOR_SLUGS[industry] || 'General';
    return `/${encodeURIComponent(slug)}/${encodeURIComponent(tenantId)}/mod_dashboard`;
}

function resolveDisplayName(row) {
    if (row.role === 'superadmin') return row.name || 'Super Administrador';
    return row.tenant_name || row.name || 'Mi Empresa';
}

app.set('trust proxy', 1);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: true, credentials: true }));

app.use(express.json({
    limit: '15mb',
    verify: (req, res, buf) => {
        req.rawBody = buf;
    }
}));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

app.use(session({
    name: 'stela.sid',
    store: new pgSession({
        pool,
        tableName: 'user_sessions',
        createTableIfMissing: true,
        ttl: SESSION_TTL_SECONDS,
        pruneSessionInterval: 60 * 60
    }),
    secret: process.env.SESSION_SECRET || 'stelafunnels_secure_production_key_2026',
    resave: false,
    saveUninitialized: false,
    rolling: true,
    proxy: true,
    cookie: {
        secure: 'auto',
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: SESSION_MAX_AGE_MS
    }
}));

const logoUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml', 'image/gif'];
        if (allowed.includes((file.mimetype || '').toLowerCase())) {
            return cb(null, true);
        }
        return cb(new Error('Formato no permitido. Usa PNG, JPG, WEBP o SVG (máx. 5 MB).'));
    }
});

function signOAuthState(payload) {
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto
        .createHmac('sha256', process.env.SESSION_SECRET || 'stelafunnels_secure_production_key_2026')
        .update(data)
        .digest('base64url');
    return `${data}.${sig}`;
}

function verifyOAuthState(state) {
    if (!state || !state.includes('.')) return null;
    const [data, sig] = state.split('.');
    const expected = crypto
        .createHmac('sha256', process.env.SESSION_SECRET || 'stelafunnels_secure_production_key_2026')
        .update(data)
        .digest('base64url');
    if (sig !== expected) return null;
    try {
        return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    } catch {
        return null;
    }
}

function getBaseUrl(req) {
    return (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

function sanitizeReturnPath(rawPath) {
    if (typeof rawPath !== 'string') return '/mod_login';
    const trimmed = rawPath.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/mod_login';
    const clean = trimmed.split('?')[0].split('#')[0] || '/mod_login';
    return clean === '/' ? '/mod_login' : clean;
}

function extractTenantFromUrlPath(rawPath) {
    const parts = String(rawPath || '').split('/').filter(Boolean);
    if (parts.length >= 2) {
        const candidate = decodeURIComponent(parts[1]);
        if (/^ten_[a-zA-Z0-9_-]+$/.test(candidate)) return candidate;
    }
    return null;
}

function normalizeTenantId(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return /^ten_[a-zA-Z0-9_-]+$/.test(trimmed) ? trimmed : null;
}

function getExpectedTenantContext(req) {
    let expectedTenantId = normalizeTenantId(req.query.expectedTenantId);
    let returnPath = req.query.returnPath ? sanitizeReturnPath(req.query.returnPath) : null;

    const referer = req.get('referer') || '';
    if (referer) {
        try {
            const refUrl = new URL(referer);
            const refPath = sanitizeReturnPath(refUrl.pathname);
            if (!returnPath && refPath !== '/mod_login') returnPath = refPath;
            if (!expectedTenantId) expectedTenantId = extractTenantFromUrlPath(refPath);
        } catch {}
    }

    return {
        expectedTenantId,
        returnPath: returnPath || '/mod_login'
    };
}

function getCookieDomainForReq(req) {
    const host = (req.hostname || '').toLowerCase();
    if (host === 'stelafunnels.com' || host.endsWith('.stelafunnels.com')) {
        return '.stelafunnels.com';
    }
    return undefined;
}

function applySessionCookieDomain(req) {
    const domain = getCookieDomainForReq(req);
    if (domain && req.session && req.session.cookie) {
        req.session.cookie.domain = domain;
    }
}

function clearClientSession(req, res, payload) {
    if (!req.session) return res.json(payload);
    delete req.session.user;
    if (!req.session.superadminUser) {
        const domain = getCookieDomainForReq(req);
        return req.session.destroy(() => {
            res.clearCookie('stela.sid', { path: '/', ...(domain ? { domain } : {}) });
            res.clearCookie('connect.sid', { path: '/' });
            res.json(payload);
        });
    }
    applySessionCookieDomain(req);
    return req.session.save(() => res.json(payload));
}

const requireAuth = (req, res, next) => {
    if (req.session && req.session.user && req.session.user.tenantId) {
        if (req.session.user.status === 'suspended') {
            return res.status(403).json({ success: false, suspended: true, error: 'Cuenta suspendida.' });
        }
        if (req.session.user.status === 'pending') {
            return res.status(403).json({ success: false, pending: true, error: 'Cuenta pendiente de aprobación y código de activación.' });
        }
        return next();
    }
    return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
};

app.get('/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.status(200).json({ status: 'ok', service: 'stelafunnels', timestamp: new Date().toISOString() });
    } catch (err) {
        res.status(500).json({ status: 'error', error: 'Database unavailable' });
    }
});

app.get('/api/google/status', requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT metadata, updated_at
             FROM tenant_integrations
             WHERE tenant_id = $1 AND provider = 'google'
             LIMIT 1`,
            [req.session.user.tenantId]
        );
        if (result.rows.length === 0) {
            return res.json({ success: true, connected: false });
        }
        const meta = result.rows[0].metadata || {};
        res.json({
            success: true,
            connected: true,
            email: meta.email || '',
            name: meta.name || '',
            picture: meta.picture || '',
            updatedAt: result.rows[0].updated_at || null
        });
    } catch (err) {
        console.error('Error consultando estado Google:', err);
        res.status(500).json({ success: false, connected: false });
    }
});

app.post('/api/auth/register', async (req, res) => {
    const client = await pool.connect();
    try {
        const { email, password, name, industry, country, currency, timezone } = req.body;
        if (!email || !password) {
            return res.status(400).json({ success: false, error: 'Correo y contraseña obligatorios.' });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const existing = await client.query('SELECT id FROM users WHERE LOWER(TRIM(email)) = $1', [normalizedEmail]);
        if (existing.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'El correo ya está registrado. Inicia sesión.' });
        }

        await client.query('BEGIN');

        const tenantId = 'ten_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
        const userId = 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
        const companyName = (name || 'Mi Empresa').trim();
        const finalIndustry = (industry || 'general').trim();
        const slug = companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + tenantId.slice(-4);
        const hashedPassword = await bcrypt.hash(password, 12);

        await client.query(
            `INSERT INTO tenants (id, name, slug, industry, country, currency, timezone, contact_email, subscription_status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')`,
            [tenantId, companyName, slug, finalIndustry, country || 'ES', currency || 'EUR', timezone || 'Europe/Madrid', normalizedEmail]
        );

        await client.query(
            `INSERT INTO users (id, tenant_id, name, email, password, role, status)
             VALUES ($1, $2, $3, $4, $5, 'admin', 'pending')`,
            [userId, tenantId, companyName, normalizedEmail, hashedPassword]
        );

        await client.query(
            `INSERT INTO custom_values (tenant_id, key, label, value, folder) VALUES
             ($1, 'nombre_de_negocio', 'Nombre de Negocio', $2, 'Empresa'),
             ($1, 'correo_empresa', 'Correo Empresa', $3, 'Empresa')`,
            [tenantId, companyName, normalizedEmail]
        );

        await client.query('COMMIT');

        await logTenantAudit(tenantId, {
            actorRole: 'client',
            actorEmail: normalizedEmail,
            action: 'tenant_registered',
            summary: `Solicitud de alta web registrada para "${companyName}".`
        });

        return res.status(201).json({
            success: true,
            pending: true,
            tenantId,
            industry: finalIndustry,
            email: normalizedEmail,
            message: 'Solicitud registrada. Tu cuenta está en espera de firma de contrato y aprobación del administrador.'
        });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Error en registro:', error);
        res.status(500).json({ success: false, error: 'Error interno al registrar el usuario.' });
    } finally {
        client.release();
    }
});

app.post('/api/auth/login', async (req, res) => {
    try {
        const { email, password, expectedTenantId } = req.body;
        if (!email || !password) {
            return res.status(400).json({ success: false, error: 'Ingresa correo y contraseña.' });
        }

        const targetTenantId = normalizeTenantId(expectedTenantId);

        const result = await pool.query(
            `SELECT u.*, t.industry, t.currency, t.subscription_status, t.name AS tenant_name, t.logo_url
             FROM users u
             JOIN tenants t ON t.id = u.tenant_id
             WHERE LOWER(TRIM(u.email)) = $1`,
            [email.trim().toLowerCase()]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ success: false, error: 'Credenciales inválidas.' });
        }

        const user = result.rows[0];
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(401).json({ success: false, error: 'Credenciales inválidas.' });
        }

        if (targetTenantId && user.role !== 'superadmin' && user.tenant_id !== targetTenantId) {
            return res.status(403).json({
                success: false,
                wrongTenant: true,
                error: 'Acceso denegado. Esta cuenta no corresponde al ID de CRM de este enlace. Ingresa desde la URL asignada a tu empresa.'
            });
        }

        if (user.status === 'suspended' || user.subscription_status === 'suspended') {
            return res.status(403).json({
                success: false,
                suspended: true,
                error: 'Esta cuenta está pausada. Contacta con soporte.'
            });
        }

        if (user.role !== 'superadmin' && (user.status === 'pending' || user.subscription_status === 'pending')) {
            if (user.activation_code) {
                return res.status(403).json({
                    success: false,
                    needsActivation: true,
                    tenantId: user.tenant_id,
                    industry: user.industry || 'general',
                    email: user.email,
                    error: 'Tu cuenta fue aprobada. Ingresa el código de verificación enviado a tu correo para activar el acceso.'
                });
            }
            return res.status(403).json({
                success: false,
                pending: true,
                tenantId: user.tenant_id,
                industry: user.industry || 'general',
                email: user.email,
                error: 'Tu cuenta está en espera de firma de contrato y aprobación. Cuando sea aprobada recibirás tu enlace y código de verificación por correo.'
            });
        }

        if (user.role === 'superadmin') {
            return res.status(403).json({ success: false, error: 'Usa la consola /superadmin.html para acceder como SuperAdmin.' });
        }

        const displayName = resolveDisplayName(user);
        req.session.user = {
            id: user.id,
            tenantId: user.tenant_id,
            name: displayName,
            companyName: user.tenant_name || user.name,
            logoUrl: user.logo_url || '',
            email: user.email,
            industry: user.industry || 'general',
            currency: user.currency || 'EUR',
            role: user.role,
            status: user.status
        };

        applySessionCookieDomain(req);
        req.session.save(() => {
            res.json({
                success: true,
                message: '¡Bienvenido de nuevo!',
                user: req.session.user,
                redirectPath: user.role === 'superadmin' ? '/superadmin.html' : buildTenantHomePath(user.industry, user.tenant_id)
            });
        });
    } catch (error) {
        console.error('Error en login:', error);
        res.status(500).json({ success: false, error: 'Error interno al procesar el ingreso.' });
    }
});

app.post('/api/auth/verify-activation', async (req, res) => {
    const client = await pool.connect();
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const rawCode = String(req.body.code || '').replace(/\D/g, '');
        const targetTenantId = normalizeTenantId(req.body.expectedTenantId);

        if (!email || !rawCode) {
            return res.status(400).json({ success: false, error: 'Ingresa tu correo y el código de verificación de 6 dígitos.' });
        }

        const result = await client.query(
            `SELECT u.*, t.industry, t.currency, t.subscription_status, t.name AS tenant_name, t.logo_url
             FROM users u
             JOIN tenants t ON t.id = u.tenant_id
             WHERE LOWER(TRIM(u.email)) = $1`,
            [email]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'No encontramos ninguna cuenta con ese correo.' });
        }

        const user = result.rows[0];

        if (targetTenantId && user.role !== 'superadmin' && user.tenant_id !== targetTenantId) {
            return res.status(403).json({
                success: false,
                wrongTenant: true,
                error: 'Acceso denegado. Este correo no corresponde al ID de CRM de este enlace.'
            });
        }

        if (user.status === 'suspended' || user.subscription_status === 'suspended') {
            return res.status(403).json({ success: false, error: 'Esta cuenta está suspendida. Contacta con soporte.' });
        }

        if (user.status === 'active' && user.subscription_status === 'active') {
            return res.status(400).json({
                success: false,
                alreadyActive: true,
                error: 'Tu cuenta ya está activa. Puedes iniciar sesión normalmente con tu correo y contraseña.'
            });
        }

        const storedCode = String(user.activation_code || '').replace(/\D/g, '');
        if (!storedCode) {
            return res.status(403).json({
                success: false,
                pending: true,
                tenantId: user.tenant_id,
                industry: user.industry || 'general',
                error: 'Tu cuenta aún está pendiente de aprobación del contrato por el administrador. Aún no se ha emitido un código.'
            });
        }

        if (storedCode !== rawCode) {
            return res.status(400).json({ success: false, error: 'Código de verificación incorrecto. Comprueba los 6 dígitos enviados a tu correo e inténtalo de nuevo.' });
        }

        await client.query('BEGIN');

        await client.query(
            `UPDATE tenants
             SET subscription_status = 'active',
                 plan_type = COALESCE(plan_type, 'annual'),
                 current_period_end = COALESCE(current_period_end, NOW() + INTERVAL '1 year')
             WHERE id = $1`,
            [user.tenant_id]
        );

        await client.query(
            `UPDATE users
             SET status = 'active',
                 activation_code = NULL
             WHERE tenant_id = $1`,
            [user.tenant_id]
        );

        await client.query('COMMIT');

        await logTenantAudit(user.tenant_id, {
            actorRole: 'client',
            actorEmail: user.email,
            action: 'account_activated',
            summary: 'Cliente validó el código de 6 dígitos y activó su cuenta.'
        });

        const displayName = resolveDisplayName(user);
        req.session.user = {
            id: user.id,
            tenantId: user.tenant_id,
            name: displayName,
            companyName: user.tenant_name || user.name,
            logoUrl: user.logo_url || '',
            email: user.email,
            industry: user.industry || 'general',
            currency: user.currency || 'EUR',
            role: user.role,
            status: 'active'
        };

        const redirectPath = buildTenantHomePath(user.industry, user.tenant_id);

        applySessionCookieDomain(req);
        req.session.save(() => {
            res.json({
                success: true,
                message: '¡Cuenta verificada y activada! Bienvenido a Stelafunnels CRM.',
                user: req.session.user,
                redirectPath
            });
        });
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error verificando código de activación:', error);
        res.status(500).json({ success: false, error: 'Error interno al validar el código.' });
    } finally {
        client.release();
    }
});

app.get('/api/user-session', async (req, res) => {
    if (!req.session || !req.session.user) {
        return res.json({ loggedIn: false });
    }

    try {
        if (req.session.user.id) {
            const fresh = await pool.query(
                `SELECT u.name, u.email, u.role, u.status,
                        t.name AS tenant_name, t.logo_url, t.industry, t.currency, t.subscription_status
                 FROM users u
                 LEFT JOIN tenants t ON t.id = u.tenant_id
                 WHERE u.id = $1`,
                [req.session.user.id]
            );

            if (fresh.rows.length === 0) {
                return clearClientSession(req, res, { loggedIn: false, deleted: true });
            }

            const row = fresh.rows[0];
            if (row.status === 'suspended' || row.subscription_status === 'suspended') {
                return clearClientSession(req, res, { loggedIn: false, suspended: true });
            }
            if (row.role !== 'superadmin' && (row.status === 'pending' || row.subscription_status === 'pending')) {
                return res.json({ loggedIn: false, pending: true });
            }

            const displayName = resolveDisplayName(row);
            req.session.user = {
                ...req.session.user,
                name: displayName,
                companyName: row.tenant_name || row.name || req.session.user.name,
                logoUrl: row.logo_url || '',
                email: row.email || req.session.user.email,
                role: row.role || req.session.user.role,
                status: row.status || req.session.user.status,
                industry: row.industry || req.session.user.industry || 'general',
                currency: row.currency || req.session.user.currency || 'EUR'
            };
        }
    } catch (err) {
        console.error('Error sincronizando sesión:', err);
    }

    if (req.session.user.status === 'suspended') {
        return res.json({ loggedIn: false, suspended: true });
    }
    if (req.session.user.status === 'pending' && req.session.user.role !== 'superadmin') {
        return res.json({ loggedIn: false, pending: true });
    }
    return res.json({ loggedIn: true, user: req.session.user });
});

app.post('/api/logout', (req, res) => {
    clearClientSession(req, res, { success: true });
});

app.post('/api/company/logo', requireAuth, (req, res) => {
    logoUpload.single('logo')(req, res, async (uploadErr) => {
        if (uploadErr) {
            return res.status(400).json({
                success: false,
                error: uploadErr.message || 'No se pudo procesar el archivo de imagen.'
            });
        }

        if (!req.file || !req.file.buffer) {
            return res.status(400).json({
                success: false,
                error: 'No se recibió ninguna imagen. Selecciona un archivo PNG, JPG, WEBP o SVG.'
            });
        }

        try {
            const tenantId = req.session.user.tenantId;
            const assetId = 'logo_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
            const filename = (req.file.originalname || 'logo.png').slice(0, 180);
            const mimeType = req.file.mimetype || 'image/png';

            await pool.query(
                `INSERT INTO site_assets (id, tenant_id, filename, mime_type, file_data)
                 VALUES ($1, $2, $3, $4, $5)`,
                [assetId, tenantId, filename, mimeType, req.file.buffer]
            );

            const logoUrl = `/api/company/logo/${assetId}`;

            await logTenantAudit(tenantId, {
                actorRole: 'client',
                actorEmail: req.session.user.email || '',
                action: 'logo_uploaded',
                summary: `Subió nueva imagen de logotipo (${filename}, ${Math.max(1, Math.round((req.file.size || req.file.buffer.length) / 1024))} KB).`,
                changes: [{ field: 'logo_url', label: 'Archivo Logotipo', oldValue: '', newValue: filename }]
            });

            await createNotification(tenantId, {
                category: 'account',
                title: 'Logotipo de empresa actualizado',
                body: `Se cargó el archivo "${filename}" en Mi Empresa.`,
                targetView: 'company',
                targetId: ''
            });

            return res.json({
                success: true,
                assetId,
                url: logoUrl
            });
        } catch (err) {
            console.error('Error guardando logotipo en PostgreSQL:', err);
            return res.status(500).json({
                success: false,
                error: 'Error interno al guardar el logotipo en la base de datos.'
            });
        }
    });
});

app.get('/api/company/logo/:assetId', async (req, res) => {
    try {
        const assetId = String(req.params.assetId || '').trim();
        if (!assetId) return res.status(404).end();

        const result = await pool.query(
            `SELECT mime_type, file_data FROM site_assets WHERE id = $1`,
            [assetId]
        );
        if (result.rows.length === 0) {
            return res.status(404).send('Logotipo no encontrado.');
        }

        const asset = result.rows[0];
        res.setHeader('Content-Type', asset.mime_type || 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.send(asset.file_data);
    } catch (err) {
        console.error('Error sirviendo logotipo:', err);
        res.status(500).end();
    }
});

app.get('/api/company/contract', requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT filename, mime_type, file_data
             FROM crm_tenant_contracts
             WHERE tenant_id = $1`,
            [req.session.user.tenantId]
        );

        if (result.rows.length === 0) {
            return res.status(404).send('Aún no hay un contrato PDF asociado a esta cuenta.');
        }

        const doc = result.rows[0];
        const safeName = (doc.filename || 'contrato-stelafunnels.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
        const disposition = req.query.download === '1' ? 'attachment' : 'inline';

        res.setHeader('Content-Type', doc.mime_type || 'application/pdf');
        res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
        res.send(doc.file_data);
    } catch (err) {
        console.error('Error sirviendo contrato de empresa:', err);
        res.status(500).send('Error al cargar el contrato PDF.');
    }
});

app.get('/api/company/profile', requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT t.id, t.name, t.industry, t.country, t.currency, t.timezone,
                    t.legal_name, t.tax_id, t.phone, t.contact_email, t.website,
                    t.address, t.city, t.postal_code, t.logo_url, t.logo_updated_at,
                    t.profile_updated_at, t.dsa_beneficiary, t.dsa_payer,
                    t.subscription_status, t.current_period_end, t.is_demo, t.contract_years,
                    (c.tenant_id IS NOT NULL) AS has_contract,
                    c.filename AS contract_filename,
                    c.uploaded_at AS contract_uploaded_at,
                    c.is_test_contract
             FROM tenants t
             LEFT JOIN crm_tenant_contracts c ON c.tenant_id = t.id
             WHERE t.id = $1`,
            [req.session.user.tenantId]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Empresa no encontrada.' });
        }
        res.json({ success: true, company: result.rows[0] });
    } catch (err) {
        console.error('Error consultando perfil de empresa:', err);
        res.status(500).json({ success: false, error: 'Error al cargar los datos de la empresa.' });
    }
});
app.put('/api/company/profile', requireAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const body = req.body || {};

        const existingRes = await pool.query(
            `SELECT t.*, (c.tenant_id IS NOT NULL) AS has_contract
             FROM tenants t
             LEFT JOIN crm_tenant_contracts c ON c.tenant_id = t.id
             WHERE t.id = $1`,
            [tenantId]
        );

        if (existingRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Empresa no encontrada.' });
        }

        const current = existingRes.rows[0];
        const isFiscalLocked = Boolean(current.has_contract);

        const cleanName = String(body.name || '').trim();
        if (!cleanName) {
            return res.status(400).json({ success: false, error: 'El nombre comercial de la empresa es obligatorio.' });
        }

        const finalLegalName = isFiscalLocked ? String(current.legal_name || '') : String(body.legal_name || '').trim();
        const finalTaxId = isFiscalLocked ? String(current.tax_id || '') : String(body.tax_id || '').trim();

        const nextValues = {
            name: cleanName,
            legal_name: finalLegalName,
            tax_id: finalTaxId,
            phone: String(body.phone || '').trim(),
            contact_email: String(body.contact_email || '').trim(),
            website: String(body.website || '').trim(),
            address: String(body.address || '').trim(),
            city: String(body.city || '').trim(),
            postal_code: String(body.postal_code || '').trim(),
            country: String(body.country || '').trim() || current.country || 'ES',
            currency: String(body.currency || '').trim() || current.currency || 'EUR',
            timezone: String(body.timezone || '').trim() || current.timezone || 'Europe/Madrid',
            logo_url: String(body.logo_url || '').trim(),
            dsa_beneficiary: String(body.dsa_beneficiary || '').trim(),
            dsa_payer: String(body.dsa_payer || '').trim()
        };

        const changes = [];
        for (const [field, newVal] of Object.entries(nextValues)) {
            const oldVal = String(current[field] || '').trim();
            if (oldVal !== newVal) {
                changes.push({
                    field,
                    label: COMPANY_FIELD_LABELS[field] || field,
                    oldValue: oldVal,
                    newValue: newVal
                });
            }
        }

        const logoChanged = String(current.logo_url || '').trim() !== nextValues.logo_url;

        const updated = await pool.query(
            `UPDATE tenants
             SET name = $1,
                 legal_name = $2,
                 tax_id = $3,
                 phone = $4,
                 contact_email = $5,
                 website = $6,
                 address = $7,
                 city = $8,
                 postal_code = $9,
                 country = $10,
                 currency = $11,
                 timezone = $12,
                 logo_url = $13,
                 dsa_beneficiary = $14,
                 dsa_payer = $15,
                 profile_updated_at = NOW(),
                 logo_updated_at = CASE WHEN $16 THEN NOW() ELSE logo_updated_at END
             WHERE id = $17
             RETURNING id, name, industry, country, currency, timezone,
                       legal_name, tax_id, phone, contact_email, website,
                       address, city, postal_code, logo_url, logo_updated_at,
                       profile_updated_at, dsa_beneficiary, dsa_payer`,
            [
                nextValues.name,
                nextValues.legal_name,
                nextValues.tax_id,
                nextValues.phone,
                nextValues.contact_email,
                nextValues.website,
                nextValues.address,
                nextValues.city,
                nextValues.postal_code,
                nextValues.country,
                nextValues.currency,
                nextValues.timezone,
                nextValues.logo_url,
                nextValues.dsa_beneficiary,
                nextValues.dsa_payer,
                logoChanged,
                tenantId
            ]
        );

        try {
            await pool.query(
                `UPDATE users SET name = $1 WHERE tenant_id = $2 AND role = 'admin'`,
                [nextValues.name, tenantId]
            );
        } catch (userSyncErr) {
            console.warn('Aviso sincronizando nombre de usuario admin:', userSyncErr.message);
        }

        const syncValues = [
            ['nombre_de_negocio', 'Nombre de Negocio', nextValues.name],
            ['razon_social', 'Razón Social', nextValues.legal_name],
            ['cif_empresa', 'CIF / NIF', nextValues.tax_id],
            ['telefono_empresa', 'Teléfono Empresa', nextValues.phone],
            ['correo_empresa', 'Correo Empresa', nextValues.contact_email || req.session.user.email || ''],
            ['web_empresa', 'Sitio Web', nextValues.website],
            ['direccion_empresa', 'Dirección Fiscal', [nextValues.address, nextValues.postal_code, nextValues.city].filter(Boolean).join(', ')]
        ];

        try {
            for (const [key, label, value] of syncValues) {
                const upd = await pool.query(
                    `UPDATE custom_values
                     SET label = $3, value = $4
                     WHERE tenant_id = $1 AND key = $2`,
                    [tenantId, key, label, value]
                );
                if (upd.rowCount === 0) {
                    await pool.query(
                        `INSERT INTO custom_values (tenant_id, key, label, value)
                         VALUES ($1, $2, $3, $4)`,
                        [tenantId, key, label, value]
                    );
                }
            }
        } catch (syncErr) {
            console.warn('Aviso sincronizando custom_values (no crítico):', syncErr.message);
        }

        if (changes.length > 0) {
            const changedLabels = changes.map(c => c.label).join(', ');
            const actionType = changes.length === 1 && changes[0].field === 'logo_url'
                ? (nextValues.logo_url ? 'logo_updated' : 'logo_removed')
                : 'profile_updated';

            await logTenantAudit(tenantId, {
                actorRole: 'client',
                actorEmail: req.session.user.email || '',
                action: actionType,
                summary: `Cliente actualizó: ${changedLabels}.`,
                changes
            });

            await createNotification(tenantId, {
                category: 'account',
                title: 'Datos de empresa actualizados',
                body: `Cambios guardados en Mi Empresa: ${changedLabels}.`,
                targetView: 'company',
                targetId: ''
            });
        }

        const companyResp = {
            ...updated.rows[0],
            has_contract: isFiscalLocked
        };

        req.session.user.name = companyResp.name;
        req.session.user.companyName = companyResp.name;
        req.session.user.logoUrl = companyResp.logo_url || '';
        req.session.user.currency = companyResp.currency || req.session.user.currency;

        applySessionCookieDomain(req);
        req.session.save(() => {
            res.json({
                success: true,
                message: 'Datos de empresa guardados correctamente.',
                company: companyResp
            });
        });
    } catch (err) {
        console.error('Error actualizando perfil de empresa:', err);
        res.status(500).json({
            success: false,
            error: 'Error interno al guardar los datos de la empresa.',
            detail: err.message || ''
        });
    }
});

app.put('/api/company/password', requireAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const userId = req.session.user.id;
        const currentPassword = String(req.body?.currentPassword || '');
        const newPassword = String(req.body?.newPassword || '');
        const confirmPassword = String(req.body?.confirmPassword || '');

        if (!currentPassword || !newPassword || !confirmPassword) {
            return res.status(400).json({ success: false, error: 'Completa todos los campos de contraseña.' });
        }
        if (newPassword.length < 6) {
            return res.status(400).json({ success: false, error: 'La nueva contraseña debe tener al menos 6 caracteres.' });
        }
        if (newPassword !== confirmPassword) {
            return res.status(400).json({ success: false, error: 'La nueva contraseña y su confirmación no coinciden.' });
        }

        const userRes = await pool.query(
            `SELECT id, email, password FROM users WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
            [userId, tenantId]
        );
        if (userRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Usuario no encontrado.' });
        }

        const user = userRes.rows[0];
        const validCurrent = await bcrypt.compare(currentPassword, user.password);
        if (!validCurrent) {
            return res.status(400).json({
                success: false,
                error: 'La contraseña actual no es correcta. Si no la recuerdas, solicítala a administración.'
            });
        }

        const hashedNext = await bcrypt.hash(newPassword, 12);
        await pool.query(`UPDATE users SET password = $1 WHERE id = $2`, [hashedNext, user.id]);

        await logTenantAudit(tenantId, {
            actorRole: 'client',
            actorEmail: user.email || req.session.user.email || '',
            action: 'password_changed',
            summary: 'Cliente actualizó su contraseña de acceso desde Mi Empresa.'
        });

        await createNotification(tenantId, {
            category: 'account',
            title: 'Contraseña de acceso actualizada',
            body: `Se cambió correctamente la contraseña de ${user.email || 'tu cuenta'}.`,
            targetView: 'company',
            targetId: ''
        });

        res.json({
            success: true,
            message: 'Contraseña actualizada correctamente.'
        });
    } catch (err) {
        console.error('Error cambiando contraseña del cliente:', err);
        res.status(500).json({ success: false, error: 'Error interno al cambiar la contraseña.' });
    }
});

app.get('/api/funnels', requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, name, slug, url, steps, status, updated, created_at
             FROM funnels
             WHERE tenant_id = $1
             ORDER BY created_at DESC`,
            [req.session.user.tenantId]
        );
        res.json({ success: true, funnels: result.rows });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Error al consultar embudos.' });
    }
});

app.post('/api/funnels', requireAuth, async (req, res) => {
    try {
        const { id, name, url, steps, updated, html_content, slug } = req.body;
        const funnelId = id || 'fnl_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        const tenantId = req.session.user.tenantId;

        await pool.query(
            `INSERT INTO funnels (id, tenant_id, name, slug, url, steps, html_content, updated, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
             ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                slug = EXCLUDED.slug,
                url = EXCLUDED.url,
                steps = EXCLUDED.steps,
                html_content = COALESCE(EXCLUDED.html_content, funnels.html_content),
                updated = EXCLUDED.updated,
                updated_at = NOW()
             WHERE funnels.tenant_id = $2`,
            [funnelId, tenantId, name || 'Nuevo Embudo', slug || null, url || '', steps || 1, html_content || null, updated || 'Hoy']
        );

        res.json({ success: true, id: funnelId });
    } catch (err) {
        console.error('Error guardando embudo:', err);
        res.status(500).json({ success: false, error: 'Error al guardar embudo.' });
    }
});

app.get('/auth/facebook', (req, res) => {
    const appId = process.env.FACEBOOK_APP_ID;
    if (!appId) return res.status(500).send('Falta FACEBOOK_APP_ID en las variables de entorno.');

    const redirectUri = `${getBaseUrl(req)}/auth/facebook/callback`;
    const isLoggedClient = Boolean(
        req.session &&
        req.session.user &&
        req.session.user.tenantId &&
        req.session.user.role !== 'superadmin'
    );

    const referer = req.get('referer') || '';
    const { expectedTenantId, returnPath } = getExpectedTenantContext(req);
    const returnTo = referer.includes('/ads-launcher.html') ? '/ads-launcher.html' : returnPath;

    const state = signOAuthState({
        mode: isLoggedClient ? 'connect' : 'login',
        tenantId: isLoggedClient ? req.session.user.tenantId : null,
        userId: isLoggedClient ? req.session.user.id : null,
        expectedTenantId: isLoggedClient ? null : expectedTenantId,
        returnTo,
        ts: Date.now()
    });

    const configId = process.env.META_CONFIG_ID || '1106994318746806';

    const params = new URLSearchParams({
        client_id: appId,
        redirect_uri: redirectUri,
        state,
        response_type: 'code'
    });

    if (configId) {
        params.set('config_id', configId);
        params.set('override_default_response_type', 'true');
    } else {
        const baseScopes = [
            'pages_show_list',
            'pages_read_engagement',
            'leads_retrieval',
            'pages_manage_metadata',
            'pages_manage_posts',
            'pages_messaging',
            'ads_management',
            'ads_read',
            'business_management'
        ];
        params.set('scope', process.env.META_OAUTH_SCOPES || baseScopes.join(','));
    }

    res.redirect(`https://www.facebook.com/${META_API_VERSION}/dialog/oauth?${params.toString()}`);
});

app.get('/auth/facebook/callback', async (req, res) => {
    const { code, error, state } = req.query;
    const verifiedState = verifyOAuthState(state) || {};
    const expectedTenantId = normalizeTenantId(verifiedState.expectedTenantId);
    const returnPath = sanitizeReturnPath(verifiedState.returnTo || '/mod_login');

    if (error || !code) return res.redirect(`${returnPath}?error=meta_auth_failed`);

    const client = await pool.connect();

    try {
        const appId = process.env.FACEBOOK_APP_ID;
        const appSecret = process.env.FACEBOOK_APP_SECRET;
        const redirectUri = `${getBaseUrl(req)}/auth/facebook/callback`;

        const tokenUrl =
            `https://graph.facebook.com/${META_API_VERSION}/oauth/access_token` +
            `?client_id=${appId}&redirect_uri=${encodeURIComponent(redirectUri)}` +
            `&client_secret=${appSecret}&code=${code}`;

        const response = await fetch(tokenUrl);
        const data = await response.json();
        if (data.error || !data.access_token) {
            console.error('Error token Meta:', data.error);
            return res.redirect(`${returnPath}?error=meta_token_failed`);
        }

        const llUrl =
            `https://graph.facebook.com/${META_API_VERSION}/oauth/access_token` +
            `?grant_type=fb_exchange_token&client_id=${appId}` +
            `&client_secret=${appSecret}&fb_exchange_token=${data.access_token}`;

        const llResp = await fetch(llUrl);
        const llData = await llResp.json();
        const finalToken = llData.access_token || data.access_token;

        if (verifiedState.mode === 'connect' && verifiedState.tenantId) {
            await client.query(
                `INSERT INTO tenant_integrations (tenant_id, provider, access_token, updated_at)
                 VALUES ($1, 'meta', $2, NOW())
                 ON CONFLICT (tenant_id, provider) DO UPDATE SET
                    access_token = EXCLUDED.access_token,
                    updated_at = NOW()`,
                [verifiedState.tenantId, encryptToken(finalToken)]
            );
            const dest = verifiedState.returnTo === '/ads-launcher.html' ? '/ads-launcher.html' : returnPath;
            return res.redirect(`${dest}?success=meta_connected`);
        }

        const profileResp = await fetch(
            `https://graph.facebook.com/${META_API_VERSION}/me?fields=id,name,email,picture.type(large)&access_token=${encodeURIComponent(finalToken)}`
        );
        const fbProfile = await profileResp.json();
        if (fbProfile.error || !fbProfile.id) {
            console.error('Error perfil Meta:', fbProfile.error);
            return res.redirect(`${returnPath}?error=meta_profile_failed`);
        }

        const normalizedEmail = (
            fbProfile.email || `fb_${fbProfile.id}@facebook.stelafunnels.local`
        ).trim().toLowerCase();
        const displayName = (fbProfile.name || 'Empresa Stelafunnels').trim();
        const pictureUrl = fbProfile.picture?.data?.url || null;

        const existing = await client.query(
            `SELECT u.*, t.industry, t.currency, t.subscription_status, t.name AS tenant_name, t.logo_url
             FROM users u JOIN tenants t ON t.id = u.tenant_id
             WHERE LOWER(TRIM(u.email)) = $1`,
            [normalizedEmail]
        );

        let sessionUser;
        if (existing.rows.length > 0) {
            const u = existing.rows[0];
            if (u.role === 'superadmin') {
                return res.redirect(`${returnPath}?error=invalid_client_role`);
            }
            if (expectedTenantId && u.tenant_id !== expectedTenantId) {
                return res.redirect(`${returnPath}?error=wrong_tenant`);
            }
            if (u.status === 'suspended' || u.subscription_status === 'suspended') {
                return res.redirect(`${returnPath}?error=account_suspended`);
            }
            if (u.status === 'pending' || u.subscription_status === 'pending') {
                const errCode = u.activation_code ? 'account_needs_activation' : 'account_pending';
                const destPath = u.activation_code ? '/mod_activar' : returnPath;
                return res.redirect(
                    `${destPath}?error=${errCode}&email=${encodeURIComponent(u.email)}&tenantId=${encodeURIComponent(u.tenant_id)}&industry=${encodeURIComponent(u.industry || 'general')}`
                );
            }

            await client.query(
                `INSERT INTO tenant_integrations (tenant_id, provider, access_token, updated_at)
                 VALUES ($1, 'meta', $2, NOW())
                 ON CONFLICT (tenant_id, provider) DO UPDATE SET
                    access_token = EXCLUDED.access_token,
                    updated_at = NOW()`,
                [u.tenant_id, encryptToken(finalToken)]
            );

            sessionUser = {
                id: u.id,
                tenantId: u.tenant_id,
                name: resolveDisplayName(u),
                companyName: u.tenant_name || u.name,
                logoUrl: u.logo_url || '',
                email: u.email,
                picture: pictureUrl,
                industry: u.industry || 'general',
                currency: u.currency || 'EUR',
                role: u.role,
                status: u.status
            };
        } else {
            if (expectedTenantId) {
                return res.redirect(`${returnPath}?error=wrong_tenant`);
            }

            await client.query('BEGIN');
            const tenantId = 'ten_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
            const userId = 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
            const slug = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + tenantId.slice(-4);
            const randomPass = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);

            await client.query(
                `INSERT INTO tenants (id, name, slug, industry, contact_email, subscription_status) VALUES ($1, $2, $3, 'general', $4, 'pending')`,
                [tenantId, displayName, slug, normalizedEmail]
            );
            await client.query(
                `INSERT INTO users (id, tenant_id, name, email, password, role, status)
                 VALUES ($1, $2, $3, $4, $5, 'admin', 'pending')`,
                [userId, tenantId, displayName, normalizedEmail, randomPass]
            );
            await client.query(
                `INSERT INTO custom_values (tenant_id, key, label, value, folder) VALUES
                 ($1, 'nombre_de_negocio', 'Nombre de Negocio', $2, 'Empresa'),
                 ($1, 'correo_empresa', 'Correo Empresa', $3, 'Empresa')`,
                [tenantId, displayName, normalizedEmail]
            );
            await client.query(
                `INSERT INTO tenant_integrations (tenant_id, provider, access_token, updated_at)
                 VALUES ($1, 'meta', $2, NOW())
                 ON CONFLICT (tenant_id, provider) DO UPDATE SET
                    access_token = EXCLUDED.access_token,
                    updated_at = NOW()`,
                [tenantId, encryptToken(finalToken)]
            );
            await client.query('COMMIT');

            return res.redirect(`/mod_solicitar_acceso?error=account_pending&email=${encodeURIComponent(normalizedEmail)}&tenantId=${encodeURIComponent(tenantId)}&industry=general`);
        }

        req.session.user = sessionUser;
        const hasModInReturn = /\/mod_[a-z0-9_]+/i.test(returnPath);
        const successDest = (expectedTenantId && hasModInReturn)
            ? returnPath
            : buildTenantHomePath(sessionUser.industry, sessionUser.tenantId);
        applySessionCookieDomain(req);
        req.session.save(() => res.redirect(`${successDest}?success=facebook_connected`));
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error en callback Facebook:', err);
        res.redirect(`${returnPath}?error=meta_server_error`);
    } finally {
        client.release();
    }
});

app.get('/auth/google', (req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) return res.status(500).send('Falta GOOGLE_CLIENT_ID en variables de entorno.');

    const redirectUri = `${getBaseUrl(req)}/auth/google/callback`;
    const scope = encodeURIComponent('https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email');
    const isLoggedClient = Boolean(
        req.session &&
        req.session.user &&
        req.session.user.tenantId &&
        req.session.user.role !== 'superadmin'
    );
    const { expectedTenantId, returnPath } = getExpectedTenantContext(req);
    const state = signOAuthState({
        mode: isLoggedClient ? 'connect' : 'login',
        tenantId: isLoggedClient ? req.session.user.tenantId : null,
        expectedTenantId: isLoggedClient ? null : expectedTenantId,
        returnPath,
        ts: Date.now()
    });

    res.redirect(
        `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code` +
        `&scope=${scope}&state=${encodeURIComponent(state)}&access_type=offline&prompt=consent`
    );
});

let tenantIntegrationsColumnsReady = false;

async function saveGoogleIntegrationSafe(tenantId, tokenData, googleMeta) {
    if (!tenantId || !tokenData?.access_token) return false;
    try {
        if (!tenantIntegrationsColumnsReady) {
            await pool.query(`
                ALTER TABLE tenant_integrations
                ADD COLUMN IF NOT EXISTS refresh_token TEXT,
                ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
                ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb,
                ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
            `);
            tenantIntegrationsColumnsReady = true;
        }
        await pool.query(
            `INSERT INTO tenant_integrations (tenant_id, provider, access_token, refresh_token, metadata, updated_at)
             VALUES ($1, 'google', $2, $3, $4::jsonb, NOW())
             ON CONFLICT (tenant_id, provider) DO UPDATE SET
                access_token = EXCLUDED.access_token,
                refresh_token = COALESCE(EXCLUDED.refresh_token, tenant_integrations.refresh_token),
                metadata = EXCLUDED.metadata,
                updated_at = NOW()`,
            [
                tenantId,
                encryptToken(tokenData.access_token),
                tokenData.refresh_token ? encryptToken(tokenData.refresh_token) : null,
                JSON.stringify(googleMeta || {})
            ]
        );
        return true;
    } catch (intErr) {
        console.warn('Aviso guardando integración Google (no bloqueante):', intErr.message);
        return false;
    }
}

app.get('/auth/google/callback', async (req, res) => {
    const { code, error, state } = req.query;
    const verifiedState = verifyOAuthState(state) || {};
    const expectedTenantId = normalizeTenantId(verifiedState.expectedTenantId);
    const returnPath = sanitizeReturnPath(verifiedState.returnTo || verifiedState.returnPath || '/mod_login');

    if (error || !code) return res.redirect(`${returnPath}?error=google_auth_failed`);

    const client = await pool.connect();
    try {
        const redirectUri = `${getBaseUrl(req)}/auth/google/callback`;
        const params = new URLSearchParams({
            code,
            client_id: process.env.GOOGLE_CLIENT_ID,
            client_secret: process.env.GOOGLE_CLIENT_SECRET,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code'
        });

        const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString()
        });
        const tokenData = await tokenResp.json();
        if (tokenData.error || !tokenData.access_token) {
            console.error('Error token Google:', tokenData);
            return res.redirect(`${returnPath}?error=google_token_failed`);
        }

        const userResp = await fetch('https://www.googleapis.com/oauth2/v1/userinfo?alt=json', {
            headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        const userData = await userResp.json();
        if (!userData.email) return res.redirect(`${returnPath}?error=google_no_email`);

        const normalizedEmail = String(userData.email).trim().toLowerCase();
        const googleMeta = {
            email: normalizedEmail,
            name: userData.name || '',
            picture: userData.picture || ''
        };

        if (verifiedState.mode === 'connect' && verifiedState.tenantId) {
            await saveGoogleIntegrationSafe(verifiedState.tenantId, tokenData, googleMeta);
            await createNotification(verifiedState.tenantId, {
                category: 'google',
                title: 'Google Account conectado',
                body: `Se vinculó correctamente la cuenta ${normalizedEmail}.`,
                targetView: 'launchpad',
                targetId: ''
            }).catch(() => {});

            return res.redirect(`${returnPath}?success=google_connected`);
        }

        let existing = await client.query(
            `SELECT u.*, t.industry, t.currency, t.subscription_status, t.name AS tenant_name, t.logo_url
             FROM users u JOIN tenants t ON t.id = u.tenant_id
             WHERE LOWER(TRIM(u.email)) = $1`,
            [normalizedEmail]
        );

        if (existing.rows.length === 0) {
            try {
                const linkedQuery = expectedTenantId
                    ? `SELECT u.*, t.industry, t.currency, t.subscription_status, t.name AS tenant_name, t.logo_url
                       FROM tenant_integrations ti
                       JOIN tenants t ON t.id = ti.tenant_id
                       JOIN users u ON u.tenant_id = t.id AND u.role = 'admin'
                       WHERE ti.provider = 'google'
                         AND ti.tenant_id = $1
                         AND LOWER(TRIM(COALESCE(ti.metadata->>'email', ''))) = $2
                       LIMIT 1`
                    : `SELECT u.*, t.industry, t.currency, t.subscription_status, t.name AS tenant_name, t.logo_url
                       FROM tenant_integrations ti
                       JOIN tenants t ON t.id = ti.tenant_id
                       JOIN users u ON u.tenant_id = t.id AND u.role = 'admin'
                       WHERE ti.provider = 'google'
                         AND LOWER(TRIM(COALESCE(ti.metadata->>'email', ''))) = $1
                       ORDER BY ti.updated_at DESC
                       LIMIT 1`;
                const linkedParams = expectedTenantId ? [expectedTenantId, normalizedEmail] : [normalizedEmail];
                existing = await client.query(linkedQuery, linkedParams);
            } catch (lookupErr) {
                console.warn('Aviso buscando Gmail vinculado:', lookupErr.message);
            }
        }

        let sessionUser;
        if (existing.rows.length > 0) {
            const u = existing.rows[0];
            if (u.role === 'superadmin') {
                return res.redirect(`${returnPath}?error=invalid_client_role`);
            }
            if (expectedTenantId && u.tenant_id !== expectedTenantId) {
                return res.redirect(`${returnPath}?error=wrong_tenant`);
            }
            if (u.status === 'suspended' || u.subscription_status === 'suspended') {
                return res.redirect(`${returnPath}?error=account_suspended`);
            }
            if (u.status === 'pending' || u.subscription_status === 'pending') {
                const errCode = u.activation_code ? 'account_needs_activation' : 'account_pending';
                const destPath = u.activation_code ? '/mod_activar' : returnPath;
                return res.redirect(
                    `${destPath}?error=${errCode}&email=${encodeURIComponent(u.email)}&tenantId=${encodeURIComponent(u.tenant_id)}&industry=${encodeURIComponent(u.industry || 'general')}`
                );
            }

            await saveGoogleIntegrationSafe(u.tenant_id, tokenData, googleMeta);

            await createNotification(u.tenant_id, {
                category: 'google',
                title: 'Acceso con Google Account',
                body: `Sesión sincronizada con ${normalizedEmail}.`,
                targetView: 'launchpad',
                targetId: ''
            }).catch(() => {});

            sessionUser = {
                id: u.id,
                tenantId: u.tenant_id,
                name: resolveDisplayName(u),
                companyName: u.tenant_name || u.name,
                logoUrl: u.logo_url || '',
                email: u.email,
                picture: userData.picture || null,
                industry: u.industry || 'general',
                currency: u.currency || 'EUR',
                role: u.role,
                status: u.status
            };
        } else {
            if (expectedTenantId) {
                return res.redirect(`${returnPath}?error=wrong_tenant`);
            }

            await client.query('BEGIN');
            const tenantId = 'ten_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
            const userId = 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
            const displayName = userData.name || 'Empresa Stelafunnels';
            const slug = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + tenantId.slice(-4);
            const randomPass = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);

            await client.query(
                `INSERT INTO tenants (id, name, slug, industry, contact_email, subscription_status) VALUES ($1, $2, $3, 'general', $4, 'pending')`,
                [tenantId, displayName, slug, normalizedEmail]
            );
            await client.query(
                `INSERT INTO users (id, tenant_id, name, email, password, role, status) VALUES ($1, $2, $3, $4, $5, 'admin', 'pending')`,
                [userId, tenantId, displayName, normalizedEmail, randomPass]
            );
            await client.query(
                `INSERT INTO custom_values (tenant_id, key, label, value, folder) VALUES
                 ($1, 'nombre_de_negocio', 'Nombre de Negocio', $2, 'Empresa'),
                 ($1, 'correo_empresa', 'Correo Empresa', $3, 'Empresa')`,
                [tenantId, displayName, normalizedEmail]
            );
            await client.query('COMMIT');

            return res.redirect(`/mod_solicitar_acceso?error=account_pending&email=${encodeURIComponent(normalizedEmail)}&tenantId=${encodeURIComponent(tenantId)}&industry=general`);
        }

        req.session.user = sessionUser;
        const hasModInReturn = /\/mod_[a-z0-9_]+/i.test(returnPath);
        const successDest = (expectedTenantId && hasModInReturn)
            ? returnPath
            : buildTenantHomePath(sessionUser.industry, sessionUser.tenantId);
        applySessionCookieDomain(req);
        req.session.save(() => res.redirect(`${successDest}?success=google_connected`));
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error en callback Google:', err);
        res.redirect(`${returnPath}?error=google_server_error`);
    } finally {
        client.release();
    }
});

const metaRoutes = require('./routes/meta');
const webhookRoutes = require('./routes/webhooks');
const stripeRoutes = require('./routes/stripe');
const superadminRoutes = require('./routes/superadmin');
const objectsRoutes = require('./routes/objects');
const sitesRoutes = require('./routes/sites');
const adsRoutes = require('./routes/ads');
const salesforceRoutes = require('./routes/salesforce');
const automationsRoutes = require('./routes/automations');
const conversationsRoutes = require('./routes/conversations');
const dashboardRoutes = require('./routes/dashboard');
const calendarRoutes = require('./routes/calendar');

app.use('/api/webhooks', webhookRoutes);
app.use('/api/meta/webhook', webhookRoutes);
app.use('/api/meta', metaRoutes);
app.use('/api/stripe', stripeRoutes);
app.use('/api/superadmin', superadminRoutes);
app.use('/api/objects', objectsRoutes);
app.use('/api/sites', sitesRoutes);
app.use('/api/ads', adsRoutes);
app.use('/api/salesforce', salesforceRoutes);
app.use('/api/automations', automationsRoutes);
app.use('/api/conversations', conversationsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.get('/api/realtime/stream', requireAuth, (req, res) => {
    attachClient(req, res, req.session.user.tenantId);
});
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/calendar', calendarRoutes);

// Página principal pública corporativa en https://www.stelafunnels.com/
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'stelafunnelsHome.html'));
});

app.use(express.static(path.join(__dirname, 'public'), { index: false }));

app.get('/p/:slug', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'p.html'));
});

app.get('/c/:slug', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'c.html'));
});

// Rutas del CRM (/mod_solicitar_acceso, /mod_activar, /mod_login, /{Sector}/{tenantId}/...)
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

initDatabase()
    .then(() => {
        calendarRoutes.ensureCalendarSchema().catch((err) => console.warn('Aviso inicializando calendario:', err.message));
        notificationsRoutes.ensureNotificationsSchema()
            .catch((err) => console.warn('Aviso inicializando notificaciones:', err.message))
            .finally(() => initRealtime());
        app.listen(PORT, () => {
            console.log(`STELAFUNNELS PRODUCCION ACTIVO EN PUERTO ${PORT}`);
        });
    })
    .catch((err) => {
        console.error('No se pudo inicializar PostgreSQL:', err);
        process.exit(1);
    });

module.exports = app;