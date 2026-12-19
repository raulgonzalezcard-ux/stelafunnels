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

const INDUSTRY_TEMPLATES = {
    real_estate: {
        object: {
            key: 'propiedades',
            singular: 'Propiedad',
            plural: 'Propiedades',
            description: 'Inmuebles en captación, valoración o venta.'
        },
        fields: [
            { name: 'Tipo de propiedad', key: 'tipo_propiedad', type: 'select', folder: 'Información de la Propiedad', required: true, options: ['Casa', 'Piso', 'Chalet', 'Ático', 'Local Comercial', 'Terreno'] },
            { name: 'Dirección del inmueble', key: 'direccion_inmueble', type: 'text', folder: 'Información de la Propiedad', required: true, placeholder: 'Calle, número y localidad' },
            { name: 'Superficie (m²)', key: 'superficie_m2', type: 'number', folder: 'Características', required: false, placeholder: 'Ej. 110' },
            { name: 'Habitaciones', key: 'habitaciones', type: 'number', folder: 'Características', required: false, placeholder: 'Ej. 3' },
            { name: 'Precio estimado', key: 'precio_estimado', type: 'currency', folder: 'Valoración', required: false, placeholder: 'Ej. 185000' },
            { name: 'Motivo de venta', key: 'motivo_venta', type: 'select', folder: 'Valoración', required: false, options: ['Comprar otra vivienda', 'Herencia', 'Cambio de ciudad', 'Inversión', 'Otros'] },
            { name: 'Foto de la propiedad', key: 'foto_propiedad', type: 'image', folder: 'Multimedia', required: false, placeholder: '' },
            { name: 'Observaciones del inmueble', key: 'observaciones', type: 'textarea', folder: 'Características', required: false, placeholder: 'Estado, reformas o detalles relevantes' }
        ]
    },
    health_clinic: {
        object: {
            key: 'tratamientos',
            singular: 'Tratamiento',
            plural: 'Tratamientos',
            description: 'Consultas, diagnósticos y tratamientos de pacientes.'
        },
        fields: [
            { name: 'Especialidad o tratamiento', key: 'especialidad', type: 'select', folder: 'Consulta', required: true, options: ['Primera valoración', 'Odontología', 'Fisioterapia', 'Dermatología', 'Medicina general', 'Otro'] },
            { name: 'Fecha preferida de cita', key: 'fecha_preferida', type: 'date', folder: 'Cita', required: false, placeholder: '' },
            { name: 'Seguro médico', key: 'seguro_medico', type: 'select', folder: 'Paciente', required: false, options: ['Privado / Sin seguro', 'Sanitas', 'Adeslas', 'Asisa', 'Mapfre', 'Otro'] },
            { name: 'Presupuesto orientativo', key: 'presupuesto_orientativo', type: 'currency', folder: 'Consulta', required: false, placeholder: 'Ej. 150' },
            { name: 'Imagen o prueba previa', key: 'imagen_prueba', type: 'image', folder: 'Documentación', required: false, placeholder: '' },
            { name: 'Motivo de la consulta', key: 'motivo_consulta', type: 'textarea', folder: 'Consulta', required: false, placeholder: 'Cuéntanos brevemente tu caso' }
        ]
    },
    aesthetic_beauty: {
        object: {
            key: 'servicios_esteticos',
            singular: 'Servicio Estético',
            plural: 'Servicios Estéticos',
            description: 'Tratamientos de estética, belleza y bienestar.'
        },
        fields: [
            { name: 'Tratamiento de interés', key: 'tratamiento_interes', type: 'select', folder: 'Servicio', required: true, options: ['Tratamiento facial', 'Tratamiento corporal', 'Depilación láser', 'Medicina estética', 'Diagnóstico gratuito'] },
            { name: 'Zona a tratar', key: 'zona_tratar', type: 'text', folder: 'Servicio', required: false, placeholder: 'Ej. Rostro, piernas, abdomen' },
            { name: 'Fecha deseada', key: 'fecha_deseada', type: 'date', folder: 'Reserva', required: false, placeholder: '' },
            { name: 'Presupuesto estimado', key: 'presupuesto_estimado', type: 'currency', folder: 'Servicio', required: false, placeholder: 'Ej. 200' },
            { name: 'Foto de referencia', key: 'foto_referencia', type: 'image', folder: 'Multimedia', required: false, placeholder: '' },
            { name: 'Comentarios o alergias', key: 'comentarios', type: 'textarea', folder: 'Servicio', required: false, placeholder: 'Detalles a tener en cuenta' }
        ]
    },
    legal_consulting: {
        object: {
            key: 'casos',
            singular: 'Caso',
            plural: 'Casos',
            description: 'Expedientes legales, asesorías y proyectos de consultoría.'
        },
        fields: [
            { name: 'Área de consulta', key: 'area_consulta', type: 'select', folder: 'Expediente', required: true, options: ['Fiscal / Contable', 'Laboral', 'Mercantil', 'Civil / Familia', 'Extranjería', 'Consultoría estratégica'] },
            { name: 'Nivel de urgencia', key: 'urgencia', type: 'select', folder: 'Expediente', required: false, options: ['Inmediata', 'Esta semana', 'Este mes', 'Sin urgencia'] },
            { name: 'Cuantía o presupuesto', key: 'cuantia_estimada', type: 'currency', folder: 'Expediente', required: false, placeholder: 'Ej. 1500' },
            { name: 'Fecha límite clave', key: 'fecha_limite', type: 'date', folder: 'Expediente', required: false, placeholder: '' },
            { name: 'Resumen del caso', key: 'resumen_caso', type: 'textarea', folder: 'Expediente', required: true, placeholder: 'Describe brevemente tu situación' },
            { name: 'Imagen de documento', key: 'documento_imagen', type: 'image', folder: 'Documentación', required: false, placeholder: '' }
        ]
    },
    education_coaching: {
        object: {
            key: 'programas',
            singular: 'Programa',
            plural: 'Programas',
            description: 'Cursos, mentorías, academias e infoproductos.'
        },
        fields: [
            { name: 'Programa de interés', key: 'programa_interes', type: 'select', folder: 'Formación', required: true, options: ['Curso online', 'Mentoría 1 a 1', 'Programa intensivo', 'Certificación', 'Sesión informativa'] },
            { name: 'Modalidad preferida', key: 'modalidad', type: 'select', folder: 'Formación', required: false, options: ['Online en directo', 'Grabado a tu ritmo', 'Presencial', 'Híbrido'] },
            { name: 'Nivel actual', key: 'nivel_actual', type: 'select', folder: 'Perfil del Alumno', required: false, options: ['Principiante', 'Intermedio', 'Avanzado'] },
            { name: 'Presupuesto de inversión', key: 'presupuesto_inversion', type: 'currency', folder: 'Formación', required: false, placeholder: 'Ej. 500' },
            { name: 'Objetivo principal', key: 'objetivo_principal', type: 'textarea', folder: 'Perfil del Alumno', required: false, placeholder: '¿Qué resultado quieres lograr?' }
        ]
    },
    automotive: {
        object: {
            key: 'vehiculos',
            singular: 'Vehículo',
            plural: 'Vehículos',
            description: 'Compra, venta, tasación o financiación de vehículos.'
        },
        fields: [
            { name: 'Tipo de operación', key: 'tipo_operacion', type: 'select', folder: 'Operación', required: true, options: ['Comprar vehículo', 'Tasar / Vender mi coche', 'Financiación', 'Renting'] },
            { name: 'Marca y modelo', key: 'marca_modelo', type: 'text', folder: 'Vehículo', required: true, placeholder: 'Ej. Volkswagen Golf 1.5 TSI' },
            { name: 'Año de matriculación', key: 'anio', type: 'number', folder: 'Vehículo', required: false, placeholder: 'Ej. 2021' },
            { name: 'Kilometraje (km)', key: 'kilometraje', type: 'number', folder: 'Vehículo', required: false, placeholder: 'Ej. 45000' },
            { name: 'Presupuesto o precio', key: 'precio_objetivo', type: 'currency', folder: 'Operación', required: false, placeholder: 'Ej. 18000' },
            { name: 'Foto del vehículo', key: 'foto_vehiculo', type: 'image', folder: 'Multimedia', required: false, placeholder: '' },
            { name: 'Comentarios adicionales', key: 'comentarios', type: 'textarea', folder: 'Vehículo', required: false, placeholder: 'Extras, estado o consultas' }
        ]
    },
    local_services: {
        object: {
            key: 'proyectos',
            singular: 'Proyecto',
            plural: 'Proyectos',
            description: 'Presupuestos de reformas, instalaciones y servicios locales.'
        },
        fields: [
            { name: 'Tipo de servicio', key: 'tipo_servicio', type: 'select', folder: 'Servicio', required: true, options: ['Reforma integral', 'Instalación', 'Reparación / Mantenimiento', 'Presupuesto a medida'] },
            { name: 'Dirección del trabajo', key: 'direccion_trabajo', type: 'text', folder: 'Ubicación', required: false, placeholder: 'Calle y localidad' },
            { name: 'Fecha deseada de inicio', key: 'fecha_inicio', type: 'date', folder: 'Planificación', required: false, placeholder: '' },
            { name: 'Presupuesto aproximado', key: 'presupuesto_aproximado', type: 'currency', folder: 'Servicio', required: false, placeholder: 'Ej. 3500' },
            { name: 'Foto del espacio', key: 'foto_espacio', type: 'image', folder: 'Multimedia', required: false, placeholder: '' },
            { name: 'Descripción del trabajo', key: 'descripcion_trabajo', type: 'textarea', folder: 'Servicio', required: false, placeholder: 'Cuéntanos qué necesitas hacer' }
        ]
    },
    general: {
        object: {
            key: 'solicitudes',
            singular: 'Solicitud',
            plural: 'Solicitudes',
            description: 'Solicitudes comerciales y presupuestos adaptados a tu negocio.'
        },
        fields: [
            { name: 'Servicio o producto de interés', key: 'servicio_interes', type: 'text', folder: 'Solicitud', required: true, placeholder: '¿Qué servicio necesitas?' },
            { name: 'Presupuesto estimado', key: 'presupuesto_estimado', type: 'currency', folder: 'Solicitud', required: false, placeholder: 'Ej. 1000' },
            { name: 'Fecha deseada', key: 'fecha_deseada', type: 'date', folder: 'Solicitud', required: false, placeholder: '' },
            { name: 'Imagen de referencia', key: 'imagen_referencia', type: 'image', folder: 'Adjuntos', required: false, placeholder: '' },
            { name: 'Detalles de la solicitud', key: 'detalles_solicitud', type: 'textarea', folder: 'Solicitud', required: false, placeholder: 'Cuéntanos más sobre lo que buscas' }
        ]
    }
};

