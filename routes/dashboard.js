const express = require('express');
const router = express.Router();
const { pool, decryptToken } = require('../db');

const META_API_VERSION = process.env.META_API_VERSION || 'v25.0';

const requireClientAuth = (req, res, next) => {
    if (!req.session || !req.session.user || !req.session.user.tenantId) {
        return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
    }
    if (req.session.user.status === 'suspended') {
        return res.status(403).json({ success: false, error: 'Cuenta suspendida.' });
    }
    return next();
};

function resolveMonthRange(monthParam) {
    const now = new Date();
    let year = now.getFullYear();
    let monthNum = now.getMonth() + 1;

    if (typeof monthParam === 'string' && /^\d{4}-\d{2}$/.test(monthParam.trim())) {
        const [y, m] = monthParam.trim().split('-').map(Number);
        if (y >= 2020 && y <= 2100 && m >= 1 && m <= 12) {
            year = y;
            monthNum = m;
        }
    }

    const mm = String(monthNum).padStart(2, '0');
    const since = `${year}-${mm}-01`;
    const lastDayOfMonth = new Date(year, monthNum, 0).getDate();
    const isCurrentMonth = year === now.getFullYear() && monthNum === now.getMonth() + 1;
    const endDay = isCurrentMonth ? now.getDate() : lastDayOfMonth;
    const until = `${year}-${mm}-${String(endDay).padStart(2, '0')}`;

    const labelDate = new Date(year, monthNum - 1, 1);
    const label = labelDate.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });

    return {
        month: `${year}-${mm}`,
        label: label.charAt(0).toUpperCase() + label.slice(1),
        since,
        until
    };
}

function extractMetaLeadResults(actions) {
    if (!Array.isArray(actions)) return 0;
    const priorityTypes = [
        'lead',
        'onsite_conversion.lead_grouped',
        'offsite_conversion.fb_pixel_lead',
        'submit_application_total'
    ];
    for (const type of priorityTypes) {
        const found = actions.find((a) => a.action_type === type);
        if (found && Number(found.value) > 0) {
            return parseInt(found.value, 10) || 0;
        }
    }
    return 0;
}

async function getTenantMetaToken(tenantId) {
    const res = await pool.query(
        `SELECT access_token FROM tenant_integrations WHERE tenant_id = $1 AND provider = 'meta' LIMIT 1`,
        [tenantId]
    );
    if (res.rows.length === 0) return null;
    return decryptToken(res.rows[0].access_token);
}

