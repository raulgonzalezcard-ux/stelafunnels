const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { pool } = require('../db');
const { sendTransactionalEmail } = require('../services/mailer');
const { createNotification } = require('./notifications');

let calendarSchemaReady = false;

function makeId(prefix) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

function toSlug(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
}

function escHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function sanitizeCalendlyUrl(raw) {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    if (!/^https?:\/\//i.test(clean)) return '';
    return clean.slice(0, 500);
}

function parseTimeToMinutes(hhmm, fallback = 540) {
    const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return fallback;
    const h = Math.min(23, Math.max(0, parseInt(m[1], 10)));
    const min = Math.min(59, Math.max(0, parseInt(m[2], 10)));
    return h * 60 + min;
}

function minutesToHHMM(totalMin) {
    const safe = Math.max(0, Math.min(23 * 60 + 59, totalMin));
    const h = String(Math.floor(safe / 60)).padStart(2, '0');
    const m = String(safe % 60).padStart(2, '0');
    return `${h}:${m}`;
}

function addMinutesToDateTime(dateStr, timeStr, durationMin) {
    const startMin = parseTimeToMinutes(timeStr, 540);
    const endTotal = startMin + (Number(durationMin) || 30);
    const [y, mo, d] = dateStr.split('-').map(Number);
    const base = new Date(Date.UTC(y, mo - 1, d, 0, 0, 0));
    base.setUTCMinutes(endTotal);
    const endDateStr = `${base.getUTCFullYear()}-${String(base.getUTCMonth() + 1).padStart(2, '0')}-${String(base.getUTCDate()).padStart(2, '0')}`;
    const endTimeStr = `${String(base.getUTCHours()).padStart(2, '0')}:${String(base.getUTCMinutes()).padStart(2, '0')}`;
    return { endDateStr, endTimeStr };
}

function buildCompactStamp(dateStr, timeStr) {
    return `${dateStr.replace(/-/g, '')}T${timeStr.replace(/:/g, '')}00`;
}

function buildGoogleCalendarUrl({ title, details, location, dateStr, timeStr, durationMinutes, timezone }) {
    const { endDateStr, endTimeStr } = addMinutesToDateTime(dateStr, timeStr, durationMinutes);
    const startCompact = buildCompactStamp(dateStr, timeStr);
    const endCompact = buildCompactStamp(endDateStr, endTimeStr);
    const params = new URLSearchParams({
        action: 'TEMPLATE',
        text: title || 'Cita agendada',
        dates: `${startCompact}/${endCompact}`,
        ctz: timezone || 'Europe/Madrid',
        details: details || '',
        location: location || ''
    });
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function buildIcsContent({ uid, title, description, location, dateStr, timeStr, durationMinutes, timezone }) {
    const tz = timezone || 'Europe/Madrid';
    const { endDateStr, endTimeStr } = addMinutesToDateTime(dateStr, timeStr, durationMinutes);
    const startCompact = buildCompactStamp(dateStr, timeStr);
    const endCompact = buildCompactStamp(endDateStr, endTimeStr);
    const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const cleanIcs = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');

    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//StelaFunnels CRM//Calendar//ES',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        `UID:${uid}@stelafunnels.com`,
        `DTSTAMP:${nowStamp}`,
        `DTSTART;TZID=${tz}:${startCompact}`,
        `DTEND;TZID=${tz}:${endCompact}`,
        `SUMMARY:${cleanIcs(title)}`,
        `DESCRIPTION:${cleanIcs(description)}`,
        `LOCATION:${cleanIcs(location)}`,
        'END:VEVENT',
        'END:VCALENDAR'
    ].join('\r\n');
}

function formatModalityLabel(mod) {
    if (mod === 'phone') return 'Llamada Telefónica';
    if (mod === 'in_person') return 'Reunión Presencial';
    return 'Videollamada (Google Meet / Zoom)';
}

function getBaseUrl(req) {
    return (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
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

const requireSuperadmin = (req, res, next) => {
    const saUser = req.session?.superadminUser || (req.session?.user?.role === 'superadmin' ? req.session.user : null);
    if (!saUser || !saUser.tenantId) {
        return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión en SuperAdmin.' });
    }
    req.superadminUser = saUser;
    return next();
};

async function ensureCalendarSchema() {
    if (calendarSchemaReady) return;

    await pool.query(`
        CREATE TABLE IF NOT EXISTS crm_calendars (
            id TEXT PRIMARY KEY,
            tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
            scope TEXT NOT NULL DEFAULT 'tenant',
            global_key TEXT,
            slug TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            duration_minutes INTEGER DEFAULT 30,
            modality TEXT DEFAULT 'video',
            meeting_url TEXT DEFAULT '',
            location TEXT DEFAULT '',
            host_name TEXT DEFAULT '',
            host_email TEXT DEFAULT '',
            timezone TEXT DEFAULT 'Europe/Madrid',
            working_days JSONB DEFAULT '[1,2,3,4,5]'::jsonb,
            start_hour TEXT DEFAULT '09:00',
            end_hour TEXT DEFAULT '19:00',
            slot_interval INTEGER DEFAULT 30,
            calendly_url TEXT DEFAULT '',
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        );
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS crm_appointments (
            id TEXT PRIMARY KEY,
            calendar_id TEXT NOT NULL REFERENCES crm_calendars(id) ON DELETE CASCADE,
            tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
            scope TEXT NOT NULL DEFAULT 'tenant',
            lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL,
            guest_name TEXT NOT NULL,
            guest_email TEXT NOT NULL,
            guest_phone TEXT DEFAULT '',
            guest_company TEXT DEFAULT '',
            notes TEXT DEFAULT '',
            modality TEXT DEFAULT 'video',
            advisor_name TEXT DEFAULT '',
            appointment_date TEXT NOT NULL,
            appointment_time TEXT NOT NULL,
            duration_minutes INTEGER DEFAULT 30,
            timezone TEXT DEFAULT 'Europe/Madrid',
            status TEXT DEFAULT 'confirmed',
            source TEXT DEFAULT 'public_link',
            created_at TIMESTAMPTZ DEFAULT NOW(),
            updated_at TIMESTAMPTZ DEFAULT NOW()
        );
    `);

    await pool.query(`CREATE INDEX IF NOT EXISTS idx_crm_calendars_tenant ON crm_calendars(tenant_id);`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_calendars_global_key ON crm_calendars(global_key) WHERE global_key IS NOT NULL;`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_crm_appointments_cal_date ON crm_appointments(calendar_id, appointment_date);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_crm_appointments_tenant ON crm_appointments(tenant_id, appointment_date DESC);`);

    // Sembrar calendarios globales de StelaFunnels (Closer de Ventas y Soporte Técnico)
    const defaultNotifyEmail = (process.env.SALES_NOTIFY_EMAIL || process.env.SMTP_USER || 'raulgonzalezcard@gmail.com').trim();
    const supportNotifyEmail = (process.env.SUPPORT_NOTIFY_EMAIL || process.env.SMTP_USER || 'raulgonzalezcard@gmail.com').trim();

    await pool.query(
        `INSERT INTO crm_calendars (
            id, tenant_id, scope, global_key, slug, name, description,
            duration_minutes, modality, host_name, host_email,
            timezone, working_days, start_hour, end_hour, slot_interval, calendly_url, is_active
         ) VALUES (
            'cal_global_ventas', NULL, 'global', 'ventas', 'ventas',
            'Demo Ejecutiva · Closer de Ventas',
            'Sesión personalizada de 30 minutos para conocer StelaFunnels CRM aplicado a tu negocio.',
            30, 'choice', 'Equipo Comercial StelaFunnels', $1,
            'Europe/Madrid', '[1,2,3,4,5]'::jsonb, '09:30', '19:00', 30, '', TRUE
         )
         ON CONFLICT (slug) DO NOTHING`,
        [defaultNotifyEmail]
    );

    await pool.query(
        `INSERT INTO crm_calendars (
            id, tenant_id, scope, global_key, slug, name, description,
            duration_minutes, modality, host_name, host_email,
            timezone, working_days, start_hour, end_hour, slot_interval, calendly_url, is_active
         ) VALUES (
            'cal_global_soporte', NULL, 'global', 'soporte', 'soporte',
            'Sesión de Soporte Técnico · StelaFunnels',
            'Agenda una sesión directa con nuestro equipo de soporte para resolver dudas, configuraciones o integraciones.',
            30, 'video', 'Soporte Técnico StelaFunnels', $1,
            'Europe/Madrid', '[1,2,3,4,5]'::jsonb, '09:30', '18:30', 30, '', TRUE
         )
         ON CONFLICT (slug) DO NOTHING`,
        [supportNotifyEmail]
    );

    calendarSchemaReady = true;
}

async function generateUniqueCalendarSlug(baseName) {
    let base = toSlug(baseName);
    if (!base || ['ventas', 'soporte'].includes(base)) {
        base = 'cita-' + crypto.randomBytes(3).toString('hex');
    }
    const exists = await pool.query(`SELECT id FROM crm_calendars WHERE slug = $1 LIMIT 1`, [base]);
    if (exists.rows.length === 0) return base;
    return `${base}-${crypto.randomBytes(2).toString('hex')}`;
}

async function ensureDefaultTenantCalendar(tenantId) {
    await ensureCalendarSchema();
    const existing = await pool.query(
        `SELECT * FROM crm_calendars WHERE tenant_id = $1 AND scope = 'tenant' ORDER BY created_at ASC`,
        [tenantId]
    );
    if (existing.rows.length > 0) return existing.rows;

    const tenRes = await pool.query(
        `SELECT t.id, t.name, t.contact_email, t.timezone, t.address, t.city, u.email AS admin_email
         FROM tenants t
         LEFT JOIN users u ON u.tenant_id = t.id AND u.role = 'admin'
         WHERE t.id = $1
         LIMIT 1`,
        [tenantId]
    );
    const tenant = tenRes.rows[0];
    if (!tenant) return [];

    const slug = await generateUniqueCalendarSlug(`cita-${tenant.name || tenantId.slice(-6)}`);
    const hostEmail = tenant.contact_email || tenant.admin_email || '';
    const location = [tenant.address, tenant.city].filter(Boolean).join(', ');

    const inserted = await pool.query(
        `INSERT INTO crm_calendars (
            id, tenant_id, scope, slug, name, description,
            duration_minutes, modality, location, host_name, host_email,
            timezone, working_days, start_hour, end_hour, slot_interval, calendly_url, is_active
         ) VALUES (
            $1, $2, 'tenant', $3, $4, $5,
            30, 'choice', $6, $7, $8,
            $9, '[1,2,3,4,5]'::jsonb, '09:30', '19:00', 30, '', TRUE
         )
         RETURNING *`,
        [
            makeId('cal'),
            tenantId,
            slug,
            `Cita / Valoración · ${tenant.name}`,
            `Reserva tu llamada o reunión con el equipo de ${tenant.name}.`,
            location,
            tenant.name,
            hostEmail,
            tenant.timezone || 'Europe/Madrid'
        ]
    );

    return inserted.rows;
}

async function computeAvailableSlots(calendar, dateStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) {
        return { slots: [], reason: 'Fecha inválida.' };
    }

    const [y, m, d] = dateStr.split('-').map(Number);
    const targetUtc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    if (Number.isNaN(targetUtc.getTime())) return { slots: [], reason: 'Fecha inválida.' };

    const dayOfWeek = targetUtc.getUTCDay(); // 0=Dom .. 6=Sab
    const workingDays = Array.isArray(calendar.working_days) ? calendar.working_days.map(Number) : [1, 2, 3, 4, 5];
    if (!workingDays.includes(dayOfWeek)) {
        return { slots: [], reason: 'Día no laborable para este calendario.' };
    }

    const startMin = parseTimeToMinutes(calendar.start_hour, 540);
    const endMin = parseTimeToMinutes(calendar.end_hour, 1140);
    const duration = Math.max(15, Number(calendar.duration_minutes) || 30);
    const interval = Math.max(15, Number(calendar.slot_interval) || duration);

    const bookedRes = await pool.query(
        `SELECT appointment_time, duration_minutes
         FROM crm_appointments
         WHERE calendar_id = $1
           AND appointment_date = $2
           AND status <> 'cancelled'`,
        [calendar.id, dateStr]
    );

    const bookedRanges = bookedRes.rows.map((r) => {
        const bStart = parseTimeToMinutes(r.appointment_time, -1);
        const bDur = Math.max(15, Number(r.duration_minutes) || duration);
        return [bStart, bStart + bDur];
    });

    // Comprobar hora actual en zona horaria del calendario para no ofrecer horas pasadas hoy
    let todayStr = '';
    let nowMin = -1;
    try {
        const tz = calendar.timezone || 'Europe/Madrid';
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: tz,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).formatToParts(new Date());
        const map = {};
        parts.forEach((p) => { map[p.type] = p.value; });
        todayStr = `${map.year}-${map.month}-${map.day}`;
        nowMin = parseInt(map.hour, 10) * 60 + parseInt(map.minute, 10);
    } catch {
        todayStr = new Date().toISOString().slice(0, 10);
    }

    if (dateStr < todayStr) {
        return { slots: [], reason: 'Fecha pasada.' };
    }

    const slots = [];
    for (let cur = startMin; cur + duration <= endMin; cur += interval) {
        if (dateStr === todayStr && cur <= nowMin + 30) continue;

        const curEnd = cur + duration;
        const overlaps = bookedRanges.some(([bStart, bEnd]) => cur < bEnd && curEnd > bStart);
        if (!overlaps) {
            slots.push(minutesToHHMM(cur));
        }
    }

    return { slots, reason: '' };
}
async function sendAppointmentEmails({ calendar, appointment, baseUrl, companyName }) {
    const modalityLabel = formatModalityLabel(appointment.modality);
    const locationText = appointment.modality === 'video'
        ? (calendar.meeting_url || 'Videollamada (enlace enviado por el asesor)')
        : (appointment.modality === 'in_person' ? (calendar.location || companyName) : `Llamada al ${appointment.guest_phone || 'teléfono indicado'}`);

    const eventTitle = `${calendar.name} · ${appointment.guest_name}`;
    const eventDetails = [
        `Participante: ${appointment.guest_name}`,
        appointment.guest_company ? `Empresa: ${appointment.guest_company}` : '',
        appointment.guest_phone ? `Teléfono: ${appointment.guest_phone}` : '',
        `Modalidad: ${modalityLabel}`,
        appointment.advisor_name ? `Asesor: ${appointment.advisor_name}` : '',
        appointment.notes ? `Notas: ${appointment.notes}` : ''
    ].filter(Boolean).join('\n');

    const googleCalUrl = buildGoogleCalendarUrl({
        title: eventTitle,
        details: eventDetails,
        location: locationText,
        dateStr: appointment.appointment_date,
        timeStr: appointment.appointment_time,
        durationMinutes: appointment.duration_minutes,
        timezone: appointment.timezone
    });

    const icsUrl = `${baseUrl}/api/calendar/appointments/${encodeURIComponent(appointment.id)}/ics`;

    // 1. Correo de confirmación al invitado
    if (appointment.guest_email && appointment.guest_email.includes('@')) {
        await sendTransactionalEmail({
            to: appointment.guest_email,
            subject: `Cita confirmada: ${calendar.name} (${appointment.appointment_date} · ${appointment.appointment_time})`,
            replyTo: calendar.host_email || undefined,
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; color: #0f172a;">
                    <span style="display:inline-block; background:#dcfce7; color:#166534; font-size:11px; font-weight:800; padding:4px 10px; border-radius:999px; text-transform:uppercase;">Cita Confirmada</span>
                    <h2 style="margin: 12px 0 6px 0; color: #0f172a;">${escHtml(calendar.name)}</h2>
                    <p style="font-size: 14px; color: #475569; margin: 0 0 18px 0;">
                        Hola <strong>${escHtml(appointment.guest_name)}</strong>, tu cita con <strong>${escHtml(companyName)}</strong> ha quedado reservada correctamente.
                    </p>
                    <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px; padding:16px; font-size:13px; color:#334155; line-height:1.7;">
                        <div><strong>Fecha:</strong> ${escHtml(appointment.appointment_date)}</div>
                        <div><strong>Hora:</strong> ${escHtml(appointment.appointment_time)} (${escHtml(appointment.timezone)})</div>
                        <div><strong>Duración:</strong> ${appointment.duration_minutes} minutos</div>
                        <div><strong>Modalidad:</strong> ${escHtml(modalityLabel)}</div>
                        ${appointment.advisor_name ? `<div><strong>Asesor:</strong> ${escHtml(appointment.advisor_name)}</div>` : ''}
                        ${locationText ? `<div><strong>Ubicación / Enlace:</strong> ${escHtml(locationText)}</div>` : ''}
                    </div>
                    <div style="margin: 22px 0; text-align: center;">
                        <a href="${googleCalUrl}" target="_blank" style="display:inline-block; background:#2563eb; color:#ffffff; text-decoration:none; font-weight:800; font-size:13px; padding:12px 22px; border-radius:10px; margin-right:8px;">
                            Añadir a Google Calendar
                        </a>
                        <a href="${icsUrl}" target="_blank" style="display:inline-block; background:#f1f5f9; color:#0f172a; text-decoration:none; font-weight:700; font-size:13px; padding:12px 18px; border-radius:10px; border:1px solid #cbd5e1;">
                            Descargar .ICS
                        </a>
                    </div>
                    <hr style="border:none; border-top:1px solid #e2e8f0; margin:18px 0;">
                    <p style="font-size:11px; color:#94a3b8; margin:0;">${escHtml(companyName)} · Powered by StelaFunnels CRM</p>
                </div>
            `
        }).catch((err) => console.warn('Aviso enviando email al invitado:', err.message));
    }

    // 2. Correo de aviso al anfitrión / closer / soporte
    if (calendar.host_email && calendar.host_email.includes('@')) {
        await sendTransactionalEmail({
            to: calendar.host_email,
            subject: `Nueva cita agendada: ${appointment.guest_name} (${appointment.appointment_date} ${appointment.appointment_time})`,
            replyTo: appointment.guest_email || undefined,
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; color: #0f172a;">
                    <span style="display:inline-block; background:#dbeafe; color:#1d4ed8; font-size:11px; font-weight:800; padding:4px 10px; border-radius:999px; text-transform:uppercase;">Nueva Reserva</span>
                    <h2 style="margin: 12px 0 6px 0;">${escHtml(calendar.name)}</h2>
                    <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:12px; padding:16px; font-size:13px; color:#334155; line-height:1.7;">
                        <div><strong>Cliente:</strong> ${escHtml(appointment.guest_name)}</div>
                        <div><strong>Correo:</strong> ${escHtml(appointment.guest_email)}</div>
                        <div><strong>Teléfono / WhatsApp:</strong> ${escHtml(appointment.guest_phone || '-')}</div>
                        ${appointment.guest_company ? `<div><strong>Empresa / Sector:</strong> ${escHtml(appointment.guest_company)}</div>` : ''}
                        <div><strong>Fecha y Hora:</strong> ${escHtml(appointment.appointment_date)} · ${escHtml(appointment.appointment_time)} (${escHtml(appointment.timezone)})</div>
                        <div><strong>Modalidad:</strong> ${escHtml(modalityLabel)}</div>
                        ${appointment.advisor_name ? `<div><strong>Asesor seleccionado:</strong> ${escHtml(appointment.advisor_name)}</div>` : ''}
                        ${appointment.notes ? `<div><strong>Notas:</strong> ${escHtml(appointment.notes)}</div>` : ''}
                    </div>
                    <div style="margin: 20px 0; text-align: center;">
                        <a href="${googleCalUrl}" target="_blank" style="display:inline-block; background:#0f172a; color:#ffffff; text-decoration:none; font-weight:800; font-size:13px; padding:11px 20px; border-radius:10px;">
                            Guardar en mi Google Calendar
                        </a>
                    </div>
                </div>
            `
        }).catch((err) => console.warn('Aviso enviando email al anfitrión:', err.message));
    }

    return { googleCalUrl, icsUrl };
}

// ==========================================
// 1. RUTAS PÚBLICAS DE RESERVA (/c/:slug)
// ==========================================
router.get('/public/:slug', async (req, res) => {
    try {
        await ensureCalendarSchema();
        const slug = toSlug(req.params.slug);
        const result = await pool.query(
            `SELECT c.*, t.name AS tenant_name, t.industry AS tenant_industry, t.logo_url AS tenant_logo_url,
                    t.subscription_status
             FROM crm_calendars c
             LEFT JOIN tenants t ON t.id = c.tenant_id
             WHERE c.slug = $1
             LIMIT 1`,
            [slug]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Calendario no encontrado.' });
        }

        const cal = result.rows[0];
        if (!cal.is_active || cal.subscription_status === 'suspended') {
            return res.status(404).json({ success: false, error: 'Este calendario no está activo en este momento.' });
        }

        res.json({
            success: true,
            calendar: {
                id: cal.id,
                scope: cal.scope,
                global_key: cal.global_key || '',
                slug: cal.slug,
                name: cal.name,
                description: cal.description || '',
                duration_minutes: cal.duration_minutes || 30,
                modality: cal.modality || 'video',
                meeting_url: cal.meeting_url || '',
                location: cal.location || '',
                host_name: cal.host_name || cal.tenant_name || 'StelaFunnels',
                timezone: cal.timezone || 'Europe/Madrid',
                working_days: Array.isArray(cal.working_days) ? cal.working_days : [1, 2, 3, 4, 5],
                start_hour: cal.start_hour || '09:00',
                end_hour: cal.end_hour || '19:00',
                slot_interval: cal.slot_interval || 30,
                calendly_url: cal.calendly_url || '',
                brand_name: cal.scope === 'global' ? 'StelaFunnels' : (cal.tenant_name || 'StelaFunnels'),
                brand_industry: cal.scope === 'global' ? 'general' : (cal.tenant_industry || 'general'),
                brand_logo: cal.scope === 'global' ? '' : (cal.tenant_logo_url || '')
            }
        });
    } catch (err) {
        console.error('Error cargando calendario público:', err);
        res.status(500).json({ success: false, error: 'Error cargando calendario.' });
    }
});

router.get('/public/:slug/slots', async (req, res) => {
    try {
        await ensureCalendarSchema();
        const slug = toSlug(req.params.slug);
        const dateStr = String(req.query.date || '').trim();

        const result = await pool.query(
            `SELECT * FROM crm_calendars WHERE slug = $1 AND is_active = TRUE LIMIT 1`,
            [slug]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Calendario no encontrado.' });
        }

        const cal = result.rows[0];
        const { slots, reason } = await computeAvailableSlots(cal, dateStr);
        res.json({ success: true, date: dateStr, slots, reason });
    } catch (err) {
        console.error('Error consultando huecos:', err);
        res.status(500).json({ success: false, error: 'No se pudo consultar la disponibilidad.' });
    }
});

router.post('/public/:slug/book', async (req, res) => {
    try {
        await ensureCalendarSchema();
        const slug = toSlug(req.params.slug);

        const calRes = await pool.query(
            `SELECT c.*, t.name AS tenant_name, t.currency AS tenant_currency, t.subscription_status
             FROM crm_calendars c
             LEFT JOIN tenants t ON t.id = c.tenant_id
             WHERE c.slug = $1 AND c.is_active = TRUE
             LIMIT 1`,
            [slug]
        );
        if (calRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Calendario no encontrado o inactivo.' });
        }

        const cal = calRes.rows[0];
        if (cal.subscription_status === 'suspended') {
            return res.status(403).json({ success: false, error: 'Calendario no disponible.' });
        }

        const body = req.body || {};
        const guestName = String(body.name || '').trim();
        const guestEmail = String(body.email || '').trim().toLowerCase();
        const guestPhone = String(body.phone || '').trim();
        const guestCompany = String(body.company || '').trim();
        const notes = String(body.notes || '').trim();
        const dateStr = String(body.date || '').trim();
        const timeStr = String(body.time || '').trim();
        const advisorName = String(body.advisor || cal.host_name || '').trim();
        const requestedModality = ['video', 'phone', 'in_person'].includes(body.modality)
            ? body.modality
            : (cal.modality === 'choice' ? 'video' : (cal.modality || 'video'));
        const source = String(body.source || 'public_link').trim();
        const incomingLeadId = String(body.leadId || '').trim();

        if (!guestName || !guestEmail || !guestEmail.includes('@') || !dateStr || !timeStr) {
            return res.status(400).json({
                success: false,
                error: 'Completa nombre, correo válido, fecha y hora para confirmar la cita.'
            });
        }

        const { slots } = await computeAvailableSlots(cal, dateStr);
        if (!slots.includes(timeStr)) {
            return res.status(409).json({
                success: false,
                error: 'Ese horario acaba de ocuparse o no está disponible. Elige otra franja.'
            });
        }

        // Si es calendario de un cliente (tenant), crear o actualizar lead en fase 'cita_agendada'
        let linkedLeadId = null;
        if (cal.scope === 'tenant' && cal.tenant_id) {
            let existingLead = null;

            if (incomingLeadId) {
                const byId = await pool.query(
                    `SELECT * FROM leads WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
                    [incomingLeadId, cal.tenant_id]
                );
                existingLead = byId.rows[0] || null;
            }

            if (!existingLead) {
                const byContact = await pool.query(
                    `SELECT * FROM leads
                     WHERE tenant_id = $1
                       AND (LOWER(TRIM(COALESCE(email, ''))) = $2 OR ($3 <> '' AND phone = $3))
                     ORDER BY created_at DESC
                     LIMIT 1`,
                    [cal.tenant_id, guestEmail, guestPhone]
                );
                existingLead = byContact.rows[0] || null;
            }

            if (existingLead) {
                linkedLeadId = existingLead.id;
                const nextCustom = {
                    ...(existingLead.custom_data || {}),
                    proxima_cita: `${dateStr} ${timeStr}`,
                    modalidad_cita: formatModalityLabel(requestedModality)
                };
                if (notes) {
                    nextCustom._notas_crm = [existingLead.custom_data?._notas_crm, `[Cita ${dateStr} ${timeStr}] ${notes}`]
                        .filter(Boolean)
                        .join('\n');
                }
                await pool.query(
                    `UPDATE leads
                     SET stage = 'cita_agendada',
                         status = 'Abierto',
                         custom_data = $1::jsonb
                     WHERE id = $2`,
                    [JSON.stringify(nextCustom), existingLead.id]
                );
            } else {
                linkedLeadId = makeId('lead');
                const customData = {
                    proxima_cita: `${dateStr} ${timeStr}`,
                    modalidad_cita: formatModalityLabel(requestedModality),
                    ...(guestCompany ? { empresa_cliente: guestCompany } : {}),
                    ...(notes ? { _notas_crm: notes } : {})
                };
                await pool.query(
                    `INSERT INTO leads (
                        id, tenant_id, name, email, phone, value, currency,
                        stage, source, status, tags, custom_data, attribution
                     ) VALUES (
                        $1, $2, $3, $4, $5, 0, $6,
                        'cita_agendada', $7, 'Abierto', $8::jsonb, $9::jsonb, $10::jsonb
                     )`,
                    [
                        linkedLeadId,
                        cal.tenant_id,
                        guestName,
                        guestEmail,
                        guestPhone || null,
                        cal.tenant_currency || 'EUR',
                        `Calendario (${cal.name})`,
                        JSON.stringify(['Cita Agendada']),
                        JSON.stringify(customData),
                        JSON.stringify({ calendar_id: cal.id, calendar_slug: cal.slug, source })
                    ]
                );
            }
        }

        const apptId = makeId('apt');
        const inserted = await pool.query(
            `INSERT INTO crm_appointments (
                id, calendar_id, tenant_id, scope, lead_id,
                guest_name, guest_email, guest_phone, guest_company, notes,
                modality, advisor_name, appointment_date, appointment_time,
                duration_minutes, timezone, status, source
             ) VALUES (
                $1, $2, $3, $4, $5,
                $6, $7, $8, $9, $10,
                $11, $12, $13, $14,
                $15, $16, 'confirmed', $17
             )
             RETURNING *`,
            [
                apptId,
                cal.id,
                cal.tenant_id || null,
                cal.scope,
                linkedLeadId,
                guestName,
                guestEmail,
                guestPhone,
                guestCompany,
                notes,
                requestedModality,
                advisorName,
                dateStr,
                timeStr,
                cal.duration_minutes || 30,
                cal.timezone || 'Europe/Madrid',
                source
            ]
        );

        const appointment = inserted.rows[0];
        const companyName = cal.scope === 'global' ? 'StelaFunnels' : (cal.tenant_name || cal.host_name || 'StelaFunnels');
        const baseUrl = getBaseUrl(req);

        // Notificación en la campana del CRM para citas del tenant
        if (cal.scope === 'tenant' && cal.tenant_id) {
            await createNotification(cal.tenant_id, {
                category: 'meta_lead',
                title: `Nueva cita agendada: ${guestName}`,
                body: `${cal.name} · ${dateStr} a las ${timeStr} (${formatModalityLabel(requestedModality)})`,
                targetView: 'calendar',
                targetId: apptId,
                externalKey: `apt:${apptId}`
            });
        }

        const { googleCalUrl, icsUrl } = await sendAppointmentEmails({
            calendar: cal,
            appointment,
            baseUrl,
            companyName
        });

        res.status(201).json({
            success: true,
            appointment,
            googleCalendarUrl: googleCalUrl,
            icsUrl,
            message: `¡Cita confirmada para el ${dateStr} a las ${timeStr}!`
        });
    } catch (err) {
        console.error('Error reservando cita:', err);
        res.status(500).json({ success: false, error: 'Error interno al guardar la cita.' });
    }
});

router.get('/appointments/:id/ics', async (req, res) => {
    try {
        await ensureCalendarSchema();
        const found = await pool.query(
            `SELECT a.*, c.name AS calendar_name, c.meeting_url, c.location, t.name AS tenant_name
             FROM crm_appointments a
             JOIN crm_calendars c ON c.id = a.calendar_id
             LEFT JOIN tenants t ON t.id = a.tenant_id
             WHERE a.id = $1
             LIMIT 1`,
            [req.params.id]
        );
        if (found.rows.length === 0) return res.status(404).send('Cita no encontrada.');

        const a = found.rows[0];
        const locationText = a.modality === 'video'
            ? (a.meeting_url || 'Videollamada')
            : (a.modality === 'in_person' ? (a.location || a.tenant_name || 'Presencial') : (a.guest_phone || 'Teléfono'));

        const ics = buildIcsContent({
            uid: a.id,
            title: `${a.calendar_name} · ${a.guest_name}`,
            description: `Modalidad: ${formatModalityLabel(a.modality)}${a.notes ? `\nNotas: ${a.notes}` : ''}`,
            location: locationText,
            dateStr: a.appointment_date,
            timeStr: a.appointment_time,
            durationMinutes: a.duration_minutes || 30,
            timezone: a.timezone || 'Europe/Madrid'
        });

        res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="cita-${a.appointment_date}.ics"`);
        res.send(ics);
    } catch (err) {
        console.error('Error generando .ics:', err);
        res.status(500).send('Error generando archivo de calendario.');
    }
});

// ==========================================
// 2. RUTAS PRIVADAS DEL CLIENTE (CRM MULTI-TENANT)
// ==========================================
router.get('/my', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const calendars = await ensureDefaultTenantCalendar(tenantId);

        const [aptsRes, supportRes] = await Promise.all([
            pool.query(
                `SELECT a.*, c.name AS calendar_name, c.slug AS calendar_slug, c.meeting_url, c.location
                 FROM crm_appointments a
                 JOIN crm_calendars c ON c.id = a.calendar_id
                 WHERE a.tenant_id = $1 AND a.scope = 'tenant'
                 ORDER BY a.appointment_date DESC, a.appointment_time DESC
                 LIMIT 100`,
                [tenantId]
            ),
            pool.query(
                `SELECT slug, name, calendly_url, is_active FROM crm_calendars WHERE global_key = 'soporte' LIMIT 1`
            )
        ]);

        const baseUrl = getBaseUrl(req);
        const appointments = aptsRes.rows.map((a) => ({
            ...a,
            googleCalendarUrl: buildGoogleCalendarUrl({
                title: `${a.calendar_name} · ${a.guest_name}`,
                details: `${formatModalityLabel(a.modality)} · ${a.guest_phone || a.guest_email}${a.notes ? `\n${a.notes}` : ''}`,
                location: a.modality === 'video' ? (a.meeting_url || 'Videollamada') : (a.location || ''),
                dateStr: a.appointment_date,
                timeStr: a.appointment_time,
                durationMinutes: a.duration_minutes || 30,
                timezone: a.timezone || 'Europe/Madrid'
            }),
            icsUrl: `${baseUrl}/api/calendar/appointments/${encodeURIComponent(a.id)}/ics`
        }));

        res.json({
            success: true,
            calendars,
            appointments,
            supportCalendar: supportRes.rows[0] || { slug: 'soporte', name: 'Soporte Técnico', calendly_url: '', is_active: true }
        });
    } catch (err) {
        console.error('Error cargando calendario del cliente:', err);
        res.status(500).json({ success: false, error: 'Error cargando tu calendario y citas.' });
    }
});

router.post('/my/calendars', requireClientAuth, async (req, res) => {
    try {
        await ensureCalendarSchema();
        const tenantId = req.session.user.tenantId;
        const body = req.body || {};
        const name = String(body.name || '').trim();
        if (!name) return res.status(400).json({ success: false, error: 'El nombre del calendario es obligatorio.' });

        const slug = await generateUniqueCalendarSlug(body.slug || name);
        const workingDays = Array.isArray(body.working_days) && body.working_days.length
            ? body.working_days.map(Number).filter((d) => d >= 0 && d <= 6)
            : [1, 2, 3, 4, 5];

        const inserted = await pool.query(
            `INSERT INTO crm_calendars (
                id, tenant_id, scope, slug, name, description,
                duration_minutes, modality, meeting_url, location,
                host_name, host_email, timezone, working_days,
                start_hour, end_hour, slot_interval, calendly_url, is_active
             ) VALUES (
                $1, $2, 'tenant', $3, $4, $5,
                $6, $7, $8, $9,
                $10, $11, $12, $13::jsonb,
                $14, $15, $16, $17, TRUE
             )
             RETURNING *`,
            [
                makeId('cal'),
                tenantId,
                slug,
                name,
                String(body.description || '').trim(),
                Math.max(15, parseInt(body.duration_minutes, 10) || 30),
                ['video', 'phone', 'in_person', 'choice'].includes(body.modality) ? body.modality : 'choice',
                String(body.meeting_url || '').trim(),
                String(body.location || '').trim(),
                String(body.host_name || req.session.user.companyName || req.session.user.name || '').trim(),
                String(body.host_email || req.session.user.email || '').trim(),
                String(body.timezone || 'Europe/Madrid').trim(),
                JSON.stringify(workingDays),
                String(body.start_hour || '09:30').trim(),
                String(body.end_hour || '19:00').trim(),
                Math.max(15, parseInt(body.slot_interval || body.duration_minutes, 10) || 30),
                sanitizeCalendlyUrl(body.calendly_url)
            ]
        );

        res.status(201).json({ success: true, calendar: inserted.rows[0] });
    } catch (err) {
        console.error('Error creando calendario:', err);
        res.status(500).json({ success: false, error: 'No se pudo crear el calendario.' });
    }
});

router.put('/my/calendars/:id', requireClientAuth, async (req, res) => {
    try {
        await ensureCalendarSchema();
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;
        const body = req.body || {};

        const name = String(body.name || '').trim();
        if (!name) return res.status(400).json({ success: false, error: 'El nombre es obligatorio.' });

        let cleanSlug = toSlug(body.slug || name);
        if (!cleanSlug || ['ventas', 'soporte'].includes(cleanSlug)) {
            return res.status(400).json({ success: false, error: 'Elige otro enlace URL válido (ventas y soporte están reservados).' });
        }

        const dup = await pool.query(`SELECT id FROM crm_calendars WHERE slug = $1 AND id <> $2`, [cleanSlug, id]);
        if (dup.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'Ese enlace URL ya está en uso.' });
        }

        const workingDays = Array.isArray(body.working_days) && body.working_days.length
            ? body.working_days.map(Number).filter((d) => d >= 0 && d <= 6)
            : [1, 2, 3, 4, 5];

        const updated = await pool.query(
            `UPDATE crm_calendars
             SET name = $1,
                 slug = $2,
                 description = $3,
                 duration_minutes = $4,
                 modality = $5,
                 meeting_url = $6,
                 location = $7,
                 host_name = $8,
                 host_email = $9,
                 timezone = $10,
                 working_days = $11::jsonb,
                 start_hour = $12,
                 end_hour = $13,
                 slot_interval = $14,
                 calendly_url = $15,
                 is_active = $16,
                 updated_at = NOW()
             WHERE id = $17 AND tenant_id = $18 AND scope = 'tenant'
             RETURNING *`,
            [
                name,
                cleanSlug,
                String(body.description || '').trim(),
                Math.max(15, parseInt(body.duration_minutes, 10) || 30),
                ['video', 'phone', 'in_person', 'choice'].includes(body.modality) ? body.modality : 'choice',
                String(body.meeting_url || '').trim(),
                String(body.location || '').trim(),
                String(body.host_name || '').trim(),
                String(body.host_email || '').trim(),
                String(body.timezone || 'Europe/Madrid').trim(),
                JSON.stringify(workingDays),
                String(body.start_hour || '09:30').trim(),
                String(body.end_hour || '19:00').trim(),
                Math.max(15, parseInt(body.slot_interval || body.duration_minutes, 10) || 30),
                sanitizeCalendlyUrl(body.calendly_url),
                body.is_active !== false,
                id,
                tenantId
            ]
        );

        if (updated.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Calendario no encontrado.' });
        }

        res.json({ success: true, calendar: updated.rows[0] });
    } catch (err) {
        console.error('Error actualizando calendario:', err);
        res.status(500).json({ success: false, error: 'No se pudo actualizar el calendario.' });
    }
});