const seedingLocks = new Map();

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

function makeId(prefix) {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
}

async function seedBaseObjectsAndFields(tenantId) {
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
        await pool.query(
            `INSERT INTO crm_objects (id, tenant_id, key, name_singular, name_plural, description, is_standard)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE)
             ON CONFLICT (tenant_id, key) DO NOTHING`,
            [makeId('obj'), tenantId, obj.key, obj.singular, obj.plural, obj.description]
        );
    }

    const stdObjs = await pool.query(
        `SELECT id, key FROM crm_objects WHERE tenant_id = $1 AND is_standard = TRUE`,
        [tenantId]
    );
    const stdMap = {};
    for (const row of stdObjs.rows) {
        stdMap[row.key] = row.id;
    }

    if (stdMap.contact) {
        const contactFields = [
            { name: 'Nombre completo', key: 'nombre', type: 'text', folder: 'Contacto', required: true, placeholder: 'Tu nombre y apellidos' },
            { name: 'Correo electrónico', key: 'email', type: 'email', folder: 'Contacto', required: true, placeholder: 'correo@ejemplo.com' },
            { name: 'Teléfono', key: 'telefono', type: 'phone', folder: 'Contacto', required: true, placeholder: '+34 600 000 000' },
            { name: 'Ciudad', key: 'ciudad', type: 'text', folder: 'Información General', required: false, placeholder: 'Tu ciudad' }
        ];
        for (const f of contactFields) {
            await pool.query(
                `INSERT INTO crm_object_fields (id, tenant_id, object_id, name, field_key, field_type, folder, is_required, placeholder)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                 ON CONFLICT (tenant_id, object_id, field_key) DO NOTHING`,
                [makeId('fld'), tenantId, stdMap.contact, f.name, f.key, f.type, f.folder, f.required, f.placeholder]
            );
        }
    }

    if (stdMap.opportunity) {
        const oppFields = [
            { name: 'Valor comercial', key: 'valor_comercial', type: 'currency', folder: 'Oportunidad', required: false, placeholder: 'Ej. 1500' },
            { name: 'Fecha estimada de cierre', key: 'fecha_cierre', type: 'date', folder: 'Oportunidad', required: false, placeholder: '' },
            { name: 'Notas comerciales', key: 'notas_comerciales', type: 'textarea', folder: 'Oportunidad', required: false, placeholder: 'Resumen del acuerdo' }
        ];
        for (const f of oppFields) {
            await pool.query(
                `INSERT INTO crm_object_fields (id, tenant_id, object_id, name, field_key, field_type, folder, is_required, placeholder)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                 ON CONFLICT (tenant_id, object_id, field_key) DO NOTHING`,
                [makeId('fld'), tenantId, stdMap.opportunity, f.name, f.key, f.type, f.folder, f.required, f.placeholder]
            );
        }
    }

    if (stdMap.company) {
        const compFields = [
            { name: 'Nombre de la empresa', key: 'nombre_empresa', type: 'text', folder: 'Empresa', required: false, placeholder: 'Razón social o marca' },
            { name: 'Sitio web', key: 'sitio_web', type: 'text', folder: 'Empresa', required: false, placeholder: 'https://tuempresa.com' }
        ];
        for (const f of compFields) {
            await pool.query(
                `INSERT INTO crm_object_fields (id, tenant_id, object_id, name, field_key, field_type, folder, is_required, placeholder)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                 ON CONFLICT (tenant_id, object_id, field_key) DO NOTHING`,
                [makeId('fld'), tenantId, stdMap.company, f.name, f.key, f.type, f.folder, f.required, f.placeholder]
            );
        }
    }
}

