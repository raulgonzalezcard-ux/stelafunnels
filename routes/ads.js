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

function isValidIsoDate(str) {
    return typeof str === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(str.trim());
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

async function countCrmLeadsForCampaign(tenantId, siteId, since, until) {
    if (!siteId) return 0;
    try {
        if (isValidIsoDate(since) && isValidIsoDate(until)) {
            const res = await pool.query(
                `SELECT COUNT(*)::int AS cnt
                 FROM leads
                 WHERE tenant_id = $1
                   AND funnel_id = $2
                   AND created_at >= $3::date
                   AND created_at < ($4::date + INTERVAL '1 day')`,
                [tenantId, siteId, since, until]
            );
            return res.rows[0]?.cnt || 0;
        }
        const res = await pool.query(
            `SELECT COUNT(*)::int AS cnt
             FROM leads
             WHERE tenant_id = $1 AND funnel_id = $2`,
            [tenantId, siteId]
        );
        return res.rows[0]?.cnt || 0;
    } catch {
        return 0;
    }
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
    if (!videoId) return null;
    for (let i = 0; i < 6; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        try {
            const resp = await fetch(
                `https://graph.facebook.com/${META_API_VERSION}/${videoId}/thumbnails?access_token=${encodeURIComponent(accessToken)}`
            );
            const data = await resp.json();
            if (Array.isArray(data.data) && data.data.length > 0) {
                const preferred = data.data.find((t) => t.is_preferred) || data.data[0];
                if (preferred?.uri) return preferred.uri;
            }
        } catch (e) {}
    }
    return null;
}

function classifyCampaignBucket(camp) {
    const eff = String(camp.metrics?.effective_status || camp.status || 'PAUSED').toUpperCase();
    if (eff === 'ACTIVE') return 'active';
    if (['IN_PROCESS', 'PENDING_REVIEW', 'PREAPPROVED', 'WITH_ISSUES'].includes(eff)) return 'queued';
    return 'paused';
}

async function resolvePageInstagramId(pageId, accessToken, requestedId) {
    const cleanRequested = String(requestedId || '').trim();
    if (cleanRequested && cleanRequested !== 'null' && cleanRequested !== 'undefined') {
        return cleanRequested;
    }
    if (!pageId) return null;
    try {
        const resp = await fetch(
            `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(pageId)}` +
            `?fields=instagram_business_account{id}&access_token=${encodeURIComponent(accessToken)}`
        );
        const data = await resp.json();
        return data?.instagram_business_account?.id || null;
    } catch {
        return null;
    }
}

async function createVideoCreativeWithFallback({
    cleanAdAccount,
    accessToken,
    creativeName,
    pageId,
    instagramActorId,
    videoCreativeSpec
}) {
    const resolvedInstagramId = await resolvePageInstagramId(pageId, accessToken, instagramActorId);
    const baseStorySpec = {
        page_id: pageId,
        video_data: videoCreativeSpec
    };

    if (resolvedInstagramId) {
        try {
            return await metaPostForm(`${cleanAdAccount}/adcreatives`, accessToken, {
                name: creativeName,
                object_story_spec: {
                    ...baseStorySpec,
                    instagram_actor_id: resolvedInstagramId
                }
            });
        } catch (igErr) {
            const msg = String(igErr?.message || '');
            const isIgActorError =
                msg.includes('instagram_actor_id') ||
                msg.toLowerCase().includes('instagram');
            if (!isIgActorError) throw igErr;

            console.warn('Reintentando creativo sin instagram_actor_id:', msg);
            return await metaPostForm(`${cleanAdAccount}/adcreatives`, accessToken, {
                name: creativeName,
                object_story_spec: baseStorySpec
            });
        }
    }

    return await metaPostForm(`${cleanAdAccount}/adcreatives`, accessToken, {
        name: creativeName,
        object_story_spec: baseStorySpec
    });
}

const META_ACCOUNT_STATUS_LABELS = {
    1: 'Activa',
    2: 'Deshabilitada por Meta',
    3: 'Pago pendiente en Meta',
    7: 'En revisión de seguridad',
    8: 'Liquidación pendiente',
    9: 'Período de gracia por fallo de cobro',
    100: 'Cierre pendiente',
    101: 'Cuenta cerrada',
    201: 'Activa',
    202: 'Cuenta cerrada'
};

const META_DISABLE_REASON_LABELS = {
    0: '',
    1: 'Incumplimiento de políticas de publicidad de Meta.',
    2: 'Revisión de seguridad pendiente en Meta.',
    3: 'Fallo de cobro en el método de pago (tarjeta rechazada o sin fondos).',
    4: 'Cuenta desactivada por inactividad o solicitud de cierre.',
    5: 'Verificación pendiente de identidad o cuenta comercial.',
    6: 'Saldo pendiente de liquidar en Meta.'
};

function normalizeMetaPaymentInfo(rawAccount, checkedFunding = true) {
    const rawId = String(rawAccount?.id || '').trim();
    const numericId = String(rawAccount?.account_id || rawId.replace(/^act_/, '')).trim();
    const adAccountId = rawId || (numericId ? `act_${numericId}` : '');
    const accountName = String(rawAccount?.name || adAccountId || 'Cuenta Publicitaria').trim();
    const currency = String(rawAccount?.currency || 'EUR').toUpperCase();
    const accountStatus = Number(rawAccount?.account_status || 1);
    const disableReason = Number(rawAccount?.disable_reason || 0);

    const fundingDisplay = String(rawAccount?.funding_source_details?.display_string || '').trim();
    const fundingId = String(rawAccount?.funding_source || '').trim();
    const hasFunding = Boolean(fundingDisplay || fundingId);

    const balanceRaw = Number(rawAccount?.balance || 0);
    const spendCapRaw = Number(rawAccount?.spend_cap || 0);
    const amountSpentRaw = Number(rawAccount?.amount_spent || 0);

    const balance = Number.isFinite(balanceRaw) ? Number((balanceRaw / 100).toFixed(2)) : 0;
    const spendCap = Number.isFinite(spendCapRaw) ? Number((spendCapRaw / 100).toFixed(2)) : 0;
    const amountSpent = Number.isFinite(amountSpentRaw) ? Number((amountSpentRaw / 100).toFixed(2)) : 0;
    const spendCapReached = spendCap > 0 && amountSpent >= spendCap;

    const billingUrl = `https://adsmanager.facebook.com/ads/manager/account_settings/account_billing/?act=${encodeURIComponent(numericId)}`;
    const invoicesUrl = `https://adsmanager.facebook.com/ads/manager/billing/transactions/?act=${encodeURIComponent(numericId)}`;
    const statusLabel = META_ACCOUNT_STATUS_LABELS[accountStatus] || `Estado ${accountStatus}`;
    const disableReasonLabel = META_DISABLE_REASON_LABELS[disableReason] || '';

    const isBlockedStatus = [2, 3, 7, 8, 9, 100, 101, 202].includes(accountStatus);

    let severity = 'ok';
    let blockingMessage = '';

    if (isBlockedStatus) {
        severity = 'error';
        blockingMessage = `Tu cuenta publicitaria de Meta está en estado "${statusLabel}".${disableReasonLabel ? ' ' + disableReasonLabel : ''} Resuelve el pago en Meta Billing Hub y vuelve a verificar.`;
    } else if (checkedFunding && !hasFunding) {
        severity = 'warning';
        blockingMessage = 'Tu cuenta publicitaria de Meta aún no tiene una tarjeta o método de pago vinculado. Pulsa "Vincular tarjeta en Meta", añádela y luego pulsa "Verificar tarjeta".';
    } else if (spendCapReached) {
        severity = 'warning';
        blockingMessage = 'Tu cuenta publicitaria alcanzó su límite de gasto configurado en Meta. Amplía o elimina el límite en Meta Billing Hub para lanzar nuevas campañas.';
    } else if (!checkedFunding) {
        severity = 'info';
    }

    const canLaunch = !isBlockedStatus && !spendCapReached && (!checkedFunding || hasFunding);
    const label = fundingDisplay || (hasFunding ? 'Método de pago activo en Meta' : '');

    return {
        adAccountId,
        numericId,
        accountName,
        currency,
        accountStatus,
        statusLabel,
        disableReason,
        disableReasonLabel,
        checked: checkedFunding,
        hasFunding,
        fundingDisplay,
        label,
        balance,
        spendCap,
        amountSpent,
        spendCapReached,
        severity,
        canLaunch,
        blockingMessage,
        billingUrl,
        invoicesUrl,
        checkedAt: new Date().toISOString()
    };
}

async function inspectMetaAdAccountPayment(adAccountId, accessToken) {
    const cleanAdAccount = String(adAccountId || '').startsWith('act_')
        ? String(adAccountId).trim()
        : `act_${String(adAccountId || '').trim()}`;

    const fullFields = 'id,name,account_id,currency,account_status,disable_reason,funding_source,funding_source_details,balance,spend_cap,amount_spent';
    const fullResp = await fetch(
        `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(cleanAdAccount)}` +
        `?fields=${encodeURIComponent(fullFields)}&access_token=${encodeURIComponent(accessToken)}`
    );
    const fullData = await fullResp.json();
    if (!fullData.error && fullData.id) {
        return normalizeMetaPaymentInfo(fullData, true);
    }

    const midFields = 'id,name,account_id,currency,account_status,funding_source_details';
    const midResp = await fetch(
        `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(cleanAdAccount)}` +
        `?fields=${encodeURIComponent(midFields)}&access_token=${encodeURIComponent(accessToken)}`
    );
    const midData = await midResp.json();
    if (!midData.error && midData.id) {
        return normalizeMetaPaymentInfo(midData, true);
    }

    const minFields = 'id,name,account_id,currency,account_status';
    const minResp = await fetch(
        `https://graph.facebook.com/${META_API_VERSION}/${encodeURIComponent(cleanAdAccount)}` +
        `?fields=${encodeURIComponent(minFields)}&access_token=${encodeURIComponent(accessToken)}`
    );
    const minData = await minResp.json();
    if (!minData.error && minData.id) {
        return normalizeMetaPaymentInfo(minData, false);
    }

    throw new Error(extractMetaError(fullData, 'No se pudo verificar el estado de facturación de la cuenta publicitaria en Meta.'));
}

// ==========================================
// 1. OBTENER CUENTAS PUBLICITARIAS, PÁGINAS Y LANDINGS DEL CLIENTE
// ==========================================
router.get('/setup', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const accessToken = await getTenantMetaToken(tenantId);

        const [sitesRes, tenantRes, lastSyncRes, linkedPageRes] = await Promise.all([
            pool.query(
                `SELECT id, name, slug, offer_purpose, status, content_config
                 FROM crm_sites
                 WHERE tenant_id = $1 AND status = 'published'
                 ORDER BY updated_at DESC`,
                [tenantId]
            ),
            pool.query(`SELECT * FROM tenants WHERE id = $1`, [tenantId]),
            pool.query(`SELECT MAX(updated_at) AS last_update FROM crm_ad_campaigns WHERE tenant_id = $1`, [tenantId]),
            pool.query(
                `SELECT page_id, page_name
                 FROM meta_pages
                 WHERE tenant_id = $1
                 ORDER BY updated_at DESC
                 LIMIT 1`,
                [tenantId]
            )
        ]);

        const tRow = tenantRes.rows[0] || {};
        const linkedPage = linkedPageRes.rows[0] || null;
        const tenant = {
            name: tRow.name || 'Mi Empresa',
            country: tRow.country || 'ES',
            city: tRow.city || '',
            currency: tRow.currency || 'EUR',
            industry: tRow.industry || 'general',
            legal_name: tRow.legal_name || '',
            dsa_beneficiary: tRow.dsa_beneficiary || '',
            dsa_payer: tRow.dsa_payer || '',
            default_meta_page_id: tRow.default_meta_page_id || linkedPage?.page_id || '',
            default_meta_page_name: tRow.default_meta_page_name || linkedPage?.page_name || '',
            default_meta_ad_account_id: tRow.default_meta_ad_account_id || ''
        };
        const lastUpdate = lastSyncRes.rows[0]?.last_update || null;

        if (!accessToken) {
            return res.json({
                success: true,
                connected: false,
                tenant,
                lastUpdate,
                adAccounts: [],
                pages: [],
                sites: sitesRes.rows
            });
        }

        const richAccountFields = "id,name,account_id,currency,account_status,disable_reason,funding_source,funding_source_details,balance,spend_cap,amount_spent";
        const [adAccResp, pagesResp] = await Promise.all([
            fetch(
                `https://graph.facebook.com/${META_API_VERSION}/me/adaccounts` +
                `?fields=${encodeURIComponent(richAccountFields)}&limit=50&access_token=${encodeURIComponent(accessToken)}`
            ),
            fetch(
                `https://graph.facebook.com/${META_API_VERSION}/me/accounts` +
                `?fields=id,name,category,picture.type(large){url},instagram_business_account{id,username}&limit=50&access_token=${encodeURIComponent(accessToken)}`
            )
        ]);

        let adAccData = await adAccResp.json();
        let checkedFunding = !adAccData.error;
        if (adAccData.error) {
            const midResp = await fetch(
                `https://graph.facebook.com/${META_API_VERSION}/me/adaccounts` +
                `?fields=id,name,account_id,currency,account_status,funding_source_details&limit=50&access_token=${encodeURIComponent(accessToken)}`
            );
            const midData = await midResp.json();
            if (!midData.error) {
                adAccData = midData;
                checkedFunding = true;
            } else {
                const fallbackResp = await fetch(
                    `https://graph.facebook.com/${META_API_VERSION}/me/adaccounts` +
                    `?fields=id,name,account_id,currency,account_status&limit=50&access_token=${encodeURIComponent(accessToken)}`
                );
                const fallbackData = await fallbackResp.json();
                if (!fallbackData.error) {
                    adAccData = fallbackData;
                    checkedFunding = false;
                }
            }
        }

        const pagesData = await pagesResp.json();
        const rawAdAccounts = Array.isArray(adAccData.data) ? adAccData.data : [];
        const adAccounts = rawAdAccounts.map((acc) => ({
            ...acc,
            payment: normalizeMetaPaymentInfo(acc, checkedFunding)
        }));
        let finalPagesData = pagesData;
        if (finalPagesData.error) {
            const fallbackPagesResp = await fetch(
                `https://graph.facebook.com/${META_API_VERSION}/me/accounts` +
                `?fields=id,name,category,instagram_business_account{id,username}&limit=50&access_token=${encodeURIComponent(accessToken)}`
            );
            const fbPages = await fallbackPagesResp.json();
            if (!fbPages.error) finalPagesData = fbPages;
        }
        const pages = (Array.isArray(finalPagesData.data) ? finalPagesData.data : []).map((p) => ({
            ...p,
            picture_url: p?.picture?.data?.url || ''
        }));

        // Resolver y fijar automáticamente la página del cliente si aún no estaba guardada
        const matchedPinned = pages.find((p) => p.id === tenant.default_meta_page_id) || pages[0] || null;
        if (matchedPinned && (!tRow.default_meta_page_id || tRow.default_meta_page_id !== matchedPinned.id && !pages.some((p) => p.id === tRow.default_meta_page_id))) {
            tenant.default_meta_page_id = matchedPinned.id;
            tenant.default_meta_page_name = matchedPinned.name || '';
            await pool.query(
                `UPDATE tenants SET default_meta_page_id = $1, default_meta_page_name = $2 WHERE id = $3`,
                [matchedPinned.id, matchedPinned.name || "", tenantId]
            ).catch(() => {});
        } else if (matchedPinned) {
            tenant.default_meta_page_name = matchedPinned.name || tenant.default_meta_page_name;
        }

        const warning = adAccData.error
            ? extractMetaError(adAccData, 'Reconecta Meta para habilitar permisos de anuncios (ads_management).')
            : null;

        res.json({
            success: true,
            connected: true,
            warning,
            tenant,
            lastUpdate,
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
// 1B. GUARDAR PÁGINA Y CUENTA PUBLICITARIA FIJA DEL CLIENTE
// ==========================================
router.put('/default-page', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const pageId = String(req.body?.pageId || '').trim();
        const pageName = String(req.body?.pageName || '').trim();
        const adAccountId = String(req.body?.adAccountId || '').trim();

        if (!pageId) {
            return res.status(400).json({ success: false, error: 'Selecciona una página de Facebook válida.' });
        }

        await pool.query(
            `UPDATE tenants
             SET default_meta_page_id = $1,
                 default_meta_page_name = $2,
                 default_meta_ad_account_id = CASE WHEN $3 <> '' THEN $3 ELSE default_meta_ad_account_id END
             WHERE id = $4`,
            [pageId, pageName, adAccountId, tenantId]
        );

        res.json({
            success: true,
            default_meta_page_id: pageId,
            default_meta_page_name: pageName,
            default_meta_ad_account_id: adAccountId
        });
    } catch (err) {
        console.error('Error guardando página fija:', err);
        res.status(500).json({ success: false, error: 'No se pudo fijar la página del cliente.' });
    }
});

// ==========================================
// 1C. VERIFICAR MÉTODO DE PAGO Y ESTADO DE CUENTA PUBLICITARIA EN VIVO
// ==========================================
router.get('/payment-status', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const accessToken = await getTenantMetaToken(tenantId);
        if (!accessToken) {
            return res.status(400).json({ success: false, error: 'Conecta tu cuenta de Meta primero.' });
        }

        const rawAdAccount = String(req.query.adAccountId || '').trim();
        if (!rawAdAccount) {
            return res.status(400).json({ success: false, error: 'Selecciona una cuenta publicitaria.' });
        }

        const payment = await inspectMetaAdAccountPayment(rawAdAccount, accessToken);

        await pool.query(
            `UPDATE tenants SET default_meta_ad_account_id = $1 WHERE id = $2`,
            [payment.adAccountId, tenantId]
        ).catch(() => {});

        res.json({ success: true, payment });
    } catch (err) {
        console.error('Error verificando pago en Meta:', err);
        res.status(400).json({
            success: false,
            error: err.message || 'No se pudo consultar el estado de facturación en Meta.'
        });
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

            // VERIFICACIÓN PREVIA DE FACTURACIÓN EN META (EVITA SUBIR VÍDEO SI FALTA TARJETA O HAY BLOQUEO)
            let paymentInfo = null;
            try {
                paymentInfo = await inspectMetaAdAccountPayment(cleanAdAccount, accessToken);
            } catch (payErr) {
                console.warn('Aviso verificando pago antes de lanzar:', payErr.message);
            }

            if (paymentInfo && !paymentInfo.canLaunch) {
                return res.status(400).json({
                    success: false,
                    paymentRequired: true,
                    payment: paymentInfo,
                    error: paymentInfo.blockingMessage || 'Verifica el método de pago de tu cuenta publicitaria en Meta antes de lanzar.'
                });
            }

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

            const creativeRes = await createVideoCreativeWithFallback({
                cleanAdAccount,
                accessToken,
                creativeName: `${campaignName.trim()} - Creativo`,
                pageId,
                instagramActorId,
                videoCreativeSpec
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
            const initialMetrics = {
                spend: 0,
                impressions: 0,
                clicks: 0,
                ctr: 0,
                results: 0,
                cpa: 0,
                effective_status: targetStatus,
                synced_at: new Date().toISOString()
            };

            const saved = await pool.query(
                `INSERT INTO crm_ad_campaigns (
                    id, tenant_id, site_id, ad_account_id, page_id, page_name,
                    meta_campaign_id, meta_adset_id, meta_creative_id, meta_ad_id, meta_video_id,
                    name, objective, special_ad_category, daily_budget, currency, status,
                    landing_url, cta_type, primary_text, headline, description,
                    location_label, advertiser_name, metrics,
                    payment_method_label, payment_account_name, payment_verified_at
                 ) VALUES (
                    $1, $2, $3, $4, $5, $6,
                    $7, $8, $9, $10, $11,
                    $12, 'OUTCOME_LEADS', $13, $14, $15, $16,
                    $17, $18, $19, $20, $21,
                    $22, $23, $24::jsonb,
                    $25, $26, $27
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
                    (advertiserName || '').trim(),
                    JSON.stringify(initialMetrics),
                    paymentInfo?.label || '',
                    paymentInfo?.accountName || '',
                    paymentInfo?.checked ? new Date().toISOString() : null
                ]
            );

            await pool.query(
                `UPDATE tenants
                 SET default_meta_page_id = CASE WHEN COALESCE(default_meta_page_id, '') = '' THEN $1 ELSE default_meta_page_id END,
                     default_meta_page_name = CASE WHEN COALESCE(default_meta_page_id, '') = '' THEN $2 ELSE default_meta_page_name END,
                     default_meta_ad_account_id = CASE WHEN COALESCE(default_meta_ad_account_id, '') = '' THEN $3 ELSE default_meta_ad_account_id END
                 WHERE id = $4`,
                [pageId, pageName || '', cleanAdAccount, tenantId]
            ).catch(() => {});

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
// 3B. EDITAR CAMPAÑA EXISTENTE Y/O REEMPLAZAR VÍDEO EN META ADS
// ==========================================
router.put(
    '/campaigns/:id',
    requireClientAuth,
    upload.fields([
        { name: 'video', maxCount: 1 },
        { name: 'thumbnail', maxCount: 1 }
    ]),
    async (req, res) => {
        try {
            const tenantId = req.session.user.tenantId;
            const { id } = req.params;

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

            const videoFile = req.files?.video?.[0] || null;
            const thumbFile = req.files?.thumbnail?.[0] || null;

            const finalName = String(req.body.campaignName || camp.name || '').trim();
            if (!finalName) {
                return res.status(400).json({ success: false, error: 'El nombre de la campaña es obligatorio.' });
            }

            const parsedBudget = parseFloat(req.body.dailyBudget);
            const finalBudget = Number.isFinite(parsedBudget) && parsedBudget >= 1
                ? Number(parsedBudget.toFixed(2))
                : Number(camp.daily_budget || 5);

            const finalPageId = String(req.body.pageId || camp.page_id || '').trim();
            const finalPageName = String(req.body.pageName || camp.page_name || '').trim();
            const instagramActorId = req.body.instagramActorId || '';

            const finalPrimaryText = req.body.primaryText !== undefined
                ? String(req.body.primaryText).trim()
                : String(camp.primary_text || '').trim();
            const finalHeadline = req.body.headline !== undefined
                ? String(req.body.headline).trim()
                : String(camp.headline || '').trim();
            const finalDescription = req.body.description !== undefined
                ? String(req.body.description).trim()
                : String(camp.description || '').trim();
            const finalCtaType = String(req.body.ctaType || camp.cta_type || 'LEARN_MORE').trim();

            let finalSiteId = req.body.siteId !== undefined ? (req.body.siteId || null) : camp.site_id;
            let finalLandingUrl = String(camp.landing_url || '').trim();

            if (finalSiteId && (finalSiteId !== camp.site_id || !finalLandingUrl)) {
                const siteRes = await pool.query(
                    `SELECT slug FROM crm_sites WHERE id = $1 AND tenant_id = $2`,
                    [finalSiteId, tenantId]
                );
                if (siteRes.rows.length > 0) {
                    finalLandingUrl = `${getBaseUrl(req)}/p/${siteRes.rows[0].slug}?utm_source=facebook&utm_medium=paid_video&utm_campaign=${encodeURIComponent(finalName)}`;
                }
            }

            const cleanAdAccount = String(camp.ad_account_id || '').startsWith('act_')
                ? camp.ad_account_id
                : `act_${camp.ad_account_id}`;

            // 1. Actualizar nombre de campaña en Meta si cambió
            if (camp.meta_campaign_id && finalName !== camp.name) {
                await metaPostForm(camp.meta_campaign_id, accessToken, { name: finalName });
            }

            // 2. Actualizar presupuesto diario en Meta si cambió
            if (Math.abs(finalBudget - Number(camp.daily_budget || 0)) >= 0.01) {
                const budgetCents = Math.round(finalBudget * 100);
                let budgetUpdated = false;
                let budgetErr = null;

                if (camp.meta_adset_id) {
                    try {
                        await metaPostForm(camp.meta_adset_id, accessToken, { daily_budget: budgetCents });
                        budgetUpdated = true;
                    } catch (e) {
                        budgetErr = e;
                    }
                }
                if (!budgetUpdated && camp.meta_campaign_id) {
                    try {
                        await metaPostForm(camp.meta_campaign_id, accessToken, { daily_budget: budgetCents });
                        budgetUpdated = true;
                    } catch (e) {
                        budgetErr = e;
                    }
                }
                if (!budgetUpdated && budgetErr) {
                    throw budgetErr;
                }
            }

            // 3. Comprobar si requiere regenerar el creativo (nuevo vídeo, portada, textos, CTA o landing)
            const creativeFieldsChanged =
                finalPrimaryText !== String(camp.primary_text || '').trim() ||
                finalHeadline !== String(camp.headline || '').trim() ||
                finalDescription !== String(camp.description || '').trim() ||
                finalCtaType !== String(camp.cta_type || 'LEARN_MORE').trim() ||
                finalLandingUrl !== String(camp.landing_url || '').trim();

            const needsCreativeUpdate = Boolean(videoFile || thumbFile || creativeFieldsChanged);

            let newMetaVideoId = camp.meta_video_id || null;
            let newMetaCreativeId = camp.meta_creative_id || null;
            let resolvedAdId = camp.meta_ad_id || null;
            const updatedMetrics = {
                ...(camp.metrics && typeof camp.metrics === 'object' ? camp.metrics : {})
            };

            if (needsCreativeUpdate) {
                if (!finalPageId) {
                    return res.status(400).json({
                        success: false,
                        error: 'Selecciona la Página de Facebook para poder actualizar el anuncio en Meta.'
                    });
                }
                if (!finalLandingUrl) {
                    return res.status(400).json({
                        success: false,
                        error: 'Selecciona una Landing Page publicada para el enlace del anuncio.'
                    });
                }
                if (!finalPrimaryText || !finalHeadline) {
                    return res.status(400).json({
                        success: false,
                        error: 'El texto principal y el título son obligatorios para actualizar el creativo.'
                    });
                }

                // Localizar el ID del anuncio en Meta si no estaba guardado
                if (!resolvedAdId && camp.meta_campaign_id) {
                    const adsResp = await fetch(
                        `https://graph.facebook.com/${META_API_VERSION}/${camp.meta_campaign_id}/ads` +
                        `?fields=id&limit=1&access_token=${encodeURIComponent(accessToken)}`
                    );
                    const adsData = await adsResp.json();
                    resolvedAdId = adsData?.data?.[0]?.id || null;
                }
                if (!resolvedAdId) {
                    return res.status(400).json({
                        success: false,
                        error: 'No se encontró un anuncio vinculado en Meta para actualizar su creativo.'
                    });
                }

                // Subir nuevo vídeo si el usuario adjuntó uno
                if (videoFile) {
                    const videoForm = new FormData();
                    videoForm.append('access_token', accessToken);
                    videoForm.append('title', finalHeadline);
                    const videoBlob = new Blob([videoFile.buffer], { type: videoFile.mimetype || 'video/mp4' });
                    videoForm.append('source', videoBlob, videoFile.originalname || 'updated-video.mp4');

                    const videoResp = await fetch(`https://graph.facebook.com/${META_API_VERSION}/${cleanAdAccount}/advideos`, {
                        method: 'POST',
                        body: videoForm
                    });
                    const videoData = await videoResp.json();
                    if (videoData.error || !videoData.id) {
                        throw new Error(extractMetaError(videoData, 'No se pudo subir el nuevo vídeo a Meta Ads.'));
                    }
                    newMetaVideoId = videoData.id;
                }

                if (!newMetaVideoId) {
                    return res.status(400).json({
                        success: false,
                        error: 'Esta campaña no tiene un vídeo registrado en StelaFunnels. Sube un archivo de vídeo (.mp4/.mov) para actualizar el creativo.'
                    });
                }

                // Resolver portada (thumbnail)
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
                    thumbnailUrl = await pollVideoThumbnail(newMetaVideoId, accessToken);
                }

                const videoCreativeSpec = {
                    video_id: newMetaVideoId,
                    message: finalPrimaryText,
                    title: finalHeadline,
                    link_description: finalDescription,
                    call_to_action: {
                        type: finalCtaType || 'LEARN_MORE',
                        value: {
                            link: finalLandingUrl
                        }
                    }
                };
                if (thumbnailUrl) {
                    videoCreativeSpec.image_url = thumbnailUrl;
                }

                const creativeRes = await createVideoCreativeWithFallback({
                    cleanAdAccount,
                    accessToken,
                    creativeName: `${finalName} - Creativo (Editado)`,
                    pageId: finalPageId,
                    instagramActorId,
                    videoCreativeSpec
                });
                newMetaCreativeId = creativeRes.id;

                // Actualizar el anuncio en Meta para que apunte al nuevo creativo
                await metaPostForm(resolvedAdId, accessToken, {
                    name: `${finalName} - Anuncio`,
                    creative: { creative_id: newMetaCreativeId }
                });

                // Invalidar el enlace de vista previa anterior para forzar el nuevo
                delete updatedMetrics.preview_url;
                updatedMetrics.creative_updated_at = new Date().toISOString();
            }

            const updatedRes = await pool.query(
                `UPDATE crm_ad_campaigns
                 SET name = $1,
                     daily_budget = $2,
                     site_id = $3,
                     landing_url = $4,
                     page_id = $5,
                     page_name = $6,
                     cta_type = $7,
                     primary_text = $8,
                     headline = $9,
                     description = $10,
                     meta_video_id = $11,
                     meta_creative_id = $12,
                     meta_ad_id = $13,
                     metrics = $14::jsonb,
                     updated_at = NOW()
                 WHERE id = $15 AND tenant_id = $16
                 RETURNING *`,
                [
                    finalName,
                    finalBudget,
                    finalSiteId,
                    finalLandingUrl,
                    finalPageId,
                    finalPageName,
                    finalCtaType,
                    finalPrimaryText,
                    finalHeadline,
                    finalDescription,
                    newMetaVideoId,
                    newMetaCreativeId,
                    resolvedAdId,
                    JSON.stringify(updatedMetrics),
                    id,
                    tenantId
                ]
            );

            res.json({
                success: true,
                campaign: updatedRes.rows[0],
                creativeUpdated: needsCreativeUpdate,
                videoReplaced: Boolean(videoFile),
                message: videoFile
                    ? 'Campaña actualizada y nuevo vídeo publicado en el anuncio de Meta Ads.'
                    : (needsCreativeUpdate
                        ? 'Campaña y creativo actualizados correctamente en Meta Ads.'
                        : 'Datos de la campaña actualizados en Meta Ads.')
            });
        } catch (err) {
            console.error('Error editando campaña Meta Ads:', err);
            res.status(400).json({
                success: false,
                error: err.message || 'No se pudo actualizar la campaña en Meta Ads.'
            });
        }
    }
);

