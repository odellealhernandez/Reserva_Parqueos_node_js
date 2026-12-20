const cron = require('node-cron');
const https = require('https');
const { Reservation, User, ParkingSpace, SystemConfig, CalendarException } = require('../models');
const emailService = require('./emailService');
const { Op } = require('sequelize');

// Registro en memoria de avisos enviados para evitar duplicados en cada ciclo cron
const notifiedReminders = new Set();

/**
 * Obtiene la fecha actual en Costa Rica (UTC-6) en formato YYYY-MM-DD
 */
function getCostaRicaToday() {
    try {
        const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' });
        return formatter.format(new Date());
    } catch (_) {
        const d = new Date(Date.now() - 6 * 3600 * 1000);
        return d.toISOString().split('T')[0];
    }
}

/**
 * Convierte fecha (YYYY-MM-DD) y hora (HH:MM o HH:MM:SS) a timestamp UTC
 * garantizando la interpretación en la zona horaria de Costa Rica (UTC-6).
 */
function getReservationTimestamp(dateStr, timeStr) {
    if (!dateStr || !timeStr) return NaN;
    const cleanTime = timeStr.length === 5 ? `${timeStr}:00` : timeStr;
    const isoString = `${dateStr}T${cleanTime}-06:00`;
    return new Date(isoString).getTime();
}

/**
 * Calcula la fecha de fin de bloqueo agregando N días hábiles
 */