async function applyIndustryPack(tenantId, industryKey) {
    const template = INDUSTRY_TEMPLATES[industryKey] || INDUSTRY_TEMPLATES.general;

    await pool.query(
        `INSERT INTO crm_objects (id, tenant_id, key, name_singular, name_plural, description, is_standard)
         VALUES ($1, $2, $3, $4, $5, $6, FALSE)
         ON CONFLICT (tenant_id, key) DO NOTHING`,
        [
            makeId('obj'),
            tenantId,
            template.object.key,
            template.object.singular,
            template.object.plural,
            template.object.description
        ]
    );

    const resolvedObj = await pool.query(
        `SELECT id FROM crm_objects WHERE tenant_id = $1 AND key = $2`,
        [tenantId, template.object.key]
    );

    if (resolvedObj.rows.length > 0) {
        const targetObjId = resolvedObj.rows[0].id;
        for (const f of template.fields) {
            await pool.query(
                `INSERT INTO crm_object_fields (
                    id, tenant_id, object_id, name, field_key, field_type,
                    folder, options, is_required, placeholder
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
                 ON CONFLICT (tenant_id, object_id, field_key) DO NOTHING`,
                [
                    makeId('fld'),
                    tenantId,
                    targetObjId,
                    f.name,
                    f.key,
                    f.type,
                    f.folder || 'General',
                    JSON.stringify(f.options || []),
                    Boolean(f.required),
                    f.placeholder || ''
                ]
            );
        }
    }
}