// ==========================================
// 4. IMPORTAR / SINCRONIZAR CAMPAÑAS EXISTENTES DE UNA CUENTA PUBLICITARIA
// ==========================================
router.post('/sync-account', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const accessToken = await getTenantMetaToken(tenantId);
        if (!accessToken) {
            return res.status(400).json({ success: false, error: 'Conecta tu cuenta de Meta primero.' });
        }

        const rawAdAccount = String(req.body?.adAccountId || '').trim();
        if (!rawAdAccount) {
            return res.status(400).json({ success: false, error: 'Selecciona una cuenta publicitaria para sincronizar.' });
        }

        const cleanAdAccount = rawAdAccount.startsWith('act_') ? rawAdAccount : `act_${rawAdAccount}`;
        const currency = String(req.body?.currency || req.session.user.currency || 'EUR').toUpperCase();

        const fields = [
            'id',
            'name',
            'status',
            'effective_status',
            'objective',
            'created_time',
            'daily_budget',
            'adsets.limit(1){id,daily_budget,status}',
            'ads.limit(1){id,preview_shareable_link,creative{id}}'
        ].join(',');

        const url =
            `https://graph.facebook.com/${META_API_VERSION}/${cleanAdAccount}/campaigns` +
            `?fields=${encodeURIComponent(fields)}&limit=50&access_token=${encodeURIComponent(accessToken)}`;

        const resp = await fetch(url);
        const data = await resp.json();
        if (data.error) {
            return res.status(400).json({ success: false, error: extractMetaError(data, 'No se pudieron consultar las campañas en Meta.') });
        }

        const syncPayment = await inspectMetaAdAccountPayment(cleanAdAccount, accessToken).catch(() => null);
        const metaList = Array.isArray(data.data) ? data.data : [];
        let imported = 0;
        let updated = 0;

        for (const mc of metaList) {
            if (!mc.id || mc.status === 'DELETED' || mc.effective_status === 'DELETED') continue;

            const firstAdset = mc.adsets?.data?.[0] || null;
            const firstAd = mc.ads?.data?.[0] || null;
            const rawBudgetCents = Number(mc.daily_budget || firstAdset?.daily_budget || 0);
            const dailyBudgetNum = rawBudgetCents > 0 ? Number((rawBudgetCents / 100).toFixed(2)) : 0;
            const status = mc.status || 'PAUSED';
            const effectiveStatus = mc.effective_status || status;
            const previewUrl = firstAd?.preview_shareable_link || null;

            const existingRes = await pool.query(
                `SELECT id, metrics FROM crm_ad_campaigns WHERE tenant_id = $1 AND meta_campaign_id = $2 LIMIT 1`,
                [tenantId, mc.id]
            );

            if (existingRes.rows.length > 0) {
                const row = existingRes.rows[0];
                const mergedMetrics = {
                    ...(row.metrics && typeof row.metrics === 'object' ? row.metrics : {}),
                    effective_status: effectiveStatus,
                    ...(previewUrl ? { preview_url: previewUrl } : {})
                };

                await pool.query(
                    `UPDATE crm_ad_campaigns
                     SET name = $1,
                         status = $2,
                         daily_budget = CASE WHEN $3 > 0 THEN $3 ELSE daily_budget END,
                         meta_adset_id = COALESCE(meta_adset_id, $4),
                         meta_ad_id = COALESCE(meta_ad_id, $5),
                         meta_creative_id = COALESCE(meta_creative_id, $6),
                         metrics = $7::jsonb,
                         payment_method_label = COALESCE(NULLIF($8, ''), payment_method_label),
                         payment_account_name = COALESCE(NULLIF($9, ''), payment_account_name),
                         updated_at = NOW()
                     WHERE id = $10`,
                    [
                        mc.name || 'Campaña Meta',
                        status,
                        dailyBudgetNum,
                        firstAdset?.id || null,
                        firstAd?.id || null,
                        firstAd?.creative?.id || null,
                        JSON.stringify(mergedMetrics),
                        syncPayment?.label || '',
                        syncPayment?.accountName || '',
                        row.id
                    ]
                );
                updated++;
            } else {
                const id = makeId('cmp');
                const metrics = {
                    spend: 0,
                    impressions: 0,
                    clicks: 0,
                    ctr: 0,
                    results: 0,
                    cpa: 0,
                    effective_status: effectiveStatus,
                    ...(previewUrl ? { preview_url: previewUrl } : {}),
                    synced_at: new Date().toISOString()
                };

                await pool.query(
                    `INSERT INTO crm_ad_campaigns (
                        id, tenant_id, site_id, ad_account_id, page_id, page_name,
                        meta_campaign_id, meta_adset_id, meta_creative_id, meta_ad_id,
                        name, objective, special_ad_category, daily_budget, currency, status,
                        landing_url, metrics, payment_method_label, payment_account_name, payment_verified_at, created_at, updated_at
                     ) VALUES (
                        $1, $2, NULL, $3, '', '',
                        $4, $5, $6, $7,
                        $8, $9, 'NONE', $10, $11, $12,
                        '', $13::jsonb, $14, $15, $16, COALESCE($17::timestamptz, NOW()), NOW()
                     )`,
                    [
                        id,
                        tenantId,
                        cleanAdAccount,
                        mc.id,
                        firstAdset?.id || null,
                        firstAd?.creative?.id || null,
                        firstAd?.id || null,
                        mc.name || 'Campaña Meta',
                        mc.objective || 'OUTCOME_LEADS',
                        dailyBudgetNum,
                        currency,
                        status,
                        JSON.stringify(metrics),
                        syncPayment?.label || '',
                        syncPayment?.accountName || '',
                        syncPayment?.checked ? new Date().toISOString() : null,
                        mc.created_time || null
                    ]
                );
                imported++;
            }
        }

        res.json({
            success: true,
            imported,
            updated,
            total: metaList.length,
            message: `Sincronización completada: ${imported} campañas importadas y ${updated} actualizadas.`
        });
    } catch (err) {
        console.error('Error sincronizando cuenta Meta Ads:', err);
        res.status(500).json({ success: false, error: 'Error al importar campañas desde Meta Ads.' });
    }
});

