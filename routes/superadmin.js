const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const router = express.Router();
const { pool, decryptToken, logTenantAudit } = require('../db');
const { sendTransactionalEmail } = require('../services/mailer');
const { createNotification } = require('./notifications');

const META_API_VERSION = process.env.META_API_VERSION || 'v25.0';
const MAX_CONTRACT_YEARS = 3;

let saSalesforceSchemaReady = false;

async function ensureSalesforceFeatureSchema() {
    if (saSalesforceSchemaReady) return;
    await pool.query(`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS salesforce_enabled BOOLEAN;`);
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
    saSalesforceSchemaReady = true;
}

const contractUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const mime = (file.mimetype || '').toLowerCase();
        const name = (file.originalname || '').toLowerCase();
        if (mime === 'application/pdf' || name.endsWith('.pdf')) {
            return cb(null, true);
        }
        return cb(new Error('Solo se permiten archivos en formato PDF (máx. 10 MB).'));
    }
});

const logoUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml', 'image/gif'];
        if (allowed.includes((file.mimetype || '').toLowerCase())) {
            return cb(null, true);
        }
        return cb(new Error('Formato de imagen no permitido. Usa PNG, JPG, WEBP o SVG (máx. 5 MB).'));
    }
});

const SECTOR_META = {
    real_estate: { slug: 'Inmobiliaria', label: 'Inmobiliaria', color: '#60ac7c', onColor: '#ffffff' },
    legal_consulting: { slug: 'Juridico', label: 'Jurídico', color: '#6677bf', onColor: '#ffffff' },
    aesthetic_beauty: { slug: 'Bienestar', label: 'Bienestar', color: '#fbda4a', onColor: '#1e293b' },
    education_coaching: { slug: 'Formacion', label: 'Formación', color: '#f8b069', onColor: '#1e293b' },
    local_services: { slug: 'Construccion', label: 'Construcción', color: '#f96867', onColor: '#ffffff' },
    health_clinic: { slug: 'Dental', label: 'Dental', color: '#86d1ee', onColor: '#0f172a' },
    general: { slug: 'General', label: 'Estándar', color: '#2563eb', onColor: '#ffffff' }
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

function getSectorMeta(industry) {
    return SECTOR_META[industry] || SECTOR_META.general;
}

function clampYears(raw) {
    const num = parseInt(raw, 10);
    if (Number.isNaN(num) || num < 1) return 1;
    if (num > MAX_CONTRACT_YEARS) return MAX_CONTRACT_YEARS;
    return num;
}

function generateReadablePassword() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    let token = '';
    for (let i = 0; i < 6; i++) {
        token += chars[crypto.randomInt(0, chars.length)];
    }
    const num = crypto.randomInt(10, 99);
    return `Stela${token}${num}!`;
}

function buildClientAccessUrl(baseAppUrl, industry, tenantId, options = {}) {
    const base = (baseAppUrl || 'https://www.stelafunnels.com').replace(/\/$/, '');
    const meta = getSectorMeta(industry);
    let url = `${base}/${encodeURIComponent(meta.slug)}/${encodeURIComponent(tenantId)}`;
    if (options.activate) {
        url += '/mod_activar';
        const qs = new URLSearchParams();
        if (options.email) qs.set('email', String(options.email).trim().toLowerCase());
        const queryStr = qs.toString();
        if (queryStr) url += `?${queryStr}`;
    }
    return url;
}

async function syncCustomValuesSafe(tenantId, data) {
    const syncValues = [
        ['nombre_de_negocio', 'Nombre de Negocio', data.name || ''],
        ['razon_social', 'Razón Social', data.legal_name || ''],
        ['cif_empresa', 'CIF / NIF', data.tax_id || ''],
        ['telefono_empresa', 'Teléfono Empresa', data.phone || ''],
        ['correo_empresa', 'Correo Empresa', data.contact_email || ''],
        ['web_empresa', 'Sitio Web', data.website || ''],
        ['direccion_empresa', 'Dirección Fiscal', [data.address, data.postal_code, data.city].filter(Boolean).join(', ')]
    ];

    try {
        for (const [key, label, value] of syncValues) {
            const upd = await pool.query(
                `UPDATE custom_values SET label = $3, value = $4 WHERE tenant_id = $1 AND key = $2`,
                [tenantId, key, label, value]
            );
            if (upd.rowCount === 0) {
                await pool.query(
                    `INSERT INTO custom_values (tenant_id, key, label, value) VALUES ($1, $2, $3, $4)`,
                    [tenantId, key, label, value]
                );
            }
        }
    } catch (err) {
        console.warn('Aviso sincronizando custom_values desde SuperAdmin:', err.message);
    }
}

function pdfEscape(str) {
    return String(str ?? '')
        .replace(/[^\x20-\xFF]/g, ' ')
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');
}

