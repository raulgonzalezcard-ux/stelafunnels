const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { pool } = require('../db');

const VALID_FIELD_TYPES = [
    'text',
    'textarea',
    'number',
    'currency',
    'select',
    'date',
    'phone',
    'email',
    'image'
];

const requireClientAuth = (req, res, next) => {
    if (!req.session || !req.session.user || !req.session.user.tenantId) {
        return res.status(401).json({ success: false, error: 'No autorizado. Inicia sesión.' });
    }
    if (req.session.user.status === 'suspended') {
        return res.status(403).json({ success: false, error: 'Cuenta suspendida.' });
    }
    return next();
};

function toSlugKey(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);
}

async function ensureStandardObjects(tenantId) {
    const standards = [
        {
            key: 'contact',
            singular: 'Contacto',
            plural: 'Contactos',
            description: 'Lista de clientes potenciales y sus datos de contacto.'
        },
        {
            key: 'opportunity',
            singular: 'Oportunidad',
            plural: 'Oportunidades',
            description: 'Acuerdos comerciales, presupuestos y seguimiento del embudo.'
        },
        {
            key: 'company',
            singular: 'Empresa',
            plural: 'Empresas',
            description: 'Empresas y cuentas asociadas a tus clientes.'
        }
    ];

    for (const obj of standards) {
        const id = `obj_${obj.key}_${tenantId.slice(-8)}`;
        await pool.query(
            `INSERT INTO custom_objects (id, tenant_id, key, name_singular, name_plural, description, is_standard)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE)
             ON CONFLICT (tenant_id, key) DO NOTHING`,
            [id, tenantId, obj.key, obj.singular, obj.plural, obj.description]
        );
    }

    const contactObjRes = await pool.query(
        `SELECT id FROM custom_objects WHERE tenant_id = $1 AND key = 'contact'`,
        [tenantId]
    );

    if (contactObjRes.rows.length > 0) {
        const contactObjId = contactObjRes.rows[0].id;
        const baseFields = [
            { name: 'Nombre completo', key: 'nombre', type: 'text', folder: 'Contacto', required: true, placeholder: 'Tu nombre y apellidos' },
            { name: 'Correo electrónico', key: 'email', type: 'email', folder: 'Contacto', required: true, placeholder: 'correo@ejemplo.com' },
            { name: 'Teléfono', key: 'telefono', type: 'phone', folder: 'Contacto', required: true, placeholder: '+34 600 000 000' },
            { name: 'Ciudad', key: 'ciudad', type: 'text', folder: 'Información General', required: false, placeholder: 'Tu ciudad' }
        ];

        for (const f of baseFields) {
            const fid = `fld_${f.key}_${tenantId.slice(-8)}`;
            await pool.query(
                `INSERT INTO custom_fields (id, tenant_id, object_id, name, field_key, field_type, folder, is_required, placeholder)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                 ON CONFLICT (tenant_id, object_id, field_key) DO NOTHING`,
                [fid, tenantId, contactObjId, f.name, f.key, f.type, f.folder, f.required, f.placeholder]
            );
        }
    }
}

router.get('/', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        await ensureStandardObjects(tenantId);

        const result = await pool.query(
            `SELECT o.*,
                    COUNT(f.id)::int AS fields_count
             FROM custom_objects o
             LEFT JOIN custom_fields f ON f.object_id = o.id
             WHERE o.tenant_id = $1
             GROUP BY o.id
             ORDER BY o.is_standard DESC, o.created_at ASC`,
            [tenantId]
        );

        res.json({ success: true, objects: result.rows });
    } catch (err) {
        console.error('Error listando objetos:', err);
        res.status(500).json({ success: false, error: 'Error al consultar los objetos.' });
    }
});

router.post('/', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { nameSingular, namePlural, description } = req.body;

        if (!nameSingular || !namePlural) {
            return res.status(400).json({
                success: false,
                error: 'El nombre en singular y plural son obligatorios.'
            });
        }

        const key = toSlugKey(namePlural) || toSlugKey(nameSingular);
        if (!key) {
            return res.status(400).json({ success: false, error: 'Nombre de objeto inválido.' });
        }

        const existing = await pool.query(
            `SELECT id FROM custom_objects WHERE tenant_id = $1 AND key = $2`,
            [tenantId, key]
        );
        if (existing.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'Ya existe un objeto con ese nombre.' });
        }

        const id = 'obj_' + crypto.randomUUID().replace(/-/g, '').slice(0, 14);
        const inserted = await pool.query(
            `INSERT INTO custom_objects (id, tenant_id, key, name_singular, name_plural, description, is_standard)
             VALUES ($1, $2, $3, $4, $5, $6, FALSE)
             RETURNING *`,
            [id, tenantId, key, nameSingular.trim(), namePlural.trim(), (description || '').trim()]
        );

        res.status(201).json({ success: true, object: inserted.rows[0] });
    } catch (err) {
        console.error('Error creando objeto personalizado:', err);
        res.status(500).json({ success: false, error: 'Error al crear el objeto personalizado.' });
    }
});