// ==========================================
// 5. LISTAR CAMPAÑAS Y SINCRONIZAR MÉTRICAS (CON RANGO DE FECHAS)
// ==========================================
router.get('/campaigns', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const sync = req.query.sync === 'true';
        const since = isValidIsoDate(req.query.since) ? req.query.since.trim() : null;
        const until = isValidIsoDate(req.query.until) ? req.query.until.trim() : null;
        const hasDateRange = Boolean(since && until);

        const result = await pool.query(
            `SELECT c.*, s.name AS site_name, s.leads_count AS crm_leads_count
             FROM crm_ad_campaigns c
             LEFT JOIN crm_sites s ON s.id = c.site_id
             WHERE c.tenant_id = $1
             ORDER BY c.created_at DESC`,
            [tenantId]
        );

        const campaigns = result.rows;

        if (sync && campaigns.length > 0) {
            const accessToken = await getTenantMetaToken(tenantId);
            if (accessToken) {
                const timeParam = hasDateRange
                    ? `time_range=${encodeURIComponent(JSON.stringify({ since, until }))}`
                    : `date_preset=maximum`;

                for (const camp of campaigns) {
                    if (!camp.meta_campaign_id) continue;
                    try {
                        const [statusResp, insightResp, crmLeads] = await Promise.all([
                            fetch(
                                `https://graph.facebook.com/${META_API_VERSION}/${camp.meta_campaign_id}` +
                                `?fields=effective_status,status,daily_budget,adsets.limit(1){id,daily_budget}&access_token=${encodeURIComponent(accessToken)}`
                            ),
                            fetch(
                                `https://graph.facebook.com/${META_API_VERSION}/${camp.meta_campaign_id}/insights` +
                                `?fields=spend,impressions,clicks,ctr,actions&${timeParam}&access_token=${encodeURIComponent(accessToken)}`
                            ),
                            countCrmLeadsForCampaign(tenantId, camp.site_id, since, until)
                        ]);

                        const statusData = await statusResp.json();
                        const insightData = await insightResp.json();
                        const row = insightData?.data?.[0] || {};

                        const spend = parseFloat(row.spend || 0);
                        const impressions = parseInt(row.impressions || 0, 10);
                        const clicks = parseInt(row.clicks || 0, 10);
                        const ctr = parseFloat(row.ctr || 0);
                        const metaResults = extractMetaLeadResults(row.actions);
                        const results = Math.max(crmLeads, metaResults);
                        const cpa = results > 0 ? Number((spend / results).toFixed(2)) : 0;

                        const newStatus = statusData.status || camp.status;
                        const effectiveStatus = statusData.effective_status || newStatus;
                        const remoteBudgetCents = Number(statusData.daily_budget || statusData.adsets?.data?.[0]?.daily_budget || 0);
                        const remoteBudget = remoteBudgetCents > 0 ? Number((remoteBudgetCents / 100).toFixed(2)) : Number(camp.daily_budget || 0);
                        const resolvedAdsetId = camp.meta_adset_id || statusData.adsets?.data?.[0]?.id || null;

                        const prevMetrics = camp.metrics && typeof camp.metrics === 'object' ? camp.metrics : {};
                        const metrics = {
                            ...prevMetrics,
                            spend,
                            impressions,
                            clicks,
                            ctr,
                            results,
                            meta_results: metaResults,
                            crm_results: crmLeads,
                            cpa,
                            effective_status: effectiveStatus,
                            range_since: since,
                            range_until: until,
                            synced_at: new Date().toISOString()
                        };

                        await pool.query(
                            `UPDATE crm_ad_campaigns
                             SET status = $1,
                                 daily_budget = $2,
                                 meta_adset_id = COALESCE(meta_adset_id, $3),
                                 metrics = $4::jsonb,
                                 updated_at = NOW()
                             WHERE id = $5`,
                            [newStatus, remoteBudget, resolvedAdsetId, JSON.stringify(metrics), camp.id]
                        );

                        camp.status = newStatus;
                        camp.daily_budget = remoteBudget;
                        camp.meta_adset_id = resolvedAdsetId;
                        camp.metrics = metrics;
                    } catch (e) {}
                }
            }
        }

        const counts = { active: 0, paused: 0, queued: 0, all: campaigns.length };
        let totalSpend = 0;
        let totalResults = 0;
        let totalImpressions = 0;
        let lastSyncedAt = null;

        for (const c of campaigns) {
            const bucket = classifyCampaignBucket(c);
            counts[bucket] = (counts[bucket] || 0) + 1;

            const m = c.metrics && typeof c.metrics === 'object' ? c.metrics : {};
            totalSpend += Number(m.spend || 0);
            totalResults += Number(m.results || 0);
            totalImpressions += Number(m.impressions || 0);

            const ts = m.synced_at || c.updated_at;
            if (ts && (!lastSyncedAt || new Date(ts) > new Date(lastSyncedAt))) {
                lastSyncedAt = ts;
            }
        }

        const avgCpa = totalResults > 0 ? Number((totalSpend / totalResults).toFixed(2)) : 0;

        res.json({
            success: true,
            campaigns,
            counts,
            overview: {
                spend: Number(totalSpend.toFixed(2)),
                results: totalResults,
                impressions: totalImpressions,
                cpa: avgCpa,
                since,
                until,
                lastSyncedAt
            }
        });
    } catch (err) {
        console.error('Error listando campañas:', err);
        res.status(500).json({ success: false, error: 'Error al consultar campañas.' });
    }
});

