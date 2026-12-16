const SECTOR_PALETTES = {
    real_estate: {
        bgColor: '#143628',
        bgColor2: '#1f4d3a',
        accentColor: '#1b4332',
        badgeAccent: '#60ac7c',
        btnTextColor: '#ffffff',
        cardBgColor: '#fffdf7',
        cardTextColor: '#132a1e'
    },
    legal_consulting: {
        bgColor: '#162044',
        bgColor2: '#273873',
        accentColor: '#6677bf',
        badgeAccent: '#93a5f5',
        btnTextColor: '#ffffff',
        cardBgColor: '#ffffff',
        cardTextColor: '#0f172a'
    },
    health_clinic: {
        bgColor: '#0c273b',
        bgColor2: '#154466',
        accentColor: '#0284c7',
        badgeAccent: '#86d1ee',
        btnTextColor: '#ffffff',
        cardBgColor: '#ffffff',
        cardTextColor: '#0f172a'
    },
    aesthetic_beauty: {
        bgColor: '#241e14',
        bgColor2: '#42351f',
        accentColor: '#d97706',
        badgeAccent: '#fbda4a',
        btnTextColor: '#ffffff',
        cardBgColor: '#fffdf8',
        cardTextColor: '#1e1b16'
    },
    education_coaching: {
        bgColor: '#2b1b12',
        bgColor2: '#52301d',
        accentColor: '#ea580c',
        badgeAccent: '#f8b069',
        btnTextColor: '#ffffff',
        cardBgColor: '#ffffff',
        cardTextColor: '#1c1917'
    },
    local_services: {
        bgColor: '#2c1518',
        bgColor2: '#522227',
        accentColor: '#dc2626',
        badgeAccent: '#f96867',
        btnTextColor: '#ffffff',
        cardBgColor: '#ffffff',
        cardTextColor: '#18181b'
    },
    general: {
        bgColor: '#0f172a',
        bgColor2: '#1e3a5f',
        accentColor: '#2563eb',
        badgeAccent: '#60a5fa',
        btnTextColor: '#ffffff',
        cardBgColor: '#ffffff',
        cardTextColor: '#0f172a'
    }
};

const SECTOR_CATALOGS = {
    real_estate: [
        { name: 'Captación', description: 'Landing pages de captación de propietarios e inmuebles.' }
    ],
    legal_consulting: [
        { name: 'Captación de Casos', description: 'Páginas orientadas a captar nuevos expedientes y consultas.' },
        { name: 'Consultas y Asesoría', description: 'Solicitud de citas y valoración legal inicial.' },
        { name: 'Empresas y Autónomos', description: 'Servicios jurídicos recurrentes para negocios.' }
    ],
    health_clinic: [
        { name: 'Captación de Pacientes', description: 'Primeras visitas y diagnósticos gratuitos.' },
        { name: 'Implantes y Estética', description: 'Tratamientos dentales de alto valor.' },
        { name: 'Revisiones y Urgencias', description: 'Citas rápidas, limpiezas y urgencias dentales.' }
    ],
    aesthetic_beauty: [
        { name: 'Captación de Clientes', description: 'Diagnósticos y primeras sesiones promocionales.' },
        { name: 'Tratamientos Destacados', description: 'Páginas específicas por tratamiento facial o corporal.' },
        { name: 'Bonos y Promociones', description: 'Campañas de temporada y packs de sesiones.' }
    ],
    education_coaching: [
        { name: 'Captación de Alumnos', description: 'Solicitud de temario, becas e información de cursos.' },
        { name: 'Cursos y Programas', description: 'Inscripción a programas formativos principales.' },
        { name: 'Masterclass y Eventos', description: 'Registro a clases abiertas y sesiones informativas.' }
    ],
    local_services: [
        { name: 'Captación de Obras', description: 'Proyectos de construcción, rehabilitación y obra nueva.' },
        { name: 'Reformas Integrales', description: 'Presupuestos de viviendas, cocinas y baños.' },
        { name: 'Presupuestos Rápidos', description: 'Visitas técnicas y valoraciones sin compromiso.' }
    ],
    general: [
        { name: 'Captación', description: 'Embudos principales de captación de clientes potenciales.' },
        { name: 'Servicios y Ofertas', description: 'Campañas promocionales y ofertas comerciales.' },
        { name: 'Contacto Directo', description: 'Agenda de llamadas y solicitudes de presupuesto.' }
    ]
};