router.delete('/:objectId', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { objectId } = req.params;

        const check = await pool.query(
            `SELECT is_standard FROM custom_objects WHERE id = $1 AND tenant_id = $2`,
            [objectId, tenantId]
        );
        if (check.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Objeto no encontrado.' });
        }
        if (check.rows[0].is_standard) {
            return res.status(400).json({ success: false, error: 'Los objetos estándar no se pueden eliminar.' });
        }

        await pool.query(`DELETE FROM custom_objects WHERE id = $1 AND tenant_id = $2`, [objectId, tenantId]);
        res.json({ success: true });
    } catch (err) {
        console.error('Error eliminando objeto:', err);
        res.status(500).json({ success: false, error: 'Error al eliminar el objeto.' });
    }
});

router.get('/fields', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { objectId } = req.query;
        await ensureStandardObjects(tenantId);

        const params = [tenantId];
        let whereClause = 'WHERE f.tenant_id = $1';
        if (objectId && objectId !== 'all') {
            params.push(objectId);
            whereClause += ' AND f.object_id = $2';
        }

        const result = await pool.query(
            `SELECT f.*,
                    o.key AS object_key,
                    o.name_singular AS object_name_singular,
                    o.name_plural AS object_name_plural,
                    o.is_standard AS object_is_standard
             FROM custom_fields f
             JOIN custom_objects o ON o.id = f.object_id
             ${whereClause}
             ORDER BY o.is_standard DESC, f.folder ASC, f.created_at DESC`,
            params
        );

        res.json({ success: true, fields: result.rows });
    } catch (err) {
        console.error('Error listando campos:', err);
        res.status(500).json({ success: false, error: 'Error al consultar los campos.' });
    }
});

router.post('/fields', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { objectId, name, fieldType, folder, options, isRequired, placeholder } = req.body;

        if (!objectId || !name || !fieldType) {
            return res.status(400).json({
                success: false,
                error: 'Objeto, nombre del campo y tipo de dato son obligatorios.'
            });
        }

        if (!VALID_FIELD_TYPES.includes(fieldType)) {
            return res.status(400).json({ success: false, error: 'Tipo de campo no soportado.' });
        }

        const objCheck = await pool.query(
            `SELECT id FROM custom_objects WHERE id = $1 AND tenant_id = $2`,
            [objectId, tenantId]
        );
        if (objCheck.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Objeto destino no encontrado.' });
        }

        const fieldKey = toSlugKey(name);
        if (!fieldKey) {
            return res.status(400).json({ success: false, error: 'Nombre de campo inválido.' });
        }

        const dupCheck = await pool.query(
            `SELECT id FROM custom_fields WHERE tenant_id = $1 AND object_id = $2 AND field_key = $3`,
            [tenantId, objectId, fieldKey]
        );
        if (dupCheck.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'Ya existe un campo con ese nombre en este objeto.' });
        }

        const cleanOptions = Array.isArray(options)
            ? options.map(v => String(v).trim()).filter(Boolean)
            : [];

        const id = 'fld_' + crypto.randomUUID().replace(/-/g, '').slice(0, 14);
        const inserted = await pool.query(
            `INSERT INTO custom_fields (
                id, tenant_id, object_id, name, field_key, field_type,
                folder, options, is_required, placeholder
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
             RETURNING *`,
            [
                id,
                tenantId,
                objectId,
                name.trim(),
                fieldKey,
                fieldType,
                (folder || 'General').trim(),
                JSON.stringify(cleanOptions),
                Boolean(isRequired),
                (placeholder || '').trim()
            ]
        );

        res.status(201).json({ success: true, field: inserted.rows[0] });
    } catch (err) {
        console.error('Error creando campo:', err);
        res.status(500).json({ success: false, error: 'Error al crear el campo.' });
    }
});

router.put('/fields/:fieldId', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { fieldId } = req.params;
        const { name, fieldType, folder, options, isRequired, placeholder } = req.body;

        if (!name || !fieldType || !VALID_FIELD_TYPES.includes(fieldType)) {
            return res.status(400).json({ success: false, error: 'Datos de campo inválidos.' });
        }

        const cleanOptions = Array.isArray(options)
            ? options.map(v => String(v).trim()).filter(Boolean)
            : [];

        const updated = await pool.query(
            `UPDATE custom_fields
             SET name = $1,
                 field_type = $2,
                 folder = $3,
                 options = $4::jsonb,
                 is_required = $5,
                 placeholder = $6
             WHERE id = $7 AND tenant_id = $8
             RETURNING *`,
            [
                name.trim(),
                fieldType,
                (folder || 'General').trim(),
                JSON.stringify(cleanOptions),
                Boolean(isRequired),
                (placeholder || '').trim(),
                fieldId,
                tenantId
            ]
        );

        if (updated.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Campo no encontrado.' });
        }

        res.json({ success: true, field: updated.rows[0] });
    } catch (err) {
        console.error('Error actualizando campo:', err);
        res.status(500).json({ success: false, error: 'Error al actualizar el campo.' });
    }
});

router.delete('/fields/:fieldId', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { fieldId } = req.params;

        const deleted = await pool.query(
            `DELETE FROM custom_fields WHERE id = $1 AND tenant_id = $2 RETURNING id`,
            [fieldId, tenantId]
        );
        if (deleted.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Campo no encontrado.' });
        }

        res.json({ success: true });
    } catch (err) {
        console.error('Error eliminando campo:', err);
        res.status(500).json({ success: false, error: 'Error al eliminar el campo.' });
    }
});

module.exports = router;