const { ParkingSpace, Reservation, User } = require('../models');
const { Op } = require('sequelize');

// Almacén en memoria de bloqueos temporales de espacios (5 minutos de retención mientras el usuario reserva)
// Key: spaceId (ej: 'sp-1'), Value: { spaceId, spaceCode, userEmail, userName, date, expiraAt, createdAt }
const temporalLocks = new Map();

// Limpieza periódica de bloqueos vencidos
function cleanupExpiredLocks() {
    const now = Date.now();
    for (const [key, lock] of temporalLocks.entries()) {
        if (lock.expiraAt <= now) {
            temporalLocks.delete(key);
        }
    }
}
setInterval(cleanupExpiredLocks, 10000); // Cada 10 segundos

const defaultSpacesFallback = [
    { id: 'sp-1', code: 'A-01', orden: 1, zone: 'ESTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { id: 'sp-2', code: 'A-02', orden: 2, zone: 'ESTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { id: 'sp-3', code: 'A-03', orden: 3, zone: 'ESTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { id: 'sp-4', code: 'A-04', orden: 4, zone: 'ESTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { id: 'sp-5', code: 'A-05', orden: 5, zone: 'ESTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { id: 'sp-6', code: 'B-01', orden: 6, zone: 'OESTE', isCovered: false, isVIPOnly: false, isGratis: false, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { id: 'sp-7', code: 'B-02', orden: 7, zone: 'OESTE', isCovered: false, isVIPOnly: false, isGratis: false, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { id: 'sp-8', code: 'B-03', orden: 8, zone: 'OESTE', isCovered: false, isVIPOnly: false, isGratis: false, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { id: 'sp-9', code: 'B-04', orden: 9, zone: 'OESTE', isCovered: false, isVIPOnly: false, isGratis: false, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: true },
    { id: 'sp-10', code: 'C-01', orden: 10, zone: 'NORTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: true, turnoPermitido: 'TODOS', inMaintenance: false }
];

exports.getAllSpaces = async (req, res) => {
    try {
        const spaces = await ParkingSpace.findAll({
            attributes: ['id', 'spaceCode', 'orden', 'zone', 'isCovered', 'isVIPOnly', 'isGratis', 'isCarPooling', 'turnoPermitido', 'inMaintenance'],
            order: [['orden', 'ASC']]
        });
        
        // Formatear para el frontend
        const formattedSpaces = spaces.map(sp => ({
            id: `sp-${sp.id}`,
            code: sp.spaceCode,
            orden: sp.orden,
            zone: sp.zone,
            isCovered: sp.isCovered,
            isVIPOnly: sp.isVIPOnly,
            isGratis: sp.isGratis,
            isCarPooling: sp.isCarPooling,
            turnoPermitido: sp.turnoPermitido,
            inMaintenance: sp.inMaintenance
        }));

        res.json({ status: 'success', spaces: formattedSpaces, data: formattedSpaces });
    } catch (error) {
        console.warn('Advertencia obteniendo espacios de DB, usando fallback:', error.message);
        res.json({ status: 'success', spaces: defaultSpacesFallback, data: defaultSpacesFallback });
    }
};

exports.toggleMaintenance = async (req, res) => {
    try {
        const spaceId = parseInt(req.params.id.replace('sp-', ''), 10);
        const { inMaintenance } = req.body;
        
        await ParkingSpace.update({ inMaintenance }, { where: { id: spaceId } });
        res.json({ status: 'success', message: 'Mantenimiento actualizado' });
    } catch (error) {
        console.error('Error al actualizar mantenimiento:', error);
        res.status(500).json({ status: 'error', message: 'Error interno' });
    }
};

/**
 * Retener temporalmente un espacio (5 minutos mientras se confirma la reserva)
 */
exports.lockSpace = async (req, res) => {
    try {
        cleanupExpiredLocks();
        const rawId = String(req.params.id || '');
        const normalizedId = rawId.startsWith('sp-') ? rawId : `sp-${rawId}`;
        const numericId = parseInt(rawId.replace('sp-', ''), 10);

        const { userEmail, userName, date, durationMinutes = 5, spaceCode: bodySpaceCode } = req.body;
        const now = Date.now();
        const expiraAt = now + (Number(durationMinutes) * 60 * 1000);

        // Verificar si ya está retenido por otro colaborador
        const existingLock = temporalLocks.get(normalizedId);
        if (existingLock && existingLock.expiraAt > now && existingLock.userEmail && userEmail && existingLock.userEmail.trim().toLowerCase() !== userEmail.trim().toLowerCase()) {
            return res.status(409).json({
                status: 'error',
                isConflict: true,
                message: `El espacio ya está retenido por otro colaborador (${existingLock.userName || 'Usuario'}). Intenta con otro o espera unos minutos.`,
                lock: existingLock
            });
        }

        // Obtener datos del espacio de forma segura sin romper la retención
        let spaceCode = bodySpaceCode || null;
        if (!spaceCode && !isNaN(numericId)) {
            try {
                const space = await ParkingSpace.findByPk(numericId, { attributes: ['id', 'spaceCode'] });
                if (space && space.spaceCode) {
                    spaceCode = space.spaceCode;
                }
            } catch (dbErr) {
                console.warn('[LockSpace] No se pudo leer spaceCode de DB (fallback a id):', dbErr.message);
            }
        }
        if (!spaceCode) {
            spaceCode = rawId.replace('sp-', '');
        }

        const newLock = {
            id: normalizedId,
            espacioId: normalizedId,
            espacioCode: spaceCode,
            userEmail: userEmail || 'anónimo',
            userName: userName || 'Colaborador',
            date: date,
            expiraAt: expiraAt,
            createdAt: now
        };

        temporalLocks.set(normalizedId, newLock);

        return res.json({
            status: 'success',
            message: 'Espacio retenido temporalmente',
            expiraAt,
            lock: newLock
        });
    } catch (error) {
        console.error('[LockSpace] Error no crítico al retener espacio:', error);
        const rawId = String(req.params.id || '');
        const normalizedId = rawId.startsWith('sp-') ? rawId : `sp-${rawId}`;
        const fallbackLock = {
            id: normalizedId,
            espacioId: normalizedId,
            espacioCode: req.body.spaceCode || rawId.replace('sp-', ''),
            userEmail: req.body.userEmail || 'anónimo',
            userName: req.body.userName || 'Colaborador',
            date: req.body.date,
            expiraAt: Date.now() + 5 * 60 * 1000,
            createdAt: Date.now()
        };
        temporalLocks.set(normalizedId, fallbackLock);
        return res.json({
            status: 'success',
            message: 'Espacio retenido correctamente',
            expiraAt: fallbackLock.expiraAt,
            lock: fallbackLock
        });
    }
};

/**
 * Liberador directo en memoria (utilizado internamente por reservationController)
 */
exports.releaseLockDirect = (rawId) => {
    if (!rawId) return;
    const strId = String(rawId);
    const normalizedId = strId.startsWith('sp-') ? strId : `sp-${strId}`;
    const plainId = strId.replace('sp-', '');
    temporalLocks.delete(normalizedId);
    temporalLocks.delete(plainId);
    temporalLocks.delete(`sp-${plainId}`);
};

/**
 * Liberar retención temporal de un espacio
 */
exports.unlockSpace = async (req, res) => {
    try {
        const rawId = req.params.id;
        exports.releaseLockDirect(rawId);

        res.json({ status: 'success', message: 'Retención liberada' });
    } catch (error) {
        console.error('[UnlockSpace] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error al liberar retención' });
    }
};

/**
 * Endpoint consolidado de sincronización en tiempo real:
 * Devuelve bloqueos temporales activos y reservas activas
 */
exports.getLiveStatus = async (req, res) => {
    try {
        cleanupExpiredLocks();
        const date = req.query.date;

        // Obtener reservas activas primero para purgar cualquier retención residual
        let reservations = [];
        try {
            const whereClause = {
                status: { [Op.in]: ['Pendiente', 'Confirmada', 'Ingresada', 'Ausente'] }
            };
            if (date) {
                whereClause.date = date;
            }

            reservations = await Reservation.findAll({
                where: whereClause,
                include: [
                    { model: User, attributes: ['name', 'email'] },
                    { model: ParkingSpace, attributes: ['id', 'spaceCode', 'zone'] }
                ]
            });

            // Limpiar cualquier retención residual para espacios que ya tienen una reserva activa
            for (const r of reservations) {
                if (r.status !== 'cancelled' && r.status !== 'Ausente' && r.status !== 'Cancelada') {
                    if (r.ParkingSpace) {
                        exports.releaseLockDirect(r.ParkingSpace.id);
                        exports.releaseLockDirect(r.ParkingSpace.spaceCode);
                    } else if (r.parkingSpaceId) {
                        exports.releaseLockDirect(r.parkingSpaceId);
                    }
                }
            }
        } catch (dbErr) {
            console.warn('[GetLiveStatus] Fallo al consultar reservas en DB:', dbErr.message);
        }

        // Construir mapa de bloqueos
        const locksObj = {};
        for (const [key, lock] of temporalLocks.entries()) {
            if (!date || !lock.date || lock.date === date) {
                locksObj[key] = lock;
            }
        }

        const formattedReservations = reservations.map(r => {
            const rawStatus = r.status || 'Pendiente';
            const isAusente = rawStatus === 'Ausente';
            const isCancelada = rawStatus === 'Cancelada' || rawStatus === 'cancelled';
            const isIngresada = rawStatus === 'Ingresada';

            return {
                id: r.id,
                code: r.reservationCode,
                status: (isCancelada || isAusente) ? 'cancelled' : rawStatus,
                rawStatus: rawStatus,
                isAusente: isAusente,
                date: r.date,
                startTime: r.startTime,
                endTime: r.endTime,
                spaceId: r.ParkingSpace ? `sp-${r.ParkingSpace.id}` : (r.parkingSpaceId ? `sp-${r.parkingSpaceId}` : null),
                spaceCode: r.ParkingSpace ? r.ParkingSpace.spaceCode : null,
                gateConfirmed: Boolean(r.entryConfirmedAt || isIngresada),
                vehicleExited: Boolean(r.exitConfirmedAt),
                estadoAsistencia: isAusente ? 'AUSENTE' : (isCancelada ? 'CANCELADA' : (r.entryConfirmedAt ? 'PRESENTE' : 'PENDIENTE'))
            };
        });

        res.json({
            status: 'success',
            serverTime: new Date().toISOString(),
            timestamp: Date.now(),
            locks: locksObj,
            reservations: formattedReservations
        });
    } catch (error) {
        console.error('[GetLiveStatus] Error:', error);
        res.json({
            status: 'success',
            serverTime: new Date().toISOString(),
            timestamp: Date.now(),
            locks: {},
            reservations: []
        });
    }
};

/**
 * Crear un nuevo espacio físico de parqueo
 */
exports.createSpace = async (req, res) => {
    try {
        const { code, spaceCode, zone, orden, isCovered, isVIPOnly, isGratis, isCarPooling, turnoPermitido, inMaintenance } = req.body;
        const finalCode = (code || spaceCode || '').trim();

        if (!finalCode) {
            return res.status(400).json({ status: 'error', message: 'El código del espacio es obligatorio.' });
        }

        const existing = await ParkingSpace.findOne({
            attributes: ['id', 'spaceCode'],
            where: { spaceCode: finalCode }
        });
        if (existing) {
            return res.status(400).json({ status: 'error', message: `Ya existe un espacio con el código ${finalCode}.` });
        }

        let finalOrden = orden !== undefined && orden !== null && orden !== '' ? Number(orden) : null;
        if (!finalOrden) {
            const count = await ParkingSpace.count();
            finalOrden = count + 1;
        }

        const newSpace = await ParkingSpace.create({
            spaceCode: finalCode,
            zone: (zone && String(zone).trim()) || 'Zona General',
            orden: finalOrden,
            isCovered: isCovered !== undefined ? Boolean(isCovered) : true,
            isVIPOnly: isVIPOnly !== undefined ? Boolean(isVIPOnly) : false,
            isGratis: isGratis !== undefined ? Boolean(isGratis) : true,
            isCarPooling: isCarPooling !== undefined ? Boolean(isCarPooling) : false,
            turnoPermitido: turnoPermitido || 'TODOS',
            inMaintenance: Boolean(inMaintenance)
        });

        const formatted = {
            id: `sp-${newSpace.id}`,
            code: newSpace.spaceCode,
            orden: newSpace.orden,
            zone: newSpace.zone,
            isCovered: newSpace.isCovered,
            isVIPOnly: newSpace.isVIPOnly,
            isGratis: newSpace.isGratis,
            isCarPooling: newSpace.isCarPooling,
            turnoPermitido: newSpace.turnoPermitido,
            inMaintenance: newSpace.inMaintenance
        };

        res.status(201).json({
            status: 'success',
            message: 'Espacio creado exitosamente',
            data: formatted,
            space: formatted
        });
    } catch (error) {
        console.error('[CreateSpace] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error interno al crear espacio: ' + error.message });
    }
};

/**
 * Actualizar datos de un espacio existente (Zona, código, orden, etc.)
 */
exports.updateSpace = async (req, res) => {
    try {
        const rawId = req.params.id;
        const numericId = parseInt(String(rawId).replace('sp-', ''), 10);
        if (isNaN(numericId)) {
            return res.status(400).json({ status: 'error', message: 'ID de espacio no válido.' });
        }

        const space = await ParkingSpace.findByPk(numericId, {
            attributes: ['id', 'spaceCode', 'orden', 'zone', 'isCovered', 'isVIPOnly', 'isGratis', 'isCarPooling', 'turnoPermitido', 'inMaintenance']
        });
        if (!space) {
            return res.status(404).json({ status: 'error', message: 'Espacio no encontrado.' });
        }

        const { code, spaceCode, zone, orden, isCovered, isVIPOnly, isGratis, isCarPooling, turnoPermitido, inMaintenance } = req.body;

        const newCode = (code || spaceCode || '').trim();
        if (newCode && newCode !== space.spaceCode) {
            const conflict = await ParkingSpace.findOne({
                attributes: ['id', 'spaceCode'],
                where: {
                    spaceCode: newCode,
                    id: { [Op.ne]: numericId }
                }
            });
            if (conflict) {
                return res.status(400).json({ status: 'error', message: `Ya existe otro espacio con el código ${newCode}.` });
            }
            space.spaceCode = newCode;
        }

        if (zone !== undefined) {
            space.zone = String(zone).trim() || 'Zona General';
        }
        if (orden !== undefined && orden !== null && orden !== '') {
            space.orden = Number(orden);
        }
        if (isCovered !== undefined) {
            space.isCovered = Boolean(isCovered);
        }
        if (isVIPOnly !== undefined) {
            space.isVIPOnly = Boolean(isVIPOnly);
        }
        if (isGratis !== undefined) {
            space.isGratis = Boolean(isGratis);
        }
        if (isCarPooling !== undefined) {
            space.isCarPooling = Boolean(isCarPooling);
        }
        if (turnoPermitido !== undefined) {
            space.turnoPermitido = String(turnoPermitido);
        }
        if (inMaintenance !== undefined) {
            space.inMaintenance = Boolean(inMaintenance);
        }

        await space.save();

        const formatted = {
            id: `sp-${space.id}`,
            code: space.spaceCode,
            orden: space.orden,
            zone: space.zone,
            isCovered: space.isCovered,
            isVIPOnly: space.isVIPOnly,
            isGratis: space.isGratis,
            isCarPooling: space.isCarPooling,
            turnoPermitido: space.turnoPermitido,
            inMaintenance: space.inMaintenance
        };

        res.json({
            status: 'success',
            message: 'Espacio actualizado correctamente',
            data: formatted,
            space: formatted
        });
    } catch (error) {
        console.error('[UpdateSpace] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error interno al actualizar espacio: ' + error.message });
    }
};

/**
 * Eliminar un espacio
 */
exports.deleteSpace = async (req, res) => {
    try {
        const rawId = req.params.id;
        const numericId = parseInt(String(rawId).replace('sp-', ''), 10);
        if (isNaN(numericId)) {
            return res.status(400).json({ status: 'error', message: 'ID de espacio no válido.' });
        }

        const space = await ParkingSpace.findByPk(numericId, {
            attributes: ['id', 'spaceCode']
        });
        if (!space) {
            return res.status(404).json({ status: 'error', message: 'Espacio no encontrado.' });
        }

        // Verificar si tiene reservas activas o pendientes
        const activeResCount = await Reservation.count({
            where: {
                parkingSpaceId: numericId,
                status: { [Op.in]: ['Pendiente', 'Confirmada', 'Ingresada'] }
            }
        });

        if (activeResCount > 0) {
            return res.status(400).json({
                status: 'error',
                message: `No se puede eliminar el espacio ${space.spaceCode} porque tiene ${activeResCount} reserva(s) activa(s) o pendiente(s).`
            });
        }

        // Liberar bloqueos si existieran
        exports.releaseLockDirect(space.id);
        exports.releaseLockDirect(space.spaceCode);

        // Desvincular reservas históricas para no violar integridad referencial
        await Reservation.update(
            { parkingSpaceId: null },
            { where: { parkingSpaceId: numericId } }
        );

        await space.destroy();

        res.json({
            status: 'success',
            message: `Espacio ${space.spaceCode} eliminado correctamente`
        });
    } catch (error) {
        console.error('[DeleteSpace] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error interno al eliminar espacio: ' + error.message });
    }
};

/**
 * Reordenar orden de visualización de espacios en lote
 */
exports.reorderSpaces = async (req, res) => {
    try {
        const { spaces } = req.body;
        if (!Array.isArray(spaces)) {
            return res.status(400).json({ status: 'error', message: 'Lista de espacios no válida.' });
        }

        for (const item of spaces) {
            if (item && item.id !== undefined && item.orden !== undefined) {
                const numericId = parseInt(String(item.id).replace('sp-', ''), 10);
                if (!isNaN(numericId)) {
                    await ParkingSpace.update(
                        { orden: Number(item.orden) },
                        { where: { id: numericId } }
                    );
                }
            }
        }

        res.json({
            status: 'success',
            message: 'Orden de espacios actualizado en la base de datos'
        });
    } catch (error) {
        console.error('[ReorderSpaces] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error al reordenar espacios: ' + error.message });
    }
};