function buildTestContractPdfBuffer({ companyName, legalName, taxId, tenantId, industryLabel, email, years }) {
    const todayStr = new Date().toLocaleDateString('es-ES');
    const safeYears = clampYears(years);
    const lines = [
        { text: 'STELAFUNNELS CRM - CONTRATO DE PRUEBA / DESARROLLO', font: 'F2', size: 15, x: 50, y: 775 },
        { text: 'STELAFUNNELS CRM - PLATAFORMA CORPORATIVA MULTI-TENANT', font: 'F1', size: 10, x: 50, y: 755 },
        { text: '___________________________________________________________________________', font: 'F1', size: 10, x: 50, y: 740 },
        { text: 'AVISO: DOCUMENTO BORRADOR GENERADO PARA PRUEBAS INTERNAS DE DESARROLLO', font: 'F2', size: 10, x: 50, y: 715 },
        { text: 'Este archivo permite validar el flujo de aprobacion y activacion del CRM.', font: 'F1', size: 10, x: 50, y: 698 },
        { text: 'Puede sustituirse en cualquier momento por el contrato definitivo firmado.', font: 'F1', size: 10, x: 50, y: 682 },
        { text: 'DATOS DEL EXPEDIENTE DEL CLIENTE', font: 'F2', size: 12, x: 50, y: 645 },
        { text: `Nombre comercial: ${companyName}`, font: 'F1', size: 11, x: 50, y: 622 },
        { text: `Razon social legal: ${legalName || companyName}`, font: 'F1', size: 11, x: 50, y: 604 },
        { text: `CIF / NIF / Tax ID: ${taxId || 'Pendiente de completar'}`, font: 'F1', size: 11, x: 50, y: 586 },
        { text: `ID unico de CRM (Tenant): ${tenantId}`, font: 'F1', size: 11, x: 50, y: 568 },
        { text: `Correo administrador: ${email || 'No especificado'}`, font: 'F1', size: 11, x: 50, y: 550 },
        { text: `Sector asignado: ${industryLabel}`, font: 'F1', size: 11, x: 50, y: 532 },
        { text: `Vigencia contratada: ${safeYears} ${safeYears === 1 ? 'ano' : 'anos'} (maximo permitido: 3 anos)`, font: 'F1', size: 11, x: 50, y: 514 },
        { text: `Fecha de emision del borrador: ${todayStr}`, font: 'F1', size: 11, x: 50, y: 496 },
        { text: 'CLAUSULA DE ACTIVACION Y BLOQUEO FISCAL', font: 'F2', size: 12, x: 50, y: 456 },
        { text: '1. La carga de este contrato habilita la emision del codigo de verificacion.', font: 'F1', size: 10, x: 50, y: 434 },
        { text: '2. Razon Social y CIF/NIF quedan protegidos en modo solo lectura para el cliente.', font: 'F1', size: 10, x: 50, y: 418 },
        { text: '3. Toda modificacion posterior queda auditada con fecha y hora en SuperAdmin.', font: 'F1', size: 10, x: 50, y: 402 },
        { text: '___________________________________________________________________________', font: 'F1', size: 10, x: 50, y: 120 },
        { text: 'Generado automaticamente por Consola SuperAdmin · Stelafunnels OS 2026', font: 'F1', size: 9, x: 50, y: 100 }
    ];

    const streamOps = lines
        .map(l => `BT /${l.font} ${l.size} Tf ${l.x} ${l.y} Td (${pdfEscape(l.text)}) Tj ET`)
        .join('\n');
    const streamBuffer = Buffer.from(streamOps, 'latin1');

    const objects = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
        '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
        `6 0 obj\n<< /Length ${streamBuffer.length} >>\nstream\n${streamOps}\nendstream\nendobj\n`
    ];

    const chunks = [Buffer.from('%PDF-1.4\n', 'latin1')];
    const offsets = [0];
    let currentOffset = chunks[0].length;

    for (const objStr of objects) {
        offsets.push(currentOffset);
        const buf = Buffer.from(objStr, 'latin1');
        chunks.push(buf);
        currentOffset += buf.length;
    }

    const xrefOffset = currentOffset;
    let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
        xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    chunks.push(Buffer.from(xref, 'latin1'));

    return Buffer.concat(chunks);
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

router.get('/session', (req, res) => {
    const saUser = req.session?.superadminUser || (req.session?.user?.role === 'superadmin' ? req.session.user : null);
    if (!saUser) return res.json({ loggedIn: false });
    if (!req.session.superadminUser) req.session.superadminUser = saUser;
    return res.json({ loggedIn: true, user: saUser });
});

router.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body || {};
        if (!email || !password) {
            return res.status(400).json({ success: false, error: 'Ingresa correo y contraseña.' });
        }
        const result = await pool.query(
            `SELECT u.*, t.industry, t.currency, t.name AS tenant_name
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
        if (user.role !== 'superadmin') {
            return res.status(403).json({ success: false, error: 'Esta cuenta no tiene permisos de SuperAdmin.' });
        }
        const saUser = {
            id: user.id,
            tenantId: user.tenant_id,
            name: user.name || 'Super Administrador',
            email: user.email,
            role: 'superadmin',
            status: user.status
        };
        req.session.superadminUser = saUser;
        applySessionCookieDomain(req);
        req.session.save(() => res.json({ success: true, user: saUser }));
    } catch (err) {
        console.error('Error en login SuperAdmin:', err);
        res.status(500).json({ success: false, error: 'Error interno al iniciar sesión.' });
    }
});

router.post('/logout', (req, res) => {
    if (!req.session) return res.json({ success: true });
    delete req.session.superadminUser;
    if (req.session.user && req.session.user.role === 'superadmin') {
        delete req.session.user;
    }
    if (!req.session.user) {
        const domain = getCookieDomainForReq(req);
        return req.session.destroy(() => {
            res.clearCookie('stela.sid', { path: '/', ...(domain ? { domain } : {}) });
            res.clearCookie('connect.sid', { path: '/' });
            res.json({ success: true });
        });
    }
    req.session.save(() => res.json({ success: true }));
});

const requireSuperadmin = (req, res, next) => {
    const saUser = req.session?.superadminUser || (req.session?.user?.role === 'superadmin' ? req.session.user : null);
    if (!saUser || !saUser.tenantId) {
        return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión en SuperAdmin.' });
    }
    req.superadminUser = saUser;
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

async function sendActivationCodeEmail({ toEmail, companyName, code, appUrl, tenantId, industry, years, periodEnd }) {
    const sector = getSectorMeta(industry);
    const directActivateLink = buildClientAccessUrl(appUrl, industry, tenantId, {
        activate: true,
        email: toEmail
    });
    const cleanAccessLink = buildClientAccessUrl(appUrl, industry, tenantId);
    const endDateStr = periodEnd ? new Date(periodEnd).toLocaleDateString('es-ES') : '';
    const yearsText = years ? `${years} ${years === 1 ? 'año' : 'años'}` : '1 año';

    const sectorBadgeHtml = industry && industry !== 'general'
        ? `<span style="display:inline-block; background:${sector.color}; color:${sector.onColor}; font-size:11px; font-weight:800; letter-spacing:1px; text-transform:uppercase; padding:5px 12px; border-radius:6px 14px 6px 6px; margin-bottom:12px;">${sector.label}</span>`
        : '';

    return sendTransactionalEmail({
        to: toEmail,
        subject: 'Acceso aprobado · Tu enlace y código de verificación de Stelafunnels',
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 26px; border: 1px solid #e2e8f0; border-radius: 16px; color: #0f172a;">
                ${sectorBadgeHtml}
                <h2 style="margin: 0 0 8px 0; color: #0b1538;">¡Tu acceso a Stelafunnels CRM ha sido aprobado!</h2>
                <p style="font-size: 14px; color: #475569; line-height: 1.55;">
                    Hola <strong>${companyName}</strong>, tu contrato ha sido validado correctamente (${yearsText}${endDateStr ? ` · vigente hasta el ${endDateStr}` : ''}).
                    Abre tu enlace personalizado e introduce el siguiente código de 6 dígitos para entrar directamente a tu CRM:
                </p>
                <div style="margin: 22px 0; padding: 18px; background: #f1f5f9; border-radius: 12px; text-align: center; border-left: 5px solid ${sector.color};">
                    <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #64748b; font-weight: bold; margin-bottom: 6px;">Código de verificación</div>
                    <span style="font-size: 34px; font-weight: 800; letter-spacing: 8px; color: #0f172a;">${code}</span>
                </div>
                <div style="text-align: center; margin: 22px 0;">
                    <a href="${directActivateLink}" style="display:inline-block; background:${sector.color}; color:${sector.onColor}; text-decoration:none; font-weight:800; font-size:14px; padding:13px 26px; border-radius:10px;">
                        Activar y Entrar a mi CRM
                    </a>
                </div>
                <div style="margin: 18px 0; padding: 14px 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; font-size: 12px; color: #334155;">
                    <p style="margin: 0 0 6px 0;"><strong>ID único de tu CRM:</strong> <span style="font-family: monospace; color: #0f172a;">${tenantId}</span></p>
                    <p style="margin: 0 0 6px 0;"><strong>Enlace directo de activación:</strong><br>
                        <a href="${directActivateLink}" style="color: ${sector.color === '#fbda4a' ? '#92400e' : sector.color}; font-weight: bold; word-break: break-all;">${directActivateLink}</a>
                    </p>
                    <p style="margin: 0;"><strong>Enlace permanente de acceso diario:</strong><br>
                        <a href="${cleanAccessLink}" style="color: #475569; word-break: break-all;">${cleanAccessLink}</a>
                    </p>
                </div>
                <p style="font-size: 12px; color: #64748b; line-height: 1.5;">
                    Al validar tu código se activará tu acceso automáticamente y mantendrás la sesión iniciada en tu equipo.
                </p>
                <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;">
                <p style="font-size: 11px; color: #94a3b8; margin: 0;">Stelafunnels CRM · www.stelafunnels.com · Soporte: 613 95 36 78</p>
            </div>
        `
    });
}