router.delete('/my/calendars/:id', requireClientAuth, async (req, res) => {
    try {
        await ensureCalendarSchema();
        const tenantId = req.session.user.tenantId;
        const cntRes = await pool.query(
            `SELECT COUNT(*)::int AS cnt FROM crm_calendars WHERE tenant_id = $1 AND scope = 'tenant'`,
            [tenantId]
        );
        if ((cntRes.rows[0]?.cnt || 0) <= 1) {
            return res.status(400).json({ success: false, error: 'Debes mantener al menos un calendario activo en tu CRM.' });
        }

        const del = await pool.query(
            `DELETE FROM crm_calendars WHERE id = $1 AND tenant_id = $2 AND scope = 'tenant' RETURNING id`,
            [req.params.id, tenantId]
        );
        if (del.rows.length === 0) return res.status(404).json({ success: false, error: 'Calendario no encontrado.' });

        res.json({ success: true });
    } catch (err) {
        console.error('Error eliminando calendario:', err);
        res.status(500).json({ success: false, error: 'No se pudo eliminar el calendario.' });
    }
});

router.post('/my/appointments', requireClientAuth, async (req, res) => {
    try {
        await ensureCalendarSchema();
        const tenantId = req.session.user.tenantId;
        const body = req.body || {};

        const calRes = await pool.query(
            `SELECT c.*, t.name AS tenant_name FROM crm_calendars c
             LEFT JOIN tenants t ON t.id = c.tenant_id
             WHERE c.id = $1 AND c.tenant_id = $2 AND c.scope = 'tenant'
             LIMIT 1`,
            [body.calendar_id, tenantId]
        );
        if (calRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Selecciona un calendario válido.' });
        }
        const cal = calRes.rows[0];

        const guestName = String(body.guest_name || '').trim();
        const guestEmail = String(body.guest_email || '').trim().toLowerCase();
        const guestPhone = String(body.guest_phone || '').trim();
        const dateStr = String(body.appointment_date || '').trim();
        const timeStr = String(body.appointment_time || '').trim();
        const notes = String(body.notes || '').trim();
        const modality = ['video', 'phone', 'in_person'].includes(body.modality) ? body.modality : 'video';
        const leadId = String(body.lead_id || '').trim() || null;

        if (!guestName || !dateStr || !timeStr) {
            return res.status(400).json({ success: false, error: 'Nombre, fecha y hora son obligatorios.' });
        }

        if (leadId) {
            await pool.query(
                `UPDATE leads SET stage = 'cita_agendada' WHERE id = $1 AND tenant_id = $2`,
                [leadId, tenantId]
            ).catch(() => {});
        }

        const apptId = makeId('apt');
        const inserted = await pool.query(
            `INSERT INTO crm_appointments (
                id, calendar_id, tenant_id, scope, lead_id,
                guest_name, guest_email, guest_phone, notes, modality,
                advisor_name, appointment_date, appointment_time,
                duration_minutes, timezone, status, source
             ) VALUES (
                $1, $2, $3, 'tenant', $4,
                $5, $6, $7, $8, $9,
                $10, $11, $12,
                $13, $14, 'confirmed', 'crm_manual'
             )
             RETURNING *`,
            [
                apptId,
                cal.id,
                tenantId,
                leadId,
                guestName,
                guestEmail || 'sin-correo@stelafunnels.local',
                guestPhone,
                notes,
                modality,
                cal.host_name || req.session.user.name || '',
                dateStr,
                timeStr,
                cal.duration_minutes || 30,
                cal.timezone || 'Europe/Madrid'
            ]
        );

        const appointment = inserted.rows[0];
        if (guestEmail && guestEmail.includes('@') && body.sendEmail !== false) {
            await sendAppointmentEmails({
                calendar: cal,
                appointment,
                baseUrl: getBaseUrl(req),
                companyName: cal.tenant_name || req.session.user.companyName || 'StelaFunnels'
            });
        }

        res.status(201).json({ success: true, appointment });
    } catch (err) {
        console.error('Error creando cita manual:', err);
        res.status(500).json({ success: false, error: 'No se pudo crear la cita.' });
    }
});