// ==========================================
// 6. PAUSAR O ACTIVAR CAMPAÑA AL INSTANTE EN META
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

        const mergedMetrics = {
            ...(camp.metrics && typeof camp.metrics === 'object' ? camp.metrics : {}),
            effective_status: targetStatus
        };

        await pool.query(
            `UPDATE crm_ad_campaigns SET status = $1, metrics = $2::jsonb, updated_at = NOW() WHERE id = $3`,
            [targetStatus, JSON.stringify(mergedMetrics), id]
        );

        res.json({ success: true, id, status: targetStatus });
    } catch (err) {
        console.error('Error cambiando estado de campaña:', err);
        res.status(400).json({ success: false, error: err.message || 'No se pudo cambiar el estado en Meta.' });
    }
});

// ==========================================
// 7. EDITAR PRESUPUESTO DIARIO INLINE EN META
// ==========================================
router.patch('/campaigns/:id/budget', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;
        const dailyBudget = parseFloat(req.body.dailyBudget);

        if (!Number.isFinite(dailyBudget) || dailyBudget < 1) {
            return res.status(400).json({ success: false, error: 'El presupuesto diario debe ser al menos 1.' });
        }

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

        const budgetCents = Math.round(dailyBudget * 100);
        let updatedInMeta = false;
        let lastErr = null;

        // Intentar primero en el conjunto de anuncios (ABO) y si falla, a nivel de campaña (CBO)
        if (camp.meta_adset_id) {
            try {
                await metaPostForm(camp.meta_adset_id, accessToken, { daily_budget: budgetCents });
                updatedInMeta = true;
            } catch (err) {
                lastErr = err;
            }
        }

        if (!updatedInMeta && camp.meta_campaign_id) {
            try {
                await metaPostForm(camp.meta_campaign_id, accessToken, { daily_budget: budgetCents });
                updatedInMeta = true;
            } catch (err) {
                lastErr = err;
            }
        }

        if (!updatedInMeta) {
            throw lastErr || new Error('Meta no permitió modificar el presupuesto de esta campaña.');
        }

        const finalBudget = Number(dailyBudget.toFixed(2));
        await pool.query(
            `UPDATE crm_ad_campaigns SET daily_budget = $1, updated_at = NOW() WHERE id = $2`,
            [finalBudget, id]
        );

        res.json({
            success: true,
            id,
            dailyBudget: finalBudget,
            message: 'Presupuesto diario actualizado en Meta Ads.'
        });
    } catch (err) {
        console.error('Error actualizando presupuesto diario:', err);
        res.status(400).json({ success: false, error: err.message || 'No se pudo actualizar el presupuesto en Meta.' });
    }
});