async function sendPasswordResetEmail({ toEmail, companyName, plainPassword, appUrl, tenantId, industry }) {
    const sector = getSectorMeta(industry);
    const accessUrl = buildClientAccessUrl(appUrl, industry, tenantId);

    return sendTransactionalEmail({
        to: toEmail,
        subject: 'Nueva contraseña de acceso · Stelafunnels CRM',
        html: `
            <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 26px; border: 1px solid #e2e8f0; border-radius: 16px; color: #0f172a;">
                <h2 style="margin: 0 0 8px 0; color: #0b1538;">Se ha actualizado tu contraseña de acceso</h2>
                <p style="font-size: 14px; color: #475569; line-height: 1.55;">
                    Hola <strong>${companyName}</strong>, el equipo de administración ha restablecido la contraseña de tu cuenta en <strong>Stelafunnels CRM</strong>.
                </p>
                <div style="margin: 20px 0; padding: 16px; background: #f1f5f9; border-radius: 12px; border-left: 5px solid ${sector.color};">
                    <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #64748b; font-weight: bold;">Nueva contraseña temporal</div>
                    <div style="font-family: monospace; font-size: 22px; font-weight: 800; color: #0f172a; margin-top: 6px;">${plainPassword}</div>
                </div>
                <div style="text-align: center; margin: 22px 0;">
                    <a href="${accessUrl}" style="display:inline-block; background:${sector.color}; color:${sector.onColor}; text-decoration:none; font-weight:800; font-size:14px; padding:12px 24px; border-radius:10px;">
                        Entrar a mi CRM
                    </a>
                </div>
                <p style="font-size: 12px; color: #64748b; line-height: 1.5;">
                    Por tu seguridad, puedes cambiar esta contraseña en cualquier momento desde el apartado <strong>Mi Empresa → Seguridad y Contraseña</strong>.
                </p>
                <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 18px 0;">
                <p style="font-size: 11px; color: #94a3b8; margin: 0;">Stelafunnels CRM · www.stelafunnels.com</p>
            </div>
        `
    });
}

