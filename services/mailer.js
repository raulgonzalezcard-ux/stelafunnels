const nodemailer = require('nodemailer');

let ResendClient = null;
try {
    const { Resend } = require('resend');
    ResendClient = Resend;
} catch (e) {
    ResendClient = null;
}

async function sendViaHttpsWebhook({ to, subject, html, replyTo }) {
    const webhookUrl = (process.env.MAIL_WEBHOOK_URL || '').trim();
    if (!webhookUrl) return null;

    const secret = (process.env.MAIL_WEBHOOK_SECRET || 'stela_mail_2026_seguro').trim();
    const fromName = (process.env.SMTP_FROM_NAME || 'StelaFunnels CRM').trim();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
        const resp = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            redirect: 'follow',
            signal: controller.signal,
            body: JSON.stringify({
                secret,
                to,
                subject,
                html,
                fromName,
                replyTo: replyTo || ''
            })
        });

        const rawText = await resp.text();
        let parsed = null;
        try {
            parsed = JSON.parse(rawText);
        } catch {
            parsed = null;
        }

        if (resp.ok && parsed && parsed.ok) {
            return { sent: true, provider: 'gmail_https', error: null };
        }

        const errMsg = parsed?.error || `Respuesta inesperada (${resp.status}) del puente HTTPS de Gmail.`;
        console.error('Error en puente HTTPS de Gmail:', errMsg);
        return { sent: false, provider: 'gmail_https', error: errMsg };
    } catch (err) {
        const msg = err.name === 'AbortError'
            ? 'Tiempo de espera agotado conectando con el puente HTTPS de Gmail.'
            : (err.message || 'Error conectando con el puente HTTPS de Gmail.');
        console.error('Error en puente HTTPS de Gmail:', msg);
        return { sent: false, provider: 'gmail_https', error: msg };
    } finally {
        clearTimeout(timer);
    }
}

async function sendTransactionalEmail({ to, subject, html, replyTo }) {
    // 1. Prioridad: Puente HTTPS (puerto 443, inmune al bloqueo SMTP de DigitalOcean)
    if ((process.env.MAIL_WEBHOOK_URL || '').trim()) {
        return sendViaHttpsWebhook({ to, subject, html, replyTo });
    }

    // 2. Respaldo SMTP con timeout corto
    const smtpUser = (process.env.SMTP_USER || '').trim();
    const smtpPass = (process.env.SMTP_PASS || '').replace(/\s+/g, '').trim();

    if (smtpUser && smtpPass) {
        try {
            const smtpHost = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
            const smtpPort = parseInt(process.env.SMTP_PORT || '465', 10);
            const transporter = nodemailer.createTransport({
                host: smtpHost,
                port: smtpPort,
                secure: smtpPort === 465,
                family: 4,
                connectionTimeout: 8000,
                greetingTimeout: 8000,
                socketTimeout: 10000,
                auth: { user: smtpUser, pass: smtpPass }
            });

            const fromName = (process.env.SMTP_FROM_NAME || 'StelaFunnels CRM').trim();
            const info = await transporter.sendMail({
                from: `"${fromName}" <${smtpUser}>`,
                to: Array.isArray(to) ? to.join(', ') : to,
                subject,
                html,
                ...(replyTo ? { replyTo } : {})
            });
            return { sent: true, provider: 'smtp', messageId: info.messageId, error: null };
        } catch (err) {
            console.error('Error SMTP:', err.message || err);
            return { sent: false, provider: 'smtp', error: err.message || 'Error conectando por SMTP.' };
        }
    }

    // 3. Respaldo Resend (HTTPS)
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey || !ResendClient) {
        return {
            sent: false,
            provider: 'none',
            error: 'Configura MAIL_WEBHOOK_URL en Coolify para enviar correos automáticamente.'
        };
    }

    const fromAddress = (process.env.EMAIL_FROM && !process.env.EMAIL_FROM.includes('resend.dev'))
        ? process.env.EMAIL_FROM
        : 'StelaFunnels CRM <no-reply@stelafunnels.com>';

    try {
        const resend = new ResendClient(apiKey);
        const { error } = await resend.emails.send({
            from: fromAddress,
            to: Array.isArray(to) ? to : [to],
            subject,
            html
        });
        if (error) {
            return { sent: false, provider: 'resend', error: error.message || 'Resend rechazó el envío.' };
        }
        return { sent: true, provider: 'resend', error: null };
    } catch (err) {
        return { sent: false, provider: 'resend', error: err.message || 'No se pudo enviar el correo.' };
    }
}

module.exports = { sendTransactionalEmail };