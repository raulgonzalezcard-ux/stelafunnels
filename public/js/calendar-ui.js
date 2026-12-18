const CalendarUI = {
    calendars: [],
    appointments: [],
    supportCalendar: null,
    viewMode: 'month',
    calendarFilter: 'all',
    statusFilter: 'upcoming',
    selectedDate: '',
    viewYear: new Date().getFullYear(),
    viewMonth: new Date().getMonth(),
    activeDetailId: null,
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

    copyCalendarUrl(url) {
        if (!url) return;
        if (typeof App !== 'undefined' && typeof App.copyText === 'function') {
            App.copyText(url, 'Enlace de calendario copiado');
        } else if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(() => this.toast('Enlace de calendario copiado')).catch(() => prompt('Copia este enlace:', url));
        } else {
            prompt('Copia este enlace:', url);
        }
    },

    toYmd(date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    },

    todayYmd() {
        return this.toYmd(new Date());
    },

    parseYmd(ymd) {
        if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(String(ymd))) {
            const now = new Date();
            return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
        }
        const [y, m, d] = String(ymd).split('-').map(Number);
        return new Date(y, m - 1, d, 12, 0, 0);
    },

    addDays(date, days) {
        const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0);
        copy.setDate(copy.getDate() + days);
        return copy;
    },

    getMondayOf(date) {
        const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0);
        const offset = (copy.getDay() + 6) % 7;
        copy.setDate(copy.getDate() - offset);
        return copy;
    },

    formatLongDate(ymd) {
        const dt = this.parseYmd(ymd);
        const text = dt.toLocaleDateString('es-ES', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric'
        });
        return text.charAt(0).toUpperCase() + text.slice(1);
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

    modalityIcon(mod) {
        if (mod === 'phone') return 'phone';
        if (mod === 'in_person') return 'map-pin';
        return 'video';
    },

    statusBadge(status) {
        if (status === 'completed') return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Completada</span>';
        if (status === 'cancelled') return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">Cancelada</span>';
        if (status === 'no_show') return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">No asistió</span>';
        return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">Confirmada</span>';
    },

    statusChipClass(status) {
        if (status === 'completed') return 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100';
        if (status === 'cancelled') return 'bg-rose-50 text-rose-700 border-rose-200 line-through opacity-75 hover:opacity-100';
        if (status === 'no_show') return 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100';
        return 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100';
    },

    cleanPhoneWa(phone) {
        return String(phone || '').replace(/[^0-9]/g, '');
    },

    ensureLayout() {
        const container = document.getElementById('view-calendar');
        if (!container || this.initialized) return;

        if (!this.selectedDate) {
            const now = new Date();
            this.selectedDate = this.toYmd(now);
            this.viewYear = now.getFullYear();
            this.viewMonth = now.getMonth();
        }

        container.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 class="text-xl font-extrabold text-slate-950 tracking-tight">Calendario y Citas</h2>
                    <p class="text-xs text-slate-500 mt-0.5">Visualiza tu agenda por mes, semana o lista, comparte enlaces tipo Calendly y haz clic en cualquier día para agendar.</p>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                    <button type="button" onclick="CalendarUI.openSupportBooking()" class="bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-extrabold px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition-all">
                        <i data-lucide="headphones" class="w-3.5 h-3.5"></i> Agendar Soporte Técnico
                    </button>
                    <button type="button" onclick="CalendarUI.openAppointmentModal(CalendarUI.selectedDate)" class="bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-xs font-bold px-3.5 py-2 rounded-xl shadow-sm flex items-center gap-1.5 transition-all">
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

            <!-- CALENDARIO VISUAL INTERACTIVO (MES / SEMANA / LISTA) -->
            <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <!-- Barra superior de navegación y vistas -->
                <div class="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                    <div class="flex flex-wrap items-center gap-2">
                        <div class="flex items-center bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                            <button type="button" onclick="CalendarUI.navigatePeriod(-1)" title="Anterior" class="p-2 hover:bg-slate-100 text-slate-600 transition-colors">
                                <i data-lucide="chevron-left" class="w-4 h-4"></i>
                            </button>
                            <button type="button" onclick="CalendarUI.goToday()" class="px-3 py-1.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100 border-x border-slate-200 transition-colors">
                                Hoy
                            </button>
                            <button type="button" onclick="CalendarUI.navigatePeriod(1)" title="Siguiente" class="p-2 hover:bg-slate-100 text-slate-600 transition-colors">
                                <i data-lucide="chevron-right" class="w-4 h-4"></i>
                            </button>
                        </div>
                        <h3 id="cal-period-title" class="text-sm sm:text-base font-extrabold text-slate-900 capitalize pl-1">Diciembre 2026</h3>
                    </div>

                    <div class="flex flex-wrap items-center gap-2.5">
                        <select id="cal-filter-select" onchange="CalendarUI.setCalendarFilter(this.value)"
                            class="text-xs font-bold bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-700 outline-none focus:border-slate-500 max-w-[220px]">
                            <option value="all">Todos los calendarios</option>
                        </select>

                        <div class="flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl border border-slate-200">
                            <button type="button" id="cal-view-month" onclick="CalendarUI.setViewMode('month')" class="px-3 py-1.5 rounded-lg text-xs font-extrabold bg-white text-slate-900 shadow-sm transition-all">Mes</button>
                            <button type="button" id="cal-view-week" onclick="CalendarUI.setViewMode('week')" class="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 transition-all">Semana</button>
                            <button type="button" id="cal-view-list" onclick="CalendarUI.setViewMode('list')" class="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 transition-all">Lista</button>
                        </div>
                    </div>
                </div>

                <!-- VISTA 1: MES + PANEL LATERAL DEL DÍA -->
                <div id="cal-pane-month" class="grid grid-cols-1 lg:grid-cols-12">
                    <div class="lg:col-span-8 p-3 sm:p-4 border-b lg:border-b-0 lg:border-r border-slate-200 overflow-x-auto custom-scrollbar">
                        <div class="min-w-[540px]">
                            <div class="grid grid-cols-7 gap-1.5 text-center text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-2">
                                <div>Lun</div><div>Mar</div><div>Mié</div><div>Jue</div><div>Vie</div><div>Sáb</div><div>Dom</div>
                            </div>
                            <div id="cal-month-grid" class="grid grid-cols-7 gap-1.5"></div>
                        </div>
                        <div class="flex flex-wrap items-center gap-4 pt-3 mt-3 border-t border-slate-100 text-[10px] font-bold text-slate-500">
                            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-blue-500"></span> Confirmada</span>
                            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span> Completada</span>
                            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-amber-500"></span> No asistió</span>
                            <span class="inline-flex items-center gap-1.5"><span class="w-2.5 h-2.5 rounded-full bg-rose-400"></span> Cancelada</span>
                            <span class="ml-auto text-slate-400 font-semibold hidden sm:inline">Haz clic en un día para ver su agenda o en + para crear cita</span>
                        </div>
                    </div>

                    <!-- Panel lateral derecho: Agenda del día seleccionado -->
                    <aside id="cal-day-panel" class="lg:col-span-4 p-4 sm:p-5 bg-slate-50/60 flex flex-col gap-3 min-h-[320px]">
                        <div class="flex items-start justify-between gap-2 pb-3 border-b border-slate-200">
                            <div class="min-w-0">
                                <span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Agenda del Día</span>
                                <h4 id="cal-day-panel-title" class="text-sm font-extrabold text-slate-900 mt-0.5 truncate">—</h4>
                                <p id="cal-day-panel-count" class="text-[11px] text-slate-500 mt-0.5">0 citas</p>
                            </div>
                            <button type="button" onclick="CalendarUI.openAppointmentModal(CalendarUI.selectedDate)" class="shrink-0 stela-btn-primary text-[11px] font-extrabold px-3 py-1.5 rounded-xl shadow-sm inline-flex items-center gap-1">
                                <i data-lucide="plus" class="w-3.5 h-3.5"></i> Cita
                            </button>
                        </div>
                        <div id="cal-day-panel-list" class="space-y-2.5 flex-1 overflow-y-auto custom-scrollbar max-h-[520px] pr-0.5"></div>
                    </aside>
                </div>

                <!-- VISTA 2: SEMANA (7 COLUMNAS) -->
                <div id="cal-pane-week" class="hidden p-4 overflow-x-auto custom-scrollbar">
                    <div id="cal-week-grid" class="grid grid-cols-7 gap-2.5 min-w-[880px]"></div>
                </div>

                <!-- VISTA 3: LISTA / TABLA CON BUSCADOR -->
                <div id="cal-pane-list" class="hidden">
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
            </div>

            <!-- ENLACES DE RESERVA DEL CLIENTE -->
            <div class="space-y-3 pt-1">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-500">Mis Enlaces de Reserva (Estilo Calendly)</h3>
                    <span class="text-[11px] text-slate-400">Comparte el enlace por WhatsApp o vincúlalo a tus Landing Pages</span>
                </div>
                <div id="cal-calendars-grid" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"></div>
            </div>

            <!-- MODAL DETALLE DE CITA -->
            <div id="modal-apt-detail" onclick="if(event.target === this) CalendarUI.closeAptDetailModal()" class="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[108] hidden flex items-center justify-center p-4">
                <div class="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden text-left">
                    <div class="p-4 border-b border-slate-100 stela-login-visual text-white flex items-start justify-between gap-3">
                        <div class="min-w-0">
                            <span id="ad-status-pill" class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/15 border border-white/20 mb-1.5">Confirmada</span>
                            <h3 id="ad-guest-name" class="text-base font-extrabold truncate">Cliente</h3>
                            <p id="ad-cal-name" class="text-[11px] text-white/75 truncate mt-0.5">Calendario</p>
                        </div>
                        <button type="button" onclick="CalendarUI.closeAptDetailModal()" class="p-1 rounded-lg hover:bg-white/15 text-white/80 hover:text-white"><i data-lucide="x" class="w-4 h-4"></i></button>
                    </div>
                    <div id="ad-body" class="p-5 space-y-4 text-xs"></div>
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

                        <div class="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200 space-y-1.5">
                            <label class="block text-[10px] font-extrabold uppercase tracking-wider text-sky-900">Enlace Calendly Externo (Opcional · Modo Híbrido)</label>
                            <input type="url" id="ce-calendly-url" placeholder="https://calendly.com/tu-empresa/reunion (vacío = nativo)" class="w-full bg-white border border-sky-200 rounded-xl p-2.5 font-mono text-[11px] outline-none focus:border-sky-500">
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

            if (this.calendarFilter !== 'all' && !this.calendars.some((c) => c.id === this.calendarFilter)) {
                this.calendarFilter = 'all';
            }

            this.renderKpis();
            this.populateCalendarFilter();
            this.renderActiveView();
            this.renderCalendars();

            if (this.activeDetailId) {
                const stillExists = this.appointments.find((a) => a.id === this.activeDetailId);
                if (stillExists) this.renderAptDetailContent(stillExists);
                else this.closeAptDetailModal();
            }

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

    populateCalendarFilter() {
        const sel = document.getElementById('cal-filter-select');
        if (!sel) return;
        const opts = ['<option value="all">Todos los calendarios</option>'].concat(
            this.calendars.map((c) => `<option value="${this.esc(c.id)}">${this.esc(c.name)}</option>`)
        );
        sel.innerHTML = opts.join('');
        sel.value = this.calendarFilter;
    },

    getScopedAppointments() {
        return this.calendarFilter === 'all'
            ? this.appointments
            : this.appointments.filter((a) => a.calendar_id === this.calendarFilter);
    },

    setCalendarFilter(calId) {
        this.calendarFilter = calId || 'all';
        this.renderActiveView();
    },

    setViewMode(mode) {
        if (!['month', 'week', 'list'].includes(mode)) return;
        this.viewMode = mode;

        ['month', 'week', 'list'].forEach((m) => {
            const pane = document.getElementById(`cal-pane-${m}`);
            const btn = document.getElementById(`cal-view-${m}`);
            if (pane) pane.classList.toggle('hidden', m !== mode);
            if (btn) {
                btn.className = m === mode
                    ? 'px-3 py-1.5 rounded-lg text-xs font-extrabold bg-white text-slate-900 shadow-sm transition-all'
                    : 'px-3 py-1.5 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 transition-all';
            }
        });

        this.renderActiveView();
        if (typeof lucide !== 'undefined') lucide.createIcons();
    },

    navigatePeriod(delta) {
        if (this.viewMode === 'week') {
            const nextDate = this.addDays(this.parseYmd(this.selectedDate), delta * 7);
            this.selectedDate = this.toYmd(nextDate);
            this.viewYear = nextDate.getFullYear();
            this.viewMonth = nextDate.getMonth();
        } else {
            this.viewMonth += delta;
            if (this.viewMonth < 0) {
                this.viewMonth = 11;
                this.viewYear--;
            } else if (this.viewMonth > 11) {
                this.viewMonth = 0;
                this.viewYear++;
            }
            const daysInTarget = new Date(this.viewYear, this.viewMonth + 1, 0).getDate();
            const currentDay = Math.min(this.parseYmd(this.selectedDate).getDate(), daysInTarget);
            this.selectedDate = this.toYmd(new Date(this.viewYear, this.viewMonth, currentDay, 12, 0, 0));
        }
        this.renderActiveView();
        if (typeof lucide !== 'undefined') lucide.createIcons();
    },

    goToday() {
        const now = new Date();
        this.selectedDate = this.toYmd(now);
        this.viewYear = now.getFullYear();
        this.viewMonth = now.getMonth();
        this.renderActiveView();
        if (typeof lucide !== 'undefined') lucide.createIcons();
    },

    selectDate(ymd) {
        this.selectedDate = ymd;
        const dt = this.parseYmd(ymd);
        this.viewYear = dt.getFullYear();
        this.viewMonth = dt.getMonth();
        this.renderActiveView();
        if (typeof lucide !== 'undefined') lucide.createIcons();
    },

    renderActiveView() {
        this.updatePeriodTitle();
        if (this.viewMode === 'month') {
            this.renderMonthView();
            this.renderDayAgendaPanel();
        } else if (this.viewMode === 'week') {
            this.renderWeekView();
        } else {
            this.renderAppointments();
        }
    },

    updatePeriodTitle() {
        const titleEl = document.getElementById('cal-period-title');
        if (!titleEl) return;

        if (this.viewMode === 'week') {
            const mon = this.getMondayOf(this.parseYmd(this.selectedDate));
            const sun = this.addDays(mon, 6);
            const sTxt = mon.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
            const eTxt = sun.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
            titleEl.textContent = `${sTxt} — ${eTxt}`;
        } else {
            const first = new Date(this.viewYear, this.viewMonth, 1, 12, 0, 0);
            titleEl.textContent = first.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
        }
    },

    groupByDate(apts) {
        const map = {};
        for (const a of apts) {
            const key = a.appointment_date || '';
            if (!key) continue;
            if (!map[key]) map[key] = [];
            map[key].push(a);
        }
        Object.keys(map).forEach((k) => {
            map[k].sort((a, b) => String(a.appointment_time || '').localeCompare(String(b.appointment_time || '')));
        });
        return map;
    },

    renderMonthView() {
        const grid = document.getElementById('cal-month-grid');
        if (!grid) return;

        const scoped = this.getScopedAppointments();
        const byDate = this.groupByDate(scoped);
        const todayYmd = this.todayYmd();

        const firstOfMonth = new Date(this.viewYear, this.viewMonth, 1, 12, 0, 0);
        const startOffset = (firstOfMonth.getDay() + 6) % 7;
        const daysInMonth = new Date(this.viewYear, this.viewMonth + 1, 0).getDate();
        const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

        const cells = [];
        for (let i = 0; i < totalCells; i++) {
            const cellDate = new Date(this.viewYear, this.viewMonth, 1 - startOffset + i, 12, 0, 0);
            const ymd = this.toYmd(cellDate);
            const inMonth = cellDate.getMonth() === this.viewMonth;
            const isToday = ymd === todayYmd;
            const isSelected = ymd === this.selectedDate;
            const dayApts = byDate[ymd] || [];

            const dayNumCls = isToday
                ? 'w-6 h-6 rounded-full stela-btn-primary text-[11px] font-black flex items-center justify-center shadow-sm'
                : `text-xs font-extrabold ${inMonth ? 'text-slate-800' : 'text-slate-300'}`;

            const cellBgCls = isSelected
                ? 'bg-blue-50/50 border-blue-400 ring-1 ring-blue-300/60'
                : (inMonth ? 'bg-white border-slate-200 hover:border-slate-300' : 'bg-slate-50/70 border-slate-100');

            const visibleApts = dayApts.slice(0, 3);
            const overflowCount = dayApts.length - visibleApts.length;

            const chipsHtml = visibleApts.map((a) => `
                <button type="button" data-id="${this.esc(a.id)}"
                    onclick="event.stopPropagation(); CalendarUI.openAptDetailModal(this.dataset.id)"
                    class="w-full text-left px-1.5 py-0.5 rounded-md border text-[10px] font-bold truncate transition-all ${this.statusChipClass(a.status)}"
                    title="${this.esc(a.appointment_time)} · ${this.esc(a.guest_name)} (${this.esc(a.calendar_name || '')})">
                    <span class="font-mono">${this.esc(a.appointment_time)}</span> ${this.esc(a.guest_name)}
                </button>
            `).join('');

            const moreHtml = overflowCount > 0
                ? `<button type="button" data-date="${ymd}" onclick="event.stopPropagation(); CalendarUI.selectDate(this.dataset.date)" class="text-[10px] font-extrabold text-blue-600 hover:underline px-1">+${overflowCount} más</button>`
                : '';

            cells.push(`
                <div data-date="${ymd}"
                     onclick="CalendarUI.selectDate(this.dataset.date)"
                     ondblclick="CalendarUI.openAppointmentModal(this.dataset.date)"
                     class="group relative min-h-[96px] sm:min-h-[108px] rounded-xl border p-1.5 flex flex-col gap-1 cursor-pointer transition-all ${cellBgCls}">
                    <div class="flex items-center justify-between gap-1">
                        <span class="${dayNumCls}">${cellDate.getDate()}</span>
                        <button type="button" data-date="${ymd}"
                            onclick="event.stopPropagation(); CalendarUI.openAppointmentModal(this.dataset.date)"
                            title="Agendar cita este día"
                            class="opacity-0 group-hover:opacity-100 focus:opacity-100 w-5 h-5 rounded-md bg-slate-100 hover:bg-slate-900 hover:text-white text-slate-500 flex items-center justify-center text-xs font-black transition-all">
                            +
                        </button>
                    </div>
                    <div class="space-y-1 flex-1 min-w-0">
                        ${chipsHtml}
                        ${moreHtml}
                    </div>
                </div>
            `);
        }

        grid.innerHTML = cells.join('');
    },

    renderDayAgendaPanel() {
        const titleEl = document.getElementById('cal-day-panel-title');
        const countEl = document.getElementById('cal-day-panel-count');
        const listEl = document.getElementById('cal-day-panel-list');
        if (!titleEl || !countEl || !listEl) return;

        const scoped = this.getScopedAppointments();
        const dayApts = scoped
            .filter((a) => a.appointment_date === this.selectedDate)
            .sort((a, b) => String(a.appointment_time || '').localeCompare(String(b.appointment_time || '')));

        titleEl.textContent = this.formatLongDate(this.selectedDate);
        countEl.textContent = `${dayApts.length} cita${dayApts.length === 1 ? '' : 's'} programada${dayApts.length === 1 ? '' : 's'}`;

        if (dayApts.length === 0) {
            listEl.innerHTML = `
                <div class="p-6 rounded-2xl border border-dashed border-slate-300 bg-white text-center space-y-2.5 my-4">
                    <div class="w-10 h-10 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                        <i data-lucide="calendar-plus" class="w-5 h-5"></i>
                    </div>
                    <p class="text-xs font-bold text-slate-700">Día despejado</p>
                    <p class="text-[11px] text-slate-400">No hay citas registradas para esta fecha.</p>
                    <button type="button" data-date="${this.selectedDate}" onclick="CalendarUI.openAppointmentModal(this.dataset.date)" class="stela-btn-primary text-[11px] font-extrabold px-3.5 py-2 rounded-xl shadow-sm">
                        + Agendar cita este día
                    </button>
                </div>
            `;
            return;
        }

        listEl.innerHTML = dayApts.map((a) => {
            const waNum = this.cleanPhoneWa(a.guest_phone);
            return `
                <div data-id="${this.esc(a.id)}" onclick="CalendarUI.openAptDetailModal(this.dataset.id)"
                    class="bg-white rounded-xl border border-slate-200 hover:border-slate-400 shadow-sm p-3.5 space-y-2.5 cursor-pointer transition-all">
                    <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                            <div class="flex items-center gap-2 flex-wrap">
                                <span class="font-mono text-xs font-black stela-text-soft">${this.esc(a.appointment_time)}</span>
                                <span class="text-[10px] font-bold text-slate-400">${a.duration_minutes || 30} min</span>
                            </div>
                            <h5 class="text-xs font-extrabold text-slate-900 truncate mt-0.5">${this.esc(a.guest_name)}</h5>
                            <p class="text-[10px] font-semibold text-slate-500 truncate">${this.esc(a.calendar_name || 'Calendario')} · ${this.esc(this.modalityLabel(a.modality))}</p>
                        </div>
                        ${this.statusBadge(a.status)}
                    </div>

                    ${a.notes ? `<p class="text-[11px] text-slate-500 line-clamp-2 bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100">${this.esc(a.notes)}</p>` : ''}

                    <div class="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-100" onclick="event.stopPropagation()">
                        <div class="flex items-center gap-1.5">
                            ${waNum ? `<a href="https://wa.me/${waNum}" target="_blank" rel="noopener" title="WhatsApp" class="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold hover:bg-emerald-100">WA</a>` : ''}
                            ${a.lead_id ? `<button type="button" data-lead-id="${this.esc(a.lead_id)}" onclick="CalendarUI.openLead(this.dataset.leadId)" class="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-[10px] font-bold hover:bg-slate-200">Ficha</button>` : ''}
                            ${a.googleCalendarUrl ? `<a href="${this.esc(a.googleCalendarUrl)}" target="_blank" rel="noopener" class="px-2 py-1 rounded-lg bg-blue-50 text-blue-700 text-[10px] font-bold hover:bg-blue-100">G. Cal</a>` : ''}
                        </div>
                        <div class="flex items-center gap-1.5">
                            ${a.status === 'confirmed' ? `<button type="button" data-id="${this.esc(a.id)}" data-status="completed" onclick="CalendarUI.setAppointmentStatus(this.dataset.id, this.dataset.status)" title="Completar" class="px-2 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-bold hover:bg-emerald-700">✓</button>` : ''}
                            ${a.status === 'confirmed' ? `<button type="button" data-id="${this.esc(a.id)}" data-status="cancelled" onclick="CalendarUI.setAppointmentStatus(this.dataset.id, this.dataset.status)" title="Cancelar" class="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 text-[10px] font-bold hover:bg-rose-100">✕</button>` : ''}
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    },

    renderWeekView() {
        const grid = document.getElementById('cal-week-grid');
        if (!grid) return;

        const scoped = this.getScopedAppointments();
        const byDate = this.groupByDate(scoped);
        const todayYmd = this.todayYmd();
        const monday = this.getMondayOf(this.parseYmd(this.selectedDate));
        const dayNames = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

        grid.innerHTML = dayNames.map((label, idx) => {
            const dt = this.addDays(monday, idx);
            const ymd = this.toYmd(dt);
            const isToday = ymd === todayYmd;
            const isSelected = ymd === this.selectedDate;
            const list = byDate[ymd] || [];

            const cards = list.map((a) => `
                <button type="button" data-id="${this.esc(a.id)}" onclick="CalendarUI.openAptDetailModal(this.dataset.id)"
                    class="w-full text-left p-2.5 rounded-xl border transition-all space-y-1 ${this.statusChipClass(a.status)}">
                    <div class="flex items-center justify-between gap-1 text-[10px] font-mono font-black">
                        <span>${this.esc(a.appointment_time)}</span>
                        <span class="opacity-70">${a.duration_minutes || 30}m</span>
                    </div>
                    <p class="text-[11px] font-extrabold leading-tight line-clamp-2">${this.esc(a.guest_name)}</p>
                    <p class="text-[10px] opacity-75 truncate">${this.esc(this.modalityLabel(a.modality))}</p>
                </button>
            `).join('');

            return `
                <div class="rounded-2xl border ${isSelected ? 'border-blue-400 bg-blue-50/25' : 'border-slate-200 bg-slate-50/50'} flex flex-col min-h-[280px] overflow-hidden">
                    <div class="px-3 py-2.5 border-b border-slate-200 bg-white flex items-center justify-between">
                        <button type="button" data-date="${ymd}" onclick="CalendarUI.selectDate(this.dataset.date)" class="text-left">
                            <span class="block text-[10px] font-extrabold uppercase text-slate-400">${label}</span>
                            <span class="inline-flex items-center justify-center ${isToday ? 'w-6 h-6 rounded-full stela-btn-primary text-xs font-black mt-0.5' : 'text-sm font-black text-slate-900'}">${dt.getDate()}</span>
                        </button>
                        <button type="button" data-date="${ymd}" onclick="CalendarUI.openAppointmentModal(this.dataset.date)" title="Nueva cita"
                            class="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-900 hover:text-white text-slate-600 text-xs font-black flex items-center justify-center transition-colors">
                            +
                        </button>
                    </div>
                    <div class="p-2 space-y-2 flex-1">
                        ${cards || '<div class="py-8 text-center text-[10px] text-slate-400">Sin citas</div>'}
                    </div>
                </div>
            `;
        }).join('');
    },

    openAptDetailModal(id) {
        const apt = this.appointments.find((a) => a.id === id);
        if (!apt) return;
        this.activeDetailId = id;
        this.selectedDate = apt.appointment_date || this.selectedDate;
        this.renderAptDetailContent(apt);
        document.getElementById('modal-apt-detail')?.classList.remove('hidden');
        if (typeof lucide !== 'undefined') lucide.createIcons();
    },

    renderAptDetailContent(a) {
        const statusMap = {
            confirmed: 'Confirmada',
            completed: 'Completada',
            cancelled: 'Cancelada',
            no_show: 'No asistió'
        };
        const pill = document.getElementById('ad-status-pill');
        if (pill) pill.textContent = statusMap[a.status] || 'Confirmada';
        document.getElementById('ad-guest-name').textContent = a.guest_name || 'Cliente';
        document.getElementById('ad-cal-name').textContent = a.calendar_name || 'Calendario';

        const waNum = this.cleanPhoneWa(a.guest_phone);
        const body = document.getElementById('ad-body');
        if (!body) return;

        body.innerHTML = `
            <div class="grid grid-cols-2 gap-2.5">
                <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p class="text-[10px] font-bold uppercase text-slate-400">Fecha</p>
                    <p class="font-extrabold text-slate-900 mt-0.5">${this.esc(a.appointment_date)}</p>
                </div>
                <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p class="text-[10px] font-bold uppercase text-slate-400">Hora y Duración</p>
                    <p class="font-extrabold stela-text-soft mt-0.5">${this.esc(a.appointment_time)} · ${a.duration_minutes || 30} min</p>
                </div>
            </div>

            <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div><strong>Modalidad:</strong> ${this.esc(this.modalityLabel(a.modality))}</div>
                <div><strong>Teléfono:</strong> ${a.guest_phone ? this.esc(a.guest_phone) : '—'}</div>
                <div><strong>Correo:</strong> ${a.guest_email ? `<a href="mailto:${this.esc(a.guest_email)}" class="text-blue-600 hover:underline">${this.esc(a.guest_email)}</a>` : '—'}</div>
                ${a.guest_company ? `<div><strong>Empresa:</strong> ${this.esc(a.guest_company)}</div>` : ''}
                ${a.notes ? `<div class="pt-1.5 border-t border-slate-200"><strong>Notas:</strong><p class="text-slate-600 whitespace-pre-line mt-0.5">${this.esc(a.notes)}</p></div>` : ''}
            </div>

            <div class="flex flex-wrap items-center gap-2">
                ${waNum ? `<a href="https://wa.me/${waNum}" target="_blank" rel="noopener" class="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5"><i data-lucide="message-circle" class="w-3.5 h-3.5"></i> WhatsApp</a>` : ''}
                ${a.lead_id ? `<button type="button" data-lead-id="${this.esc(a.lead_id)}" onclick="CalendarUI.closeAptDetailModal(); CalendarUI.openLead(this.dataset.leadId)" class="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold inline-flex items-center gap-1.5"><i data-lucide="user" class="w-3.5 h-3.5"></i> Ver Ficha CRM</button>` : ''}
                ${a.googleCalendarUrl ? `<a href="${this.esc(a.googleCalendarUrl)}" target="_blank" rel="noopener" class="px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-bold inline-flex items-center gap-1.5"><i data-lucide="calendar-plus" class="w-3.5 h-3.5"></i> Google Cal</a>` : ''}
                ${a.icsUrl ? `<a href="${this.esc(a.icsUrl)}" target="_blank" rel="noopener" class="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold">.ICS</a>` : ''}
            </div>

            <div class="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <button type="button" data-id="${this.esc(a.id)}" onclick="CalendarUI.deleteAppointment(this.dataset.id)" class="text-rose-600 hover:bg-rose-50 px-3 py-1.5 rounded-xl font-bold">Eliminar</button>
                <div class="flex flex-wrap items-center gap-1.5">
                    ${a.status !== 'completed' ? `<button type="button" data-id="${this.esc(a.id)}" data-status="completed" onclick="CalendarUI.setAppointmentStatus(this.dataset.id, this.dataset.status)" class="px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold">Completar</button>` : ''}
                    ${a.status !== 'no_show' && a.status === 'confirmed' ? `<button type="button" data-id="${this.esc(a.id)}" data-status="no_show" onclick="CalendarUI.setAppointmentStatus(this.dataset.id, this.dataset.status)" class="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold">No asistió</button>` : ''}
                    ${a.status !== 'cancelled' ? `<button type="button" data-id="${this.esc(a.id)}" data-status="cancelled" onclick="CalendarUI.setAppointmentStatus(this.dataset.id, this.dataset.status)" class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold">Cancelar</button>` : `<button type="button" data-id="${this.esc(a.id)}" data-status="confirmed" onclick="CalendarUI.setAppointmentStatus(this.dataset.id, this.dataset.status)" class="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-bold">Reabrir</button>`}
                </div>
            </div>
        `;
    },

    closeAptDetailModal() {
        this.activeDetailId = null;
        document.getElementById('modal-apt-detail')?.classList.add('hidden');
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
                            <button type="button" data-url="${this.esc(url)}" onclick="CalendarUI.copyCalendarUrl(this.dataset.url)" class="text-[10px] font-extrabold text-blue-600 hover:underline shrink-0">Copiar</button>
                        </div>
                        <div class="flex items-center justify-between gap-2 text-[11px]">
                            <a href="${this.esc(url)}" target="_blank" rel="noopener" class="font-bold text-slate-700 hover:underline inline-flex items-center gap-1">
                                Abrir enlace ↗
                            </a>
                            <div class="flex items-center gap-2">
                                <button type="button" data-id="${this.esc(c.id)}" onclick="CalendarUI.openCalendarModal(this.dataset.id)" class="stela-text-soft font-bold hover:underline">Editar</button>
                                ${this.calendars.length > 1 ? `<button type="button" data-id="${this.esc(c.id)}" onclick="CalendarUI.deleteCalendar(this.dataset.id)" class="text-rose-500 font-bold hover:underline">Eliminar</button>` : ''}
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
        const scoped = this.getScopedAppointments();

        const list = scoped.filter((a) => {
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
                ? `<button type="button" data-lead-id="${this.esc(a.lead_id)}" onclick="CalendarUI.openLead(this.dataset.leadId)" class="font-bold text-slate-900 hover:underline text-left">${this.esc(a.guest_name)}</button>`
                : `<button type="button" data-id="${this.esc(a.id)}" onclick="CalendarUI.openAptDetailModal(this.dataset.id)" class="font-bold text-slate-900 hover:underline text-left">${this.esc(a.guest_name)}</button>`;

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
                        <button type="button" data-id="${this.esc(a.id)}" onclick="CalendarUI.openAptDetailModal(this.dataset.id)" class="text-slate-700 font-bold hover:underline">Detalle</button>
                        ${a.googleCalendarUrl ? `<a href="${this.esc(a.googleCalendarUrl)}" target="_blank" rel="noopener" class="text-blue-600 font-bold hover:underline">G. Calendar</a>` : ''}
                        ${a.status === 'confirmed' ? `<button type="button" data-id="${this.esc(a.id)}" data-status="completed" onclick="CalendarUI.setAppointmentStatus(this.dataset.id, this.dataset.status)" class="text-emerald-600 font-bold hover:underline">Completar</button>` : ''}
                        ${a.status === 'confirmed' ? `<button type="button" data-id="${this.esc(a.id)}" data-status="cancelled" onclick="CalendarUI.setAppointmentStatus(this.dataset.id, this.dataset.status)" class="text-amber-600 font-bold hover:underline">Cancelar</button>` : ''}
                        <button type="button" data-id="${this.esc(a.id)}" onclick="CalendarUI.deleteAppointment(this.dataset.id)" class="text-rose-500 font-bold hover:underline">Eliminar</button>
                    </td>
                </tr>
            `;
        }).join('');
    },

    async openLead(leadId) {
        if (typeof App === 'undefined') return;
        if (typeof Store !== 'undefined' && !Store.leads.some((l) => l.id === leadId)) {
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

    openAppointmentModal(prefillDate = null) {
        document.getElementById('ap-error').classList.add('hidden');
        const calSel = document.getElementById('ap-calendar');
        calSel.innerHTML = this.calendars.map((c) => `<option value="${this.esc(c.id)}">${this.esc(c.name)}</option>`).join('');
        if (this.calendarFilter !== 'all' && this.calendars.some((c) => c.id === this.calendarFilter)) {
            calSel.value = this.calendarFilter;
        }

        const leadSel = document.getElementById('ap-lead');
        const leads = (typeof Store !== 'undefined' && Array.isArray(Store.leads)) ? Store.leads : [];
        leadSel.innerHTML = '<option value="">— Escribir datos manualmente —</option>' +
            leads.slice(0, 100).map((l) => `<option value="${this.esc(l.id)}">${this.esc(l.name)} (${this.esc(l.phone || l.email || l.id)})</option>`).join('');

        document.getElementById('ap-name').value = '';
        document.getElementById('ap-email').value = '';
        document.getElementById('ap-phone').value = '';
        document.getElementById('ap-date').value = (prefillDate && /^\d{4}-\d{2}-\d{2}$/.test(prefillDate))
            ? prefillDate
            : (this.selectedDate || this.todayYmd());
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
            const targetDate = document.getElementById('ap-date').value;
            const payload = {
                calendar_id: document.getElementById('ap-calendar').value,
                lead_id: document.getElementById('ap-lead').value || null,
                guest_name: document.getElementById('ap-name').value.trim(),
                guest_email: document.getElementById('ap-email').value.trim(),
                guest_phone: document.getElementById('ap-phone').value.trim(),
                appointment_date: targetDate,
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
            if (targetDate) {
                this.selectedDate = targetDate;
                const dt = this.parseYmd(targetDate);
                this.viewYear = dt.getFullYear();
                this.viewMonth = dt.getMonth();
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
                const msg = status === 'completed'
                    ? 'Cita marcada como completada'
                    : (status === 'cancelled' ? 'Cita cancelada' : 'Estado de cita actualizado');
                this.toast(msg);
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
                if (this.activeDetailId === id) this.closeAptDetailModal();
                this.toast('Cita eliminada');
                await this.load();
            }
        } catch (err) {}
    }
};