router.patch('/my/appointments/:id', requireClientAuth, async (req, res) => {
    try {
        await ensureCalendarSchema();
        const tenantId = req.session.user.tenantId;
        const status = ['confirmed', 'completed', 'cancelled', 'no_show'].includes(req.body?.status)
            ? req.body.status
            : null;
        const notes = req.body?.notes !== undefined ? String(req.body.notes) : null;

        const updated = await pool.query(
            `UPDATE crm_appointments
             SET status = COALESCE($1, status),
                 notes = COALESCE($2, notes),
                 updated_at = NOW()
             WHERE id = $3 AND tenant_id = $4 AND scope = 'tenant'
             RETURNING *`,
            [status, notes, req.params.id, tenantId]
        );
        if (updated.rows.length === 0) return res.status(404).json({ success: false, error: 'Cita no encontrada.' });

        res.json({ success: true, appointment: updated.rows[0] });
    } catch (err) {
        console.error('Error actualizando cita:', err);
        res.status(500).json({ success: false, error: 'No se pudo actualizar la cita.' });
    }
});

router.delete('/my/appointments/:id', requireClientAuth, async (req, res) => {
    try {
        await ensureCalendarSchema();
        const del = await pool.query(
            `DELETE FROM crm_appointments WHERE id = $1 AND tenant_id = $2 AND scope = 'tenant' RETURNING id`,
            [req.params.id, req.session.user.tenantId]
        );
        if (del.rows.length === 0) return res.status(404).json({ success: false, error: 'Cita no encontrada.' });
        res.json({ success: true });
    } catch (err) {
        console.error('Error eliminando cita:', err);
        res.status(500).json({ success: false, error: 'No se pudo eliminar la cita.' });
    }
});