// ==========================================
// 8. OBTENER ENLACE DE VISTA PREVIA DEL ANUNCIO (GET PREVIEW LINK)
// ==========================================
router.get('/campaigns/:id/preview', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;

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

        let adId = camp.meta_ad_id;
        let previewUrl = camp.metrics?.preview_url || null;

        if (!adId && camp.meta_campaign_id) {
            const adsResp = await fetch(
                `https://graph.facebook.com/${META_API_VERSION}/${camp.meta_campaign_id}/ads` +
                `?fields=id,preview_shareable_link&limit=1&access_token=${encodeURIComponent(accessToken)}`
            );
            const adsData = await adsResp.json();
            const firstAd = adsData?.data?.[0];
            if (firstAd?.id) adId = firstAd.id;
            if (firstAd?.preview_shareable_link) previewUrl = firstAd.preview_shareable_link;
        }

        if (adId && !previewUrl) {
            const adResp = await fetch(
                `https://graph.facebook.com/${META_API_VERSION}/${adId}` +
                `?fields=preview_shareable_link&access_token=${encodeURIComponent(accessToken)}`
            );
            const adData = await adResp.json();
            if (adData?.preview_shareable_link) {
                previewUrl = adData.preview_shareable_link;
            }
        }

        if (!previewUrl && camp.meta_campaign_id) {
            const numericAct = String(camp.ad_account_id || '').replace(/^act_/, '');
            previewUrl = `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${encodeURIComponent(numericAct)}&selected_campaign_ids=${encodeURIComponent(camp.meta_campaign_id)}`;
        }

        if (!previewUrl) {
            return res.status(404).json({ success: false, error: 'Meta no devolvió un enlace de vista previa para esta campaña.' });
        }

        const mergedMetrics = {
            ...(camp.metrics && typeof camp.metrics === 'object' ? camp.metrics : {}),
            preview_url: previewUrl
        };

        await pool.query(
            `UPDATE crm_ad_campaigns
             SET meta_ad_id = COALESCE(meta_ad_id, $1),
                 metrics = $2::jsonb,
                 updated_at = NOW()
             WHERE id = $3`,
            [adId || null, JSON.stringify(mergedMetrics), id]
        );

        res.json({ success: true, previewUrl });
    } catch (err) {
        console.error('Error obteniendo Preview Link:', err);
        res.status(400).json({ success: false, error: err.message || 'No se pudo obtener la vista previa en Meta.' });
    }
});

