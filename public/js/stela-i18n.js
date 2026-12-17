(function (global) {
    'use strict';

    const STORAGE_KEY = 'stelafunnels_lang';
    const SUPPORTED = ['es', 'en', 'ca'];

    const PHRASES = {
        // Login, Registro, Pendiente y Activación
        'Inicie sesión': { en: 'Sign in', ca: 'Inicia sessió' },
        'Accede a tu espacio de trabajo empresarial.': { en: 'Access your corporate workspace.', ca: 'Accedeix al teu espai de treball empresarial.' },
        'Correo electrónico *': { en: 'Email address *', ca: 'Correu electrònic *' },
        'Contraseña *': { en: 'Password *', ca: 'Contrasenya *' },
        'Introduzca su contraseña': { en: 'Enter your password', ca: 'Introdueix la contrasenya' },
        '¿Es nuevo por aquí?': { en: 'New here?', ca: 'Ets nou per aquí?' },
        'Crear cuenta': { en: 'Create account', ca: 'Crear compte' },
        '¿Ya recibiste tu código de activación?': { en: 'Already received your activation code?', ca: 'Ja has rebut el teu codi d\'activació?' },
        'Activar cuenta': { en: 'Activate account', ca: 'Activar compte' },
        'Solicitar acceso': { en: 'Request access', ca: 'Sol·licitar accés' },
        'Registra tu empresa y elige tu sector. Activaremos tu CRM con un código al confirmar contrato y pago.': {
            en: 'Register your company and select your industry. We will activate your CRM with a code once contract and payment are confirmed.',
            ca: 'Registra la teva empresa i tria el teu sector. Activarem el teu CRM amb un codi en confirmar contracte i pagament.'
        },
        'Nombre completo / Empresa *': { en: 'Full name / Company *', ca: 'Nom complet / Empresa *' },
        'Nombre de su negocio': { en: 'Your business name', ca: 'Nom del teu negoci' },
        'Perfil / Sector del Negocio *': { en: 'Business Industry / Profile *', ca: 'Perfil / Sector del Negoci *' },
        'Mínimo 6 caracteres': { en: 'Minimum 6 characters', ca: 'Mínim 6 caràcters' },
        '¿Ya tiene una cuenta?': { en: 'Already have an account?', ca: 'Ja tens un compte?' },
        '¿Ya recibiste tu código?': { en: 'Already received your code?', ca: 'Ja has rebut el codi?' },
        'Cuenta en espera de aprobación': { en: 'Account awaiting approval', ca: 'Compte en espera d\'aprovació' },
        'Tu ID único del CRM': { en: 'Your unique CRM ID', ca: 'El teu ID únic del CRM' },
        'Ya recibí mi código de verificación': { en: 'I already have my verification code', ca: 'Ja he rebut el meu codi de verificació' },
        '← Volver al inicio de sesión': { en: '← Back to sign in', ca: '← Tornar a l\'inici de sessió' },
        'Activar cuenta CRM': { en: 'Activate CRM account', ca: 'Activar compte CRM' },
        'Introduce tu correo y el código de 6 dígitos que te enviamos tras aprobar tu contrato.': {
            en: 'Enter your email and the 6-digit code sent after your contract was approved.',
            ca: 'Introdueix el teu correu i el codi de 6 dígits enviat després d\'aprovar el contracte.'
        },
        'Código de verificación (6 dígitos) *': { en: 'Verification code (6 digits) *', ca: 'Codi de verificació (6 dígits) *' },
        'Verificar código y entrar al CRM': { en: 'Verify code & enter CRM', ca: 'Verificar codi i entrar al CRM' },
        'O continuar con': { en: 'Or continue with', ca: 'O continuar amb' },
        'Continuar con Google': { en: 'Continue with Google', ca: 'Continuar amb Google' },
        'Desarrollado por: RAGC': { en: 'Developed by: RAGC', ca: 'Desenvolupat per: RAGC' },
        'Lanza tus campañas y gestiona tus leads en un solo lugar': {
            en: 'Launch your campaigns and manage your leads in one place',
            ca: 'Llança les teves campanyes i gestiona els teus leads en un sol lloc'
        },
        'Conecta tus anuncios, crea landing pages de alta conversión y automatiza el seguimiento comercial en tiempo real.': {
            en: 'Connect your ads, build high-converting landing pages, and automate real-time sales follow-up.',
            ca: 'Connecta els teus anuncis, crea landing pages d\'alta conversió i automatitza el seguiment comercial en temps real.'
        },
        'Suite Comercial All-in-One': { en: 'All-in-One Sales Suite', ca: 'Suite Comercial Tot en Un' },
        'Suite Comercial Activa': { en: 'Active Sales Suite', ca: 'Suite Comercial Activa' },
        'Nuevo Lead': { en: 'New Lead', ca: 'Nou Lead' },
        'Conversión': { en: 'Conversion', ca: 'Conversió' },
        'Sincronizado': { en: 'Synced', ca: 'Sincronitzat' },
        'Conexión directa': { en: 'Direct connection', ca: 'Connexió directa' },
        'Landings dinámicas': { en: 'Dynamic landings', ca: 'Landings dinàmiques' },
        'Leads al instante': { en: 'Instant leads', ca: 'Leads a l\'instant' },
        'Inmobiliaria': { en: 'Real Estate', ca: 'Immobiliària' },
        'Jurídico': { en: 'Legal', ca: 'Jurídic' },
        'Bienestar': { en: 'Wellness', ca: 'Benestar' },
        'Formación': { en: 'Education', ca: 'Formació' },
        'Construcción': { en: 'Construction', ca: 'Construcció' },
        'Dental': { en: 'Dental', ca: 'Dental' },
        'Estándar / Otro Sector': { en: 'Standard / Other Sector', ca: 'Estàndard / Altre Sector' },

        // Sidebar y Navegación Principal
        'Sub-Cuenta': { en: 'Sub-Account', ca: 'Subcompte' },
        'ID del CRM': { en: 'CRM ID', ca: 'ID del CRM' },
        'Ecosistema Base': { en: 'Core Ecosystem', ca: 'Ecosistema Base' },
        'Launchpad': { en: 'Launchpad', ca: 'Launchpad' },
        'Tablero de Control': { en: 'Dashboard', ca: 'Tauler de Control' },
        'Conversaciones': { en: 'Conversations', ca: 'Converses' },
        'Oportunidades (Opps)': { en: 'Opportunities (Opps)', ca: 'Oportunitats (Opps)' },
        'Contactos / CRM': { en: 'Contacts / CRM', ca: 'Contactes / CRM' },
        'Marketing & Tráfico': { en: 'Marketing & Traffic', ca: 'Màrqueting i Trànsit' },
        'Lanzar Anuncios': { en: 'Launch Ads', ca: 'Llançar Anuncis' },
        'Sitios': { en: 'Sites', ca: 'Llocs' },
        'Automatización': { en: 'Automation', ca: 'Automatització' },
        'Workflow Builder': { en: 'Workflow Builder', ca: 'Workflow Builder' },
        'Configuración': { en: 'Settings', ca: 'Configuració' },
        'Mi Empresa': { en: 'My Company', ca: 'La Meva Empresa' },
        'Objetos y Campos': { en: 'Objects & Fields', ca: 'Objectes i Camps' },
        'Crear Oportunidad': { en: 'Create Opportunity', ca: 'Crear Oportunitat' },
        'Contraer menú': { en: 'Collapse menu', ca: 'Plegar menú' },
        'Expandir menú': { en: 'Expand menu', ca: 'Desplegar menú' },
        'Cerrar Sesión': { en: 'Sign Out', ca: 'Tancar Sessió' },
        'Volver al CRM': { en: 'Back to CRM', ca: 'Tornar al CRM' },

        // Centro de Notificaciones
        'Centro de Notificaciones': { en: 'Notification Center', ca: 'Centre de Notificacions' },
        'Oportunidades Meta, Messenger, Google y Cuenta': {
            en: 'Meta leads, Messenger, Google & Account',
            ca: 'Oportunitats Meta, Messenger, Google i Compte'
        },
        'Marcar leídas': { en: 'Mark all read', ca: 'Marcar llegides' },
        'Todas': { en: 'All', ca: 'Totes' },
        'Cuenta': { en: 'Account', ca: 'Compte' },
        'No hay notificaciones en esta categoría.': { en: 'No notifications in this category.', ca: 'No hi ha notificacions en aquesta categoria.' },
        'Cargando alertas...': { en: 'Loading alerts...', ca: 'Carregant alertes...' },

        // Launchpad
        'Launchpad Inicial': { en: 'Initial Launchpad', ca: 'Launchpad Inicial' },
        'Conecta tus canales esenciales para habilitar la publicación, la captura de leads y el envío a Salesforce.': {
            en: 'Connect your core channels to enable publishing, lead capture, and Salesforce sync.',
            ca: 'Connecta els teus canals essencials per habilitar la publicació, captació de leads i enviament a Salesforce.'
        },
        'Conectar': { en: 'Connect', ca: 'Connectar' },
        'Conectado': { en: 'Connected', ca: 'Connectat' },
        'Reconectar': { en: 'Reconnect', ca: 'Reconnectar' },
        'Configurar': { en: 'Configure', ca: 'Configurar' },
        'Todas las licencias': { en: 'All licenses', ca: 'Totes les llicències' },
        'Conecta tu cuenta de Google para acceso directo y notificaciones de actividad.': {
            en: 'Connect your Google account for direct login and activity notifications.',
            ca: 'Connecta el teu compte de Google per a accés directe i notificacions d\'activitat.'
        },
        'Conecta tu página de Meta para lanzar anuncios hacia tu landing page y recibir leads en tu CRM.': {
            en: 'Connect your Meta page to launch ads to your landing page and receive leads in your CRM.',
            ca: 'Connecta la teva pàgina de Meta per llançar anuncis cap a la teva landing i rebre leads al CRM.'
        },
        'Cuenta y página de Meta conectadas correctamente con tu CRM.': {
            en: 'Meta account and page successfully connected to your CRM.',
            ca: 'Compte i pàgina de Meta connectats correctament amb el teu CRM.'
        },
        'Envía tus leads automáticamente (o bajo demanda) al objeto Candidato (Lead) de tu Salesforce usando Web-to-Lead.': {
            en: 'Send your leads automatically (or on demand) to your Salesforce Lead object via Web-to-Lead.',
            ca: 'Envia els teus leads automàticament (o sota demanda) a l\'objecte Candidat (Lead) de Salesforce via Web-to-Lead.'
        },

        // Tablero de Control
        'Métricas comerciales y rendimiento mensual de publicidad Meta Ads en tiempo real.': {
            en: 'Real-time sales metrics and monthly Meta Ads advertising performance.',
            ca: 'Mètriques comercials i rendiment mensual de publicitat Meta Ads en temps real.'
        },
        'Actualizar': { en: 'Refresh', ca: 'Actualitzar' },
        'Total Leads Captados': { en: 'Total Leads Captured', ca: 'Total Leads Captats' },
        'Valor Pipeline Abierto': { en: 'Open Pipeline Value', ca: 'Valor Pipeline Obert' },
        'Conversión de Cierre': { en: 'Closing Conversion', ca: 'Conversió de Tancament' },
        'Oportunidades Activas': { en: 'Active Opportunities', ca: 'Oportunitats Actives' },
        'En seguimiento comercial': { en: 'In sales follow-up', ca: 'En seguiment comercial' },
        'Publicidad Meta Ads · Resumen Mensual': { en: 'Meta Ads · Monthly Summary', ca: 'Publicitat Meta Ads · Resum Mensual' },
        'Costo por Lead (CPL), gasto total del mes y rendimiento por cada vídeo.': {
            en: 'Cost per Lead (CPL), monthly total spend, and performance per video.',
            ca: 'Cost per Lead (CPL), despesa total del mes i rendiment per cada vídeo.'
        },
        'Sincronizar Meta': { en: 'Sync Meta', ca: 'Sincronitzar Meta' },
        'Costo por Lead (CPL)': { en: 'Cost per Lead (CPL)', ca: 'Cost per Lead (CPL)' },
        'Total del Mes (Gasto Mensual)': { en: 'Monthly Total (Ad Spend)', ca: 'Total del Mes (Despesa Mensual)' },
        'Resultados Publicidad (Mes)': { en: 'Advertising Results (Month)', ca: 'Resultats Publicitat (Mes)' },
        'Resultado Mensual por Cada Vídeo / Campaña': { en: 'Monthly Results per Video / Campaign', ca: 'Resultat Mensual per Cada Vídeo / Campanya' },
        'Ir a Lanzar Anuncios →': { en: 'Go to Launch Ads →', ca: 'Anar a Llançar Anuncis →' },
        'Vídeo / Campaña': { en: 'Video / Campaign', ca: 'Vídeo / Campanya' },
        'Estado': { en: 'Status', ca: 'Estat' },
        'Gasto del Mes': { en: 'Monthly Spend', ca: 'Despesa del Mes' },
        'Impresiones': { en: 'Impressions', ca: 'Impressions' },
        'Leads del Mes': { en: 'Monthly Leads', ca: 'Leads del Mes' },
        'Conversión por Fase (Funnel)': { en: 'Conversion by Stage (Funnel)', ca: 'Conversió per Fase (Funnel)' },
        'Distribución Financiera del Pipeline': { en: 'Pipeline Financial Distribution', ca: 'Distribució Financera del Pipeline' },
        'Últimos Leads Entrantes': { en: 'Latest Incoming Leads', ca: 'Últims Leads Entrants' },
        'Ver todos los contactos →': { en: 'View all contacts →', ca: 'Veure tots els contactes →' },

        // Pipeline & Contactos & Fases
        'Lead Entrante': { en: 'Incoming Lead', ca: 'Lead Entrant' },
        'Contactado': { en: 'Contacted', ca: 'Contactat' },
        'Cita Agendada': { en: 'Meeting Scheduled', ca: 'Cita Agendada' },
        'En Negociación': { en: 'In Negotiation', ca: 'En Negociació' },
        'Propuesta / Cierre': { en: 'Proposal / Closing', ca: 'Proposta / Tancament' },
        'Solo Abiertos': { en: 'Open Only', ca: 'Només Oberts' },
        'Todos los estados': { en: 'All statuses', ca: 'Tots els estats' },
        'Ganados': { en: 'Won', ca: 'Guanyats' },
        'Perdidos': { en: 'Lost', ca: 'Perduts' },
        'Abierto': { en: 'Open', ca: 'Obert' },
        'Ganado': { en: 'Won', ca: 'Guanyat' },
        'Perdido': { en: 'Lost', ca: 'Perdut' },
        'Todas las fases': { en: 'All stages', ca: 'Totes les fases' },
        'Exportar CSV': { en: 'Export CSV', ca: 'Exportar CSV' },
        'Nombre / Cliente / ID': { en: 'Name / Client / ID', ca: 'Nom / Client / ID' },
        'Contacto Directo': { en: 'Direct Contact', ca: 'Contacte Directe' },
        'Valor / Estado': { en: 'Value / Status', ca: 'Valor / Estat' },
        'Origen / Canal': { en: 'Source / Channel', ca: 'Origen / Canal' },
        'Fase': { en: 'Stage', ca: 'Fase' },
        'Etiquetas': { en: 'Tags', ca: 'Etiquetes' },
        'Acciones': { en: 'Actions', ca: 'Accions' },
        'Ver ficha': { en: 'View profile', ca: 'Veure fitxa' },
        'Editar': { en: 'Edit', ca: 'Editar' },
        'Eliminar': { en: 'Delete', ca: 'Eliminar' },
        'Guardar Datos': { en: 'Save Data', ca: 'Desar Dades' },
        'Cancelar': { en: 'Cancel', ca: 'Cancel·lar' },
        'Cerrar': { en: 'Close', ca: 'Tancar' },
        'Copiar': { en: 'Copy', ca: 'Copiar' },
        'Arrastra tratos aquí': { en: 'Drop deals here', ca: 'Arrossega tractes aquí' },
        'Arrastra cualquier tarjeta entre columnas para cambiar su fase automáticamente, o haz clic para abrir su ficha con URL e ID propio.': {
            en: 'Drag any card between columns to change its stage automatically, or click to open its profile with its own URL and ID.',
            ca: 'Arrossega qualsevol targeta entre columnes per canviar la fase automàticament, o fes clic per obrir la fitxa.'
        },
        'Datos de Vivienda / Inmueble': { en: 'Property / Home Details', ca: 'Dades d\'Habitatge / Immoble' },
        'Datos de la Vivienda': { en: 'Property Details', ca: 'Dades de l\'Habitatge' },
        'Valor / Precio Aprox. Vivienda': { en: 'Approx. Property Value', ca: 'Valor / Preu Aprox. Habitatge' },
        'Valor / Precio Aprox.': { en: 'Approx. Value', ca: 'Valor / Preu Aprox.' },
        'Número de Habitaciones': { en: 'Number of Bedrooms', ca: 'Nombre d\'Habitacions' },
        'Nº de Habitaciones': { en: 'Bedrooms', ca: 'Nre. d\'Habitacions' },
        'Dirección de la Vivienda': { en: 'Property Address', ca: 'Adreça de l\'Habitatge' },
        'Administrar Oportunidad': { en: 'Manage Opportunity', ca: 'Administrar Oportunitat' },
        'Editar Oportunidad': { en: 'Edit Opportunity', ca: 'Editar Oportunitat' },
        'Nombre Completo del Cliente *': { en: 'Client Full Name *', ca: 'Nom Complet del Client *' },
        'Teléfono Móvil': { en: 'Mobile Phone', ca: 'Telèfon Mòbil' },
        'Valor Comercial Trato': { en: 'Commercial Deal Value', ca: 'Valor Comercial del Tracte' },
        'Origen de Tráfico': { en: 'Traffic Source', ca: 'Origen de Trànsit' },
        'Fase del Pipeline': { en: 'Pipeline Stage', ca: 'Fase del Pipeline' },
        'Etiquetas (separadas por coma)': { en: 'Tags (comma separated)', ca: 'Etiquetes (separades per coma)' },
        'Nota interna': { en: 'Internal note', ca: 'Nota interna' },
        'Notas Comerciales': { en: 'Sales Notes', ca: 'Notes Comercials' },
        'Guardar nota': { en: 'Save note', ca: 'Desar nota' },
        'Eliminar contacto': { en: 'Delete contact', ca: 'Eliminar contacte' },
        'Editar datos': { en: 'Edit details', ca: 'Editar dades' },
        'Respuestas del Formulario / Campos Dinámicos': { en: 'Form Responses / Dynamic Fields', ca: 'Respostes del Formulari / Camps Dinàmics' },
        'Atribución de Campaña / Landing': { en: 'Campaign / Landing Attribution', ca: 'Atribució de Campanya / Landing' },
        'Valor Comercial': { en: 'Commercial Value', ca: 'Valor Comercial' },
        'Reabrir': { en: 'Reopen', ca: 'Reobrir' },

        // Conversaciones
        'Todos': { en: 'All', ca: 'Tots' },
        'Sin leer': { en: 'Unread', ca: 'Sense llegir' },
        'Selecciona un contacto': { en: 'Select a contact', ca: 'Selecciona un contacte' },
        'Historial persistente en PostgreSQL': { en: 'Persistent history in PostgreSQL', ca: 'Historial persistent en PostgreSQL' },
        'Enviar': { en: 'Send', ca: 'Enviar' },
        'Buscar contacto o mensaje...': { en: 'Search contact or message...', ca: 'Cercar contacte o missatge...' },
        'Escribe tu respuesta...': { en: 'Write your reply...', ca: 'Escriu la teva resposta...' },

        // Workflow Builder
        'Workflow Builder & Correos Automáticos': { en: 'Workflow Builder & Automated Emails', ca: 'Workflow Builder i Correus Automàtics' },
        'Activa o pausa reglas automáticas con Resend cuando un contacto rellena tus formularios.': {
            en: 'Enable or pause automated Resend rules when a contact submits your forms.',
            ca: 'Activa o pausa regles automàtiques amb Resend quan un contacte omple els teus formularis.'
        },
        'Flujo Activo de Captación': { en: 'Active Lead Capture Flow', ca: 'Flux Actiu de Captació' },
        'Reglas Disponibles': { en: 'Available Rules', ca: 'Regles Disponibles' },
        'Regla activa': { en: 'Rule active', ca: 'Regla activa' },
        'Guardar regla': { en: 'Save rule', ca: 'Desar regla' },
        'Enviar prueba': { en: 'Send test', ca: 'Enviar prova' },
        'Historial Reciente de Envíos Automáticos': { en: 'Recent Automated Email Logs', ca: 'Historial Recent d\'Enviaments Automàtics' },

        // Mi Empresa + Seguridad y Contraseña
        'Datos de Mi Empresa': { en: 'My Company Details', ca: 'Dades de la Meva Empresa' },
        'Actualiza tu información comercial, fiscal y de transparencia publicitaria (DSA UE) utilizada en el CRM, automatizaciones y landings.': {
            en: 'Update your commercial, tax, and EU DSA ad transparency details used across the CRM, automations, and landing pages.',
            ca: 'Actualitza la teva informació comercial, fiscal i de transparència publicitària (DSA UE) usada al CRM, automatitzacions i landings.'
        },
        '1. Identidad Visual y Contacto Comercial': { en: '1. Brand Identity & Business Contact', ca: '1. Identitat Visual i Contacte Comercial' },
        '2. Datos Fiscales y Configuración Regional': { en: '2. Tax Details & Regional Settings', ca: '2. Dades Fiscals i Configuració Regional' },
        '3. Transparencia Publicitaria UE (Meta Ads · DSA)': { en: '3. EU Ad Transparency (Meta Ads · DSA)', ca: '3. Transparència Publicitària UE (Meta Ads · DSA)' },
        '4. Seguridad y Contraseña de Acceso': { en: '4. Security & Access Password', ca: '4. Seguretat i Contrasenya d\'Accés' },
        'Cambia la contraseña de acceso a tu cuenta del CRM. Al actualizarla recibirás un aviso en tu campana de notificaciones.': {
            en: 'Change your CRM login password. Updating it will trigger a security alert in your notification bell.',
            ca: 'Canvia la contrasenya d\'accés al teu compte del CRM. En actualitzar-la rebràs un avís a la campana de notificacions.'
        },
        'Contraseña actual *': { en: 'Current password *', ca: 'Contrasenya actual *' },
        'Nueva contraseña *': { en: 'New password *', ca: 'Nova contrasenya *' },
        'Confirmar nueva contraseña *': { en: 'Confirm new password *', ca: 'Confirmar nova contrasenya *' },
        'Actualizar contraseña': { en: 'Update password', ca: 'Actualitzar contrasenya' },
        'Nombre Comercial de la Empresa *': { en: 'Company Trade Name *', ca: 'Nom Comercial de l\'Empresa *' },
        'Sitio Web Oficial': { en: 'Official Website', ca: 'Lloc Web Oficial' },
        'Correo de Contacto / Empresa': { en: 'Company Contact Email', ca: 'Correu de Contacte / Empresa' },
        'Teléfono / WhatsApp Comercial': { en: 'Business Phone / WhatsApp', ca: 'Telèfon / WhatsApp Comercial' },
        'Razón Social Legal': { en: 'Legal Company Name', ca: 'Raó Social Legal' },
        'Dirección Fiscal': { en: 'Tax Address', ca: 'Adreça Fiscal' },
        'Código Postal': { en: 'Postal Code', ca: 'Codi Postal' },
        'Ciudad / Municipio': { en: 'City / Town', ca: 'Ciutat / Municipi' },
        'País': { en: 'Country', ca: 'País' },
        'Moneda del CRM': { en: 'CRM Currency', ca: 'Moneda del CRM' },
        'Zona Horaria': { en: 'Time Zone', ca: 'Zona Horària' },
        'Beneficiario del Anuncio': { en: 'Ad Beneficiary', ca: 'Beneficiari de l\'Anunci' },
        'Pagador del Anuncio': { en: 'Ad Payer', ca: 'Pagador de l\'Anunci' },
        'Subir imagen': { en: 'Upload image', ca: 'Pujar imatge' },
        'Quitar': { en: 'Remove', ca: 'Treure' },
        'Guardar cambios de empresa': { en: 'Save company changes', ca: 'Desar canvis de l\'empresa' },
        'Ver mi contrato PDF': { en: 'View my PDF contract', ca: 'Veure el meu contracte PDF' },

        // Módulos externos (Sitios, Anuncios, Objetos)
        'Tus Landing Pages y Embudos': { en: 'Your Landing Pages & Funnels', ca: 'Les teves Landing Pages i Embuts' },
        'Plantillas Estándar': { en: 'Standard Templates', ca: 'Plantilles Estàndard' },
        'Crear Nueva Landing Page': { en: 'Create New Landing Page', ca: 'Crear Nova Landing Page' },
        'Catálogos de Landing Pages': { en: 'Landing Page Catalogs', ca: 'Catàlegs de Landing Pages' },
        'Nuevo Catálogo': { en: 'New Catalog', ca: 'Nou Catàleg' },
        'Renombrar catálogo': { en: 'Rename catalog', ca: 'Reanomenar catàleg' },
        'Eliminar catálogo': { en: 'Delete catalog', ca: 'Eliminar catàleg' },
        'Publicar Landing': { en: 'Publish Landing', ca: 'Publicar Landing' },
        'Borrador': { en: 'Draft', ca: 'Esborrany' },
        'Publicado': { en: 'Published', ca: 'Publicat' },
        'Ver en Vivo': { en: 'View Live', ca: 'Veure en Viu' },
        'Duplicar': { en: 'Duplicate', ca: 'Duplicar' },
        'Abrir': { en: 'Open', ca: 'Obrir' },
        'Tablero': { en: 'Dashboard', ca: 'Tauler' },
        'Lanzador de Vídeo (Ads)': { en: 'Video Launcher (Ads)', ca: 'Llançador de Vídeo (Ads)' },
        'Publicar en Página (Orgánico)': { en: 'Publish to Page (Organic)', ca: 'Publicar a Pàgina (Orgànic)' },
        'Lanzar nueva campaña': { en: 'Launch new campaign', ca: 'Llançar nova campanya' },
        'Importar de Meta': { en: 'Import from Meta', ca: 'Importar de Meta' },
        'Publicar Campaña en Meta': { en: 'Publish Campaign to Meta', ca: 'Publicar Campanya a Meta' },
        'Objetos': { en: 'Objects', ca: 'Objectes' },
        'Campos Personalizados': { en: 'Custom Fields', ca: 'Camps Personalitzats' },
        'Cargar Plantilla': { en: 'Load Template', ca: 'Carregar Plantilla' },
        '+ Añadir Objeto': { en: '+ Add Object', ca: '+ Afegir Objecte' },
        '+ Crear Campo': { en: '+ Create Field', ca: '+ Crear Camp' },
        'Mis Sitios': { en: 'My Sites', ca: 'Els Meus Llocs' },
        'Objetos estándar': { en: 'Standard objects', ca: 'Objectes estàndard' },
        'Objetos personalizados': { en: 'Custom objects', ca: 'Objectes personalitzats' },
        'Gestionar campos →': { en: 'Manage fields →', ca: 'Gestionar camps →' },

        // Placeholders frecuentes
        'Buscar oportunidad, dirección, teléfono, origen...': {
            en: 'Search opportunity, address, phone, source...',
            ca: 'Cercar oportunitat, adreça, telèfon, origen...'
        },
        'Buscar por nombre, ID, dirección, correo, teléfono...': {
            en: 'Search by name, ID, address, email, phone...',
            ca: 'Cercar per nom, ID, adreça, correu, telèfon...'
        },
        'Buscar campaña...': { en: 'Search campaign...', ca: 'Cercar campanya...' },
        'Buscar campo o clave...': { en: 'Search field or key...', ca: 'Cercar camp o clau...' },
        "Calendario / Citas": {"en":"Calendar / Bookings","ca":"Calendari / Cites"},
        "Calendario y Citas": {"en":"Calendar & Bookings","ca":"Calendari i Cites"},
        "Gestiona tus enlaces de reserva tipo Calendly, sincroniza con Google Calendar o conecta tu cuenta externa de Calendly.": {"en":"Manage your Calendly-style booking links, sync with Google Calendar, or connect an external Calendly account.","ca":"Gestiona els teus enllaços de reserva estil Calendly, sincronitza amb Google Calendar o connecta el teu compte extern de Calendly."},
        "Agendar Soporte": {"en":"Book Support","ca":"Concertar Suport"},
        "Agendar Soporte Técnico": {"en":"Book Technical Support","ca":"Concertar Suport Tècnic"},
        "Nueva Cita": {"en":"New Booking","ca":"Nova Cita"},
        "Nuevo Calendario": {"en":"New Calendar","ca":"Nou Calendari"},
        "Próximas Citas": {"en":"Upcoming Bookings","ca":"Properes Cites"},
        "Citas Hoy": {"en":"Today","ca":"Cites Avui"},
        "Completadas": {"en":"Completed","ca":"Completades"},
        "Calendarios Activos": {"en":"Active Calendars","ca":"Calendaris Actius"},
        "Mis Enlaces de Reserva (Estilo Calendly)": {"en":"My Booking Links (Calendly Style)","ca":"Els Meus Enllaços de Reserva (Estil Calendly)"},
        "Comparte el enlace por WhatsApp o vincúlalo a tus Landing Pages": {"en":"Share via WhatsApp or link to your Landing Pages","ca":"Comparteix per WhatsApp o vincula-ho a les teves Landing Pages"},
        "Próximas": {"en":"Upcoming","ca":"Properes"},
        "Canceladas": {"en":"Cancelled","ca":"Cancel·lades"},
        "Fecha y Hora": {"en":"Date & Time","ca":"Data i Hora"},
        "Cliente / Contacto": {"en":"Client / Contact","ca":"Client / Contacte"},
        "Calendario / Modalidad": {"en":"Calendar / Format","ca":"Calendari / Modalitat"},
        "Guardar Calendario": {"en":"Save Calendar","ca":"Desar Calendari"},
        "Editar Calendario": {"en":"Edit Calendar","ca":"Editar Calendari"},
        "Nuevo Calendario de Reservas": {"en":"New Booking Calendar","ca":"Nou Calendari de Reserves"},
        "Agendar Nueva Cita": {"en":"Schedule New Booking","ca":"Programar Nova Cita"},
        "Guardar Cita": {"en":"Save Booking","ca":"Desar Cita"},
        "Completar": {"en":"Complete","ca":"Completar"},
        "Nativo StelaFunnels": {"en":"Native StelaFunnels","ca":"Natiu StelaFunnels"},
        "Calendly Externo": {"en":"External Calendly","ca":"Calendly Extern"},
        "Abrir enlace ↗": {"en":"Open link ↗","ca":"Obrir enllaç ↗"},
        "Configurar Calendario": {"en":"Configure Calendar","ca":"Configurar Calendari"},
        "Agendar Cita": {"en":"Book Appointment","ca":"Concertar Cita"},
        "Confirmar Cita": {"en":"Confirm Booking","ca":"Confirmar Cita"},
        "¡Cita Confirmada!": {"en":"Booking Confirmed!","ca":"Cita Confirmada!"},
        "Añadir a Google Calendar": {"en":"Add to Google Calendar","ca":"Afegir a Google Calendar"},
        "Descargar .ICS": {"en":"Download .ICS","ca":"Descarregar .ICS"},
        "1. Elige día y hora": {"en":"1. Choose date & time","ca":"1. Tria dia i hora"},
        "2. Completa tus datos": {"en":"2. Enter your details","ca":"2. Omple les teves dades"},
        "← Cambiar hora": {"en":"← Change time","ca":"← Canviar hora"},
        "Solo se muestran los horarios disponibles en tiempo real.": {"en":"Only real-time available slots are shown.","ca":"Només es mostren els horaris disponibles en temps real."},
        "Agendar otra cita": {"en":"Book another appointment","ca":"Concertar una altra cita"},
        "Videollamada": {"en":"Video Call","ca":"Videotrucada"},
        "Teléfono": {"en":"Phone","ca":"Telèfon"},
        "Presencial": {"en":"In Person","ca":"Presencial"}
    };

    const origTextMap = new WeakMap();
    const origPlaceholderMap = new WeakMap();
    const origTitleMap = new WeakMap();
    const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA']);

    let currentLang = 'es';
    let observer = null;
    let applyTimer = null;
    let isApplying = false;

    function normalizeLang(raw) {
        const clean = String(raw || '').trim().toLowerCase().slice(0, 2);
        return SUPPORTED.includes(clean) ? clean : 'es';
    }

    function readSavedLang() {
        try {
            return normalizeLang(localStorage.getItem(STORAGE_KEY) || 'es');
        } catch {
            return 'es';
        }
    }

    function translateExact(spanishText, lang) {
        if (!spanishText || lang === 'es') return spanishText;
        const entry = PHRASES[spanishText];
        if (entry && entry[lang]) return entry[lang];
        return spanishText;
    }

    function translateNode(root) {
        if (!root) return;
        const lang = currentLang;

        // 1. Nodos de texto
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            const parent = node.parentElement;
            if (!parent || SKIP_TAGS.has(parent.tagName)) continue;
            if (parent.closest('[data-no-i18n]')) continue;

            const raw = node.nodeValue || '';
            const trimmed = raw.trim();
            if (!trimmed) continue;

            let orig = origTextMap.get(node);
            if (orig === undefined) {
                if (PHRASES[trimmed]) {
                    origTextMap.set(node, raw);
                    orig = raw;
                } else {
                    continue;
                }
            }

            const origTrimmed = orig.trim();
            const translated = translateExact(origTrimmed, lang);
            const nextVal = orig.replace(origTrimmed, translated);
            if (node.nodeValue !== nextVal) {
                node.nodeValue = nextVal;
            }
        }

        // 2. Placeholders y tooltips
        if (root.querySelectorAll) {
            root.querySelectorAll('input[placeholder], textarea[placeholder]').forEach((el) => {
                if (el.closest('[data-no-i18n]')) return;
                let orig = origPlaceholderMap.get(el);
                if (orig === undefined) {
                    const ph = el.getAttribute('placeholder') || '';
                    if (PHRASES[ph.trim()]) {
                        origPlaceholderMap.set(el, ph);
                        orig = ph;
                    } else {
                        return;
                    }
                }
                const tr = translateExact(orig.trim(), lang);
                if (el.getAttribute('placeholder') !== tr) {
                    el.setAttribute('placeholder', tr);
                }
            });

            root.querySelectorAll('[title]').forEach((el) => {
                if (el.closest('[data-no-i18n]')) return;
                let orig = origTitleMap.get(el);
                if (orig === undefined) {
                    const ti = el.getAttribute('title') || '';
                    if (PHRASES[ti.trim()]) {
                        origTitleMap.set(el, ti);
                        orig = ti;
                    } else {
                        return;
                    }
                }
                const tr = translateExact(orig.trim(), lang);
                if (el.getAttribute('title') !== tr) {
                    el.setAttribute('title', tr);
                }
            });
        }
    }

    function updateSwitchersUI() {
        const code = currentLang.toUpperCase();
        document.querySelectorAll('[data-stela-lang-code]').forEach((el) => {
            el.textContent = code;
        });
        document.querySelectorAll('[data-stela-lang-opt]').forEach((btn) => {
            const isSel = btn.getAttribute('data-stela-lang-opt') === currentLang;
            btn.classList.toggle('bg-blue-50', isSel);
            btn.classList.toggle('text-blue-700', isSel);
            btn.classList.toggle('font-extrabold', isSel);
            const check = btn.querySelector('[data-lang-check]');
            if (check) check.classList.toggle('hidden', !isSel);
        });
        document.documentElement.lang = currentLang;
    }

    function apply(root = document.body) {
        if (!root || isApplying) return;
        isApplying = true;
        try {
            translateNode(root);
            updateSwitchersUI();
        } finally {
            isApplying = false;
        }
    }

    function scheduleApply() {
        if (currentLang === 'es' && !document.documentElement.dataset.stelaLangDirty) return;
        clearTimeout(applyTimer);
        applyTimer = setTimeout(() => apply(document.body), 40);
    }

    function setLang(lang) {
        const next = normalizeLang(lang);
        currentLang = next;
        document.documentElement.dataset.stelaLangDirty = '1';
        try {
            localStorage.setItem(STORAGE_KEY, next);
        } catch {}

        apply(document.body);
        closeAllMenus();

        window.dispatchEvent(new CustomEvent('stela:lang-changed', { detail: { lang: next } }));
    }

    function closeAllMenus() {
        document.querySelectorAll('[data-stela-lang-menu]').forEach((m) => m.classList.add('hidden'));
    }

    function toggleMenu(menuId, event) {
        if (event) event.stopPropagation();
        const menu = document.getElementById(menuId);
        if (!menu) return;
        const willOpen = menu.classList.contains('hidden');
        closeAllMenus();
        if (willOpen) menu.classList.remove('hidden');
    }

    function buildSwitcherHtml(menuId, darkTheme = false) {
        const btnCls = darkTheme
            ? 'inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold transition-all'
            : 'inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold transition-all';

        return `
            <div class="relative inline-block" data-stela-lang-wrap data-no-i18n>
                <button type="button" onclick="StelaI18n.toggleMenu('${menuId}', event)" title="Idioma / Language" class="${btnCls}">
                    <svg class="w-3.5 h-3.5 opacity-80 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9"/></svg>
                    <span data-stela-lang-code>${currentLang.toUpperCase()}</span>
                </button>
                <div id="${menuId}" data-stela-lang-menu class="hidden absolute right-0 top-full mt-1.5 w-44 bg-white border border-slate-200 rounded-xl shadow-2xl p-1 z-[140] text-left text-slate-700">
                    <button type="button" data-stela-lang-opt="es" onclick="StelaI18n.setLang('es')" class="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs hover:bg-slate-50 transition-colors">
                        <span><strong class="text-slate-400 mr-1.5">ES</strong>Español (España)</span>
                        <span data-lang-check class="text-emerald-600 font-black hidden">✓</span>
                    </button>
                    <button type="button" data-stela-lang-opt="en" onclick="StelaI18n.setLang('en')" class="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs hover:bg-slate-50 transition-colors">
                        <span><strong class="text-slate-400 mr-1.5">EN</strong>English</span>
                        <span data-lang-check class="text-emerald-600 font-black hidden">✓</span>
                    </button>
                    <button type="button" data-stela-lang-opt="ca" onclick="StelaI18n.setLang('ca')" class="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs hover:bg-slate-50 transition-colors">
                        <span><strong class="text-slate-400 mr-1.5">CA</strong>Català</span>
                        <span data-lang-check class="text-emerald-600 font-black hidden">✓</span>
                    </button>
                </div>
            </div>
        `;
    }

    function autoInjectOnSubpages() {
        // Si estamos en objects.html, sites.html o ads-launcher.html sin selector propio, lo inyecta en su barra superior
        if (document.querySelector('[data-stela-lang-wrap]')) return;
        const header = document.querySelector('header');
        if (!header) return;
        const rightGroup = header.querySelector('.flex.items-center.gap-2, .flex.items-center.gap-2\\.5, .flex.items-center.gap-3.shrink-0');
        if (!rightGroup) return;
        const isDark = header.className.includes('bg-[#0f172a]') || header.className.includes('bg-slate-900');
        const holder = document.createElement('div');
        holder.innerHTML = buildSwitcherHtml('subpage-lang-menu', isDark).trim();
        if (holder.firstElementChild) {
            rightGroup.prepend(holder.firstElementChild);
        }
    }

    function init() {
        currentLang = readSavedLang();

        document.addEventListener('click', (e) => {
            if (!e.target.closest('[data-stela-lang-wrap]')) {
                closeAllMenus();
            }
        });

        window.addEventListener('storage', (e) => {
            if (e.key === STORAGE_KEY) {
                currentLang = readSavedLang();
                apply(document.body);
            }
        });

        autoInjectOnSubpages();
        apply(document.body);

        if (typeof MutationObserver !== 'undefined' && document.body) {
            observer = new MutationObserver(() => scheduleApply());
            observer.observe(document.body, { childList: true, subtree: true });
        }
    }

    global.StelaI18n = {
        getLang: () => currentLang,
        setLang,
        t: (str) => translateExact(String(str || ''), currentLang),
        apply,
        toggleMenu,
        buildSwitcherHtml,
        init
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})(window);