router.get('/tenants', requireSuperadmin, async (req, res) => {
    try {
        await ensureSalesforceFeatureSchema();
        const result = await pool.query(
            `SELECT t.id, t.name, t.slug, t.industry, t.country, t.currency, t.timezone,
                    t.legal_name, t.tax_id, t.phone, t.contact_email, t.website,
                    t.address, t.city, t.postal_code, t.logo_url, t.logo_updated_at,
                    t.profile_updated_at, t.dsa_beneficiary, t.dsa_payer,
                    t.subscription_status, t.plan_type, t.stripe_customer_id,
                    t.stripe_subscription_id, t.current_period_end, t.created_at,
                    COALESCE(t.is_demo, FALSE) AS is_demo,
                    COALESCE(t.contract_years, 1) AS contract_years,
                    COALESCE(t.salesforce_enabled, FALSE) AS salesforce_enabled,
                    (c.tenant_id IS NOT NULL) AS has_contract,
                    COALESCE(c.filename, t.contract_filename, '') AS contract_filename,
                    COALESCE(c.is_test_contract, FALSE) AS is_test_contract,
                    c.file_size AS contract_file_size,
                    COALESCE(c.uploaded_at, t.contract_uploaded_at) AS contract_uploaded_at,
                    u.id AS admin_user_id, u.email AS admin_email, u.status AS user_status,
                    u.activation_code, u.activation_code_sent_at,
                    (SELECT COUNT(*)::int FROM leads l WHERE l.tenant_id = t.id) AS leads_count,
                    (SELECT COUNT(*)::int FROM crm_sites s WHERE s.tenant_id = t.id) AS sites_count,
                    (SELECT COUNT(*)::int FROM crm_ad_campaigns camp WHERE camp.tenant_id = t.id AND UPPER(COALESCE(camp.status, '')) = 'ACTIVE') AS active_campaigns_count,
                    (SELECT COUNT(*)::int FROM meta_pages mp WHERE mp.tenant_id = t.id) AS meta_pages_count,
                    (SELECT COUNT(*)::int FROM crm_tenant_audit_logs al WHERE al.tenant_id = t.id) AS audit_count,
                    (SELECT MAX(al.created_at) FROM crm_tenant_audit_logs al WHERE al.tenant_id = t.id) AS last_audit_at,
                    EXISTS(SELECT 1 FROM tenant_integrations ti WHERE ti.tenant_id = t.id AND ti.provider = 'meta') AS meta_connected,
                    EXISTS(SELECT 1 FROM tenant_integrations ti WHERE ti.tenant_id = t.id AND ti.provider = 'salesforce') AS salesforce_connected
             FROM tenants t
             LEFT JOIN users u ON u.tenant_id = t.id AND u.role = 'admin'
             LEFT JOIN crm_tenant_contracts c ON c.tenant_id = t.id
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

router.patch('/tenants/:tenantId/salesforce-access', requireSuperadmin, async (req, res) => {
    try {
        await ensureSalesforceFeatureSchema();
        const { tenantId } = req.params;
        if (tenantId === 'ten_superadmin_root') {
            return res.status(400).json({ success: false, error: 'No aplica sobre la cuenta SuperAdmin.' });
        }

        const enabled = Boolean(req.body?.enabled);
        const prev = await pool.query(
            `SELECT id, name, COALESCE(salesforce_enabled, FALSE) AS salesforce_enabled
             FROM tenants
             WHERE id = $1`,
            [tenantId]
        );
        if (prev.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        const oldVal = Boolean(prev.rows[0].salesforce_enabled);
        await pool.query(
            `UPDATE tenants SET salesforce_enabled = $1 WHERE id = $2`,
            [enabled, tenantId]
        );

        if (oldVal !== enabled) {
            await logTenantAudit(tenantId, {
                actorRole: 'superadmin',
                actorEmail: req.superadminUser.email || 'superadmin',
                action: enabled ? 'salesforce_module_enabled' : 'salesforce_module_disabled',
                summary: enabled
                    ? 'SuperAdmin habilitó el módulo Add-on Salesforce CRM para este cliente.'
                    : 'SuperAdmin inhabilitó el módulo Add-on Salesforce CRM para este cliente.',
                changes: [{
                    field: 'salesforce_enabled',
                    label: 'Módulo Salesforce CRM',
                    oldValue: oldVal ? 'Habilitado' : 'Bloqueado',
                    newValue: enabled ? 'Habilitado' : 'Bloqueado'
                }]
            });

            await createNotification(tenantId, {
                category: 'account',
                title: enabled ? 'Salesforce CRM habilitado' : 'Módulo Salesforce CRM desactivado',
                body: enabled
                    ? 'Tu integración con Salesforce CRM ya está desbloqueada en Launchpad. Ya puedes conectarla.'
                    : 'El módulo Add-on de Salesforce CRM ha sido deshabilitado por administración.',
                targetView: 'launchpad',
                targetId: ''
            });
        }

        res.json({
            success: true,
            tenantId,
            salesforce_enabled: enabled,
            message: enabled
                ? `Módulo Salesforce habilitado para "${prev.rows[0].name}".`
                : `Módulo Salesforce bloqueado para "${prev.rows[0].name}".`
        });
    } catch (err) {
        console.error('Error actualizando acceso a Salesforce desde SuperAdmin:', err);
        res.status(500).json({ success: false, error: 'No se pudo actualizar el acceso a Salesforce.' });
    }
});

router.post('/tenants', requireSuperadmin, async (req, res) => {
    const client = await pool.connect();
    try {
        await ensureSalesforceFeatureSchema();
        const {
            companyName, email, password, industry, country, currency, timezone,
            planType, years, startMode,
            legal_name, tax_id, phone, website, address, city, postal_code,
            dsa_beneficiary, dsa_payer
        } = req.body || {};

        if (!companyName || !email || !password) {
            return res.status(400).json({
                success: false,
                error: 'Nombre de empresa, correo y contraseña inicial son obligatorios.'
            });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const existingUser = await client.query('SELECT id FROM users WHERE LOWER(TRIM(email)) = $1', [normalizedEmail]);
        if (existingUser.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'Ese correo ya está registrado.' });
        }

        const safeYears = clampYears(years || 1);
        const isDemoMode = startMode === 'demo';
        const initialStatus = isDemoMode ? 'active' : 'pending';

        await client.query('BEGIN');

        const tenantId = 'ten_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
        const userId = 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
        const cleanName = companyName.trim();
        const finalIndustry = SECTOR_META[industry] ? industry : 'general';
        const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + tenantId.slice(-4);
        const hashedPassword = await bcrypt.hash(password, 12);

        const cleanLegal = String(legal_name || '').trim();
        const cleanTax = String(tax_id || '').trim();
        const cleanPhone = String(phone || '').trim();
        const cleanWeb = String(website || '').trim();
        const cleanAddress = String(address || '').trim();
        const cleanCity = String(city || '').trim();
        const cleanPostal = String(postal_code || '').trim();
        const cleanBeneficiary = String(dsa_beneficiary || '').trim() || cleanLegal || cleanName;
        const cleanPayer = String(dsa_payer || '').trim() || cleanLegal || cleanName;

        await client.query(
            `INSERT INTO tenants (
                id, name, slug, industry, country, currency, timezone, contact_email,
                legal_name, tax_id, phone, website, address, city, postal_code,
                dsa_beneficiary, dsa_payer,
                subscription_status, plan_type, contract_years, is_demo, salesforce_enabled, current_period_end,
                profile_updated_at
             ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8,
                $9, $10, $11, $12, $13, $14, $15,
                $16, $17,
                $18, $19, $20, $21, FALSE,
                CASE WHEN $18 = 'active' THEN NOW() + make_interval(years => $20::int) ELSE NULL END,
                NOW()
             )`,
            [
                tenantId,
                cleanName,
                slug,
                finalIndustry,
                country || 'ES',
                currency || 'EUR',
                timezone || 'Europe/Madrid',
                normalizedEmail,
                cleanLegal,
                cleanTax,
                cleanPhone,
                cleanWeb,
                cleanAddress,
                cleanCity,
                cleanPostal,
                cleanBeneficiary,
                cleanPayer,
                initialStatus,
                planType || 'annual',
                safeYears,
                isDemoMode
            ]
        );

        await client.query(
            `INSERT INTO users (id, tenant_id, name, email, password, role, status)
             VALUES ($1, $2, $3, $4, $5, 'admin', $6)`,
            [userId, tenantId, cleanName, normalizedEmail, hashedPassword, initialStatus]
        );

        await client.query('COMMIT');

        await syncCustomValuesSafe(tenantId, {
            name: cleanName,
            legal_name: cleanLegal,
            tax_id: cleanTax,
            phone: cleanPhone,
            contact_email: normalizedEmail,
            website: cleanWeb,
            address: cleanAddress,
            postal_code: cleanPostal,
            city: cleanCity
        });

        await logTenantAudit(tenantId, {
            actorRole: 'superadmin',
            actorEmail: req.superadminUser.email || 'superadmin',
            action: 'tenant_created',
            summary: `Expediente creado desde SuperAdmin (${isDemoMode ? 'Modo Demo activo' : 'Pendiente de contrato PDF'} · ${safeYears} ${safeYears === 1 ? 'año' : 'años'}).`
        });

        const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
        const accessUrl = buildClientAccessUrl(appUrl, finalIndustry, tenantId);

        res.status(201).json({
            success: true,
            message: isDemoMode
                ? `Cuenta Demo activada por ${safeYears} ${safeYears === 1 ? 'año' : 'años'}.`
                : 'Cliente creado en estado Pendiente. Sube su contrato PDF (o genera uno de prueba) para aprobar y enviar su enlace y código.',
            tenant: {
                id: tenantId,
                name: cleanName,
                email: normalizedEmail,
                industry: finalIndustry,
                accessUrl,
                subscription_status: initialStatus,
                plan_type: planType || 'annual',
                contract_years: safeYears,
                is_demo: isDemoMode,
                salesforce_enabled: false
            }
        });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error creando cliente en superadmin:', err);
        res.status(500).json({ success: false, error: 'Error interno al crear la cuenta.' });
    } finally {
        client.release();
    }
});

router.put('/tenants/:tenantId/profile', requireSuperadmin, async (req, res) => {
    try {
        const { tenantId } = req.params;
        const body = req.body || {};

        const currentRes = await pool.query('SELECT * FROM tenants WHERE id = $1', [tenantId]);
        if (currentRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        const current = currentRes.rows[0];
        const cleanName = String(body.name || '').trim();
        if (!cleanName) {
            return res.status(400).json({ success: false, error: 'El nombre comercial es obligatorio.' });
        }

        const nextValues = {
            name: cleanName,
            legal_name: String(body.legal_name ?? current.legal_name ?? '').trim(),
            tax_id: String(body.tax_id ?? current.tax_id ?? '').trim(),
            phone: String(body.phone ?? current.phone ?? '').trim(),
            contact_email: String(body.contact_email ?? current.contact_email ?? '').trim(),
            website: String(body.website ?? current.website ?? '').trim(),
            address: String(body.address ?? current.address ?? '').trim(),
            city: String(body.city ?? current.city ?? '').trim(),
            postal_code: String(body.postal_code ?? current.postal_code ?? '').trim(),
            country: String(body.country || current.country || 'ES').trim(),
            currency: String(body.currency || current.currency || 'EUR').trim(),
            timezone: String(body.timezone || current.timezone || 'Europe/Madrid').trim(),
            logo_url: String(body.logo_url ?? current.logo_url ?? '').trim(),
            dsa_beneficiary: String(body.dsa_beneficiary ?? current.dsa_beneficiary ?? '').trim(),
            dsa_payer: String(body.dsa_payer ?? current.dsa_payer ?? '').trim()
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
             RETURNING *`,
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

        await pool.query(
            `UPDATE users SET name = $1 WHERE tenant_id = $2 AND role = 'admin'`,
            [nextValues.name, tenantId]
        );

        await syncCustomValuesSafe(tenantId, nextValues);

        if (changes.length > 0) {
            const changedLabels = changes.map(c => c.label).join(', ');
            await logTenantAudit(tenantId, {
                actorRole: 'superadmin',
                actorEmail: req.superadminUser.email || 'superadmin',
                action: 'profile_updated',
                summary: `SuperAdmin actualizó: ${changedLabels}.`,
                changes
            });
            await createNotification(tenantId, {
                category: 'account',
                title: 'Datos de empresa actualizados',
                body: `Administración actualizó: ${changedLabels}.`,
                targetView: 'company',
                targetId: ''
            });
        }

        res.json({
            success: true,
            message: 'Datos de empresa actualizados y sincronizados con el CRM del cliente.',
            tenant: updated.rows[0],
            changesCount: changes.length
        });
    } catch (err) {
        console.error('Error actualizando datos de empresa desde SuperAdmin:', err);
        res.status(500).json({ success: false, error: 'Error interno al guardar los datos de empresa.' });
    }
});

router.put('/tenants/:tenantId/password', requireSuperadmin, async (req, res) => {
    try {
        const { tenantId } = req.params;
        if (tenantId === 'ten_superadmin_root') {
            return res.status(400).json({ success: false, error: 'No se puede restablecer la contraseña de SuperAdmin desde aquí.' });
        }

        const generateRandom = Boolean(req.body?.generateRandom);
        const sendEmail = Boolean(req.body?.sendEmail);
        const rawPassword = String(req.body?.newPassword || '').trim();
        const plainPassword = generateRandom ? generateReadablePassword() : rawPassword;

        if (!plainPassword || plainPassword.length < 6) {
            return res.status(400).json({
                success: false,
                error: 'La nueva contraseña debe tener al menos 6 caracteres.'
            });
        }

        const found = await pool.query(
            `SELECT u.id AS user_id, u.email, t.name, t.industry
             FROM users u
             JOIN tenants t ON t.id = u.tenant_id
             WHERE u.tenant_id = $1 AND u.role = 'admin'
             LIMIT 1`,
            [tenantId]
        );

        if (found.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'No se encontró el usuario administrador de esta empresa.' });
        }

        const record = found.rows[0];
        const hashedPassword = await bcrypt.hash(plainPassword, 12);

        await pool.query(
            `UPDATE users SET password = $1 WHERE id = $2`,
            [hashedPassword, record.user_id]
        );

        await logTenantAudit(tenantId, {
            actorRole: 'superadmin',
            actorEmail: req.superadminUser.email || 'superadmin',
            action: 'password_reset_by_superadmin',
            summary: `SuperAdmin restableció la contraseña de acceso (${record.email})${sendEmail ? ' y solicitó envío por correo.' : '.'}`
        });

        await createNotification(tenantId, {
            category: 'account',
            title: 'Contraseña de acceso restablecida',
            body: 'Administración ha actualizado tu contraseña de acceso al CRM.',
            targetView: 'company',
            targetId: ''
        });

        let mailResult = { sent: false, error: null };
        if (sendEmail && record.email) {
            const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
            mailResult = await sendPasswordResetEmail({
                toEmail: record.email,
                companyName: record.name,
                plainPassword,
                appUrl,
                tenantId,
                industry: record.industry
            });
        }

        res.json({
            success: true,
            tenantId,
            email: record.email,
            plainPassword,
            emailSent: mailResult.sent,
            emailError: mailResult.error,
            message: sendEmail
                ? (mailResult.sent
                    ? `Contraseña actualizada y enviada por correo a ${record.email}.`
                    : `Contraseña actualizada, pero el correo no pudo enviarse (${mailResult.error || 'revisa Resend'}). Cópiala manualmente.`)
                : 'Contraseña actualizada correctamente. Cópiala y entrégasela al cliente.'
        });
    } catch (err) {
        console.error('Error cambiando contraseña desde SuperAdmin:', err);
        res.status(500).json({ success: false, error: 'Error interno al cambiar la contraseña del cliente.' });
    }
});

