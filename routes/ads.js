const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const router = express.Router();
const { pool, decryptToken } = require('../db');

const META_API_VERSION = process.env.META_API_VERSION || 'v25.0';

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 100 * 1024 * 1024 } // Hasta 100 MB por vídeo
});

const requireClientAuth = (req, res, next) => {
    if (!req.session || !req.session.user || !req.session.user.tenantId) {
        return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
    }
    if (req.session.user.status === 'suspended') {
        return res.status(403).json({ success: false, error: 'Cuenta suspendida.' });
    }
    return next();
};

function makeId(prefix) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

function getBaseUrl(req) {
    return (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

async function getTenantMetaToken(tenantId) {
    const res = await pool.query(
        `SELECT access_token FROM tenant_integrations WHERE tenant_id = $1 AND provider = 'meta'`,
        [tenantId]
    );
    if (res.rows.length === 0) return null;
    return decryptToken(res.rows[0].access_token);
}

function extractMetaError(data, fallback) {
    if (!data || !data.error) return fallback;
    const e = data.error;
    const userTitle = e.error_user_title ? `${e.error_user_title}: ` : '';
    const userMsg = e.error_user_msg || e.message || fallback;
    return `${userTitle}${userMsg}`;
}

async function metaPostForm(endpoint, accessToken, payload) {
    const body = new URLSearchParams();
    body.append('access_token', accessToken);
    for (const [k, v] of Object.entries(payload)) {
        if (v === undefined || v === null || v === '') continue;
        body.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }

    const resp = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
    });
    const data = await resp.json();
    if (data.error) {
        throw new Error(extractMetaError(data, `Error en Meta (${endpoint})`));
    }
    return data;
}

async function pollVideoThumbnail(videoId, accessToken) {
    for (let i = 0; i < 6; i++) {
        await new Promise(r => setTimeout(r, 2000));
        try {
            const resp = await fetch(
                `https://graph.facebook.com/${META_API_VERSION}/${videoId}/thumbnails?access_token=${encodeURIComponent(accessToken)}`
            );
            const data = await resp.json();
            if (Array.isArray(data.data) && data.data.length > 0) {
                const preferred = data.data.find(t => t.is_preferred) || data.data[0];
                if (preferred?.uri) return preferred.uri;
            }
        } catch (e) {}
    }
    return null;
}

// ==========================================
// 1. OBTENER CUENTAS PUBLICITARIAS, PÁGINAS Y LANDINGS DEL CLIENTE
// ==========================================
router.get('/setup', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const accessToken = await getTenantMetaToken(tenantId);

        const [sitesRes, tenantRes] = await Promise.all([
            pool.query(
                `SELECT id, name, slug, offer_purpose, status
                 FROM crm_sites
                 WHERE tenant_id = $1 AND status = 'published'
                 ORDER BY updated_at DESC`,
                [tenantId]
            ),
            pool.query(`SELECT name, country, currency, industry FROM tenants WHERE id = $1`, [tenantId])
        ]);

        const tenant = tenantRes.rows[0] || { name: 'Mi Empresa', country: 'ES', currency: 'EUR', industry: 'general' };

        if (!accessToken) {
            return res.json({
                success: true,
                connected: false,
                tenant,
                adAccounts: [],
                pages: [],
                sites: sitesRes.rows
            });
        }

        const [adAccResp, pagesResp] = await Promise.all([
            fetch(
                `https://graph.facebook.com/${META_API_VERSION}/me/adaccounts` +
                `?fields=id,name,account_id,currency,account_status&limit=50&access_token=${encodeURIComponent(accessToken)}`
            ),
            fetch(
                `https://graph.facebook.com/${META_API_VERSION}/me/accounts` +
                `?fields=id,name,category,instagram_business_account{id,username}&limit=50&access_token=${encodeURIComponent(accessToken)}`
            )
        ]);

        const adAccData = await adAccResp.json();
        const pagesData = await pagesResp.json();

        const adAccounts = Array.isArray(adAccData.data) ? adAccData.data : [];
        const pages = Array.isArray(pagesData.data) ? pagesData.data : [];

        const warning = adAccData.error
            ? extractMetaError(adAccData, 'Reconecta Meta para habilitar permisos de anuncios (ads_management).')
            : null;

        res.json({
            success: true,
            connected: true,
            warning,
            tenant,
            adAccounts,
            pages,
            sites: sitesRes.rows
        });
    } catch (err) {
        console.error('Error en /api/ads/setup:', err);
        res.status(500).json({ success: false, error: 'Error al consultar la configuración de Meta Ads.' });
    }
});

