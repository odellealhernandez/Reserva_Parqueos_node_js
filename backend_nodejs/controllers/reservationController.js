const { Reservation, ParkingSpace, User } = require('../models');
const { Op } = require('sequelize');
const emailService = require('../services/emailService');

exports.getAllReservations = async (req, res) => {
    try {
        let reservations;
        try {
            reservations = await Reservation.findAll({
                include: [
                    { model: User, attributes: ['name', 'email'] },
                    { model: ParkingSpace, attributes: ['id', 'spaceCode', 'zone', 'isGratis', 'isCarPooling'] }
                ]
            });
        } catch (dbErr) {
            console.warn('[getAllReservations] Fallback query:', dbErr.message);
            reservations = await Reservation.findAll({
                include: [
                    { model: User, attributes: ['name', 'email'] },
                    { model: ParkingSpace, attributes: ['id', 'spaceCode', 'zone'] }
                ]
            });
        }

        const isAuth = !!(req.user && (req.user.id || (req.user.user && req.user.user.id)));

        // Formatear al estilo esperado por el frontend
        const formattedReservations = reservations.map(r => {
            const rawStatus = r.status || 'Pendiente';
            const isAusente = rawStatus === 'Ausente';
            const isCancelada = rawStatus === 'Cancelada';
            const isIngresada = rawStatus === 'Ingresada';
            const isFinalizada = rawStatus === 'Finalizada';

            return {
                id: r.id,
                code: r.reservationCode,
                // Si está cancelada o ausente, status es 'cancelled' para que el frontend libere el espacio y no muestre banner activo
                status: (isCancelada || isAusente) ? 'cancelled' : rawStatus,
                rawStatus: rawStatus,
                isAusente: isAusente,
                date: r.date,
                startTime: r.startTime,
                endTime: r.endTime,
                vehiclePlate: r.vehiclePlate || '',
                vehicleModel: r.vehicleModel || '',
                notes: r.notes || '',
                isGratis: (r.ParkingSpace && r.ParkingSpace.isGratis !== undefined) ? Boolean(r.ParkingSpace.isGratis) : (Number(r.amount) > 0 ? false : true),
                isCarPooling: Boolean(r.isCarPooling || (r.ParkingSpace && r.ParkingSpace.isCarPooling)),
                carpoolingCompaneros: r.carpoolingCompaneros || [],
                modalidadTarifa: r.modalidadTarifa || (r.paymentMethod ? 'HORA' : 'GRATIS'),
                detalleTarifa: r.detalleTarifa || '',
                amount: Number(r.amount || 0),
                montoTarifa: Number(r.amount || 0),
                minutosExceso: r.minutosExceso || 0,
                tiempoExcesoTexto: r.tiempoExcesoTexto || '00:00:00',
                aplicaCobroExceso: Boolean(r.aplicaCobroExceso),
                horaLlegadaEstimada: r.horaLlegadaEstimada || null,
                tipoTurno: r.tipoTurno || 'TODOS',
                comprobantePagoUrl: r.comprobantePagoUrl || null,
                aprobadoPor: r.aprobadoPor || null,
                fechaAprobacionPago: r.fechaAprobacionPago || null,
                userEmail: (r.User && r.User.email) ? r.User.email : '',
                userName: (r.User && r.User.name) ? r.User.name : '',
                userId: r.userId,
                spaceId: r.ParkingSpace ? `sp-${r.ParkingSpace.id}` : (r.parkingSpaceId ? `sp-${r.parkingSpaceId}` : null),
                spaceCode: r.ParkingSpace ? r.ParkingSpace.spaceCode : null,
                zone: r.ParkingSpace ? r.ParkingSpace.zone : 'Zona General',
                metodoPago: r.paymentMethod,
                estadoPago: r.paymentStatus,
                gateConfirmed: Boolean(r.entryConfirmedAt || isIngresada),
                gateEntryTime: r.entryConfirmedAt,
                vehicleExited: Boolean(r.exitConfirmedAt || isFinalizada),
                salidaDentroDeHorario: Boolean(r.exitConfirmedAt && !isFinalizada && !isCancelada && !isAusente),
                liberadoAnticipado: Boolean(isFinalizada && r.exitConfirmedAt),
                gateExitTime: r.exitConfirmedAt,
                estadoAsistencia: isAusente ? 'AUSENTE' : (isCancelada ? 'CANCELADA' : (r.entryConfirmedAt ? 'PRESENTE' : 'PENDIENTE')),
                cancelledBy: isAusente ? 'SYS_ADMIN' : (isCancelada ? 'USER' : null),
                cancelReason: r.cancelReason,
                qrCodeLink: r.qrCodeLink,
                noShowEmailSent: Boolean(r.noShowEmailSent),
                correoAusenteEnviado: Boolean(r.noShowEmailSent),
                correo_enviado: Boolean(r.noShowEmailSent),
                entryEmailSent: Boolean(r.entryEmailSent),
                upcomingEmailSent: Boolean(r.upcomingEmailSent),
                expiringEmailSent: Boolean(r.expiringEmailSent),
                createdAt: r.createdAt
            };
        });

        res.json({ status: 'success', reservations: formattedReservations });
    } catch (error) {
        console.error(error);
        res.status(500).json({ status: 'error', message: 'Error al obtener reservas' });
    }
};