async function runTenantSeeding(tenantId) {
    const countRes = await pool.query(
        `SELECT
            (SELECT COUNT(*)::int FROM crm_objects WHERE tenant_id = $1) AS obj_cnt,
            (SELECT COUNT(*)::int FROM crm_object_fields WHERE tenant_id = $1) AS fld_cnt`,
        [tenantId]
    );

    const { obj_cnt, fld_cnt } = countRes.rows[0];
    if (obj_cnt > 0 && fld_cnt > 0) {
        return;
    }

    await seedBaseObjectsAndFields(tenantId);

    const tenantRes = await pool.query(`SELECT industry FROM tenants WHERE id = $1`, [tenantId]);
    const industryKey = tenantRes.rows[0]?.industry || 'general';
    await applyIndustryPack(tenantId, industryKey);
}

async function ensureStandardObjects(tenantId) {
    if (seedingLocks.has(tenantId)) {
        return seedingLocks.get(tenantId);
    }
    const promise = runTenantSeeding(tenantId).finally(() => {
        seedingLocks.delete(tenantId);
    });
    seedingLocks.set(tenantId, promise);
    return promise;
}

router.get('/', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        await ensureStandardObjects(tenantId);

        const [result, tenantRes] = await Promise.all([
            pool.query(
                `SELECT o.*,
                        COUNT(f.id)::int AS fields_count
                 FROM crm_objects o
                 LEFT JOIN crm_object_fields f ON f.object_id = o.id
                 WHERE o.tenant_id = $1
                 GROUP BY o.id
                 ORDER BY o.is_standard DESC, o.created_at ASC`,
                [tenantId]
            ),
            pool.query(`SELECT industry FROM tenants WHERE id = $1`, [tenantId])
        ]);

        res.json({
            success: true,
            industry: tenantRes.rows[0]?.industry || 'general',
            objects: result.rows
        });
    } catch (err) {
        console.error('Error listando objetos:', err);
        res.status(500).json({ success: false, error: err.message || 'Error al consultar los objetos.' });
    }
});

