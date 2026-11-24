const cron = require('node-cron');
const { Reservation, User, ParkingSpace, SystemConfig } = require('../models');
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
 * Ejecuta la verificación de reservas para marcar inasistencias (No-Show)
 * y despachar avisos automáticos de 15 minutos (próximo inicio y vencimiento).
 */
const runReservationCheck = async () => {
    const todayStr = getCostaRicaToday();
    const nowMs = Date.now();
    console.log(`[Cron Job] Ejecutando revisión de reservas para fecha Costa Rica (${todayStr}): ${new Date().toLocaleString('es-CR', { timeZone: 'America/Costa_Rica' })}`);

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

const startCronJobs = () => {
    console.log('Inicializando tareas programadas (Cron Jobs) con zona horaria America/Costa_Rica...');

    // Job que se ejecuta periódicamente (cada 5 minutos de forma autónoma en el servidor)
    cron.schedule('*/5 * * * *', async () => {
        try {
            await runReservationCheck();
        } catch (err) {
            console.error('[Cron Job] Error en ejecución programada:', err);
        }
    });
};

module.exports = { startCronJobs, runReservationCheck, getCostaRicaToday, getReservationTimestamp };