router.post('/tenants/:tenantId/logo', requireSuperadmin, (req, res) => {
    logoUpload.single('logo')(req, res, async (uploadErr) => {
        if (uploadErr) {
            return res.status(400).json({ success: false, error: uploadErr.message || 'Archivo de imagen inválido.' });
        }
        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ success: false, error: 'Selecciona una imagen PNG, JPG, WEBP o SVG.' });
        }

        const { tenantId } = req.params;
        try {
            const exists = await pool.query('SELECT id, logo_url FROM tenants WHERE id = $1', [tenantId]);
            if (exists.rows.length === 0) {
                return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
            }

            const assetId = 'logo_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
            const filename = (req.file.originalname || 'logo.png').slice(0, 180);
            const mimeType = req.file.mimetype || 'image/png';

            await pool.query(
                `INSERT INTO site_assets (id, tenant_id, filename, mime_type, file_data)
                 VALUES ($1, $2, $3, $4, $5)`,
                [assetId, tenantId, filename, mimeType, req.file.buffer]
            );

            const logoUrl = `/api/company/logo/${assetId}`;

            await pool.query(
                `UPDATE tenants
                 SET logo_url = $1, logo_updated_at = NOW(), profile_updated_at = NOW()
                 WHERE id = $2`,
                [logoUrl, tenantId]
            );

            await logTenantAudit(tenantId, {
                actorRole: 'superadmin',
                actorEmail: req.superadminUser.email || 'superadmin',
                action: 'logo_uploaded',
                summary: `SuperAdmin subió el logotipo (${filename}).`,
                changes: [{ field: 'logo_url', label: 'Logotipo de Empresa', oldValue: exists.rows[0].logo_url || '', newValue: logoUrl }]
            });

            await createNotification(tenantId, {
                category: 'account',
                title: 'Logotipo de empresa actualizado',
                body: `Administración actualizó el logotipo de tu empresa (${filename}).`,
                targetView: 'company',
                targetId: ''
            });

            res.json({ success: true, url: logoUrl, filename });
        } catch (err) {
            console.error('Error subiendo logotipo desde SuperAdmin:', err);
            res.status(500).json({ success: false, error: 'Error interno al guardar el logotipo.' });
        }
    });
});