function buildRealEstateFields(cityHint, addressPlaceholder) {
    return [
        { id: 'std_nombre', name: 'Nombre', field_key: 'nombre', field_type: 'text', options: [], is_required: true, placeholder: 'Tu nombre' },
        { id: 'std_apellidos', name: 'Apellidos', field_key: 'apellidos', field_type: 'text', options: [], is_required: true, placeholder: 'Tus apellidos' },
        { id: 'std_telefono', name: 'Teléfono', field_key: 'telefono', field_type: 'phone', options: [], is_required: true, placeholder: 'Ej: 600 000 000' },
        { id: 'std_email', name: 'Correo electrónico', field_key: 'email', field_type: 'email', options: [], is_required: true, placeholder: 'correo@ejemplo.com' },
        { id: 'std_ciudad', name: 'Ciudad', field_key: 'ciudad', field_type: 'text', options: [], is_required: true, placeholder: cityHint ? `Ej: ${cityHint}` : 'Ej: Tu ciudad' },
        { id: 'std_direccion', name: 'Dirección o Detalles del inmueble', field_key: 'direccion_inmueble', field_type: 'textarea', options: [], is_required: true, placeholder: addressPlaceholder || 'Ej: Calle, número, planta o detalles de la vivienda' },
        { id: 'std_notas', name: 'Notas informativas', field_key: 'notas_informativas', field_type: 'textarea', options: [], is_required: false, placeholder: 'Añade cualquier comentario, horario preferido o información adicional...' }
    ];
}

function buildSectorFields(detailLabel, detailKey, detailPlaceholder, cityHint) {
    return [
        { id: 'std_nombre', name: 'Nombre', field_key: 'nombre', field_type: 'text', options: [], is_required: true, placeholder: 'Tu nombre' },
        { id: 'std_apellidos', name: 'Apellidos', field_key: 'apellidos', field_type: 'text', options: [], is_required: true, placeholder: 'Tus apellidos' },
        { id: 'std_telefono', name: 'Teléfono', field_key: 'telefono', field_type: 'phone', options: [], is_required: true, placeholder: 'Ej: 600 000 000' },
        { id: 'std_email', name: 'Correo electrónico', field_key: 'email', field_type: 'email', options: [], is_required: true, placeholder: 'correo@ejemplo.com' },
        { id: 'std_ciudad', name: 'Ciudad', field_key: 'ciudad', field_type: 'text', options: [], is_required: false, placeholder: cityHint ? `Ej: ${cityHint}` : 'Tu ciudad' },
        { id: `std_${detailKey}`, name: detailLabel, field_key: detailKey, field_type: 'textarea', options: [], is_required: true, placeholder: detailPlaceholder },
        { id: 'std_notas', name: 'Notas informativas', field_key: 'notas_informativas', field_type: 'textarea', options: [], is_required: false, placeholder: 'Información adicional o preferencia de contacto...' }
    ];
}

function getSectorCatalogPresets(industry) {
    const key = SECTOR_CATALOGS[industry] ? industry : 'general';
    return SECTOR_CATALOGS[key];
}