exports.createReservation = async (req, res) => {
    try {
        // Extraer campos enviados desde el frontend (nuevaReserva)
        const { 
            spaceId, 
            spaceCode,
            date, 
            startTime, 
            endTime, 
            vehiclePlate,
            vehicleModel,
            metodoPago,
            notes,
            tipoReserva,
            estadoPago,
            amount,
            totalPagar,
            tipoTarifa,
            modalidadTarifa,
            detalleTarifa,
            isCarPooling,
            carpoolingCompaneros,
            horaLlegadaEstimada,
            tipoTurno,
            comprobantePagoUrl,
            aprobadoPor,
            fechaAprobacionPago
        } = req.body;
        
        // Resolver identidad del beneficiario (si es admin reservando para otro o reserva personal)
        const requesterRole = req.user ? (req.user.role || (req.user.user && req.user.user.role)) : null;
        const requesterEmail = req.user ? (req.user.email || (req.user.user && req.user.user.email)) : null;
        const requesterId = req.user ? (req.user.id || (req.user.user && req.user.user.id)) : null;
        const esAdminOStaff = ['SUPER_ADMIN', 'ADMIN_PARQUEO', 'USUARIO_AGUJA'].includes(requesterRole);

        let userId = null;
        let userEmail = null;

        if (esAdminOStaff && (req.body.tipoReserva === 'OTRO' || req.body.reservadoPorAdmin || (req.body.userEmail && req.body.userEmail.toLowerCase() !== (requesterEmail || '').toLowerCase()))) {
            // Reserva realizada por admin para otro colaborador
            userEmail = req.body.userEmail ? req.body.userEmail.trim() : null;
            if (req.body.userId) {
                userId = req.body.userId;
            } else if (userEmail) {
                try {
                    const foundUser = await User.findOne({ where: { email: userEmail }, attributes: ['id', 'email', 'name'] });
                    if (foundUser) userId = foundUser.id;
                } catch (errUser) {
                    console.warn('[CreateReservation] No se pudo resolver userId por email:', errUser.message);
                }
            }
        } else {
            // Reserva personal
            userId = requesterId || req.body.userId || null;
            userEmail = requesterEmail || req.body.userEmail;
            if (!userId && userEmail) {
                try {
                    const foundUser = await User.findOne({ where: { email: userEmail }, attributes: ['id', 'email', 'name'] });
                    if (foundUser) userId = foundUser.id;
                } catch (errUser) {
                    console.warn('[CreateReservation] No se pudo resolver userId por email:', errUser.message);
                }
            }
        }

        // REGLA: Un colaborador solo puede tener 1 reserva activa a la vez para la misma fecha.
        // Si la reserva fue cancelada o si ya está en estado "retirado" (exitConfirmedAt o status === 'Finalizada'),
        // sí puede reservar otra vez siempre que no haya solapamiento de horarios.
        if (userId || userEmail) {
            const userWhere = [];
            if (userId) userWhere.push({ userId });
            if (userEmail) {
                try {
                    const userObj = await User.findOne({ where: { email: userEmail }, attributes: ['id'] });
                    if (userObj && (!userId || userObj.id !== userId)) {
                        userWhere.push({ userId: userObj.id });
                    }
                } catch (_) {}
            }

            if (userWhere.length > 0) {
                try {
                    const reservasDelDia = await Reservation.findAll({
                        where: {
                            [Op.or]: userWhere,
                            date: date
                        }
                    });

                    for (const r of reservasDelDia) {
                        const rawStatus = r.status || '';
                        const isCancelled = ['Cancelada', 'cancelled', 'Ausente'].includes(rawStatus);
                        if (isCancelled) continue;

                        const isRetired = Boolean(r.exitConfirmedAt) || rawStatus === 'Finalizada';
                        if (!isRetired) {
                            return res.status(400).json({
                                status: 'error',
                                message: `El colaborador ya cuenta con una reserva activa (${r.reservationCode}) para la fecha ${date}. Solo se permite una reserva activa a la vez a menos que ya se haya registrado su salida en aguja.`
                            });
                        }

                        // Si ya se retiró, verificar solapamiento de horario con el nuevo turno
                        const solapa = (startTime < r.endTime && endTime > r.startTime);
                        if (solapa) {
                            return res.status(400).json({
                                status: 'error',
                                message: `Conflicto de horario: Ya cuenta con una reserva previa registrada para ese mismo horario (${r.reservationCode}, ${r.startTime} - ${r.endTime}).`
                            });
                        }
                    }
                } catch (errVal) {
                    console.warn('[CreateReservation] Error al validar reservas previas del usuario:', errVal.message);
                }
            }
        }

        // Generar código único si no viene
        const reservationCode = req.body.code || ('DAV-PK-' + Math.floor(Math.random() * 100000));

        // Limpiar "sp-" del id
        let parkingSpaceId = null;
        if (spaceId) {
            parkingSpaceId = typeof spaceId === 'string' && spaceId.startsWith('sp-')
                ? parseInt(spaceId.replace('sp-', ''), 10)
                : parseInt(spaceId, 10);
        }
        if (!parkingSpaceId && spaceCode) {
            try {
                const space = await ParkingSpace.findOne({ where: { spaceCode }, attributes: ['id', 'spaceCode'] });
                if (space) parkingSpaceId = space.id;
            } catch (errSp) {
                console.warn('[CreateReservation] No se pudo resolver parkingSpaceId por spaceCode:', errSp.message);
            }
        }

        // Si la persona reserva con 1 hora o menos de anticipación respecto a la hora de inicio,
        // se omite el recordatorio de 15 minutos (ya que acaba de recibir el correo de confirmación).
        let omitirRecordatorio15Min = false;
        try {
            const cleanStart = startTime.length === 5 ? `${startTime}:00` : startTime;
            const startMs = new Date(`${date}T${cleanStart}-06:00`).getTime();
            const anticipacionCreacionMin = (startMs - Date.now()) / (1000 * 60);
            if (anticipacionCreacionMin <= 60) {
                omitirRecordatorio15Min = true;
                console.log(`[CreateReservation] Reserva creada con ${Math.round(anticipacionCreacionMin)} min de anticipación (<= 60 min). Se omite recordatorio de 15 min.`);
            }
        } catch (_) {}

        const finalAmount = Number(amount !== undefined ? amount : (totalPagar || req.body.montoTarifa || 0));

        let newReservation;
        try {
            newReservation = await Reservation.create({
                reservationCode,
                userId,
                parkingSpaceId,
                date,
                startTime,
                endTime,
                vehiclePlate,
                vehicleModel: vehicleModel || req.body.vehicleModel || null,
                notes: notes || req.body.notes || null,
                isCarPooling: Boolean(isCarPooling || req.body.isCarPooling || tipoReserva === 'CARPOOLING'),
                carpoolingCompaneros: carpoolingCompaneros || req.body.carpoolingCompaneros || null,
                modalidadTarifa: modalidadTarifa || req.body.modalidadTarifa || tipoTarifa || 'HORA',
                detalleTarifa: detalleTarifa || req.body.detalleTarifa || null,
                horaLlegadaEstimada: horaLlegadaEstimada || req.body.horaLlegadaEstimada || null,
                tipoTurno: tipoTurno || req.body.tipoTurno || null,
                comprobantePagoUrl: comprobantePagoUrl || req.body.comprobantePagoUrl || null,
                aprobadoPor: aprobadoPor || req.body.aprobadoPor || null,
                fechaAprobacionPago: fechaAprobacionPago || req.body.fechaAprobacionPago || null,
                paymentMethod: metodoPago,
                paymentStatus: estadoPago || 'Pendiente',
                amount: finalAmount,
                upcomingEmailSent: omitirRecordatorio15Min
            });
        } catch (colErr) {
            console.warn('[CreateReservation] Reintento con columnas base seguras:', colErr.message);
            newReservation = await Reservation.create({
                reservationCode,
                userId,
                parkingSpaceId,
                date,
                startTime,
                endTime,
                vehiclePlate,
                paymentMethod: metodoPago,
                paymentStatus: estadoPago || 'Pendiente',
                amount: finalAmount
            }, {
                fields: ['reservationCode', 'userId', 'parkingSpaceId', 'date', 'startTime', 'endTime', 'vehiclePlate', 'paymentMethod', 'paymentStatus', 'amount']
            });
        }

        // Liberar de inmediato el bloqueo temporal en memoria del espacio
        try {
            const spaceController = require('./spaceController');
            if (spaceController && spaceController.releaseLockDirect) {
                if (parkingSpaceId) spaceController.releaseLockDirect(parkingSpaceId);
                if (spaceId) spaceController.releaseLockDirect(spaceId);
                if (spaceCode) spaceController.releaseLockDirect(spaceCode);
            }
        } catch (_) {}

        // Intentar enviar correo con plantilla enriquecida Banco DV (en bloque aislado para no interrumpir la creación)
        try {
            if (userId || userEmail) {
                let user = null;
                try {
                    user = userId ? await User.findByPk(userId, { attributes: ['id', 'name', 'email', 'vehiclePlate', 'vehicleModel'] }) : null;
                } catch (uErr) {
                    console.warn('[CreateReservation] No se pudo obtener usuario para correo:', uErr.message);
                }

                let space = null;
                if (parkingSpaceId) {
                    try {
                        space = await ParkingSpace.findByPk(parkingSpaceId, { attributes: ['id', 'spaceCode', 'zone'] });
                    } catch (spErr) {
                        console.warn('[CreateReservation] No se pudo obtener espacio para correo:', spErr.message);
                    }
                }

                const recipientEmail = (user && user.email) ? user.email : userEmail;
                if (recipientEmail) {
                    emailService.sendReservationEmail(recipientEmail, {
                        ...(newReservation.toJSON ? newReservation.toJSON() : newReservation),
                        code: reservationCode,
                        userName: user ? user.name : (req.body.userName || 'Colaborador'),
                        userEmail: recipientEmail,
                        spaceCode: space ? space.spaceCode : (spaceCode || 'A-01'),
                        zone: space ? space.zone : 'Sede Central',
                        vehiclePlate: vehiclePlate || (user ? (user.vehiclePlate || user.plate) : 'N/A'),
                        vehicleModel: vehicleModel || (user ? user.vehicleModel : 'Vehículo'),
                        date,
                        startTime,
                        endTime,
                        metodoPago: metodoPago || 'GRATIS',
                        estadoPago: estadoPago || 'Pendiente',
                        amount: finalAmount,
                        totalPagar: finalAmount,
                        tipoTarifa: tipoTarifa || req.body.tipoTarifa,
                        detalleTarifa: detalleTarifa || req.body.detalleTarifa
                    }).catch(err => console.error('[ReservationController] Error enviando correo de reserva:', err));
                }
            }
        } catch (mailBlockErr) {
            console.warn('[CreateReservation] Aviso: No se completó el envío de correo:', mailBlockErr.message);
        }

        return res.status(201).json({ status: 'success', message: 'Reserva creada exitosamente', data: newReservation });
    } catch (error) {
        console.error('[CreateReservation] Error general:', error);
        res.status(500).json({ status: 'error', message: 'Error al crear la reserva: ' + error.message });
    }
};