router.get('/tenants/:tenantId/audit', requireSuperadmin, async (req, res) => {
    try {
        const { tenantId } = req.params;
        const result = await pool.query(
            `SELECT id, tenant_id, actor_role, actor_email, action, summary, changes, created_at
             FROM crm_tenant_audit_logs
             WHERE tenant_id = $1
             ORDER BY created_at DESC
             LIMIT 100`,
            [tenantId]
        );
        res.json({ success: true, logs: result.rows });
    } catch (err) {
        console.error('Error consultando historial de auditoría:', err);
        res.status(500).json({ success: false, error: 'Error al cargar el historial de cambios.' });
    }
});

router.get('/tenants/:tenantId/contract', requireSuperadmin, async (req, res) => {
    try {
        const { tenantId } = req.params;
        const result = await pool.query(
            `SELECT filename, mime_type, file_data
             FROM crm_tenant_contracts
             WHERE tenant_id = $1`,
            [tenantId]
        );

        if (result.rows.length === 0) {
            return res.status(404).send('Este cliente aún no tiene contrato PDF cargado.');
        }

        const doc = result.rows[0];
        const safeName = (doc.filename || 'contrato.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
        const disposition = req.query.download === '1' ? 'attachment' : 'inline';

        res.setHeader('Content-Type', doc.mime_type || 'application/pdf');
        res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
        res.send(doc.file_data);
    } catch (err) {
        console.error('Error sirviendo contrato PDF:', err);
        res.status(500).send('Error interno al abrir el contrato PDF.');
    }
});

router.post('/tenants/:tenantId/contract', requireSuperadmin, (req, res) => {
    contractUpload.single('contract')(req, res, async (uploadErr) => {
        if (uploadErr) {
            return res.status(400).json({
                success: false,
                error: uploadErr.message || 'No se pudo procesar el archivo PDF.'
            });
        }

        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ success: false, error: 'Selecciona un archivo PDF para subir.' });
        }

        const { tenantId } = req.params;
        const client = await pool.connect();
        try {
            const exists = await client.query('SELECT id, contract_filename FROM tenants WHERE id = $1', [tenantId]);
            if (exists.rows.length === 0) {
                return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
            }

            const filename = (req.file.originalname || `contrato_${tenantId}.pdf`).slice(0, 180);
            const uploader = req.superadminUser.email || 'superadmin';
            const sizeBytes = req.file.size || req.file.buffer.length;

            await client.query('BEGIN');
            await client.query(
                `INSERT INTO crm_tenant_contracts (
                    tenant_id, filename, mime_type, file_size, is_test_contract, file_data, uploaded_by, uploaded_at
                 ) VALUES ($1, $2, 'application/pdf', $3, FALSE, $4, $5, NOW())
                 ON CONFLICT (tenant_id) DO UPDATE SET
                    filename = EXCLUDED.filename,
                    mime_type = EXCLUDED.mime_type,
                    file_size = EXCLUDED.file_size,
                    is_test_contract = FALSE,
                    file_data = EXCLUDED.file_data,
                    uploaded_by = EXCLUDED.uploaded_by,
                    uploaded_at = NOW()`,
                [tenantId, filename, sizeBytes, req.file.buffer, uploader]
            );

            await client.query(
                `UPDATE tenants
                 SET contract_filename = $1,
                     contract_uploaded_at = NOW(),
                     is_demo = FALSE
                 WHERE id = $2`,
                [filename, tenantId]
            );
            await client.query('COMMIT');

            await logTenantAudit(tenantId, {
                actorRole: 'superadmin',
                actorEmail: uploader,
                action: 'contract_uploaded',
                summary: `Subió contrato PDF oficial (${filename}, ${Math.max(1, Math.round(sizeBytes / 1024))} KB). Razón Social y CIF/NIF bloqueados para el cliente.`,
                changes: [{ field: 'contract_filename', label: 'Contrato PDF', oldValue: exists.rows[0].contract_filename || '', newValue: filename }]
            });

            res.json({
                success: true,
                tenantId,
                filename,
                is_test_contract: false,
                file_size: sizeBytes,
                message: 'Contrato PDF guardado correctamente en el expediente.'
            });
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            console.error('Error guardando contrato PDF:', err);
            res.status(500).json({ success: false, error: 'Error interno al guardar el contrato PDF.' });
        } finally {
            client.release();
        }
    });
});