// ==========================================
// 9. REINICIAR FASE DE APRENDIZAJE (KICK TO LEARNING MODE)
// ==========================================
router.post('/campaigns/:id/kick-learning', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;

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

        let targetId = camp.meta_adset_id;
        if (!targetId && camp.meta_campaign_id) {
            const adsetsResp = await fetch(
                `https://graph.facebook.com/${META_API_VERSION}/${camp.meta_campaign_id}/adsets` +
                `?fields=id&limit=1&access_token=${encodeURIComponent(accessToken)}`
            );
            const adsetsData = await adsetsResp.json();
            targetId = adsetsData?.data?.[0]?.id || camp.meta_campaign_id;
        }

        if (!targetId) {
            return res.status(400).json({ success: false, error: 'No se encontró identificador de Meta para reiniciar entrega.' });
        }

        // Ciclo seguro PAUSED -> ACTIVE para refrescar la entrega sin alterar tu presupuesto
        await metaPostForm(targetId, accessToken, { status: 'PAUSED' });
        await new Promise((r) => setTimeout(r, 700));
        await metaPostForm(targetId, accessToken, { status: 'ACTIVE' });
        if (camp.meta_campaign_id && targetId !== camp.meta_campaign_id) {
            await metaPostForm(camp.meta_campaign_id, accessToken, { status: 'ACTIVE' }).catch(() => {});
        }

        const mergedMetrics = {
            ...(camp.metrics && typeof camp.metrics === 'object' ? camp.metrics : {}),
            effective_status: 'ACTIVE',
            learning_kicked_at: new Date().toISOString()
        };

        await pool.query(
            `UPDATE crm_ad_campaigns
             SET status = 'ACTIVE',
                 meta_adset_id = COALESCE(meta_adset_id, $1),
                 metrics = $2::jsonb,
                 updated_at = NOW()
             WHERE id = $3`,
            [targetId !== camp.meta_campaign_id ? targetId : null, JSON.stringify(mergedMetrics), id]
        );

        res.json({
            success: true,
            message: 'Entrega reiniciada en Meta Ads (fase de aprendizaje refrescada).'
        });
    } catch (err) {
        console.error('Error en kick-learning:', err);
        res.status(400).json({ success: false, error: err.message || 'No se pudo reiniciar la entrega en Meta.' });
    }
});

// ==========================================
// 10. ELIMINAR / ARCHIVAR CAMPAÑA
// ==========================================
router.delete('/campaigns/:id', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { id } = req.params;
        const archiveInMeta = req.query.archiveInMeta === 'true';

        const campRes = await pool.query(
            `SELECT * FROM crm_ad_campaigns WHERE id = $1 AND tenant_id = $2`,
            [id, tenantId]
        );
        if (campRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Campaña no encontrada.' });
        }

        const camp = campRes.rows[0];
        if (archiveInMeta && camp.meta_campaign_id) {
            const accessToken = await getTenantMetaToken(tenantId);
            if (accessToken) {
                await metaPostForm(camp.meta_campaign_id, accessToken, { status: 'ARCHIVED' }).catch(() => {});
            }
        }

        await pool.query(`DELETE FROM crm_ad_campaigns WHERE id = $1 AND tenant_id = $2`, [id, tenantId]);
        res.json({ success: true, id });
    } catch (err) {
        console.error('Error eliminando campaña:', err);
        res.status(500).json({ success: false, error: 'Error al eliminar la campaña.' });
    }
});

module.exports = router;