/**
 * Confirmar ingreso en aguja vehicular y despachar correo de bienvenida
 */
exports.confirmGateEntry = async (req, res) => {
    try {
        const { id } = req.params;
        const reservation = await Reservation.findOne({
            where: {
                [Op.or]: [
                    { id: isNaN(Number(id)) ? 0 : Number(id) },
                    { reservationCode: String(id).trim() }
                ]
            },
            include: [
                { model: User },
                { model: ParkingSpace }
            ]
        });

        if (!reservation) {
            return res.status(404).json({ status: 'error', message: `Reserva no encontrada con código o id: ${id}` });
        }

        const horaIngreso = new Date().toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Costa_Rica' });
        reservation.entryConfirmedAt = reservation.entryConfirmedAt || new Date();
        reservation.status = 'Ingresada';

        // Blindaje contra envíos duplicados / spamming de confirmación de ingreso
        const yaEnvioEmail = Boolean(reservation.entryEmailSent);
        if (!yaEnvioEmail) {
            reservation.entryEmailSent = true;
        }
        await reservation.save();

        if (!yaEnvioEmail && reservation.User && reservation.User.email) {
            emailService.sendGateEntryEmail(reservation.User.email, {
                ...reservation.toJSON(),
                userName: reservation.User.name,
                userEmail: reservation.User.email,
                spaceCode: reservation.ParkingSpace ? reservation.ParkingSpace.spaceCode : 'N/A',
                zone: reservation.ParkingSpace ? reservation.ParkingSpace.zone : 'Sede Central',
                fechaHoraIngreso: horaIngreso
            }).catch(e => console.error('[ConfirmGateEntry] Error enviando correo:', e));
        } else if (yaEnvioEmail) {
            console.log(`[ConfirmGateEntry] Correo de bienvenida OMITIDO para reserva ${reservation.reservationCode} (ya fue enviado previamente).`);
        }

        res.json({
            status: 'success',
            message: 'Ingreso confirmado en aguja exitosamente',
            reservation: {
                id: reservation.id,
                code: reservation.reservationCode,
                status: 'Ingresada',
                gateConfirmed: true,
                gateEntryTime: reservation.entryConfirmedAt
            }
        });
    } catch (error) {
        console.error('[ConfirmGateEntry] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error al confirmar ingreso en aguja' });
    }
};