router.post('/tenants/:tenantId/contract/test', requireSuperadmin, async (req, res) => {
    const { tenantId } = req.params;
    const client = await pool.connect();
    try {
        const found = await client.query(
            `SELECT t.id, t.name, t.legal_name, t.tax_id, t.industry,
                    COALESCE(t.contract_years, 1) AS contract_years, u.email
             FROM tenants t
             LEFT JOIN users u ON u.tenant_id = t.id AND u.role = 'admin'
             WHERE t.id = $1`,
            [tenantId]
        );

        if (found.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        const record = found.rows[0];
        const years = clampYears(req.body?.years || record.contract_years || 1);
        const sector = getSectorMeta(record.industry);
        const pdfBuffer = buildTestContractPdfBuffer({
            companyName: record.name,
            legalName: record.legal_name,
            taxId: record.tax_id,
            tenantId: record.id,
            industryLabel: sector.label,
            email: record.email,
            years
        });

        const safeSlug = String(record.name || 'cliente').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32);
        const filename = `contrato_prueba_${safeSlug}.pdf`;
        const uploader = req.superadminUser.email || 'superadmin';

        await client.query('BEGIN');
        await client.query(
            `INSERT INTO crm_tenant_contracts (
                tenant_id, filename, mime_type, file_size, is_test_contract, file_data, uploaded_by, uploaded_at
             ) VALUES ($1, $2, 'application/pdf', $3, TRUE, $4, $5, NOW())
             ON CONFLICT (tenant_id) DO UPDATE SET
                filename = EXCLUDED.filename,
                mime_type = EXCLUDED.mime_type,
                file_size = EXCLUDED.file_size,
                is_test_contract = TRUE,
                file_data = EXCLUDED.file_data,
                uploaded_by = EXCLUDED.uploaded_by,
                uploaded_at = NOW()`,
            [tenantId, filename, pdfBuffer.length, pdfBuffer, uploader]
        );

        await client.query(
            `UPDATE tenants
             SET contract_filename = $1,
                 contract_uploaded_at = NOW()
             WHERE id = $2`,
            [filename, tenantId]
        );
        await client.query('COMMIT');

        await logTenantAudit(tenantId, {
            actorRole: 'superadmin',
            actorEmail: uploader,
            action: 'contract_test_generated',
            summary: `Generó contrato PDF de prueba (${filename}). Razón Social y CIF/NIF bloqueados para el cliente.`
        });

        res.json({
            success: true,
            tenantId,
            filename,
            is_test_contract: true,
            file_size: pdfBuffer.length,
            message: 'Contrato PDF de prueba generado y adjuntado al expediente.'
        });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error generando contrato PDF de prueba:', err);
        res.status(500).json({ success: false, error: 'Error interno al generar el PDF de prueba.' });
    } finally {
        client.release();
    }
});