function calcularFinBloqueo(diasHabiles = 2) {
    const d = new Date();
    let agregados = 0;
    while (agregados < diasHabiles) {
        d.setDate(d.getDate() + 1);
        const dayOfWeek = d.getDay();
        if (dayOfWeek !== 0 && dayOfWeek !== 6) { // Lunes a Viernes
            agregados++;
        }
    }
    return {
        dateObj: d,
        formatted: d.toLocaleDateString('es-CR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    };
}

/**
 * Desbloquea automáticamente en MariaDB a los usuarios cuya suspensión temporal
 * (bloqueadoHasta) ya venció respecto a la fecha/hora actual.
 */
const unlockExpiredUsers = async () => {
    try {
        const now = new Date();
        const [updatedCount] = await User.update(
            {
                bloqueado: false,
                bloqueadoHasta: null,
                motivoBloqueo: null
            },
            {
                where: {
                    bloqueado: true,
                    bloqueadoHasta: {
                        [Op.ne]: null,
                        [Op.lte]: now
                    }
                }
            }
        );
        if (updatedCount > 0) {
            console.log(`[Cron Job] ✅ ${updatedCount} usuario(s) desbloqueado(s) automáticamente por vencimiento de suspensión.`);
        }
        return updatedCount;
    } catch (err) {
        console.warn('[Cron Job] Advertencia desbloqueando usuarios vencidos:', err.message);
        return 0;
    }
};

/**
 * Ejecuta la verificación de reservas para marcar inasistencias (No-Show)
 * y despachar avisos automáticos de 15 minutos (próximo inicio y vencimiento).
 */
const runReservationCheck = async () => {
    const todayStr = getCostaRicaToday();
    const nowMs = Date.now();
    console.log(`[Cron Job] Ejecutando revisión de reservas para fecha Costa Rica (${todayStr}): ${new Date().toLocaleString('es-CR', { timeZone: 'America/Costa_Rica' })}`);

    // Desbloquear siempre usuarios cuya suspensión temporal ya expiró (incluso si el cron de ausencias está pausado)
    await unlockExpiredUsers();

    try {
        // Consultar configuraciones del sistema en MariaDB
        const configs = await SystemConfig.findAll();
        const configMap = {};
        configs.forEach(c => { configMap[c.configKey] = c.configValue; });

        // Si el cron está explícitamente desactivado
        if (configMap.cronAutoAusenteHabilitado === 'false' || configMap.cronAutoAusenteHabilitado === false) {
            console.log('[Cron Job] La revisión automática está pausada según configuración del sistema.');
            return { totalChecked: 0, markedNoShow: 0, status: 'paused' };
        }

        const gracePeriodMinutes = Number(configMap.tiempoGraciaIngresoMinutos) || 30;
        const sendEmailEnabled = configMap.notificarEmailAusente !== 'false' && configMap.notificarEmailAusente !== false;

        // Obtener reservas pendientes o confirmadas de hoy o anteriores que aún no han registrado ingreso en aguja
        const pendingReservations = await Reservation.findAll({
            where: {
                status: { [Op.in]: ['Pendiente', 'Confirmada'] },
                entryConfirmedAt: null,
                date: { [Op.lte]: todayStr }
            },
            include: [
                { model: User },
                { model: ParkingSpace }
            ]
        });

        let markedCount = 0;

        // 1. REVISIÓN DE AUSENCIAS (NO-SHOW)
        for (const reservation of pendingReservations) {
            if (!reservation.date || !reservation.startTime) continue;

            const reservationStartMs = getReservationTimestamp(reservation.date, reservation.startTime);
            if (isNaN(reservationStartMs)) continue;

            const graceLimitMs = reservationStartMs + (gracePeriodMinutes * 60 * 1000);

            // Si la hora de inicio aún está en el futuro o dentro del tiempo de gracia, NO marcar
            if (nowMs < graceLimitMs) {
                continue;
            }

            // Si es un espacio de pago ya cubierto (Planilla o Aprobado), se mantiene hasta endTime
            const esPagoValido = (reservation.paymentMethod === 'PLANILLA' || reservation.paymentStatus === 'Aprobado');
            if (esPagoValido && reservation.endTime) {
                const reservationEndMs = getReservationTimestamp(reservation.date, reservation.endTime);
                if (!isNaN(reservationEndMs) && nowMs < reservationEndMs) {
                    continue;
                }
            }

            // Ha expirado el tiempo de gracia: marcar como Ausente
            reservation.status = 'Ausente';
            reservation.cancelReason = 'Cancelación automática por inasistencia (No-Show)';
            reservation.cancelledAt = new Date();
            markedCount++;

            // Aplicar penalización al usuario si es espacio gratuito / carpooling
            const diasSuspension = Number(configMap.diasBloqueoInasistencia) || 2;
            const { dateObj: finBloqueoDate, formatted: finBloqueoTexto } = calcularFinBloqueo(diasSuspension);

            if (!esPagoValido && reservation.User && reservation.User.role !== 'SUPER_ADMIN' && reservation.User.role !== 'ADMIN_PARQUEO') {
                try {
                    reservation.User.bloqueado = true;
                    reservation.User.bloqueadoHasta = finBloqueoDate;
                    reservation.User.motivoBloqueo = `Inasistencia a reserva ${reservation.reservationCode} (${reservation.date})`;
                    await reservation.User.save();
                    console.log(`[Cron Job] Usuario ${reservation.User.email} bloqueado hasta ${finBloqueoTexto}`);
                } catch (usrErr) {
                    console.error('[Cron Job] Error bloqueando usuario por ausencia:', usrErr);
                }
            }

            // Enviar correo de notificación SOLO UNA VEZ garantizado por MariaDB
            if (sendEmailEnabled && reservation.User && reservation.User.email && !reservation.noShowEmailSent) {
                reservation.noShowEmailSent = true;
                await reservation.save();

                await emailService.sendNoShowEmail(reservation.User.email, {
                    ...reservation.toJSON(),
                    userName: reservation.User.name,
                    userEmail: reservation.User.email,
                    spaceCode: reservation.ParkingSpace ? reservation.ParkingSpace.spaceCode : 'N/A',
                    zone: reservation.ParkingSpace ? reservation.ParkingSpace.zone : 'Sede Central',
                    diasSuspension: esPagoValido ? 0 : diasSuspension,
                    finBloqueo: esPagoValido ? 'N/A (Espacio Pago)' : finBloqueoTexto
                }).catch(e => console.error('[Cron Job] Error enviando correo de ausencia:', e));
            } else {
                await reservation.save();
            }

            console.log(`[Cron Job] Reserva #${reservation.reservationCode} procesada como Ausente.`);
        }

        // 2. AVISOS DE 15 MINUTOS ANTES DE INICIO (PLANTILLA 5 - Gratis y Carpooling)
        try {
            const todayActiveReservations = await Reservation.findAll({
                where: {
                    date: todayStr,
                    status: { [Op.in]: ['Pendiente', 'Confirmada'] },
                    entryConfirmedAt: null,
                    upcomingEmailSent: false
                },
                include: [{ model: User }, { model: ParkingSpace }]
            });

            for (const resItem of todayActiveReservations) {
                if (!resItem.startTime || !resItem.User || !resItem.User.email || resItem.upcomingEmailSent) continue;
                const cacheKey = `START_${resItem.id}_${resItem.date}`;
                if (notifiedReminders.has(cacheKey)) continue;

                const startTimeMs = getReservationTimestamp(resItem.date, resItem.startTime);
                if (isNaN(startTimeMs)) continue;

                // REGLA: Si la reserva se creó con 1 hora o menos de anticipación respecto al inicio,
                // no enviar recordatorio de 15 minutos (porque ya recibió el de confirmación hace poco).
                const createdAtMs = new Date(resItem.createdAt).getTime();
                const anticipacionCreacionMin = (startTimeMs - createdAtMs) / (1000 * 60);
                if (anticipacionCreacionMin <= 60) {
                    resItem.upcomingEmailSent = true;
                    await resItem.save();
                    continue;
                }

                const diffMin = (startTimeMs - nowMs) / (1000 * 60);

                // Si está entre 5 y 20 minutos antes de comenzar
                if (diffMin >= 5 && diffMin <= 20) {
                    notifiedReminders.add(cacheKey);
                    resItem.upcomingEmailSent = true;
                    await resItem.save();

                    await emailService.sendUpcomingReservationEmail(resItem.User.email, {
                        ...resItem.toJSON(),
                        userName: resItem.User.name,
                        userEmail: resItem.User.email,
                        spaceCode: resItem.ParkingSpace ? resItem.ParkingSpace.spaceCode : 'A-01',
                        zone: resItem.ParkingSpace ? resItem.ParkingSpace.zone : 'Sede Central'
                    }).catch(e => console.error('[Cron Job] Error enviando aviso de inicio:', e));
                }

            }
        } catch (warnErr) {
            console.warn('[Cron Job] Error al verificar recordatorios de inicio:', warnErr);
        }

        // 3. AVISOS DE 15 MINUTOS ANTES DE VENCIMIENTO TURNO MAÑANA (PLANTILLA 4)
        try {
            const checkedInReservations = await Reservation.findAll({
                where: {
                    date: todayStr,
                    entryConfirmedAt: { [Op.ne]: null },
                    exitConfirmedAt: null,
                    status: { [Op.ne]: 'Finalizada' },
                    expiringEmailSent: false
                },
                include: [{ model: User }, { model: ParkingSpace }]
            });

            for (const resItem of checkedInReservations) {
                if (!resItem.endTime || !resItem.User || !resItem.User.email || resItem.expiringEmailSent) continue;
                const cacheKey = `EXPIRE_${resItem.id}_${resItem.date}`;
                if (notifiedReminders.has(cacheKey)) continue;

                const endTimeMs = getReservationTimestamp(resItem.date, resItem.endTime);
                if (isNaN(endTimeMs)) continue;

                const diffMin = (endTimeMs - nowMs) / (1000 * 60);

                // Si está entre 5 y 20 minutos antes de vencer
                if (diffMin >= 5 && diffMin <= 20) {
                    notifiedReminders.add(cacheKey);
                    resItem.expiringEmailSent = true;
                    await resItem.save();

                    await emailService.sendExpiringSoonEmail(resItem.User.email, {
                        ...resItem.toJSON(),
                        userName: resItem.User.name,
                        userEmail: resItem.User.email,
                        spaceCode: resItem.ParkingSpace ? resItem.ParkingSpace.spaceCode : 'A-01',
                        zone: resItem.ParkingSpace ? resItem.ParkingSpace.zone : 'Sede Central'
                    }).catch(e => console.error('[Cron Job] Error enviando aviso de vencimiento:', e));
                }
            }
        } catch (warnErr) {
            console.warn('[Cron Job] Error al verificar recordatorios de vencimiento:', warnErr);
        }

        // 4. AUTO-CANCELACIÓN DE RESERVAS CON COMPROBANTE PENDIENTE EXPIRADO
        try {
            const maxMinPago = Number(configMap.tiempoMaxConfirmacionPagoMinutos) || 30;
            const candidatasPago = await Reservation.findAll({
                where: {
                    status: { [Op.in]: ['Pendiente', 'pending_payment'] },
                    paymentStatus: { [Op.in]: ['Pendiente', 'PEND. CONFIRM. PAGO', 'PENDIENTE'] },
                    entryConfirmedAt: null,
                    paymentMethod: { [Op.in]: ['COMPROBANTE', 'TRANSFERENCIA', 'SINPE', 'OTRO'] }
                },
                include: [{ model: User }, { model: ParkingSpace }]
            });

            for (const resP of candidatasPago) {
                const createdAtMs = new Date(resP.createdAt).getTime();
                if (isNaN(createdAtMs)) continue;

                const limitePagoMs = createdAtMs + (maxMinPago * 60 * 1000);
                if (nowMs > limitePagoMs) {
                    console.log(`[Cron Job - Auto-Cancelación Pago] Reserva ${resP.reservationCode} excedió tiempo de confirmación (${maxMinPago} min). Cancelando y liberando espacio.`);
                    resP.status = 'Cancelada';
                    resP.paymentStatus = 'Rechazado';
                    resP.cancelledAt = new Date();
                    resP.cancelReason = `Tiempo límite de confirmación de comprobante (${maxMinPago} min) excedido. Cupo liberado automáticamente.`;
                    await resP.save();

                    // Liberar lock si existía
                    try {
                        const spaceController = require('../controllers/spaceController');
                        if (resP.ParkingSpace) {
                            spaceController.releaseLockDirect(resP.ParkingSpace.id);
                            spaceController.releaseLockDirect(resP.ParkingSpace.spaceCode);
                        } else if (resP.parkingSpaceId) {
                            spaceController.releaseLockDirect(resP.parkingSpaceId);
                        }
                    } catch (eLock) {
                        console.warn('[Cron Job] Error liberando lock:', eLock.message);
                    }
                }
            }
        } catch (warnPago) {
            console.warn('[Cron Job] Error al verificar auto-cancelación de pagos pendientes:', warnPago);
        }

        return { totalChecked: pendingReservations.length, markedNoShow: markedCount, status: 'ok' };

    } catch (error) {
        console.error('[Cron Job] Error durante la revisión de reservas:', error);
        throw error;
    }
};

/**
 * Ejecuta y envía el reporte de cierre diario / mensual / por rango de fechas en Excel a administradores.
 */
const runClosingReport = async ({ fechaInicio, fechaFin, estadoFiltro = 'TODOS', recipients = null, tipoReporte = 'DIARIO' } = {}) => {
    const todayStr = getCostaRicaToday();
    let fIni = String(fechaInicio || todayStr).trim();
    let fFin = String(fechaFin || fIni).trim();
    if (fFin < fIni) [fIni, fFin] = [fFin, fIni];
    const filtroEstado = String(estadoFiltro || 'TODOS').toUpperCase();

    let reservas;
    try {
        reservas = await Reservation.findAll({
            where: {
                date: { [Op.between]: [fIni, fFin] }
            },
            include: [
                { model: User, attributes: ['id', 'name', 'email', 'role', 'identificacion'], required: false },
                { model: ParkingSpace, required: false }
            ],
            order: [['date', 'ASC'], ['startTime', 'ASC']]
        });
    } catch (qErr) {
        console.warn('[ClosingReport] Fallback sin columna identificacion:', qErr.message);
        reservas = await Reservation.findAll({
            where: {
                date: { [Op.between]: [fIni, fFin] }
            },
            include: [
                { model: User, attributes: ['id', 'name', 'email', 'role'], required: false },
                { model: ParkingSpace, required: false }
            ],
            order: [['date', 'ASC'], ['startTime', 'ASC']]
        });
    }

    if (filtroEstado && filtroEstado !== 'TODOS') {
        reservas = reservas.filter(r => emailService.obtenerClaveEstadoNormalizado(r, todayStr) === filtroEstado);
    }

    let destinatarios = [];
    if (Array.isArray(recipients) && recipients.length > 0) {
        destinatarios = recipients;
    } else if (typeof recipients === 'string' && recipients.trim()) {
        destinatarios = recipients.split(',').map(s => s.trim()).filter(Boolean);
    } else {
        const admins = await User.findAll({
            where: {
                role: { [Op.in]: ['SUPER_ADMIN', 'ADMIN_PARQUEO'] },
                eliminado: { [Op.ne]: true },
                bloqueado: { [Op.ne]: true }
            },
            attributes: ['email']
        });
        destinatarios = admins.map(a => a.email).filter(Boolean);
    }

    return await emailService.sendClosingReportEmail(destinatarios, reservas, {
        fechaInicio: fIni,
        fechaFin: fFin,
        tipoReporte,
        esMensual: tipoReporte === 'MENSUAL'
    });
};

/**
 * Envía una petición POST JSON siguiendo redirecciones (compatible con Google Apps Script Web App
 * y versiones de Node.js con o sin fetch global).
 */
function postJsonFollowRedirects(urlStr, payloadObj, redirectsLeft = 3) {
    const bodyStr = JSON.stringify(payloadObj);
    if (typeof fetch === 'function') {
        return fetch(urlStr, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: bodyStr,
            redirect: 'follow'
        }).then(async (resp) => ({ ok: resp.ok, status: resp.status }));
    }
    return new Promise((resolve, reject) => {
        try {
            const parsed = new URL(urlStr);
            const req = https.request({
                hostname: parsed.hostname,
                port: parsed.port || 443,
                path: parsed.pathname + parsed.search,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(bodyStr)
                }
            }, (res) => {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
                    res.resume();
                    return resolve(postJsonFollowRedirects(res.headers.location, payloadObj, redirectsLeft - 1));
                }
                res.resume();
                resolve({ ok: res.statusCode >= 200 && res.statusCode < 400, status: res.statusCode });
            });
            req.on('error', reject);
            req.write(bodyStr);
            req.end();
        } catch (err) {
            reject(err);
        }
    });
}