/**
 * Confirmar salida de vehículo del parqueo y liberar espacio
 */
exports.confirmGateExit = async (req, res) => {
    try {
        const { id } = req.params;
        const {
            salidaDentroDeHorario,
            salidaExcedidaConfirmada,
            minutosExceso,
            tiempoExcesoTexto,
            aplicaCobroExceso
        } = req.body || {};

        const reservation = await Reservation.findOne({
            where: {
                [Op.or]: [
                    { id: isNaN(Number(id)) ? 0 : Number(id) },
                    { reservationCode: String(id).trim() }
                ]
            },
            include: [
                { model: User },
                { model: ParkingSpace }
            ]
        });

        if (!reservation) {
            return res.status(404).json({ status: 'error', message: `Reserva no encontrada: ${id}` });
        }

        const now = new Date();
        reservation.exitConfirmedAt = now;
        if (minutosExceso !== undefined) reservation.minutosExceso = Number(minutosExceso) || 0;
        if (tiempoExcesoTexto) reservation.tiempoExcesoTexto = String(tiempoExcesoTexto);
        if (aplicaCobroExceso !== undefined) reservation.aplicaCobroExceso = Boolean(aplicaCobroExceso);

        // Si no es salida dentro de horario de un espacio de pago, marcar como Finalizada
        if (!salidaDentroDeHorario) {
            reservation.status = 'Finalizada';
        }
        await reservation.save();

        res.json({
            status: 'success',
            message: 'Salida vehicular registrada exitosamente',
            reservation: {
                id: reservation.id,
                code: reservation.reservationCode,
                status: reservation.status,
                vehicleExited: true,
                gateExitTime: reservation.exitConfirmedAt,
                minutosExceso: reservation.minutosExceso,
                tiempoExcesoTexto: reservation.tiempoExcesoTexto,
                aplicaCobroExceso: reservation.aplicaCobroExceso
            }
        });
    } catch (error) {
        console.error('[ConfirmGateExit] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error al registrar salida vehicular' });
    }
};