router.delete('/tenants/:tenantId/contract', requireSuperadmin, async (req, res) => {
    const client = await pool.connect();
    try {
        const { tenantId } = req.params;
        await client.query('BEGIN');
        await client.query('DELETE FROM crm_tenant_contracts WHERE tenant_id = $1', [tenantId]);
        await client.query(
            `UPDATE tenants SET contract_filename = '', contract_uploaded_at = NULL WHERE id = $1`,
            [tenantId]
        );
        await client.query('COMMIT');

        await logTenantAudit(tenantId, {
            actorRole: 'superadmin',
            actorEmail: req.superadminUser.email || 'superadmin',
            action: 'contract_deleted',
            summary: 'Eliminó el contrato PDF del expediente.'
        });

        res.json({ success: true, message: 'Contrato PDF eliminado del expediente.' });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error eliminando contrato PDF:', err);
        res.status(500).json({ success: false, error: 'No se pudo eliminar el contrato.' });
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

        const prev = await pool.query('SELECT industry FROM tenants WHERE id = $1', [tenantId]);
        if (prev.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        await pool.query(`UPDATE tenants SET industry = $1 WHERE id = $2`, [industry, tenantId]);

        await logTenantAudit(tenantId, {
            actorRole: 'superadmin',
            actorEmail: req.superadminUser.email || 'superadmin',
            action: 'industry_changed',
            summary: `Cambió el sector de ${getSectorMeta(prev.rows[0].industry).label} a ${getSectorMeta(industry).label}.`,
            changes: [{ field: 'industry', label: 'Sector', oldValue: getSectorMeta(prev.rows[0].industry).label, newValue: getSectorMeta(industry).label }]
        });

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
        const requestedYears = clampYears(req.body?.years || 1);
        const allowDemo = Boolean(req.body?.allowDemo);

        const found = await client.query(
            `SELECT t.id, t.name, t.industry, COALESCE(t.is_demo, FALSE) AS is_demo,
                    (c.tenant_id IS NOT NULL) AS has_contract,
                    u.id AS user_id, u.email
             FROM tenants t
             JOIN users u ON u.tenant_id = t.id AND u.role = 'admin'
             LEFT JOIN crm_tenant_contracts c ON c.tenant_id = t.id
             WHERE t.id = $1`,
            [tenantId]
        );

        if (found.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        const record = found.rows[0];
        if (!record.has_contract && !allowDemo && !record.is_demo) {
            return res.status(400).json({
                success: false,
                needsContract: true,
                error: 'Debes cargar el contrato en PDF del cliente (o generar un PDF de prueba / activar Modo Demo) antes de aprobar y enviar el código.'
            });
        }

        const activationCode = crypto.randomInt(100000, 999999).toString();
        const finalDemoFlag = !record.has_contract && (allowDemo || record.is_demo);

        await client.query('BEGIN');

        const updatedTenant = await client.query(
            `UPDATE tenants
             SET plan_type = COALESCE(plan_type, 'annual'),
                 contract_years = $2,
                 is_demo = $3,
                 current_period_end = NOW() + make_interval(years => $2::int)
             WHERE id = $1
             RETURNING current_period_end`,
            [tenantId, requestedYears, finalDemoFlag]
        );

        await client.query(
            `UPDATE users
             SET activation_code = $1,
                 activation_code_sent_at = NOW()
             WHERE tenant_id = $2 AND role = 'admin'`,
            [activationCode, tenantId]
        );

        await client.query('COMMIT');

        const periodEnd = updatedTenant.rows[0]?.current_period_end || null;
        const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
        const activateUrl = buildClientAccessUrl(appUrl, record.industry, tenantId, {
            activate: true,
            email: record.email
        });
        const accessUrl = buildClientAccessUrl(appUrl, record.industry, tenantId);

        const mailResult = await sendActivationCodeEmail({
            toEmail: record.email,
            companyName: record.name,
            code: activationCode,
            appUrl,
            tenantId,
            industry: record.industry,
            years: requestedYears,
            periodEnd
        });

        await logTenantAudit(tenantId, {
            actorRole: 'superadmin',
            actorEmail: req.superadminUser.email || 'superadmin',
            action: 'account_approved',
            summary: `Aprobó cuenta por ${requestedYears} ${requestedYears === 1 ? 'año' : 'años'} y emitió código de activación (${mailResult.sent ? 'enviado por correo' : 'generado manualmente'}).`
        });

        res.json({
            success: true,
            tenantId,
            companyName: record.name,
            industry: record.industry || 'general',
            accessUrl,
            activateUrl,
            email: record.email,
            activationCode,
            years: requestedYears,
            current_period_end: periodEnd,
            is_demo: finalDemoFlag,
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

async function adjustTenantYearsHandler(req, res, forcedDelta = null) {
    const client = await pool.connect();
    try {
        const { tenantId } = req.params;
        const delta = forcedDelta !== null ? forcedDelta : parseInt(req.body?.deltaYears, 10);

        if (![1, -1].includes(delta)) {
            return res.status(400).json({ success: false, error: 'El ajuste debe ser +1 o -1 año.' });
        }

        const currentRes = await client.query(
            `SELECT id, name, current_period_end, subscription_status, COALESCE(contract_years, 1) AS contract_years
             FROM tenants
             WHERE id = $1`,
            [tenantId]
        );

        if (currentRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        const row = currentRes.rows[0];
        const now = new Date();
        const maxDate = new Date(now);
        maxDate.setFullYear(maxDate.getFullYear() + MAX_CONTRACT_YEARS);

        const baseEnd = row.current_period_end ? new Date(row.current_period_end) : new Date(now);
        const effectiveBase = baseEnd > now ? baseEnd : new Date(now);

        const nextEnd = new Date(effectiveBase);
        nextEnd.setFullYear(nextEnd.getFullYear() + delta);

        if (delta > 0) {
            const diffDaysToMax = Math.floor((maxDate - effectiveBase) / (1000 * 60 * 60 * 24));
            if (diffDaysToMax <= 5) {
                return res.status(400).json({
                    success: false,
                    error: `Este cliente ya alcanzó el máximo permitido de ${MAX_CONTRACT_YEARS} años de vigencia.`
                });
            }
            if (nextEnd > maxDate) {
                nextEnd.setTime(maxDate.getTime());
            }
        } else if (nextEnd <= now) {
            return res.status(400).json({
                success: false,
                error: 'No se puede restar 1 año más porque la fecha quedaría vencida. Si deseas cortar el acceso usa el botón Suspender.'
            });
        }

        const approxYears = clampYears(Math.round((nextEnd - now) / (1000 * 60 * 60 * 24 * 365)));

        await client.query('BEGIN');

        const updated = await client.query(
            `UPDATE tenants
             SET current_period_end = $2,
                 contract_years = $3,
                 plan_type = 'annual',
                 subscription_status = CASE
                     WHEN subscription_status = 'suspended' AND $4 > 0 THEN 'active'
                     ELSE subscription_status
                 END
             WHERE id = $1
             RETURNING id, current_period_end, contract_years, subscription_status`,
            [tenantId, nextEnd.toISOString(), approxYears, delta]
        );

        if (delta > 0 && row.subscription_status === 'suspended') {
            await client.query(
                `UPDATE users SET status = 'active' WHERE tenant_id = $1`,
                [tenantId]
            );
        }

        await client.query('COMMIT');

        await logTenantAudit(tenantId, {
            actorRole: 'superadmin',
            actorEmail: req.superadminUser.email || 'superadmin',
            action: 'contract_years_adjusted',
            summary: `Ajustó vigencia (${delta > 0 ? '+1 año' : '-1 año'}). Nuevo vencimiento: ${nextEnd.toLocaleDateString('es-ES')}.`
        });

        res.json({
            success: true,
            tenantId,
            deltaYears: delta,
            contract_years: updated.rows[0].contract_years,
            current_period_end: updated.rows[0].current_period_end,
            subscription_status: updated.rows[0].subscription_status
        });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error ajustando años del contrato:', err);
        res.status(500).json({ success: false, error: 'Error al ajustar la vigencia del contrato.' });
    } finally {
        client.release();
    }
}

router.patch('/tenants/:tenantId/years', requireSuperadmin, (req, res) => adjustTenantYearsHandler(req, res, null));
router.post('/tenants/:tenantId/renew', requireSuperadmin, (req, res) => adjustTenantYearsHandler(req, res, 1));

router.patch('/tenants/:tenantId/status', requireSuperadmin, async (req, res) => {
    const client = await pool.connect();
    try {
        const { tenantId } = req.params;
        const { status, pauseMetaCampaigns, disconnectMeta, allowDemo, years } = req.body;

        if (tenantId === 'ten_superadmin_root') {
            return res.status(400).json({ success: false, error: 'No se puede modificar el estado del SuperAdmin.' });
        }

        if (!['active', 'suspended'].includes(status)) {
            return res.status(400).json({ success: false, error: 'Estado inválido (usa active o suspended).' });
        }

        const currentCheck = await client.query(
            `SELECT t.subscription_status, COALESCE(t.is_demo, FALSE) AS is_demo,
                    COALESCE(t.contract_years, 1) AS contract_years,
                    (c.tenant_id IS NOT NULL) AS has_contract
             FROM tenants t
             LEFT JOIN crm_tenant_contracts c ON c.tenant_id = t.id
             WHERE t.id = $1`,
            [tenantId]
        );

        if (currentCheck.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Cliente no encontrado.' });
        }

        const curr = currentCheck.rows[0];
        if (status === 'active' && curr.subscription_status === 'pending' && !curr.has_contract && !allowDemo && !curr.is_demo) {
            return res.status(400).json({
                success: false,
                needsContract: true,
                error: 'No se puede activar una cuenta pendiente sin contrato PDF (o sin marcarla como Cuenta Demo).'
            });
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

        const safeYears = clampYears(years || curr.contract_years || 1);
        const demoFlag = status === 'active' && !curr.has_contract && (Boolean(allowDemo) || curr.is_demo);

        await client.query('BEGIN');

        await client.query(
            `UPDATE tenants
             SET subscription_status = $1,
                 is_demo = CASE WHEN $1 = 'active' THEN $3 ELSE is_demo END,
                 contract_years = CASE WHEN $1 = 'active' THEN $4 ELSE contract_years END,
                 current_period_end = CASE
                     WHEN $1 = 'active' AND current_period_end IS NULL THEN NOW() + make_interval(years => $4::int)
                     ELSE current_period_end
                 END
             WHERE id = $2`,
            [status, tenantId, demoFlag, safeYears]
        );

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

        await logTenantAudit(tenantId, {
            actorRole: 'superadmin',
            actorEmail: req.superadminUser.email || 'superadmin',
            action: 'status_changed',
            summary: status === 'suspended'
                ? 'SuperAdmin suspendió la cuenta y cerró sesiones activas.'
                : 'SuperAdmin activó / reactivó la cuenta.'
        });

        res.json({ success: true, tenantId, status, metaPauseSummary, metaDisconnectSummary });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error actualizando estado del cliente:', err);
        res.status(500).json({ success: false, error: 'Error al cambiar el estado del cliente.' });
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