function getSectorTemplatePresets(industry, tenant = {}) {
    const key = SECTOR_CATALOGS[industry] ? industry : 'general';
    const cityHint = String(tenant.city || '').trim();

    if (key === 'real_estate') {
        return [
            {
                template_key: 're_vende_contado',
                catalogIndex: 0,
                name: 'Vende tu casa al contado',
                slugBase: 'vende-tu-casa-al-contado',
                offer_purpose: 'Captación · Oferta de venta al contado',
                badge: 'LIQUIDEZ INMEDIATA',
                headline: 'Vende tu casa al contado',
                subheadline: 'Tenemos inversores interesados en la compra directa de vivienda y con el dinero al contado. Olvídese de esperas bancarias y operaciones largas.',
                benefits: [
                    'Sin esperas de tasación ni hipotecas',
                    'Inversores directos y totalmente solventes',
                    'Máxima discreción, agilidad y seguridad'
                ],
                formTitle: 'Oferta de Venta al Contado',
                formSubtitle: 'Rellena el formulario y te contactamos al instante.',
                formInfoNote: 'Nota informativa: Tus datos son estrictamente confidenciales. Estudiamos tu vivienda y te presentamos una oferta directa sin compromiso.',
                ctaText: 'Solicitar oferta al contado',
                fields: buildRealEstateFields(cityHint, 'Ej: Calle, número, planta y estado del inmueble')
            },
            {
                template_key: 're_te_pagamos_500',
                catalogIndex: 0,
                name: 'Te pagamos 500€ al mes al vender tu casa',
                slugBase: 'te-pagamos-500-al-mes-vender-casa',
                offer_purpose: 'Captación · Promoción 500€/mes',
                badge: 'PROMOCIÓN EXCLUSIVA DE VENTA',
                headline: 'Te pagamos 500€ al mes al vender tu casa',
                subheadline: '¿Necesitas vender tu vivienda y no sabes por dónde empezar? Te ayudamos a organizar la venta, establecer un precio competitivo y encontrar compradores con capacidad de compra.',
                benefits: [
                    'Plan de comercialización adaptado a tus plazos',
                    'Filtrado riguroso de compradores solventes',
                    'Gestión integral de visitas y negociación'
                ],
                formTitle: 'Consulta las condiciones de los 500€/mes',
                formSubtitle: 'Rellena el formulario y te contactamos al instante.',
                formInfoNote: 'Nota informativa: Te explicamos sin compromiso todas las condiciones de la promoción de 500€/mes y el plan de venta para tu vivienda.',
                ctaText: 'Informarme de la promoción de 500€/mes',
                fields: buildRealEstateFields(cityHint, 'Ej: Dirección completa, habitaciones y características')
            },
            {
                template_key: 're_calculadora_neto',
                catalogIndex: 0,
                name: 'Calculadora de gastos y neto al vender',
                slugBase: 'calculadora-gastos-neto-vender',
                offer_purpose: 'Captación · Calculadora de importe neto',
                badge: 'CALCULADORA DE NETO',
                headline: 'Descubre cuánto dinero te quedaría al vender',
                subheadline: 'Vende tu casa sabiendo cuánto dinero te puede quedar. Antes de vender, conviene estimar los gastos de la operación para planificar tu siguiente paso. Te ayudamos a estudiar:',
                benefits: [
                    'Precio de venta estimado.',
                    'Hipoteca pendiente, si existe.',
                    'Gastos e impuestos potenciales.',
                    'Importe neto orientativo que podrías recibir.'
                ],
                formTitle: 'Calcula tu Importe Neto',
                formSubtitle: 'Rellena el formulario y te contactamos al instante.',
                formInfoNote: 'Nota informativa: Recibirás una estimación orientativa de gastos, impuestos y valor neto de venta sin coste ni compromiso.',
                ctaText: 'Obtener cálculo de gastos y neto',
                fields: buildRealEstateFields(cityHint, 'Ej: Dirección, superficie aproximada e hipoteca pendiente si existe')
            }
        ];
    }

    if (key === 'legal_consulting') {
        return [
            {
                template_key: 'leg_estudio_caso',
                catalogIndex: 0,
                name: 'Estudio Gratuito de tu Caso',
                slugBase: 'estudio-gratuito-caso-legal',
                offer_purpose: 'Captación · Valoración inicial de caso',
                badge: 'ASESORÍA JURÍDICA ESPECIALIZADA',
                headline: 'Analizamos tu caso con total confidencialidad',
                subheadline: 'Cuéntanos tu situación y un abogado especialista revisará la viabilidad legal y los pasos recomendados.',
                benefits: [
                    'Primera valoración sin compromiso',
                    'Estrategia legal clara desde el primer día',
                    'Atención directa y confidencialidad garantizada'
                ],
                formTitle: 'Solicita el estudio de tu caso',
                formSubtitle: 'Rellena el formulario y un especialista te contactará hoy.',
                formInfoNote: 'Nota informativa: Toda la información enviada está protegida bajo secreto profesional y se usa únicamente para valorar tu consulta.',
                ctaText: 'Solicitar estudio gratuito',
                fields: buildSectorFields('Resumen del caso o consulta', 'detalles_caso', 'Ej: Describe brevemente tu situación legal...', cityHint)
            },
            {
                template_key: 'leg_reclamaciones',
                catalogIndex: 1,
                name: 'Reclamaciones e Indemnizaciones',
                slugBase: 'reclamaciones-indemnizaciones',
                offer_purpose: 'Consultas · Reclamaciones y defensa',
                badge: 'DEFENSA DE TUS DERECHOS',
                headline: 'Reclama lo que te corresponde con respaldo experto',
                subheadline: 'Calculamos tu indemnización potencial y gestionamos toda la reclamación extrajudicial y judicial.',
                benefits: [
                    'Estudio documental completo de tu reclamación',
                    'Presupuesto cerrado y transparente',
                    'Seguimiento continuo de tu expediente'
                ],
                formTitle: 'Consulta viabilidad de tu reclamación',
                formSubtitle: 'Déjanos tus datos y evaluamos tu expediente.',
                formInfoNote: 'Nota informativa: Un abogado revisará tu caso para indicarte plazos legales y opciones reales de reclamación.',
                ctaText: 'Consultar mi reclamación',
                fields: buildSectorFields('Tipo de reclamación', 'detalles_caso', 'Ej: Bancaria, laboral, contrato, accidente...', cityHint)
            },
            {
                template_key: 'leg_empresas',
                catalogIndex: 2,
                name: 'Asesoría Jurídica para Empresas',
                slugBase: 'asesoria-juridica-empresas',
                offer_purpose: 'Empresas · Igualas y asesoría mercantil',
                badge: 'SOLUCIONES PARA EMPRESAS',
                headline: 'Protege tu negocio con asesoría jurídica preventiva',
                subheadline: 'Contratos, cumplimiento normativo, laboral y defensa mercantil adaptados al tamaño de tu empresa.',
                benefits: [
                    'Revisión de contratos y acuerdos comerciales',
                    'Respuesta prioritaria ante incidencias',
                    'Planes mensuales a medida para pymes'
                ],
                formTitle: 'Solicita propuesta para tu empresa',
                formSubtitle: 'Te preparamos un plan jurídico a medida.',
                formInfoNote: 'Nota informativa: Concertaremos una breve llamada para conocer las necesidades de tu empresa sin compromiso.',
                ctaText: 'Solicitar propuesta empresarial',
                fields: buildSectorFields('Necesidad de tu empresa', 'detalles_caso', 'Ej: Contratos, mercantil, laboral, iguala mensual...', cityHint)
            }
        ];
    }

    if (key === 'health_clinic') {
        return [
            {
                template_key: 'den_primera_revision',
                catalogIndex: 0,
                name: 'Primera Revisión y Diagnóstico',
                slugBase: 'primera-revision-dental',
                offer_purpose: 'Captación · Primera cita de valoración',
                badge: 'PRIMERA VISITA DE VALORACIÓN',
                headline: 'Cuida tu sonrisa con un diagnóstico completo',
                subheadline: 'Reserva tu primera cita de valoración con nuestro equipo odontológico y recibe un plan personalizado.',
                benefits: [
                    'Diagnóstico digital completo sin compromiso',
                    'Plan de tratamiento y financiación a medida',
                    'Equipo especialista y trato cercano'
                ],
                formTitle: 'Reserva tu primera cita',
                formSubtitle: 'Déjanos tus datos y te confirmamos horario al instante.',
                formInfoNote: 'Nota informativa: La solicitud no conlleva compromiso; nuestro equipo te llamará para confirmar el día y la hora que mejor te convengan.',
                ctaText: 'Reservar cita de valoración',
                fields: buildSectorFields('Motivo de la consulta', 'motivo_consulta', 'Ej: Revisión general, limpieza, molestia, ortodoncia...', cityHint)
            },
            {
                template_key: 'den_implantes_ortodoncia',
                catalogIndex: 1,
                name: 'Implantes y Ortodoncia Invisible',
                slugBase: 'implantes-ortodoncia-invisible',
                offer_purpose: 'Estética · Implantes y alineadores',
                badge: 'ESPECIALISTAS EN ESTÉTICA E IMPLANTES',
                headline: 'Recupera tu sonrisa con tecnología de última generación',
                subheadline: 'Estudio 3D personalizado para implantes dentales y ortodoncia invisible con opciones cómodas de financiación.',
                benefits: [
                    'Simulación digital de resultados antes de empezar',
                    'Materiales certificados de máxima durabilidad',
                    'Facilidades de pago adaptadas a ti'
                ],
                formTitle: 'Solicita estudio de tratamiento',
                formSubtitle: 'Te informamos sobre opciones, plazos y presupuesto.',
                formInfoNote: 'Nota informativa: Un especialista valorará tu caso en clínica para ofrecerte un presupuesto exacto y personalizado.',
                ctaText: 'Solicitar estudio personalizado',
                fields: buildSectorFields('Tratamiento de interés', 'motivo_consulta', 'Ej: Implantes, ortodoncia invisible, carillas...', cityHint)
            },
            {
                template_key: 'den_urgencias_limpieza',
                catalogIndex: 2,
                name: 'Cita Rápida y Revisión Dental',
                slugBase: 'cita-rapida-dental',
                offer_purpose: 'Revisiones · Atención rápida',
                badge: 'ATENCIÓN PRIORITARIA',
                headline: 'Pide tu cita dental rápida sin largas esperas',
                subheadline: 'Atendemos revisiones periódicas, limpiezas profesionales y molestias dentales con horarios flexibles.',
                benefits: [
                    'Huecos disponibles esta misma semana',
                    'Higiene dental profesional y revisión completa',
                    'Confirmación rápida por teléfono o WhatsApp'
                ],
                formTitle: 'Solicitar cita rápida',
                formSubtitle: 'Indícanos tu disponibilidad y te confirmamos hoy.',
                formInfoNote: 'Nota informativa: Indica en las notas si prefieres cita de mañana o tarde para agilizar la reserva.',
                ctaText: 'Pedir cita ahora',
                fields: buildSectorFields('¿Qué necesitas?', 'motivo_consulta', 'Ej: Limpieza dental, revisión anual, urgencia...', cityHint)
            }
        ];
    }

    if (key === 'aesthetic_beauty') {
        return [
            {
                template_key: 'bie_diagnostico',
                catalogIndex: 0,
                name: 'Diagnóstico Estético Gratuito',
                slugBase: 'diagnostico-estetico-gratuito',
                offer_purpose: 'Captación · Valoración personalizada',
                badge: 'DIAGNÓSTICO PERSONALIZADO',
                headline: 'Descubre el tratamiento ideal para tu piel y bienestar',
                subheadline: 'Nuestras especialistas analizan tus objetivos para recomendarte el protocolo más efectivo y natural.',
                benefits: [
                    'Valoración individual sin compromiso',
                    'Protocolos avanzados y aparatología segura',
                    'Plan de sesiones adaptado a tu ritmo'
                ],
                formTitle: 'Reserva tu diagnóstico gratuito',
                formSubtitle: 'Rellena tus datos y te confirmamos tu cita.',
                formInfoNote: 'Nota informativa: Atención personalizada bajo cita previa. Tus datos se usan exclusivamente para coordinar tu visita.',
                ctaText: 'Reservar diagnóstico',
                fields: buildSectorFields('Objetivo o tratamiento de interés', 'tratamiento', 'Ej: Facial, corporal, bienestar, cuidado de la piel...', cityHint)
            },
            {
                template_key: 'bie_tratamiento_estrella',
                catalogIndex: 1,
                name: 'Tratamiento Destacado del Mes',
                slugBase: 'tratamiento-destacado-mes',
                offer_purpose: 'Tratamientos · Campaña principal',
                badge: 'TRATAMIENTO DESTACADO',
                headline: 'Resultados visibles desde las primeras sesiones',
                subheadline: 'Prueba nuestro tratamiento más solicitado con seguimiento personalizado de principio a fin.',
                benefits: [
                    'Resultados naturales y progresivos',
                    'Técnicas no invasivas y seguras',
                    'Asesoramiento experto en cada sesión'
                ],
                formTitle: 'Infórmate del tratamiento',
                formSubtitle: 'Te enviamos tarifas, duración y disponibilidad.',
                formInfoNote: 'Nota informativa: Plazas sujetas a disponibilidad semanal en agenda. Te llamamos para resolver cualquier duda.',
                ctaText: 'Quiero más información',
                fields: buildSectorFields('¿Qué te gustaría mejorar?', 'tratamiento', 'Ej: Luminosidad, firmeza, relajación...', cityHint)
            },
            {
                template_key: 'bie_promocion_bienvenida',
                catalogIndex: 2,
                name: 'Promoción Bienvenida · Primera Sesión',
                slugBase: 'promocion-primera-sesion',
                offer_purpose: 'Bonos · Oferta de bienvenida',
                badge: 'OFERTA DE BIENVENIDA',
                headline: 'Disfruta una condición especial en tu primera visita',
                subheadline: 'Conoce nuestro centro y déjate asesorar por nuestro equipo con una promoción exclusiva para nuevos clientes.',
                benefits: [
                    'Condición especial válida este mes',
                    'Bonos flexibles sin caducidad ajustada',
                    'Reserva cómoda por WhatsApp o llamada'
                ],
                formTitle: 'Activa tu promoción de bienvenida',
                formSubtitle: 'Déjanos tus datos para reservar tu plaza.',
                formInfoNote: 'Nota informativa: Promoción válida para nuevas solicitudes registradas a través de esta página.',
                ctaText: 'Reservar con promoción',
                fields: buildSectorFields('Servicio que te interesa', 'tratamiento', 'Ej: Primera sesión facial, bono bienestar...', cityHint)
            }
        ];
    }

    if (key === 'education_coaching') {
        return [
            {
                template_key: 'edu_temario_becas',
                catalogIndex: 0,
                name: 'Solicita el Temario y Becas',
                slugBase: 'solicita-temario-becas',
                offer_purpose: 'Captación · Descarga de temario e información',
                badge: 'CONVOCATORIA ABIERTA',
                headline: 'Impulsa tu perfil profesional con formación práctica',
                subheadline: 'Recibe el programa completo, horarios, salidas profesionales y opciones de beca o financiación.',
                benefits: [
                    'Temario actualizado y 100% práctico',
                    'Tutorías y acompañamiento continuo',
                    'Certificación acreditativa al finalizar'
                ],
                formTitle: 'Recibe el temario completo',
                formSubtitle: 'Rellena el formulario y un asesor académico te contactará.',
                formInfoNote: 'Nota informativa: Solicitar el programa no implica matrícula; te resolvemos dudas de horarios, becas y requisitos.',
                ctaText: 'Solicitar temario e información',
                fields: buildSectorFields('Curso o área de interés', 'curso_interes', 'Ej: Nombre del curso, modalidad online o presencial...', cityHint)
            },
            {
                template_key: 'edu_reserva_plaza',
                catalogIndex: 1,
                name: 'Reserva de Plaza · Programa Principal',
                slugBase: 'reserva-plaza-programa',
                offer_purpose: 'Cursos · Inscripción y admisión',
                badge: 'PLAZAS LIMITADAS',
                headline: 'Asegura tu plaza en la próxima edición',
                subheadline: 'Grupos reducidos para garantizar seguimiento cercano, casos reales y aprendizaje acelerado.',
                benefits: [
                    'Grupos reducidos con plazas limitadas',
                    'Docentes en activo con experiencia real',
                    'Facilidades de pago fraccionado'
                ],
                formTitle: 'Consulta disponibilidad de plaza',
                formSubtitle: 'Déjanos tus datos para iniciar tu admisión.',
                formInfoNote: 'Nota informativa: Te confirmamos disponibilidad de grupo y condiciones de inscripción sin compromiso.',
                ctaText: 'Consultar disponibilidad',
                fields: buildSectorFields('Programa y horario preferido', 'curso_interes', 'Ej: Edición de mañana, tarde o fin de semana...', cityHint)
            },
            {
                template_key: 'edu_masterclass',
                catalogIndex: 2,
                name: 'Registro a Sesión Informativa Gratuita',
                slugBase: 'sesion-informativa-gratuita',
                offer_purpose: 'Eventos · Clase abierta / Masterclass',
                badge: 'CLASE ABIERTA GRATUITA',
                headline: 'Asiste gratis a nuestra próxima sesión informativa',
                subheadline: 'Conoce la metodología, resuelve tus preguntas en directo y descubre si este programa encaja contigo.',
                benefits: [
                    'Acceso gratuito con registro previo',
                    'Turno abierto de preguntas en directo',
                    'Material resumen incluido para asistentes'
                ],
                formTitle: 'Reserva tu acceso gratuito',
                formSubtitle: 'Te enviaremos el enlace y recordatorio de la sesión.',
                formInfoNote: 'Nota informativa: Recibirás la confirmación con la fecha y acceso a la sesión en tu correo o WhatsApp.',
                ctaText: 'Reservar mi acceso gratis',
                fields: buildSectorFields('¿Qué tema te gustaría resolver?', 'curso_interes', 'Ej: Salidas laborales, metodología, nivel requerido...', cityHint)
            }
        ];
    }

    if (key === 'local_services') {
        return [
            {
                template_key: 'con_reforma_integral',
                catalogIndex: 1,
                name: 'Presupuesto de Reforma Integral',
                slugBase: 'presupuesto-reforma-integral',
                offer_purpose: 'Reformas · Captación de presupuestos',
                badge: 'PRESUPUESTO DETALLADO SIN COMPROMISO',
                headline: 'Transforma tu vivienda o local con plazos garantizados',
                subheadline: 'Nos encargamos de todo el proyecto llave en mano: diseño, gremios, licencias y acabados de calidad.',
                benefits: [
                    'Presupuesto cerrado y desglosado por partidas',
                    'Cumplimiento estricto de fechas de entrega',
                    'Un único interlocutor durante toda la obra'
                ],
                formTitle: 'Solicita tu presupuesto de reforma',
                formSubtitle: 'Cuéntanos qué quieres reformar y te contactamos hoy.',
                formInfoNote: 'Nota informativa: Realizamos una estimación orientativa y, si lo deseas, concertamos visita técnica gratuita.',
                ctaText: 'Pedir presupuesto gratuito',
                fields: buildSectorFields('Tipo de reforma y metros aproximados', 'detalles_obra', 'Ej: Reforma integral de piso 90m², cocina y 2 baños...', cityHint)
            },
            {
                template_key: 'con_obra_nueva',
                catalogIndex: 0,
                name: 'Obra Nueva y Rehabilitación',
                slugBase: 'obra-nueva-rehabilitacion',
                offer_purpose: 'Obras · Proyectos de construcción',
                badge: 'CONSTRUCCIÓN Y REHABILITACIÓN',
                headline: 'Ejecutamos tu proyecto de obra con máxima garantía técnica',
                subheadline: 'Equipo propio y dirección de obra para proyectos residenciales, locales comerciales y rehabilitaciones.',
                benefits: [
                    'Asesoramiento técnico desde la fase inicial',
                    'Materiales homologados y garantía por escrito',
                    'Control transparente de costes y avances'
                ],
                formTitle: 'Solicita estudio de tu proyecto',
                formSubtitle: 'Rellena el formulario y nuestro equipo técnico te llamará.',
                formInfoNote: 'Nota informativa: Podemos trabajar tanto si ya cuentas con proyecto arquitectónico como si necesitas asesoramiento previo.',
                ctaText: 'Solicitar estudio técnico',
                fields: buildSectorFields('Descripción del proyecto', 'detalles_obra', 'Ej: Ubicación, tipo de obra, plazo estimado...', cityHint)
            },
            {
                template_key: 'con_visita_tecnica',
                catalogIndex: 2,
                name: 'Visita Técnica y Valoración en 48h',
                slugBase: 'visita-tecnica-valoracion',
                offer_purpose: 'Presupuestos · Visita rápida en obra',
                badge: 'VALORACIÓN EN 48 HORAS',
                headline: 'Solicita visita técnica para valorar tu obra sin compromiso',
                subheadline: 'Visitamos tu inmueble, tomamos medidas y te entregamos una propuesta clara para que decidas con seguridad.',
                benefits: [
                    'Visita técnica y toma de medidas sin coste',
                    'Alternativas de materiales según tu presupuesto',
                    'Entrega rápida de propuesta detallada'
                ],
                formTitle: 'Agenda tu visita técnica',
                formSubtitle: 'Déjanos tus datos y coordinamos el día de visita.',
                formInfoNote: 'Nota informativa: Sin compromiso de contratación. Confirmaremos contigo la franja horaria disponible.',
                ctaText: 'Agendar visita técnica',
                fields: buildSectorFields('Dirección y trabajo a valorar', 'detalles_obra', 'Ej: Dirección, tipo de trabajo y urgencia...', cityHint)
            }
        ];
    }

    return [
        {
            template_key: 'gen_propuesta',
            catalogIndex: 0,
            name: 'Solicita tu Propuesta Personalizada',
            slugBase: 'solicita-propuesta-personalizada',
            offer_purpose: 'Captación · Propuesta comercial',
            badge: 'ATENCIÓN PERSONALIZADA',
            headline: 'Te ayudamos a conseguir mejores resultados desde el primer mes',
            subheadline: 'Déjanos tus datos y un especialista preparará una propuesta adaptada a tus objetivos y presupuesto.',
            benefits: [
                'Respuesta rápida en menos de 24 horas',
                'Solución 100% adaptada a tu necesidad',
                'Estudio inicial gratuito y sin compromiso'
            ],
            formTitle: 'Solicita tu propuesta',
            formSubtitle: 'Rellena el formulario y te contactamos al instante.',
            formInfoNote: 'Nota informativa: Tus datos se tratan de forma confidencial únicamente para atender tu solicitud.',
            ctaText: 'Solicitar información ahora',
            fields: buildSectorFields('¿En qué podemos ayudarte?', 'detalles_solicitud', 'Cuéntanos brevemente lo que necesitas...', cityHint)
        },
        {
            template_key: 'gen_promocion',
            catalogIndex: 1,
            name: 'Promoción Especial de Temporada',
            slugBase: 'promocion-especial-temporada',
            offer_purpose: 'Ofertas · Campaña promocional',
            badge: 'OFERTA LIMITADA',
            headline: 'Aprovecha nuestra promoción exclusiva de este mes',
            subheadline: 'Condiciones especiales disponibles por tiempo limitado para nuevas solicitudes registradas desde esta página.',
            benefits: [
                'Condición preferente garantizada al registrarte',
                'Atención prioritaria por nuestro equipo',
                'Sin letra pequeña ni permanencias ocultas'
            ],
            formTitle: 'Consulta las condiciones de la oferta',
            formSubtitle: 'Déjanos tus datos para reservar tu ventaja.',
            formInfoNote: 'Nota informativa: Un asesor confirmará contigo todos los detalles y disponibilidad de la promoción.',
            ctaText: 'Informarme de la promoción',
            fields: buildSectorFields('Servicio o producto de interés', 'detalles_solicitud', 'Indica qué opción te interesa...', cityHint)
        },
        {
            template_key: 'gen_llamada',
            catalogIndex: 2,
            name: 'Agenda una Llamada con un Especialista',
            slugBase: 'agenda-llamada-especialista',
            offer_purpose: 'Contacto · Llamada de diagnóstico',
            badge: 'ASESORAMIENTO DIRECTO',
            headline: 'Habla directamente con un experto y resuelve tus dudas hoy',
            subheadline: 'En una breve llamada de 15 minutos analizamos tu situación y te damos recomendaciones claras.',
            benefits: [
                'Llamada breve enfocada en tus objetivos',
                'Sin presión comercial ni compromisos',
                'Horario flexible adaptado a tu agenda'
            ],
            formTitle: 'Solicita tu llamada gratuita',
            formSubtitle: 'Indícanos tus datos y cuándo prefieres que te llamemos.',
            formInfoNote: 'Nota informativa: Indica en las notas tu franja horaria preferida para que te llamemos a la hora exacta.',
            ctaText: 'Solicitar llamada ahora',
            fields: buildSectorFields('Tema principal a tratar', 'detalles_solicitud', 'Ej: Presupuesto, consulta técnica, demostración...', cityHint)
        }
    ];
}