/**
 * Despacho genérico de eventos (compatible con notificarEventoWebhook del frontend)
 */
exports.handleNotifyEvent = async (req, res) => {
    try {
        const { action, reserva, extraData } = req.body;
        console.log(`[NotifyEvent] Recibida acción: ${action} para reserva ${reserva ? (reserva.code || reserva.id) : 'N/A'}`);

        if (action === 'CONFIRMAR_INGRESO' || action === 'INGRESO_CONFIRMADO') {
            if (reserva && (reserva.id || reserva.code)) {
                const searchVal = reserva.code || reserva.id;
                const dbRes = await Reservation.findOne({
                    where: {
                        [Op.or]: [
                            { id: isNaN(Number(searchVal)) ? 0 : Number(searchVal) },
                            { reservationCode: String(searchVal).trim() }
                        ]
                    }
                });
                if (dbRes) {
                    if (dbRes.entryEmailSent) {
                        console.log(`[NotifyEvent] Correo de ingreso OMITIDO para reserva ${dbRes.reservationCode} (ya fue enviado previamente).`);
                        return res.json({ status: 'skipped', message: 'Correo de ingreso ya enviado previamente para esta reserva.' });
                    }
                    dbRes.entryConfirmedAt = dbRes.entryConfirmedAt || new Date();
                    dbRes.status = 'Ingresada';
                    dbRes.entryEmailSent = true;
                    await dbRes.save();
                    console.log(`[NotifyEvent] Ingreso guardado en MariaDB para reserva ${dbRes.reservationCode}`);
                }
            }
        } else if (action === 'NOTIFICAR_AUSENTE' || action === 'RESERVA_AUSENTE') {
            if (reserva && (reserva.id || reserva.code)) {
                const searchVal = reserva.code || reserva.id;
                const dbRes = await Reservation.findOne({
                    where: {
                        [Op.or]: [
                            { id: isNaN(Number(searchVal)) ? 0 : Number(searchVal) },
                            { reservationCode: String(searchVal).trim() }
                        ]
                    }
                });

                if (dbRes) {
                    if (dbRes.noShowEmailSent) {
                        console.log(`[NotifyEvent] Correo de inasistencia OMITIDO para reserva ${dbRes.reservationCode} (ya fue enviado previamente).`);
                        return res.json({ status: 'skipped', message: 'Correo de inasistencia ya enviado previamente para esta reserva.' });
                    }
                    dbRes.noShowEmailSent = true;
                    dbRes.status = 'Ausente';
                    await dbRes.save();
                }
            }
        }

        const dispatched = await emailService.dispatchEmailEvent(action, reserva, extraData);
        res.json({ status: 'success', message: 'Evento procesado correctamente', dispatched });
    } catch (error) {
        console.error('[NotifyEvent] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error procesando evento' });
    }
};