// ==========================================
// 3. RUTAS GLOBALES DE SUPERADMIN (CLOSER DE VENTAS Y SOPORTE)
// ==========================================
router.get('/global', requireSuperadmin, async (req, res) => {
    try {
        await ensureCalendarSchema();
        const [calsRes, aptsRes] = await Promise.all([
            pool.query(`SELECT * FROM crm_calendars WHERE scope = 'global' ORDER BY global_key ASC`),
            pool.query(
                `SELECT a.*, c.name AS calendar_name, c.global_key
                 FROM crm_appointments a
                 JOIN crm_calendars c ON c.id = a.calendar_id
                 WHERE a.scope = 'global'
                 ORDER BY a.appointment_date DESC, a.appointment_time DESC
                 LIMIT 100`
            )
        ]);
        res.json({ success: true, calendars: calsRes.rows, appointments: aptsRes.rows });
    } catch (err) {
        console.error('Error cargando calendarios globales:', err);
        res.status(500).json({ success: false, error: 'No se pudieron cargar los calendarios globales.' });
    }
});

router.put('/global/:globalKey', requireSuperadmin, async (req, res) => {
    try {
        await ensureCalendarSchema();
        const key = req.params.globalKey;
        if (!['ventas', 'soporte'].includes(key)) {
            return res.status(400).json({ success: false, error: 'Clave global inválida (usa ventas o soporte).' });
        }

        const body = req.body || {};
        const workingDays = Array.isArray(body.working_days) && body.working_days.length
            ? body.working_days.map(Number).filter((d) => d >= 0 && d <= 6)
            : [1, 2, 3, 4, 5];

        const updated = await pool.query(
            `UPDATE crm_calendars
             SET name = COALESCE(NULLIF($1, ''), name),
                 description = $2,
                 host_name = $3,
                 host_email = $4,
                 meeting_url = $5,
                 duration_minutes = $6,
                 start_hour = $7,
                 end_hour = $8,
                 slot_interval = $9,
                 working_days = $10::jsonb,
                 calendly_url = $11,
                 is_active = $12,
                 updated_at = NOW()
             WHERE scope = 'global' AND global_key = $13
             RETURNING *`,
            [
                String(body.name || '').trim(),
                String(body.description || '').trim(),
                String(body.host_name || '').trim(),
                String(body.host_email || '').trim(),
                String(body.meeting_url || '').trim(),
                Math.max(15, parseInt(body.duration_minutes, 10) || 30),
                String(body.start_hour || '09:30').trim(),
                String(body.end_hour || '19:00').trim(),
                Math.max(15, parseInt(body.slot_interval || body.duration_minutes, 10) || 30),
                JSON.stringify(workingDays),
                sanitizeCalendlyUrl(body.calendly_url),
                body.is_active !== false,
                key
            ]
        );

        res.json({ success: true, calendar: updated.rows[0] });
    } catch (err) {
        console.error('Error actualizando calendario global:', err);
        res.status(500).json({ success: false, error: 'No se pudo actualizar el calendario global.' });
    }
});

router.patch('/global/appointments/:id', requireSuperadmin, async (req, res) => {
    try {
        await ensureCalendarSchema();
        const status = ['confirmed', 'completed', 'cancelled', 'no_show'].includes(req.body?.status)
            ? req.body.status
            : null;
        if (!status) return res.status(400).json({ success: false, error: 'Estado inválido.' });

        const updated = await pool.query(
            `UPDATE crm_appointments SET status = $1, updated_at = NOW() WHERE id = $2 AND scope = 'global' RETURNING *`,
            [status, req.params.id]
        );
        if (updated.rows.length === 0) return res.status(404).json({ success: false, error: 'Cita no encontrada.' });
        res.json({ success: true, appointment: updated.rows[0] });
    } catch (err) {
        console.error('Error actualizando cita global:', err);
        res.status(500).json({ success: false, error: 'No se pudo actualizar la cita.' });
    }
});

router.ensureCalendarSchema = ensureCalendarSchema;
module.exports = router;