// ==========================================
// 2. BUSCAR CIUDADES / UBICACIONES EN META ADS
// ==========================================
router.get('/locations', requireClientAuth, async (req, res) => {
    try {
        const q = String(req.query.q || '').trim();
        if (q.length < 2) return res.json({ success: true, locations: [] });

        const accessToken = await getTenantMetaToken(req.session.user.tenantId);
        if (!accessToken) {
            return res.status(400).json({ success: false, error: 'Conecta Meta primero.' });
        }

        const url =
            `https://graph.facebook.com/${META_API_VERSION}/search` +
            `?type=adgeolocation&location_types=${encodeURIComponent(JSON.stringify(['city', 'region']))}` +
            `&q=${encodeURIComponent(q)}&limit=10&access_token=${encodeURIComponent(accessToken)}`;

        const resp = await fetch(url);
        const data = await resp.json();
        if (data.error) {
            return res.status(400).json({ success: false, error: extractMetaError(data, 'Error buscando ubicación.') });
        }

        res.json({ success: true, locations: data.data || [] });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Error consultando ubicaciones.' });
    }
});

// ==========================================
// 3. LANZAR CAMPAÑA DE VÍDEO CON BOTÓN CTA A LA LANDING PAGE
// ==========================================
router.post(
    '/launch',
    requireClientAuth,
    upload.fields([
        { name: 'video', maxCount: 1 },
        { name: 'thumbnail', maxCount: 1 }
    ]),
    async (req, res) => {
        try {
            const tenantId = req.session.user.tenantId;
            const accessToken = await getTenantMetaToken(tenantId);
            if (!accessToken) {
                return res.status(400).json({ success: false, error: 'Debes conectar tu cuenta de Meta primero.' });
            }

            const {
                adAccountId,
                pageId,
                pageName,
                instagramActorId,
                siteId,
                campaignName,
                dailyBudget,
                currency,
                specialAdCategory,
                countryCode,
                locationKey,
                locationType,
                locationLabel,
                radiusKm,
                advertiserName,
                startTime,
                endTime,
                primaryText,
                headline,
                description,
                ctaType,
                videoUrl,
                initialStatus
            } = req.body;

            if (!adAccountId || !pageId || !campaignName || !primaryText || !headline) {
                return res.status(400).json({
                    success: false,
                    error: 'Cuenta publicitaria, página, nombre de campaña, texto principal y título son obligatorios.'
                });
            }

            // Resolver URL real de la Landing Page seleccionada
            let landingUrl = String(req.body.landingUrl || '').trim();
            if (siteId) {
                const siteRes = await pool.query(
                    `SELECT slug, status FROM crm_sites WHERE id = $1 AND tenant_id = $2`,
                    [siteId, tenantId]
                );
                if (siteRes.rows.length > 0) {
                    landingUrl = `${getBaseUrl(req)}/p/${siteRes.rows[0].slug}?utm_source=facebook&utm_medium=paid_video&utm_campaign=${encodeURIComponent(campaignName)}`;
                }
            }
            if (!landingUrl) {
                return res.status(400).json({ success: false, error: 'Selecciona una Landing Page publicada de Sitios.' });
            }

            const videoFile = req.files?.video?.[0] || null;
            const thumbFile = req.files?.thumbnail?.[0] || null;
            if (!videoFile && !videoUrl) {
                return res.status(400).json({ success: false, error: 'Sube un archivo de vídeo (.mp4/.mov) o indica su URL.' });
            }

            const cleanAdAccount = adAccountId.startsWith('act_') ? adAccountId : `act_${adAccountId}`;
            const budgetNum = Math.max(1, parseFloat(dailyBudget) || 10);
            const budgetCents = Math.round(budgetNum * 100);
            const targetStatus = initialStatus === 'ACTIVE' ? 'ACTIVE' : 'PAUSED';
            const cleanCategory = ['HOUSING', 'EMPLOYMENT', 'CREDIT'].includes(specialAdCategory) ? specialAdCategory : 'NONE';
            const specialCategoriesArr = cleanCategory === 'NONE' ? [] : [cleanCategory];

            // PASO A: Subir el vídeo a la cuenta publicitaria de Meta
            const videoForm = new FormData();
            videoForm.append('access_token', accessToken);
            videoForm.append('title', headline.trim());
            if (videoFile) {
                const videoBlob = new Blob([videoFile.buffer], { type: videoFile.mimetype || 'video/mp4' });
                videoForm.append('source', videoBlob, videoFile.originalname || 'campaign-video.mp4');
            } else {
                videoForm.append('file_url', videoUrl.trim());
            }

            const videoResp = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${cleanAdAccount}/advideos`, {
                method: 'POST',
                body: videoForm
            });
            const videoData = await videoResp.json();
            if (videoData.error || !videoData.id) {
                throw new Error(extractMetaError(videoData, 'No se pudo subir el vídeo a Meta Ads.'));
            }
            const metaVideoId = videoData.id;

            // Resolver portada (thumbnail) obligatoria para el creativo de vídeo en Meta
            let thumbnailUrl = null;
            if (thumbFile && thumbFile.mimetype.startsWith('image/')) {
                const assetId = makeId('ast');
                await pool.query(
                    `INSERT INTO site_assets (id, tenant_id, filename, mime_type, file_data)
                     VALUES ($1, $2, $3, $4, $5)`,
                    [assetId, tenantId, thumbFile.originalname || 'portada.jpg', thumbFile.mimetype, thumbFile.buffer]
                );
                thumbnailUrl = `${getBaseUrl(req)}/api/sites/assets/${assetId}`;
            } else {
                thumbnailUrl = await pollVideoThumbnail(metaVideoId, accessToken);
            }

            // PASO B: Nivel 1 — Crear Campaña (Objetivo: Clientes Potenciales)
            const campaignRes = await metaPostForm(`${cleanAdAccount}/campaigns`, accessToken, {
                name: campaignName.trim(),
                objective: 'OUTCOME_LEADS',
                status: targetStatus,
                special_ad_categories: specialCategoriesArr,
                is_adset_budget_sharing_enabled: false
            });
            const metaCampaignId = campaignRes.id;

            // PASO C: Nivel 2 — Crear Conjunto de Anuncios (Sitio web + Visitas a página de destino + UE)
            let geoLocations;
            if (locationKey && locationType === 'city') {
                const minRadius = cleanCategory === 'HOUSING' ? Math.max(17, Number(radiusKm) || 17) : Math.max(10, Number(radiusKm) || 15);
                geoLocations = {
                    cities: [{ key: locationKey, radius: minRadius, distance_unit: 'kilometer' }]
                };
            } else if (locationKey && locationType === 'region') {
                geoLocations = {
                    regions: [{ key: locationKey }]
                };
            } else {
                geoLocations = {
                    countries: [String(countryCode || 'ES').toUpperCase()]
                };
            }

            const targeting = {
                geo_locations: geoLocations,
                targeting_automation: { advantage_audience: 1 }
            };

            const adsetPayload = {
                name: `${campaignName.trim()} - Conjunto`,
                campaign_id: metaCampaignId,
                daily_budget: budgetCents,
                billing_event: 'IMPRESSIONS',
                optimization_goal: 'LANDING_PAGE_VIEWS',
                bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
                destination_type: 'WEBSITE',
                targeting,
                status: targetStatus
            };

            if (startTime) adsetPayload.start_time = new Date(startTime).toISOString();
            if (endTime) adsetPayload.end_time = new Date(endTime).toISOString();
            if (advertiserName && advertiserName.trim()) {
                adsetPayload.dsa_beneficiary = advertiserName.trim();
                adsetPayload.dsa_payor = advertiserName.trim();
            }

            const adsetRes = await metaPostForm(`${cleanAdAccount}/adsets`, accessToken, adsetPayload);
            const metaAdsetId = adsetRes.id;

            // PASO D: Nivel 3 — Crear Creatividad de Vídeo con Botón CTA debajo del vídeo
            const videoCreativeSpec = {
                video_id: metaVideoId,
                message: primaryText.trim(),
                title: headline.trim(),
                link_description: (description || '').trim(),
                call_to_action: {
                    type: ctaType || 'LEARN_MORE',
                    value: {
                        link: landingUrl
                    }
                }
            };
            if (thumbnailUrl) {
                videoCreativeSpec.image_url = thumbnailUrl;
            }

            const objectStorySpec = {
                page_id: pageId,
                video_data: videoCreativeSpec
            };
            if (instagramActorId) {
                objectStorySpec.instagram_actor_id = instagramActorId;
            }

            const creativeRes = await metaPostForm(`${cleanAdAccount}/adcreatives`, accessToken, {
                name: `${campaignName.trim()} - Creativo`,
                object_story_spec: objectStorySpec
            });
            const metaCreativeId = creativeRes.id;

            // PASO E: Crear el Anuncio final
            const adRes = await metaPostForm(`${cleanAdAccount}/ads`, accessToken, {
                name: `${campaignName.trim()} - Anuncio`,
                adset_id: metaAdsetId,
                creative: { creative_id: metaCreativeId },
                status: targetStatus
            });
            const metaAdId = adRes.id;

            // Guardar registro local en PostgreSQL
            const id = makeId('cmp');
            const saved = await pool.query(
                `INSERT INTO crm_ad_campaigns (
                    id, tenant_id, site_id, ad_account_id, page_id, page_name,
                    meta_campaign_id, meta_adset_id, meta_creative_id, meta_ad_id, meta_video_id,
                    name, objective, special_ad_category, daily_budget, currency, status,
                    landing_url, cta_type, primary_text, headline, description,
                    location_label, advertiser_name
                 ) VALUES (
                    $1, $2, $3, $4, $5, $6,
                    $7, $8, $9, $10, $11,
                    $12, 'OUTCOME_LEADS', $13, $14, $15, $16,
                    $17, $18, $19, $20, $21,
                    $22, $23
                 ) RETURNING *`,
                [
                    id,
                    tenantId,
                    siteId || null,
                    cleanAdAccount,
                    pageId,
                    pageName || '',
                    metaCampaignId,
                    metaAdsetId,
                    metaCreativeId,
                    metaAdId,
                    metaVideoId,
                    campaignName.trim(),
                    cleanCategory,
                    budgetNum,
                    currency || 'EUR',
                    targetStatus,
                    landingUrl,
                    ctaType || 'LEARN_MORE',
                    primaryText.trim(),
                    headline.trim(),
                    (description || '').trim(),
                    locationLabel || countryCode || 'ES',
                    (advertiserName || '').trim()
                ]
            );

            res.status(201).json({
                success: true,
                campaign: saved.rows[0],
                message: targetStatus === 'ACTIVE'
                    ? 'Campaña de vídeo publicada y activa en Meta Ads.'
                    : 'Campaña creada en Meta Ads en estado Pausado (lista para activar cuando desees).'
            });
        } catch (err) {
            console.error('Error lanzando campaña Meta Ads:', err);
            res.status(400).json({
                success: false,
                error: err.message || 'No se pudo publicar la campaña en Meta Ads.'
            });
        }
    }
);

// ==========================================
// 4. LISTAR CAMPAÑAS Y SINCRONIZAR MÉTRICAS DE META
// ==========================================
router.get('/campaigns', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const sync = req.query.sync === 'true';

        const result = await pool.query(
            `SELECT c.*, s.name AS site_name, s.leads_count AS crm_leads_count
             FROM crm_ad_campaigns c
             LEFT JOIN crm_sites s ON s.id = c.site_id
             WHERE c.tenant_id = $1
             ORDER BY c.created_at DESC`,
            [tenantId]
        );

        let campaigns = result.rows;

        if (sync && campaigns.length > 0) {
            const accessToken = await getTenantMetaToken(tenantId);
            if (accessToken) {
                for (const camp of campaigns) {
                    if (!camp.meta_campaign_id) continue;
                    try {
                        const [statusResp, insightResp] = await Promise.all([
                            fetch(
                                `https://graph.facebook.com/${META_API_VERSION}/${camp.meta_campaign_id}` +
                                `?fields=effective_status,status&access_token=${encodeURIComponent(accessToken)}`
                            ),
                            fetch(
                                `https://graph.facebook.com/${META_API_VERSION}/${camp.meta_campaign_id}/insights` +
                                `?fields=spend,impressions,clicks,ctr,actions&date_preset=maximum&access_token=${encodeURIComponent(accessToken)}`
                            )
                        ]);

                        const statusData = await statusResp.json();
                        const insightData = await insightResp.json();
                        const row = insightData?.data?.[0] || {};
                        const spend = parseFloat(row.spend || 0);
                        const impressions = parseInt(row.impressions || 0, 10);
                        const clicks = parseInt(row.clicks || 0, 10);
                        const ctr = parseFloat(row.ctr || 0);
                        const results = Number(camp.crm_leads_count || 0);
                        const cpa = results > 0 ? Number((spend / results).toFixed(2)) : 0;

                        const newStatus = statusData.status || camp.status;
                        const metrics = {
                            spend,
                            impressions,
                            clicks,
                            ctr,
                            results,
                            cpa,
                            synced_at: new Date().toISOString()
                        };

                        await pool.query(
                            `UPDATE crm_ad_campaigns SET status = $1, metrics = $2::jsonb, updated_at = NOW() WHERE id = $3`,
                            [newStatus, JSON.stringify(metrics), camp.id]
                        );

                        camp.status = newStatus;
                        camp.metrics = metrics;
                    } catch (e) {}
                }
            }
        }

        res.json({ success: true, campaigns });
    } catch (err) {
        console.error('Error listando campañas:', err);
        res.status(500).json({ success: false, error: 'Error al consultar campañas.' });
    }
});