/**
 * Cancelar una reserva y liberar el espacio
 */
exports.cancelReservation = async (req, res) => {
    try {
        const { id } = req.params;
        const { motivoCancelacion, cancelledBy, estadoAsistencia } = req.body || {};

        const reservation = await Reservation.findOne({
            where: {
                [Op.or]: [
                    { id: isNaN(Number(id)) ? 0 : Number(id) },
                    { reservationCode: String(id).trim() }
                ]
            },
            include: [
                { model: User },
                { model: ParkingSpace }
            ]
        });

        if (!reservation) {
            return res.status(404).json({ status: 'error', message: `Reserva no encontrada: ${id}` });
        }

        if (reservation.status === 'Cancelada' || reservation.status === 'cancelled') {
            return res.status(400).json({ status: 'error', message: 'La reserva ya se encuentra cancelada' });
        }

        if (reservation.exitConfirmedAt || reservation.status === 'Finalizada') {
            return res.status(400).json({ status: 'error', message: 'El vehículo ya fue retirado de esta reserva' });
        }

        if (reservation.entryConfirmedAt && !reservation.exitConfirmedAt) {
            return res.status(400).json({
                status: 'error',
                message: 'No es posible cancelar la reserva mientras el vehículo se encuentre dentro del parqueo (confirmada en aguja). La salida debe registrarse en la aguja al retirarse, o revertir el ingreso si fue erróneo.'
            });
        }

        const usuarioEjecutor = (req.user && (req.user.name || req.user.email)) || cancelledBy || 'Usuario';
        const now = new Date();

        reservation.status = (estadoAsistencia === 'AUSENTE') ? 'Ausente' : 'Cancelada';
        reservation.cancelledAt = now;
        reservation.cancelReason = motivoCancelacion || `Cancelada por ${usuarioEjecutor}`;

        await reservation.save();

        // Liberar bloqueo o retención si existía
        try {
            const spaceController = require('./spaceController');
            if (reservation.ParkingSpace) {
                spaceController.releaseLockDirect(reservation.ParkingSpace.id);
                spaceController.releaseLockDirect(reservation.ParkingSpace.spaceCode);
            } else if (reservation.parkingSpaceId) {
                spaceController.releaseLockDirect(reservation.parkingSpaceId);
            }
        } catch (eLock) {
            console.warn('[CancelReservation] Aviso liberando lock:', eLock.message);
        }

        console.log(`[CancelReservation] Reserva ${reservation.reservationCode} cancelada exitosamente por ${usuarioEjecutor}.`);

        // Enviar correo de cancelación de forma asíncrona sin bloquear la respuesta
        if (reservation.status === 'Cancelada' && reservation.User && reservation.User.email) {
            emailService.sendCancellationEmail(reservation, {
                userName: reservation.User.name,
                userEmail: reservation.User.email,
                spaceCode: reservation.ParkingSpace ? reservation.ParkingSpace.spaceCode : 'N/A',
                zone: reservation.ParkingSpace ? reservation.ParkingSpace.zone : 'Sede Central',
                canceladoPor: usuarioEjecutor,
                motivoCancelacion: reservation.cancelReason
            }).catch(e => console.error('[CancelReservation] Error enviando correo de cancelación:', e));
        }

        res.json({
            status: 'success',
            message: 'Reserva cancelada exitosamente y espacio liberado',
            reservation: {
                id: reservation.id,
                code: reservation.reservationCode,
                status: 'cancelled',
                rawStatus: reservation.status,
                cancelledAt: reservation.cancelledAt,
                cancelReason: reservation.cancelReason
            }
        });
    } catch (error) {
        console.error('[CancelReservation] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error al cancelar la reserva' });
    }
};