// ==========================================
// RESUMEN MENSUAL DE PUBLICIDAD (CPL, GASTO MENSUAL Y RESULTADOS POR VÍDEO)
// ==========================================
router.get('/ads-monthly', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const sync = req.query.sync === 'true';
        const range = resolveMonthRange(req.query.month);

        const [campsRes, leadsBySiteRes, totalMonthLeadsRes, tenantRes, accessToken] = await Promise.all([
            pool.query(
                `SELECT c.*, s.name AS site_name
                 FROM crm_ad_campaigns c
                 LEFT JOIN crm_sites s ON s.id = c.site_id
                 WHERE c.tenant_id = $1
                 ORDER BY c.created_at DESC`,
                [tenantId]
            ),
            pool.query(
                `SELECT funnel_id, COUNT(*)::int AS cnt
                 FROM leads
                 WHERE tenant_id = $1
                   AND funnel_id IS NOT NULL
                   AND created_at >= $2::date
                   AND created_at < ($3::date + INTERVAL '1 day')
                 GROUP BY funnel_id`,
                [tenantId, range.since, range.until]
            ),
            pool.query(
                `SELECT COUNT(*)::int AS cnt
                 FROM leads
                 WHERE tenant_id = $1
                   AND created_at >= $2::date
                   AND created_at < ($3::date + INTERVAL '1 day')`,
                [tenantId, range.since, range.until]
            ),
            pool.query(`SELECT currency FROM tenants WHERE id = $1`, [tenantId]),
            getTenantMetaToken(tenantId)
        ]);

        const currency = (tenantRes.rows[0]?.currency || req.session.user.currency || 'EUR').toUpperCase();
        const crmLeadsBySite = new Map();
        for (const row of leadsBySiteRes.rows) {
            crmLeadsBySite.set(row.funnel_id, Number(row.cnt) || 0);
        }
        const totalCrmMonthLeads = Number(totalMonthLeadsRes.rows[0]?.cnt) || 0;

        const campaigns = campsRes.rows;
        const videos = [];
        let totalSpend = 0;
        let totalAdLeads = 0;
        let totalImpressions = 0;
        let totalClicks = 0;
        let lastSyncedAt = null;

        const timeRangeParam = encodeURIComponent(JSON.stringify({ since: range.since, until: range.until }));

        for (const camp of campaigns) {
            const metrics = (camp.metrics && typeof camp.metrics === 'object') ? { ...camp.metrics } : {};
            const monthlyMap = (metrics.monthly && typeof metrics.monthly === 'object') ? { ...metrics.monthly } : {};
            let monthEntry = monthlyMap[range.month] || null;

            const isStale = !monthEntry?.synced_at || (Date.now() - new Date(monthEntry.synced_at).getTime() > 15 * 60 * 1000);
            const shouldFetchMeta = Boolean(accessToken && camp.meta_campaign_id && (sync || !monthEntry || isStale));

            if (shouldFetchMeta) {
                try {
                    const insightUrl =
                        `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(camp.meta_campaign_id)}/insights` +
                        `?fields=spend,impressions,clicks,ctr,actions&time_range=${timeRangeParam}&access_token=${encodeURIComponent(accessToken)}`;
                    const resp = await fetch(insightUrl);
                    const data = await resp.json();

                    if (!data.error) {
                        const row = data?.data?.[0] || {};
                        const spend = Number(parseFloat(row.spend || 0).toFixed(2));
                        const impressions = parseInt(row.impressions || 0, 10) || 0;
                        const clicks = parseInt(row.clicks || 0, 10) || 0;
                        const metaLeads = extractMetaLeadResults(row.actions);

                        monthEntry = {
                            spend,
                            impressions,
                            clicks,
                            meta_leads: metaLeads,
                            synced_at: new Date().toISOString()
                        };
                        monthlyMap[range.month] = monthEntry;
                        metrics.monthly = monthlyMap;

                        await pool.query(
                            `UPDATE crm_ad_campaigns SET metrics = $1::jsonb, updated_at = NOW() WHERE id = $2`,
                            [JSON.stringify(metrics), camp.id]
                        ).catch(() => {});
                    }
                } catch (e) {}
            }

            // Si aún no hay lectura mensual de Meta, respaldar con métricas guardadas solo si la campaña se creó en ese mes
            const campMonth = camp.created_at ? new Date(camp.created_at).toISOString().slice(0, 7) : '';
            const spend = monthEntry
                ? Number(monthEntry.spend || 0)
                : (campMonth === range.month ? Number(metrics.spend || 0) : 0);
            const impressions = monthEntry
                ? Number(monthEntry.impressions || 0)
                : (campMonth === range.month ? Number(metrics.impressions || 0) : 0);
            const clicks = monthEntry
                ? Number(monthEntry.clicks || 0)
                : (campMonth === range.month ? Number(metrics.clicks || 0) : 0);
            const metaLeads = monthEntry
                ? Number(monthEntry.meta_leads || 0)
                : (campMonth === range.month ? Number(metrics.meta_results || metrics.results || 0) : 0);

            const crmLeads = camp.site_id ? (crmLeadsBySite.get(camp.site_id) || 0) : 0;
            const videoLeads = Math.max(metaLeads, crmLeads);
            const videoCpl = videoLeads > 0 ? Number((spend / videoLeads).toFixed(2)) : 0;

            totalSpend += spend;
            totalAdLeads += videoLeads;
            totalImpressions += impressions;
            totalClicks += clicks;

            const ts = monthEntry?.synced_at || metrics.synced_at || camp.updated_at;
            if (ts && (!lastSyncedAt || new Date(ts) > new Date(lastSyncedAt))) {
                lastSyncedAt = ts;
            }

            videos.push({
                id: camp.id,
                name: camp.name,
                headline: camp.headline || '',
                site_name: camp.site_name || '',
                meta_video_id: camp.meta_video_id || '',
                status: String(metrics.effective_status || camp.status || 'PAUSED').toUpperCase(),
                daily_budget: Number(camp.daily_budget || 0),
                currency: (camp.currency || currency).toUpperCase(),
                monthlySpend: Number(spend.toFixed(2)),
                monthlyImpressions: impressions,
                monthlyClicks: clicks,
                monthlyLeads: videoLeads,
                monthlyCpl: videoCpl
            });
        }

        const effectiveLeads = totalAdLeads > 0 ? totalAdLeads : totalCrmMonthLeads;
        const monthlyCpl = effectiveLeads > 0 ? Number((totalSpend / effectiveLeads).toFixed(2)) : 0;

        res.json({
            success: true,
            month: range.month,
            monthLabel: range.label,
            since: range.since,
            until: range.until,
            currency,
            metaConnected: Boolean(accessToken),
            lastSyncedAt,
            summary: {
                totalMonthlySpend: Number(totalSpend.toFixed(2)),
                totalAdLeads,
                totalCrmMonthLeads,
                effectiveLeads,
                monthlyCpl,
                totalImpressions,
                totalClicks,
                campaignsCount: campaigns.length
            },
            videos
        });
    } catch (err) {
        console.error('Error en /api/dashboard/ads-monthly:', err);
        res.status(500).json({ success: false, error: 'Error al calcular las métricas mensuales de publicidad.' });
    }
});

module.exports = router;