// Blindado: restaura siempre la plantilla del sector asignado en BD (el cliente no puede cambiar de sector)
router.post('/apply-template', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const tenantRes = await pool.query(`SELECT industry FROM tenants WHERE id = $1`, [tenantId]);
        const assignedRaw = tenantRes.rows[0]?.industry || 'general';
        const industryKey = INDUSTRY_TEMPLATES[assignedRaw] ? assignedRaw : 'general';

        if (req.session.user) {
            req.session.user.industry = industryKey;
        }

        await seedBaseObjectsAndFields(tenantId);
        await applyIndustryPack(tenantId, industryKey);

        res.json({ success: true, industry: industryKey });
    } catch (err) {
        console.error('Error aplicando plantilla de sector:', err);
        res.status(500).json({ success: false, error: err.message || 'Error al aplicar la plantilla.' });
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
            `SELECT id FROM crm_objects WHERE tenant_id = $1 AND key = $2`,
            [tenantId, key]
        );
        if (existing.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'Ya existe un objeto con ese nombre.' });
        }

        const inserted = await pool.query(
            `INSERT INTO crm_objects (id, tenant_id, key, name_singular, name_plural, description, is_standard)
             VALUES ($1, $2, $3, $4, $5, $6, FALSE)
             RETURNING *`,
            [makeId('obj'), tenantId, key, nameSingular.trim(), namePlural.trim(), (description || '').trim()]
        );

        res.status(201).json({ success: true, object: inserted.rows[0] });
    } catch (err) {
        console.error('Error creando objeto personalizado:', err);
        res.status(500).json({ success: false, error: err.message || 'Error al crear el objeto personalizado.' });
    }
});

router.delete('/:objectId', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { objectId } = req.params;

        const check = await pool.query(
            `SELECT is_standard FROM crm_objects WHERE id = $1 AND tenant_id = $2`,
            [objectId, tenantId]
        );
        if (check.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Objeto no encontrado.' });
        }
        if (check.rows[0].is_standard) {
            return res.status(400).json({ success: false, error: 'Los objetos estándar no se pueden eliminar.' });
        }

        await pool.query(`DELETE FROM crm_objects WHERE id = $1 AND tenant_id = $2`, [objectId, tenantId]);
        res.json({ success: true });
    } catch (err) {
        console.error('Error eliminando objeto:', err);
        res.status(500).json({ success: false, error: err.message || 'Error al eliminar el objeto.' });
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
             FROM crm_object_fields f
             JOIN crm_objects o ON o.id = f.object_id
             ${whereClause}
             ORDER BY o.is_standard DESC, f.folder ASC, f.created_at DESC`,
            params
        );

        res.json({ success: true, fields: result.rows });
    } catch (err) {
        console.error('Error listando campos:', err);
        res.status(500).json({ success: false, error: err.message || 'Error al consultar los campos.' });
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
            `SELECT id FROM crm_objects WHERE id = $1 AND tenant_id = $2`,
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
            `SELECT id FROM crm_object_fields WHERE tenant_id = $1 AND object_id = $2 AND field_key = $3`,
            [tenantId, objectId, fieldKey]
        );
        if (dupCheck.rows.length > 0) {
            return res.status(400).json({ success: false, error: 'Ya existe un campo con ese nombre en este objeto.' });
        }

        const cleanOptions = Array.isArray(options)
            ? options.map(v => String(v).trim()).filter(Boolean)
            : [];

        const inserted = await pool.query(
            `INSERT INTO crm_object_fields (
                id, tenant_id, object_id, name, field_key, field_type,
                folder, options, is_required, placeholder
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
             RETURNING *`,
            [
                makeId('fld'),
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
        res.status(500).json({ success: false, error: err.message || 'Error al crear el campo.' });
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
            `UPDATE crm_object_fields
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
        res.status(500).json({ success: false, error: err.message || 'Error al actualizar el campo.' });
    }
});

router.delete('/fields/:fieldId', requireClientAuth, async (req, res) => {
    try {
        const tenantId = req.session.user.tenantId;
        const { fieldId } = req.params;

        const deleted = await pool.query(
            `DELETE FROM crm_object_fields WHERE id = $1 AND tenant_id = $2 RETURNING id`,
            [fieldId, tenantId]
        );
        if (deleted.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Campo no encontrado.' });
        }

        res.json({ success: true });
    } catch (err) {
        console.error('Error eliminando campo:', err);
        res.status(500).json({ success: false, error: err.message || 'Error al eliminar el campo.' });
    }
});

module.exports = router;