/**
 * Actualizar datos de una reserva (placa, modelo, notas)
 */
exports.updateReservation = async (req, res) => {
    try {
        const { id } = req.params;
        const { vehiclePlate, vehicleModel, notes } = req.body || {};

        const reservation = await Reservation.findOne({
            where: {
                [Op.or]: [
                    { id: isNaN(Number(id)) ? 0 : Number(id) },
                    { reservationCode: String(id).trim() }
                ]
            }
        });

        if (!reservation) {
            return res.status(404).json({ status: 'error', message: `Reserva no encontrada: ${id}` });
        }

        if (vehiclePlate) reservation.vehiclePlate = vehiclePlate.trim().toUpperCase();
        if (vehicleModel) reservation.vehicleModel = vehicleModel.trim().toUpperCase();
        if (notes !== undefined) reservation.notes = notes;
        if (req.body.paymentStatus) reservation.paymentStatus = req.body.paymentStatus;
        if (req.body.status) reservation.status = req.body.status;
        if (req.body.isCarPooling !== undefined) reservation.isCarPooling = Boolean(req.body.isCarPooling);
        if (req.body.carpoolingCompaneros !== undefined) reservation.carpoolingCompaneros = req.body.carpoolingCompaneros;
        if (req.body.modalidadTarifa) reservation.modalidadTarifa = req.body.modalidadTarifa;
        if (req.body.detalleTarifa !== undefined) reservation.detalleTarifa = req.body.detalleTarifa;
        if (req.body.horaLlegadaEstimada) reservation.horaLlegadaEstimada = req.body.horaLlegadaEstimada;
        if (req.body.tipoTurno) reservation.tipoTurno = req.body.tipoTurno;
        if (req.body.comprobantePagoUrl !== undefined) reservation.comprobantePagoUrl = req.body.comprobantePagoUrl;
        if (req.body.aprobadoPor !== undefined) reservation.aprobadoPor = req.body.aprobadoPor;
        if (req.body.fechaAprobacionPago !== undefined) reservation.fechaAprobacionPago = req.body.fechaAprobacionPago;
        if (req.body.minutosExceso !== undefined) reservation.minutosExceso = Number(req.body.minutosExceso) || 0;
        if (req.body.tiempoExcesoTexto !== undefined) reservation.tiempoExcesoTexto = req.body.tiempoExcesoTexto;
        if (req.body.aplicaCobroExceso !== undefined) reservation.aplicaCobroExceso = Boolean(req.body.aplicaCobroExceso);
        if (req.body.gateConfirmed === false) {
            reservation.entryConfirmedAt = null;
            if (reservation.status === 'Ingresada') reservation.status = 'Confirmada';
        }

        await reservation.save();

        res.json({
            status: 'success',
            message: 'Reserva actualizada correctamente',
            reservation: {
                id: reservation.id,
                code: reservation.reservationCode,
                vehiclePlate: reservation.vehiclePlate,
                vehicleModel: reservation.vehicleModel,
                status: reservation.status,
                paymentStatus: reservation.paymentStatus,
                isCarPooling: reservation.isCarPooling,
                carpoolingCompaneros: reservation.carpoolingCompaneros,
                modalidadTarifa: reservation.modalidadTarifa,
                detalleTarifa: reservation.detalleTarifa,
                horaLlegadaEstimada: reservation.horaLlegadaEstimada,
                tipoTurno: reservation.tipoTurno,
                comprobantePagoUrl: reservation.comprobantePagoUrl,
                aprobadoPor: reservation.aprobadoPor,
                fechaAprobacionPago: reservation.fechaAprobacionPago,
                minutosExceso: reservation.minutosExceso,
                tiempoExcesoTexto: reservation.tiempoExcesoTexto,
                aplicaCobroExceso: reservation.aplicaCobroExceso
            }
        });
    } catch (error) {
        console.error('[UpdateReservation] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error al actualizar reserva' });
    }
};