// ==========================================
// 5. PAUSAR O ACTIVAR CAMPAÑA AL INSTANTE EN META
// ==========================================
router.patch('/campaigns/:id/status', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;
        const targetStatus = req.body.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED';

        const campRes = await pool.query(
            `SELECT * FROM crm_ad_campaigns WHERE id = $1 AND tenant_id = $2`,
            [id, tenantId]
        );
        if (campRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Campaña no encontrada.' });
        }

        const camp = campRes.rows[0];
        const accessToken = await getTenantMetaToken(tenantId);
        if (!accessToken) {
            return res.status(400).json({ success: false, error: 'Falta conexión activa con Meta.' });
        }

        if (camp.meta_campaign_id) {
            await metaPostForm(camp.meta_campaign_id, accessToken, { status: targetStatus });
        }
        if (camp.meta_adset_id) {
            await metaPostForm(camp.meta_adset_id, accessToken, { status: targetStatus }).catch(() => {});
        }
        if (camp.meta_ad_id) {
            await metaPostForm(camp.meta_ad_id, accessToken, { status: targetStatus }).catch(() => {});
        }

        await pool.query(
            `UPDATE crm_ad_campaigns SET status = $1, updated_at = NOW() WHERE id = $2`,
            [targetStatus, id]
        );

        res.json({ success: true, id, status: targetStatus });
    } catch (err) {
        console.error('Error cambiando estado de campaña:', err);
        res.status(400).json({ success: false, error: err.message || 'No se pudo cambiar el estado en Meta.' });
    }
});

module.exports = router;