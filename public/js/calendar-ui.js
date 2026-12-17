const CalendarUI = {
    calendars: [],
    appointments: [],
    supportCalendar: null,
    statusFilter: 'upcoming',
    initialized: false,

    esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

    toast(msg) {
        if (typeof App !== 'undefined' && typeof App.showToast === 'function') {
            App.showToast(msg);
        }
    },

    todayYmd() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },

    buildPublicUrl(slug) {
        return `${window.location.origin}/c/${encodeURIComponent(slug)}`;
    },

    formatWorkingDays(daysArr) {
        const names = { 1: 'L', 2: 'M', 3: 'X', 4: 'J', 5: 'V', 6: 'S', 0: 'D' };
        const order = [1, 2, 3, 4, 5, 6, 0];
        const set = new Set((Array.isArray(daysArr) ? daysArr : [1, 2, 3, 4, 5]).map(Number));
        const list = order.filter((d) => set.has(d)).map((d) => names[d]);
        return list.join('·') || 'L·M·X·J·V';
    },

    modalityLabel(mod) {
        if (mod === 'phone') return 'Teléfono';
        if (mod === 'in_person') return 'Presencial';
        if (mod === 'choice') return 'A elegir';
        return 'Videollamada';
    },

    statusBadge(status) {
        if (status === 'completed') return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Completada</span>';
        if (status === 'cancelled') return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">Cancelada</span>';
        if (status === 'no_show') return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">No asistió</span>';
        return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">Confirmada</span>';
    },

    ensureLayout() {
        const container = document.getElementById('view-calendar');
        if (!container || this.initialized) return;

        container.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 class="text-xl font-extrabold text-slate-950 tracking-tight">Calendario y Citas</h2>
                    <p class="text-xs text-slate-500 mt-0.5">Gestiona tus enlaces de reserva tipo Calendly, sincroniza con Google Calendar o conecta tu cuenta externa de Calendly.</p>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                    <button type="button" onclick="CalendarUI.openSupportBooking()" class="bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-extrabold px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition-all">
                        <i data-lucide="headphones" class="w-3.5 h-3.5"></i> Agendar Soporte Técnico
                    </button>
                    <button type="button" onclick="CalendarUI.openAppointmentModal()" class="bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-xs font-bold px-3.5 py-2 rounded-xl shadow-sm flex items-center gap-1.5 transition-all">
                        <i data-lucide="calendar-plus" class="w-3.5 h-3.5"></i> Nueva Cita
                    </button>
                    <button type="button" onclick="CalendarUI.openCalendarModal()" class="stela-btn-primary text-xs font-extrabold px-4 py-2 rounded-xl shadow-sm flex items-center gap-1.5 transition-all">
                        <i data-lucide="plus" class="w-3.5 h-3.5"></i> Nuevo Calendario
                    </button>
                    <button type="button" onclick="CalendarUI.load()" title="Actualizar" class="bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold p-2 rounded-xl shadow-sm transition-all">
                        <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
                    </button>
                </div>
            </div>

            <!-- KPIs DE AGENDA -->
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
                    <div>
                        <p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Próximas Citas</p>
                        <h3 id="cal-kpi-upcoming" class="text-2xl font-black text-slate-900 mt-1">0</h3>
                    </div>
                    <div class="p-3 rounded-xl bg-blue-50 text-blue-600"><i data-lucide="calendar-clock" class="w-5 h-5"></i></div>
                </div>
                <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
                    <div>
                        <p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Citas Hoy</p>
                        <h3 id="cal-kpi-today" class="text-2xl font-black text-slate-900 mt-1">0</h3>
                    </div>
                    <div class="p-3 rounded-xl bg-amber-50 text-amber-600"><i data-lucide="sun" class="w-5 h-5"></i></div>
                </div>
                <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
                    <div>
                        <p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Completadas</p>
                        <h3 id="cal-kpi-completed" class="text-2xl font-black text-slate-900 mt-1">0</h3>
                    </div>
                    <div class="p-3 rounded-xl bg-emerald-50 text-emerald-600"><i data-lucide="check-circle-2" class="w-5 h-5"></i></div>
                </div>
                <div class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex items-center justify-between">
                    <div>
                        <p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Calendarios Activos</p>
                        <h3 id="cal-kpi-cals" class="text-2xl font-black text-slate-900 mt-1">0</h3>
                    </div>
                    <div class="p-3 rounded-xl border stela-badge-soft"><i data-lucide="link-2" class="w-5 h-5"></i></div>
                </div>
            </div>

            <!-- ENLACES DE RESERVA DEL CLIENTE -->
            <div class="space-y-3">
                <div class="flex items-center justify-between">
                    <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-500">Mis Enlaces de Reserva (Estilo Calendly)</h3>
                    <span class="text-[11px] text-slate-400">Comparte el enlace por WhatsApp o vincúlalo a tus Landing Pages</span>
                </div>
                <div id="cal-calendars-grid" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"></div>
            </div>

            <!-- AGENDA DE CITAS RESERVADAS -->
            <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div class="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <div class="flex flex-wrap items-center gap-1.5">
                        <button type="button" id="cal-flt-upcoming" onclick="CalendarUI.setFilter('upcoming')" class="px-3 py-1.5 rounded-xl text-xs font-extrabold bg-slate-900 text-white">Próximas</button>
                        <button type="button" id="cal-flt-all" onclick="CalendarUI.setFilter('all')" class="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-600 hover:bg-slate-200">Todas</button>
                        <button type="button" id="cal-flt-completed" onclick="CalendarUI.setFilter('completed')" class="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-600 hover:bg-slate-200">Completadas</button>
                        <button type="button" id="cal-flt-cancelled" onclick="CalendarUI.setFilter('cancelled')" class="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-600 hover:bg-slate-200">Canceladas</button>
                    </div>
                    <div class="relative w-full sm:w-64">
                        <i data-lucide="search" class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"></i>
                        <input type="text" id="cal-search-input" oninput="CalendarUI.renderAppointments()" placeholder="Buscar cliente, correo o teléfono..." class="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-2 outline-none focus:bg-white focus:border-slate-500">
                    </div>
                </div>

                <div class="overflow-x-auto custom-scrollbar">
                    <table class="w-full text-left border-collapse min-w-[880px]">
                        <thead>
                            <tr class="bg-slate-50 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-200">
                                <th class="p-4">Fecha y Hora</th>
                                <th class="p-4">Cliente / Contacto</th>
                                <th class="p-4">Calendario / Modalidad</th>
                                <th class="p-4">Estado</th>
                                <th class="p-4 text-right">Acciones</th>
                            </tr>
                        </thead>
                        <tbody id="cal-appointments-tbody" class="divide-y divide-slate-100 text-xs text-slate-700"></tbody>
                    </table>
                </div>
            </div>

            <!-- MODAL CREAR / EDITAR CALENDARIO -->
            <div id="modal-cal-editor" onclick="if(event.target === this) CalendarUI.closeCalendarModal()" class="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[105] hidden flex items-center justify-center p-4">
                <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden text-left">
                    <div class="p-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between shrink-0">
                        <h3 id="cal-editor-title" class="text-xs font-black uppercase tracking-wider text-slate-800">Configurar Calendario</h3>
                        <button type="button" onclick="CalendarUI.closeCalendarModal()" class="text-slate-400 hover:text-slate-600"><i data-lucide="x" class="w-4 h-4"></i></button>
                    </div>
                    <form onsubmit="CalendarUI.saveCalendar(event)" class="p-5 overflow-y-auto custom-scrollbar space-y-4 text-xs flex-1">
                        <input type="hidden" id="ce-id">
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Nombre del Calendario *</label>
                                <input type="text" id="ce-name" required placeholder="Ej. Visita a Vivienda / Valoración" class="w-full border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600">
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Enlace URL (/c/tu-enlace)</label>
                                <input type="text" id="ce-slug" placeholder="ej. visita-vivienda" class="w-full font-mono border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600">
                            </div>
                        </div>

                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Descripción para el cliente</label>
                            <textarea id="ce-desc" rows="2" placeholder="Indica de qué tratará la cita..." class="w-full border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600"></textarea>
                        </div>

                        <div class="grid grid-cols-3 gap-3">
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Duración</label>
                                <select id="ce-duration" class="w-full border border-slate-200 rounded-xl p-2.5 bg-white">
                                    <option value="15">15 min</option>
                                    <option value="30" selected>30 min</option>
                                    <option value="45">45 min</option>
                                    <option value="60">60 min</option>
                                </select>
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Modalidad</label>
                                <select id="ce-modality" class="w-full border border-slate-200 rounded-xl p-2.5 bg-white">
                                    <option value="choice">Cliente elige</option>
                                    <option value="video">Videollamada</option>
                                    <option value="phone">Teléfono</option>
                                    <option value="in_person">Presencial</option>
                                </select>
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Intervalo</label>
                                <select id="ce-interval" class="w-full border border-slate-200 rounded-xl p-2.5 bg-white">
                                    <option value="15">Cada 15 min</option>
                                    <option value="30" selected>Cada 30 min</option>
                                    <option value="60">Cada 60 min</option>
                                </select>
                            </div>
                        </div>

                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Nombre del Anfitrión / Asesor</label>
                                <input type="text" id="ce-host-name" class="w-full border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600">
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Correo para recibir avisos</label>
                                <input type="email" id="ce-host-email" class="w-full border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600">
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Enlace Google Meet / Zoom (opcional)</label>
                                <input type="url" id="ce-meeting-url" placeholder="https://meet.google.com/..." class="w-full border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600">
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Dirección Presencial (opcional)</label>
                                <input type="text" id="ce-location" placeholder="Oficina o dirección" class="w-full border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600">
                            </div>
                        </div>

                        <!-- HORARIO LABORAL -->
                        <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                            <p class="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">Disponibilidad Semanal</p>
                            <div class="flex flex-wrap gap-2">
                                ${[
                                    [1, 'Lun'], [2, 'Mar'], [3, 'Mié'], [4, 'Jue'], [5, 'Vie'], [6, 'Sáb'], [0, 'Dom']
                                ].map(([d, lbl]) => `
                                    <label class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 cursor-pointer font-bold">
                                        <input type="checkbox" class="ce-day-chk" value="${d}"> ${lbl}
                                    </label>
                                `).join('')}
                            </div>
                            <div class="grid grid-cols-3 gap-3">
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Hora inicio</label>
                                    <input type="time" id="ce-start-hour" value="09:30" class="w-full bg-white border border-slate-200 rounded-xl p-2">
                                </div>
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Hora fin</label>
                                    <input type="time" id="ce-end-hour" value="19:00" class="w-full bg-white border border-slate-200 rounded-xl p-2">
                                </div>
                                <div>
                                    <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Zona horaria</label>
                                    <select id="ce-timezone" class="w-full bg-white border border-slate-200 rounded-xl p-2">
                                        <option value="Europe/Madrid">Europe/Madrid</option>
                                        <option value="Atlantic/Canary">Atlantic/Canary</option>
                                        <option value="America/Mexico_City">America/Mexico_City</option>
                                        <option value="America/Bogota">America/Bogota</option>
                                        <option value="America/Argentina/Buenos_Aires">Buenos_Aires</option>
                                        <option value="America/New_York">America/New_York</option>
                                    </select>
                                </div>
                            </div>
                        </div>

                        <!-- MODO CALENDLY EXTERNO OPCIONAL -->
                        <div class="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200 space-y-1.5">
                            <label class="block text-[10px] font-extrabold uppercase tracking-wider text-sky-900">Enlace Calendly Externo (Opcional · Modo Híbrido)</label>
                            <input type="url" id="ce-calendly-url" placeholder="https://calendly.com/tu-empresa/reunion (déjalo vacío para usar el motor nativo)" class="w-full bg-white border border-sky-200 rounded-xl p-2.5 font-mono text-[11px] outline-none focus:border-sky-500">
                            <p class="text-[11px] text-sky-900/75 leading-snug">
                                Si pegas aquí una URL de Calendly, tu enlace público <strong>/c/...</strong> y las landings vinculadas incrustarán automáticamente tu Calendly. Si lo dejas vacío, funcionará el calendario nativo de StelaFunnels sin coste adicional.
                            </p>
                        </div>

                        <label class="inline-flex items-center gap-2 cursor-pointer font-bold text-slate-700">
                            <input type="checkbox" id="ce-active" checked class="w-4 h-4 rounded">
                            <span>Calendario activo y visible para reservas</span>
                        </label>

                        <div id="ce-error" class="hidden p-2.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 font-semibold"></div>

                        <div class="pt-3 border-t border-slate-100 flex justify-end gap-2">
                            <button type="button" onclick="CalendarUI.closeCalendarModal()" class="px-4 py-2 rounded-xl border border-slate-200 font-bold text-slate-600 hover:bg-slate-50">Cancelar</button>
                            <button type="submit" id="btn-ce-save" class="stela-btn-primary px-5 py-2 rounded-xl font-extrabold shadow-sm">Guardar Calendario</button>
                        </div>
                    </form>
                </div>
            </div>

            <!-- MODAL CREAR CITA MANUAL -->
            <div id="modal-apt-create" onclick="if(event.target === this) CalendarUI.closeAppointmentModal()" class="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[105] hidden flex items-center justify-center p-4">
                <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden text-left">
                    <div class="p-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
                        <h3 class="text-xs font-black uppercase tracking-wider text-slate-800">Agendar Nueva Cita</h3>
                        <button type="button" onclick="CalendarUI.closeAppointmentModal()" class="text-slate-400 hover:text-slate-600"><i data-lucide="x" class="w-4 h-4"></i></button>
                    </div>
                    <form onsubmit="CalendarUI.saveManualAppointment(event)" class="p-5 space-y-3.5 text-xs">
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Calendario *</label>
                            <select id="ap-calendar" required class="w-full border border-slate-200 rounded-xl p-2.5 bg-white"></select>
                        </div>
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Vincular a Contacto existente (opcional)</label>
                            <select id="ap-lead" onchange="CalendarUI.onSelectLeadForApt(this.value)" class="w-full border border-slate-200 rounded-xl p-2.5 bg-white">
                                <option value="">— Escribir datos manualmente —</option>
                            </select>
                        </div>
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Nombre del Cliente *</label>
                            <input type="text" id="ap-name" required class="w-full border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600">
                        </div>
                        <div class="grid grid-cols-2 gap-3">
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Email</label>
                                <input type="email" id="ap-email" class="w-full border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600">
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Teléfono</label>
                                <input type="text" id="ap-phone" class="w-full border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600">
                            </div>
                        </div>
                        <div class="grid grid-cols-3 gap-2.5">
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Fecha *</label>
                                <input type="date" id="ap-date" required class="w-full border border-slate-200 rounded-xl p-2">
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Hora *</label>
                                <input type="time" id="ap-time" required value="11:00" class="w-full border border-slate-200 rounded-xl p-2">
                            </div>
                            <div>
                                <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Modalidad</label>
                                <select id="ap-modality" class="w-full border border-slate-200 rounded-xl p-2 bg-white">
                                    <option value="video">Vídeo</option>
                                    <option value="phone">Teléfono</option>
                                    <option value="in_person">Presencial</option>
                                </select>
                            </div>
                        </div>
                        <div>
                            <label class="block text-[10px] font-bold uppercase text-slate-500 mb-1">Notas</label>
                            <textarea id="ap-notes" rows="2" class="w-full border border-slate-200 rounded-xl p-2.5 outline-none focus:border-slate-600"></textarea>
                        </div>
                        <label class="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                            <input type="checkbox" id="ap-send-email" checked class="w-4 h-4 rounded">
                            <span>Enviar confirmación por correo con botón Google Calendar</span>
                        </label>

                        <div id="ap-error" class="hidden p-2.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 font-semibold"></div>

                        <div class="pt-3 border-t border-slate-100 flex justify-end gap-2">
                            <button type="button" onclick="CalendarUI.closeAppointmentModal()" class="px-4 py-2 rounded-xl border border-slate-200 font-bold text-slate-600">Cancelar</button>
                            <button type="submit" id="btn-ap-save" class="stela-btn-primary px-5 py-2 rounded-xl font-extrabold shadow-sm">Guardar Cita</button>
                        </div>
                    </form>
                </div>
            </div>
        `;

        this.initialized = true;
    },

    async load() {
        this.ensureLayout();
        try {
            const res = await fetch('/api/calendar/my');
            const data = await res.json();
            if (!data.success) return;

            this.calendars = Array.isArray(data.calendars) ? data.calendars : [];
            this.appointments = Array.isArray(data.appointments) ? data.appointments : [];
            this.supportCalendar = data.supportCalendar || { slug: 'soporte', calendly_url: '' };

            this.renderKpis();
            this.renderCalendars();
            this.renderAppointments();
            if (typeof lucide !== 'undefined') lucide.createIcons();
            if (typeof StelaI18n !== 'undefined') StelaI18n.apply(document.getElementById('view-calendar'));
        } catch (err) {
            console.error('Error cargando CalendarUI:', err);
        }
    },

    renderKpis() {
        const today = this.todayYmd();
        const upcoming = this.appointments.filter((a) => a.status === 'confirmed' && a.appointment_date >= today).length;
        const todayCnt = this.appointments.filter((a) => a.status === 'confirmed' && a.appointment_date === today).length;
        const completed = this.appointments.filter((a) => a.status === 'completed').length;
        const activeCals = this.calendars.filter((c) => c.is_active !== false).length;

        const setT = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
        setT('cal-kpi-upcoming', upcoming);
        setT('cal-kpi-today', todayCnt);
        setT('cal-kpi-completed', completed);
        setT('cal-kpi-cals', activeCals);
    },

    renderCalendars() {
        const grid = document.getElementById('cal-calendars-grid');
        if (!grid) return;

        if (this.calendars.length === 0) {
            grid.innerHTML = '<div class="col-span-full p-6 bg-white rounded-2xl border border-dashed border-slate-300 text-center text-xs text-slate-400">No tienes calendarios creados todavía.</div>';
            return;
        }

        grid.innerHTML = this.calendars.map((c) => {
            const url = this.buildPublicUrl(c.slug);
            const hasCalendly = Boolean(c.calendly_url);
            const modeBadge = hasCalendly
                ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-50 text-sky-700 border border-sky-200">Calendly Externo</span>'
                : '<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">Nativo StelaFunnels</span>';

            return `
                <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 flex flex-col justify-between gap-3">
                    <div class="space-y-2">
                        <div class="flex items-start justify-between gap-2">
                            <h4 class="text-sm font-extrabold text-slate-900 leading-snug">${this.esc(c.name)}</h4>
                            ${modeBadge}
                        </div>
                        <p class="text-[11px] text-slate-500 line-clamp-2">${this.esc(c.description || 'Enlace de reserva directa')}</p>
                        <div class="flex flex-wrap items-center gap-2 text-[10px] font-semibold text-slate-500">
                            <span class="bg-slate-100 px-2 py-0.5 rounded-md">${c.duration_minutes || 30} min</span>
                            <span class="bg-slate-100 px-2 py-0.5 rounded-md">${this.esc(this.modalityLabel(c.modality))}</span>
                            <span class="bg-slate-100 px-2 py-0.5 rounded-md">${this.formatWorkingDays(c.working_days)} · ${this.esc(c.start_hour)}-${this.esc(c.end_hour)}</span>
                        </div>
                    </div>

                    <div class="pt-3 border-t border-slate-100 space-y-2">
                        <div class="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
                            <span class="font-mono text-[10px] text-slate-600 truncate">/c/${this.esc(c.slug)}</span>
                            <button type="button" onclick="App.copyText('${this.esc(url)}', 'Enlace de calendario copiado')" class="text-[10px] font-extrabold text-blue-600 hover:underline shrink-0">Copiar</button>
                        </div>
                        <div class="flex items-center justify-between gap-2 text-[11px]">
                            <a href="${this.esc(url)}" target="_blank" class="font-bold text-slate-700 hover:underline inline-flex items-center gap-1">
                                Abrir enlace ↗
                            </a>
                            <div class="flex items-center gap-2">
                                <button type="button" onclick="CalendarUI.openCalendarModal('${this.esc(c.id)}')" class="stela-text-soft font-bold hover:underline">Editar</button>
                                ${this.calendars.length > 1 ? `<button type="button" onclick="CalendarUI.deleteCalendar('${this.esc(c.id)}')" class="text-rose-500 font-bold hover:underline">Eliminar</button>` : ''}
                            </div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    },

    setFilter(mode) {
        this.statusFilter = mode;
        ['upcoming', 'all', 'completed', 'cancelled'].forEach((k) => {
            const btn = document.getElementById(`cal-flt-${k}`);
            if (!btn) return;
            btn.className = k === mode
                ? 'px-3 py-1.5 rounded-xl text-xs font-extrabold bg-slate-900 text-white'
                : 'px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-600 hover:bg-slate-200';
        });
        this.renderAppointments();
    },

    renderAppointments() {
        const tbody = document.getElementById('cal-appointments-tbody');
        if (!tbody) return;

        const q = (document.getElementById('cal-search-input')?.value || '').trim().toLowerCase();
        const today = this.todayYmd();

        const list = this.appointments.filter((a) => {
            if (this.statusFilter === 'upcoming' && !(a.status === 'confirmed' && a.appointment_date >= today)) return false;
            if (this.statusFilter === 'completed' && a.status !== 'completed') return false;
            if (this.statusFilter === 'cancelled' && a.status !== 'cancelled') return false;
            if (!q) return true;
            const hay = `${a.guest_name} ${a.guest_email} ${a.guest_phone} ${a.calendar_name} ${a.notes || ''}`.toLowerCase();
            return hay.includes(q);
        });

        if (list.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" class="p-8 text-center text-xs text-slate-400">No hay citas en esta vista. Comparte tu enlace de reserva o crea una cita manual.</td></tr>';
            return;
        }

        tbody.innerHTML = list.map((a) => {
            const leadBtn = a.lead_id
                ? `<button type="button" onclick="CalendarUI.openLead('${this.esc(a.lead_id)}')" class="font-bold text-slate-900 hover:underline text-left">${this.esc(a.guest_name)}</button>`
                : `<span class="font-bold text-slate-900">${this.esc(a.guest_name)}</span>`;

            return `
                <tr class="hover:bg-slate-50/80 transition-colors">
                    <td class="p-4 whitespace-nowrap">
                        <p class="font-extrabold text-slate-900">${this.esc(a.appointment_date)}</p>
                        <p class="text-[11px] font-bold stela-text-soft">${this.esc(a.appointment_time)} · ${a.duration_minutes || 30} min</p>
                    </td>
                    <td class="p-4">
                        <div>${leadBtn}</div>
                        <p class="text-[11px] text-slate-500">${this.esc(a.guest_phone || '-')} · ${this.esc(a.guest_email || '-')}</p>
                        ${a.notes ? `<p class="text-[10px] text-slate-400 truncate max-w-xs mt-0.5">${this.esc(a.notes)}</p>` : ''}
                    </td>
                    <td class="p-4">
                        <p class="font-bold text-slate-800">${this.esc(a.calendar_name || 'Calendario')}</p>
                        <p class="text-[11px] text-slate-500">${this.esc(this.modalityLabel(a.modality))}</p>
                    </td>
                    <td class="p-4 whitespace-nowrap">${this.statusBadge(a.status)}</td>
                    <td class="p-4 text-right whitespace-nowrap space-x-2">
                        ${a.googleCalendarUrl ? `<a href="${this.esc(a.googleCalendarUrl)}" target="_blank" title="Añadir a Google Calendar" class="text-blue-600 font-bold hover:underline">G. Calendar</a>` : ''}
                        ${a.status === 'confirmed' ? `<button type="button" onclick="CalendarUI.setAppointmentStatus('${this.esc(a.id)}', 'completed')" class="text-emerald-600 font-bold hover:underline">Completar</button>` : ''}
                        ${a.status === 'confirmed' ? `<button type="button" onclick="CalendarUI.setAppointmentStatus('${this.esc(a.id)}', 'cancelled')" class="text-amber-600 font-bold hover:underline">Cancelar</button>` : ''}
                        <button type="button" onclick="CalendarUI.deleteAppointment('${this.esc(a.id)}')" class="text-rose-500 font-bold hover:underline">Eliminar</button>
                    </td>
                </tr>
            `;
        }).join('');
    },

    async openLead(leadId) {
        if (typeof App === 'undefined') return;
        if (!Store.leads.some((l) => l.id === leadId)) {
            await App.fetchLeads();
        }
        App.openDetailModal(leadId);
    },

    openSupportBooking() {
        const user = window.currentUser || {};
        const params = new URLSearchParams();
        if (user.name) params.set('name', user.name);
        if (user.email) params.set('email', user.email);
        if (user.companyName) params.set('company', user.companyName);
        params.set('source', 'crm_support_button');
        const slug = this.supportCalendar?.slug || 'soporte';
        window.open(`/c/${encodeURIComponent(slug)}?${params.toString()}`, '_blank', 'noopener');
    },

    openCalendarModal(calId = null) {
        const cal = calId ? this.calendars.find((c) => c.id === calId) : null;
        document.getElementById('ce-error').classList.add('hidden');
        document.getElementById('cal-editor-title').textContent = cal ? 'Editar Calendario' : 'Nuevo Calendario de Reservas';

        document.getElementById('ce-id').value = cal?.id || '';
        document.getElementById('ce-name').value = cal?.name || '';
        document.getElementById('ce-slug').value = cal?.slug || '';
        document.getElementById('ce-desc').value = cal?.description || '';
        document.getElementById('ce-duration').value = String(cal?.duration_minutes || 30);
        document.getElementById('ce-modality').value = cal?.modality || 'choice';
        document.getElementById('ce-interval').value = String(cal?.slot_interval || 30);
        document.getElementById('ce-host-name').value = cal?.host_name || window.currentUser?.companyName || window.currentUser?.name || '';
        document.getElementById('ce-host-email').value = cal?.host_email || window.currentUser?.email || '';
        document.getElementById('ce-meeting-url').value = cal?.meeting_url || '';
        document.getElementById('ce-location').value = cal?.location || '';
        document.getElementById('ce-start-hour').value = cal?.start_hour || '09:30';
        document.getElementById('ce-end-hour').value = cal?.end_hour || '19:00';
        document.getElementById('ce-timezone').value = cal?.timezone || 'Europe/Madrid';
        document.getElementById('ce-calendly-url').value = cal?.calendly_url || '';
        document.getElementById('ce-active').checked = cal ? cal.is_active !== false : true;

        const daysSet = new Set((Array.isArray(cal?.working_days) ? cal.working_days : [1, 2, 3, 4, 5]).map(Number));
        document.querySelectorAll('.ce-day-chk').forEach((chk) => {
            chk.checked = daysSet.has(Number(chk.value));
        });

        document.getElementById('modal-cal-editor').classList.remove('hidden');
        if (typeof lucide !== 'undefined') lucide.createIcons();
    },

    closeCalendarModal() {
        document.getElementById('modal-cal-editor')?.classList.add('hidden');
    },

    async saveCalendar(e) {
        e.preventDefault();
        const errBox = document.getElementById('ce-error');
        errBox.classList.add('hidden');

        const id = document.getElementById('ce-id').value;
        const working_days = Array.from(document.querySelectorAll('.ce-day-chk:checked')).map((c) => Number(c.value));
        if (working_days.length === 0) {
            errBox.textContent = 'Selecciona al menos un día laborable.';
            errBox.classList.remove('hidden');
            return;
        }

        const payload = {
            name: document.getElementById('ce-name').value.trim(),
            slug: document.getElementById('ce-slug').value.trim(),
            description: document.getElementById('ce-desc').value.trim(),
            duration_minutes: Number(document.getElementById('ce-duration').value) || 30,
            modality: document.getElementById('ce-modality').value,
            slot_interval: Number(document.getElementById('ce-interval').value) || 30,
            host_name: document.getElementById('ce-host-name').value.trim(),
            host_email: document.getElementById('ce-host-email').value.trim(),
            meeting_url: document.getElementById('ce-meeting-url').value.trim(),
            location: document.getElementById('ce-location').value.trim(),
            start_hour: document.getElementById('ce-start-hour').value,
            end_hour: document.getElementById('ce-end-hour').value,
            timezone: document.getElementById('ce-timezone').value,
            calendly_url: document.getElementById('ce-calendly-url').value.trim(),
            working_days,
            is_active: document.getElementById('ce-active').checked
        };

        const btn = document.getElementById('btn-ce-save');
        btn.disabled = true;
        btn.textContent = 'Guardando...';

        try {
            const url = id ? `/api/calendar/my/calendars/${encodeURIComponent(id)}` : '/api/calendar/my/calendars';
            const res = await fetch(url, {
                method: id ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                errBox.textContent = data.error || 'No se pudo guardar el calendario.';
                errBox.classList.remove('hidden');
                return;
            }
            this.closeCalendarModal();
            this.toast(id ? 'Calendario actualizado' : 'Calendario creado');
            await this.load();
        } catch (err) {
            errBox.textContent = 'Error de conexión al guardar.';
            errBox.classList.remove('hidden');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Guardar Calendario';
        }
    },

    async deleteCalendar(id) {
        if (!confirm('¿Seguro que deseas eliminar este calendario y sus citas asociadas?')) return;
        try {
            const res = await fetch(`/api/calendar/my/calendars/${encodeURIComponent(id)}`, { method: 'DELETE' });
            const data = await res.json();
            if (!data.success) {
                alert(data.error || 'No se pudo eliminar.');
                return;
            }
            this.toast('Calendario eliminado');
            await this.load();
        } catch (err) {
            alert('Error de conexión.');
        }
    },

    openAppointmentModal() {
        document.getElementById('ap-error').classList.add('hidden');
        const calSel = document.getElementById('ap-calendar');
        calSel.innerHTML = this.calendars.map((c) => `<option value="${this.esc(c.id)}">${this.esc(c.name)}</option>`).join('');

        const leadSel = document.getElementById('ap-lead');
        const leads = (typeof Store !== 'undefined' && Array.isArray(Store.leads)) ? Store.leads : [];
        leadSel.innerHTML = '<option value="">— Escribir datos manualmente —</option>' +
            leads.slice(0, 100).map((l) => `<option value="${this.esc(l.id)}">${this.esc(l.name)} (${this.esc(l.phone || l.email || l.id)})</option>`).join('');

        document.getElementById('ap-name').value = '';
        document.getElementById('ap-email').value = '';
        document.getElementById('ap-phone').value = '';
        document.getElementById('ap-date').value = this.todayYmd();
        document.getElementById('ap-time').value = '11:00';
        document.getElementById('ap-notes').value = '';
        document.getElementById('ap-send-email').checked = true;

        document.getElementById('modal-apt-create').classList.remove('hidden');
        if (typeof lucide !== 'undefined') lucide.createIcons();
    },

    closeAppointmentModal() {
        document.getElementById('modal-apt-create')?.classList.add('hidden');
    },

    onSelectLeadForApt(leadId) {
        if (!leadId || typeof Store === 'undefined') return;
        const lead = Store.leads.find((l) => l.id === leadId);
        if (!lead) return;
        document.getElementById('ap-name').value = lead.name || '';
        document.getElementById('ap-email').value = lead.email || '';
        document.getElementById('ap-phone').value = lead.phone || '';
    },

    async saveManualAppointment(e) {
        e.preventDefault();
        const errBox = document.getElementById('ap-error');
        errBox.classList.add('hidden');

        const btn = document.getElementById('btn-ap-save');
        btn.disabled = true;
        btn.textContent = 'Guardando...';

        try {
            const payload = {
                calendar_id: document.getElementById('ap-calendar').value,
                lead_id: document.getElementById('ap-lead').value || null,
                guest_name: document.getElementById('ap-name').value.trim(),
                guest_email: document.getElementById('ap-email').value.trim(),
                guest_phone: document.getElementById('ap-phone').value.trim(),
                appointment_date: document.getElementById('ap-date').value,
                appointment_time: document.getElementById('ap-time').value,
                modality: document.getElementById('ap-modality').value,
                notes: document.getElementById('ap-notes').value.trim(),
                sendEmail: document.getElementById('ap-send-email').checked
            };

            const res = await fetch('/api/calendar/my/appointments', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                errBox.textContent = data.error || 'No se pudo guardar la cita.';
                errBox.classList.remove('hidden');
                return;
            }
            this.closeAppointmentModal();
            this.toast('Cita agendada correctamente');
            await this.load();
        } catch (err) {
            errBox.textContent = 'Error de conexión al guardar la cita.';
            errBox.classList.remove('hidden');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Guardar Cita';
        }
    },

    async setAppointmentStatus(id, status) {
        try {
            const res = await fetch(`/api/calendar/my/appointments/${encodeURIComponent(id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status })
            });
            const data = await res.json();
            if (data.success) {
                this.toast(status === 'completed' ? 'Cita marcada como completada' : 'Cita cancelada');
                await this.load();
            }
        } catch (err) {}
    },

    async deleteAppointment(id) {
        if (!confirm('¿Eliminar esta cita de forma permanente?')) return;
        try {
            const res = await fetch(`/api/calendar/my/appointments/${encodeURIComponent(id)}`, { method: 'DELETE' });
            const data = await res.json();
            if (data.success) {
                this.toast('Cita eliminada');
                await this.load();
            }
        } catch (err) {}
    }
};