/**
 * Ejecuta respaldo completo de datos (MariaDB → Google Sheets vía Webhook GAS)
 * sin enviar correos electrónicos duplicados.
 */
const runGoogleSheetsBackup = async () => {
    try {
        const configs = await SystemConfig.findAll();
        const configMap = {};
        configs.forEach(c => {
            let val = c.configValue;
            if (val && typeof val === 'string' && (val.startsWith('{') || val.startsWith('['))) {
                try { val = JSON.parse(val); } catch (_) {}
            }
            configMap[c.configKey] = val;
        });

        const webhookUrl = String(configMap.webhookUrl || '').trim();
        if (!webhookUrl || !webhookUrl.startsWith('https://script.google.com/')) {
            return { enviado: false, motivo: 'SIN_WEBHOOK' };
        }

        const [reservasRaw, espaciosRaw, usuariosRaw, excepcionesRaw] = await Promise.all([
            Reservation.findAll({
                include: [
                    { model: User, attributes: ['id', 'name', 'email', 'role'], required: false },
                    { model: ParkingSpace, required: false }
                ],
                order: [['createdAt', 'ASC']]
            }),
            ParkingSpace.findAll({ order: [['orden', 'ASC']] }),
            User.findAll({
                attributes: { exclude: ['password'] },
                order: [['name', 'ASC']]
            }),
            CalendarException.findAll({ order: [['exceptionDate', 'ASC']] })
        ]);

        const reservas = reservasRaw.map(r => {
            const j = r.toJSON();
            const isCancelada = j.status === 'Cancelada' || j.status === 'Ausente';
            return {
                id: j.id,
                code: j.reservationCode,
                spaceCode: j.ParkingSpace ? j.ParkingSpace.spaceCode : '',
                zone: j.ParkingSpace ? j.ParkingSpace.zone : '',
                vehiclePlate: j.vehiclePlate || '',
                vehicleModel: j.vehicleModel || '',
                userName: j.User ? j.User.name : '',
                userEmail: j.User ? j.User.email : '',
                date: j.date,
                startTime: j.startTime,
                endTime: j.endTime,
                status: isCancelada ? 'cancelled' : j.status,
                estadoAsistencia: j.status === 'Ausente' ? 'AUSENTE' : (j.status === 'Cancelada' ? 'CANCELADA' : (j.exitConfirmedAt ? 'EXCEDIDO_COMPLETADO' : (j.entryConfirmedAt ? 'PRESENTE' : 'PENDIENTE'))),
                isGratis: j.ParkingSpace ? Boolean(j.ParkingSpace.isGratis) : Number(j.amount || 0) === 0,
                isCarPooling: Boolean(j.isCarPooling),
                metodoPago: j.paymentMethod || 'GRATIS',
                estadoPago: j.paymentStatus || '',
                montoCobrado: Number(j.amount || 0),
                montoTarifa: Number(j.amount || 0),
                gateConfirmed: Boolean(j.entryConfirmedAt),
                vehicleExited: Boolean(j.exitConfirmedAt),
                createdAt: j.createdAt
            };
        });

        const espacios = espaciosRaw.map(s => ({ ...s.toJSON(), code: s.spaceCode }));
        const usuarios = usuariosRaw.map(u => {
            const j = u.toJSON();
            return {
                ...j,
                nombre: j.name,
                rol: j.role,
                vehiculoPlaca: j.vehiclePlate || '',
                vehiculoModelo: j.vehicleModel || ''
            };
        });
        const excepciones = excepcionesRaw.map(e => ({
            id: `ex-${e.id}`,
            date: e.exceptionDate,
            reason: e.description,
            isBlocked: e.isBlocked
        }));

        const payload = {
            action: 'SINCRONIZAR_TODO',
            reservas,
            espacios,
            usuarios,
            configuracion: configMap,
            excepciones
        };

        const resp = await postJsonFollowRedirects(webhookUrl, payload);
        console.log(`[Cron Job - Backup Sheets] ✅ Respaldo nocturno enviado (${reservas.length} reservas, ${usuarios.length} usuarios, ${espacios.length} espacios). HTTP ${resp.status}`);
        return { enviado: true, status: resp.status, totalReservas: reservas.length, totalUsuarios: usuarios.length, totalEspacios: espacios.length };
    } catch (err) {
        console.error('[Cron Job - Backup Sheets] Error enviando respaldo a Google Sheets:', err.message);
        return { enviado: false, motivo: 'ERROR', error: err.message };
    }
};