function buildSiteFromTemplate(template, tenant = {}, catalogId = null) {
    const industry = SECTOR_PALETTES[tenant.industry] ? tenant.industry : 'general';
    const palette = SECTOR_PALETTES[industry];

    return {
        name: template.name,
        slugBase: template.slugBase || template.name,
        offer_purpose: template.offer_purpose || '',
        status: 'published',
        catalog_id: catalogId || null,
        template_key: template.template_key || '',
        is_standard_template: true,
        design_config: {
            layoutMode: 'hero_form',
            formStyle: 'classic',
            logoUrl: tenant.logo_url || '',
            logoWidth: 165,
            bgType: 'gradient',
            bgColor: palette.bgColor,
            bgColor2: palette.bgColor2,
            bgImageUrl: '',
            bgPosition: 'center center',
            bgOverlayOpacity: 0.65,
            fontFamily: 'Plus Jakarta Sans',
            titleSize: 42,
            subtitleSize: 16,
            bodySize: 14,
            accentColor: palette.accentColor,
            btnTextColor: palette.btnTextColor,
            heroTextColor: '#ffffff',
            cardBgColor: palette.cardBgColor,
            cardTextColor: palette.cardTextColor,
            mobileFormFirst: false
        },
        content_config: {
            badge: template.badge || '',
            headline: template.headline || template.name,
            subheadline: template.subheadline || '',
            benefits: Array.isArray(template.benefits) ? template.benefits : [],
            headerPhone: tenant.phone || '',
            contactEmail: tenant.contact_email || '',
            address: [tenant.address, tenant.city].filter(Boolean).join(', '),
            buttons: [
                { title: template.ctaText || 'Solicitar información', subtitle: template.formSubtitle || '', action: 'form', url: '' }
            ],
            formTitle: template.formTitle || 'Rellena el formulario',
            formSubtitle: template.formSubtitle || 'Rellena el formulario y te contactamos al instante.',
            formInfoNote: template.formInfoNote || '',
            ctaText: template.ctaText || 'Enviar solicitud',
            thankYouMessage: '¡Gracias! Hemos recibido tus datos y nuestro equipo se pondrá en contacto contigo al instante.',
            footerText: 'Hecho por Stelafunnels · {{year}} · {{empresa}} | Todos los derechos reservados',
            privacyLabel: 'Política de Privacidad',
            privacyUrl: '',
            disclaimerText: 'Este sitio no forma parte del sitio web de Facebook o Facebook Inc. Además, este sitio NO está respaldado por Facebook de ninguna manera. FACEBOOK es una marca registrada de FACEBOOK, Inc.'
        },
        form_fields: Array.isArray(template.fields) ? template.fields : []
    };
}

module.exports = {
    getSectorCatalogPresets,
    getSectorTemplatePresets,
    buildSiteFromTemplate
};