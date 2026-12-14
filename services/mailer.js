const nodemailer = require('nodemailer');

let ResendClient = null;
try {
    const { Resend } = require('resend');
    ResendClient = Resend;
} catch (e) {
    ResendClient = null;
}

async function sendTransactionalEmail({ to, subject, html, replyTo }) {
    const smtpUser = (process.env.SMTP_USER || '').trim();
    const smtpPass = (process.env.SMTP_PASS || '').replace(/\s+/g, '').trim();

    if (smtpUser && smtpPass) {
        try {
            const smtpHost = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
            const smtpPort = parseInt(process.env.SMTP_PORT || '465', 10);
            const secure = smtpPort === 465;

            const transporter = nodemailer.createTransport({
                host: smtpHost,
                port: smtpPort,
                secure,
                auth: {
                    user: smtpUser,
                    pass: smtpPass
                }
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
            console.error('Error enviando correo vía SMTP/Gmail:', err);
            return { sent: false, provider: 'smtp', error: err.message || 'Error conectando con el servidor SMTP.' };
        }
    }

    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey || !ResendClient) {
        return {
            sent: false,
            provider: 'none',
            error: 'Configura SMTP_USER y SMTP_PASS en Coolify para enviar correos automáticamente.'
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