const startCronJobs = () => {
    console.log('Inicializando tareas programadas (Cron Jobs) con zona horaria America/Costa_Rica...');

    // Job que se ejecuta periódicamente (cada 5 minutos de forma autónoma en el servidor)
    cron.schedule('*/5 * * * *', async () => {
        try {
            await runReservationCheck();
        } catch (err) {
            console.error('[Cron Job] Error en ejecución programada:', err);
        }
    }, { timezone: 'America/Costa_Rica' });

    // Job diario de cierre operativo (19:00 hora Costa Rica) + cierre mensual el último día del mes
    cron.schedule('0 19 * * *', async () => {
        try {
            const configs = await SystemConfig.findAll();
            const configMap = {};
            configs.forEach(c => { configMap[c.configKey] = c.configValue; });
            if (configMap.cronReporteCierreHabilitado === 'false' || configMap.cronReporteCierreHabilitado === false) {
                console.log('[Cron Job] Reporte automático de cierre diario deshabilitado en configuración.');
                return;
            }
            const todayStr = getCostaRicaToday();
            console.log(`[Cron Job] Generando reporte automático de cierre diario (${todayStr})...`);
            await runClosingReport({ fechaInicio: todayStr, fechaFin: todayStr, tipoReporte: 'DIARIO' });

            if (emailService.esUltimoDiaDelMesCR(todayStr)) {
                const mesInicio = `${todayStr.slice(0, 7)}-01`;
                console.log(`[Cron Job] Último día del mes CR detectado (${todayStr}). Enviando reporte mensual (${mesInicio} a ${todayStr})...`);
                await runClosingReport({ fechaInicio: mesInicio, fechaFin: todayStr, tipoReporte: 'MENSUAL' });
            }
        } catch (err) {
            console.error('[Cron Job] Error en reporte de cierre diario/mensual:', err);
        }
    }, { timezone: 'America/Costa_Rica' });

    // Job nocturno de respaldo completo en Google Sheets (19:05 hora Costa Rica)
    cron.schedule('5 19 * * *', async () => {
        try {
            await runGoogleSheetsBackup();
        } catch (err) {
            console.error('[Cron Job] Error en respaldo automático Google Sheets:', err);
        }
    }, { timezone: 'America/Costa_Rica' });
};

module.exports = { startCronJobs, runReservationCheck, runClosingReport, runGoogleSheetsBackup, unlockExpiredUsers, getCostaRicaToday, getReservationTimestamp };