/**
 * Liberación anticipada y voluntaria de espacio (útil para reservas de pago con vehículo ya retirado)
 */
exports.releaseReservationEarly = async (req, res) => {
    try {
        const { id } = req.params;
        const reservation = await Reservation.findOne({
            where: {
                [Op.or]: [
                    { id: isNaN(Number(id)) ? 0 : Number(id) },
                    { reservationCode: String(id).trim() }
                ]
            },
            include: [
                { model: User },
                { model: ParkingSpace }
            ]
        });

        if (!reservation) {
            return res.status(404).json({ status: 'error', message: `Reserva no encontrada: ${id}` });
        }

        if (reservation.status === 'Cancelada' || reservation.status === 'cancelled') {
            return res.status(400).json({ status: 'error', message: 'La reserva ya se encuentra cancelada' });
        }

        if (reservation.status === 'Finalizada') {
            return res.status(400).json({ status: 'error', message: 'El espacio ya se encuentra liberado y finalizado' });
        }

        if (!reservation.exitConfirmedAt) {
            return res.status(400).json({
                status: 'error',
                message: 'El vehículo debe registrar su salida en la aguja antes de liberar el espacio'
            });
        }

        reservation.status = 'Finalizada';
        reservation.liberadoAnticipado = true;
        await reservation.save();

        try {
            const spaceController = require('./spaceController');
            if (reservation.ParkingSpace) {
                spaceController.releaseLockDirect(reservation.ParkingSpace.id);
                spaceController.releaseLockDirect(reservation.ParkingSpace.spaceCode);
            } else if (reservation.parkingSpaceId) {
                spaceController.releaseLockDirect(reservation.parkingSpaceId);
            }
        } catch (eLock) {
            console.warn('[ReleaseEarly] Aviso liberando lock:', eLock.message);
        }

        console.log(`[ReleaseEarly] Espacio de reserva ${reservation.reservationCode} liberado anticipadamente.`);

        res.json({
            status: 'success',
            message: 'Espacio liberado exitosamente en el mapa',
            reservation: {
                id: reservation.id,
                code: reservation.reservationCode,
                status: 'Finalizada',
                liberadoAnticipado: true
            }
        });
    } catch (error) {
        console.error('[ReleaseEarly] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error al liberar el espacio anticipadamente' });
    }
};

/**
 * Envía por correo electrónico un reporte consolidado en Excel (.xls SpreadsheetML)
 * por rango de fechas y filtro de estado (Exclusivo Administradores).
 */
exports.sendRangeReport = async (req, res) => {
    try {
        const userRole = String((req.user && (req.user.role || req.user.rol)) || '').toUpperCase();
        if (userRole !== 'SUPER_ADMIN' && userRole !== 'ADMIN_PARQUEO') {
            return res.status(403).json({
                status: 'error',
                message: 'Permiso denegado. Solo administradores pueden enviar reportes por correo.'
            });
        }
        const { fechaInicio, fechaFin, estadoFiltro = 'TODOS', destinatarios = null, tipoReporte = 'RANGO' } = req.body || {};
        const cronJob = require('../services/cronJob');
        const result = await cronJob.runClosingReport({
            fechaInicio,
            fechaFin,
            estadoFiltro,
            recipients: destinatarios,
            tipoReporte
        });

        if (!result.enviado) {
            return res.json({
                status: 'skipped',
                message: result.motivo === 'SIN_RESERVAS'
                    ? 'No se encontraron reservas en el rango seleccionado para enviar.'
                    : (result.motivo === 'SIN_DESTINATARIOS'
                        ? 'No hay destinatarios válidos configurados para recibir el reporte.'
                        : `No se pudo enviar el reporte: ${result.error || result.motivo}`),
                ...result
            });
        }

        res.json({
            status: 'success',
            message: `Reporte Excel (${result.filename}) enviado exitosamente a ${result.destinatarios.join(', ')}.`,
            ...result
        });
    } catch (error) {
        console.error('[SendRangeReport] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error al enviar el reporte por correo: ' + error.message });
    }
};


