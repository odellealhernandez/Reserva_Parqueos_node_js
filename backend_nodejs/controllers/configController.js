const { CalendarException, SystemConfig } = require('../models');

const defaultSystemConfigs = {
    diasSemana: [
        { dia: 'Lunes', habilitado: true, horaApertura: '06:30', horaCierre: '19:30', cupoTotal: 24, cupoGratis: 6 },
        { dia: 'Martes', habilitado: true, horaApertura: '06:30', horaCierre: '19:30', cupoTotal: 24, cupoGratis: 6 },
        { dia: 'Miércoles', habilitado: true, horaApertura: '06:30', horaCierre: '19:30', cupoTotal: 24, cupoGratis: 6 },
        { dia: 'Jueves', habilitado: true, horaApertura: '06:30', horaCierre: '19:30', cupoTotal: 24, cupoGratis: 6 },
        { dia: 'Viernes', habilitado: true, horaApertura: '06:30', horaCierre: '18:30', cupoTotal: 24, cupoGratis: 6 },
        { dia: 'Sábado', habilitado: false, horaApertura: '08:00', horaCierre: '14:00', cupoTotal: 0, cupoGratis: 0 },
        { dia: 'Domingo', habilitado: false, horaApertura: '08:00', horaCierre: '14:00', cupoTotal: 0, cupoGratis: 0 }
    ],
    tiempoRetencionMinutos: 5,
    tiempoMaxConfirmacionPagoMinutos: 30,
    tiempoMaxConfirmacionPagoHHMM: '00:30',
    tiempoAnticipacionEsperaMinutos: 15,
    tiempoGraciaIngresoMinutos: 30,
    horaLiberacionManana: '18:00',
    diasAnticipacionReserva: 1,
    diasPenalizacionAusente: 2,
    tarifaPorHoraDefault: 500,
    tipoTarifaDefault: 'HORA', // 'HORA', 'TURNO', 'DIA'
    tarifaPorDiaDefault: 2500,
    tarifaPorTurnoDefault: 1500,
    horarioMananaInicio: '07:30',
    horarioMananaFin: '13:00',
    horarioTardeInicio: '13:00',
    horarioTardeFin: '18:30',
    rolesValidarComprobantes: ['SUPER_ADMIN', 'ADMIN_PARQUEO', 'USUARIO_AGUJA'],
    rolesEscanearQR: ['SUPER_ADMIN', 'ADMIN_PARQUEO', 'USUARIO_AGUJA'],
    cronAutoAusenteHabilitado: true,
    cronFrecuenciaMinutos: 5,
    notificarEmailAusente: true,
    terminosDeduccionPlanilla: 'Por medio de la presente, el colaborador autoriza expresamente a Banco DV (Costa Rica) S.A. a deducir de su salario mensual el monto correspondiente a las tarifas vigentes por concepto de uso de espacios de parqueo tarifados o de pago en las sedes de la institución, conforme al registro de reservas autorizadas en el sistema.',
    instruccionesOtrosPagos: 'Para cancelar mediante transferencia o SINPE Móvil:\n• SINPE Móvil: 8888-0000 (Detalle: Nombre y Placa)\n• Cuenta IBAN: CR05010400000000000000\n• Adjunte el comprobante digital en formato JPG, PNG o PDF. Una vez enviado, el equipo administrativo tendrá hasta 30 minutos para confirmar su reserva.'
};

const defaultExceptions = [
    { exceptionDate: '2026-12-01', description: 'Día Abolición del Ejército', isBlocked: true },
    { exceptionDate: '2026-12-25', description: 'Navidad', isBlocked: true },
    { exceptionDate: '2026-12-31', description: 'Fin de Año', isBlocked: true },
    { exceptionDate: '2027-01-01', description: 'Año Nuevo', isBlocked: true }
];

// === EXCEPCIONES ===
exports.getExceptions = async (req, res) => {
    try {
        let exceptions = await CalendarException.findAll({
            order: [['exceptionDate', 'ASC']]
        });

        // Sembrado automático si la tabla está vacía
        if (exceptions.length === 0) {
            await CalendarException.bulkCreate(defaultExceptions);
            exceptions = await CalendarException.findAll({
                order: [['exceptionDate', 'ASC']]
            });
        }

        // Mapear para el frontend
        const formatted = exceptions.map(e => ({
            id: `ex-${e.id}`,
            date: e.exceptionDate,
            reason: e.description,
            isBlocked: e.isBlocked
        }));
        res.json({ status: 'success', data: formatted });
    } catch (error) {
        console.error('Error al obtener excepciones:', error);
        res.status(500).json({ status: 'error', message: 'Error interno' });
    }
};

exports.createException = async (req, res) => {
    try {
        const { date, reason, isBlocked } = req.body;
        const newEx = await CalendarException.create({
            exceptionDate: date,
            description: reason,
            isBlocked
        });
        res.json({ status: 'success', data: { id: `ex-${newEx.id}`, date: newEx.exceptionDate, reason: newEx.description, isBlocked: newEx.isBlocked } });
    } catch (error) {
        console.error('Error al crear excepcion:', error);
        res.status(500).json({ status: 'error', message: 'Error interno' });
    }
};

exports.deleteException = async (req, res) => {
    try {
        const id = parseInt(req.params.id.replace('ex-', ''));
        await CalendarException.destroy({ where: { id } });
        res.json({ status: 'success' });
    } catch (error) {
        console.error('Error al eliminar excepcion:', error);
        res.status(500).json({ status: 'error', message: 'Error interno' });
    }
};

// === CONFIGURACIÓN DEL SISTEMA ===
exports.getConfig = async (req, res) => {
    try {
        let configs = await SystemConfig.findAll();

        // Sembrado automático si la tabla está vacía
        if (configs.length === 0) {
            const rows = Object.keys(defaultSystemConfigs).map(key => {
                const val = defaultSystemConfigs[key];
                return {
                    configKey: key,
                    configValue: typeof val === 'object' ? JSON.stringify(val) : String(val)
                };
            });
            await SystemConfig.bulkCreate(rows);
            return res.json({ status: 'success', data: defaultSystemConfigs });
        }

        let payload = {};
        configs.forEach(c => {
            let val = c.configValue;
            if (val && typeof val === 'string' && (val.startsWith('{') || val.startsWith('['))) {
                try {
                    val = JSON.parse(val);
                } catch (_) {}
            }
            payload[c.configKey] = val;
        });

        // Asegurar que diasSemana exista en el payload
        if (!payload.diasSemana) {
            payload.diasSemana = defaultSystemConfigs.diasSemana;
        }

        res.json({ status: 'success', data: payload });
    } catch (error) {
        console.error('Error al obtener configuracion:', error);
        res.status(500).json({ status: 'error', message: 'Error interno' });
    }
};

exports.updateConfig = async (req, res) => {
    try {
        const payload = req.body; // { horarioMananaInicio: '06:30', ... }
        for (const key in payload) {
            let rawVal = payload[key];
            if (typeof rawVal === 'object' && rawVal !== null) {
                rawVal = JSON.stringify(rawVal);
            }
            const value = rawVal !== null && rawVal !== undefined ? rawVal.toString() : '';
            // Hacer upsert (update o insert)
            const config = await SystemConfig.findOne({ where: { configKey: key } });
            if (config) {
                await config.update({ configValue: value });
            } else {
                await SystemConfig.create({ configKey: key, configValue: value });
            }
        }
        res.json({ status: 'success', message: 'Configuración actualizada' });
    } catch (error) {
        console.error('Error al actualizar configuracion:', error);
        res.status(500).json({ status: 'error', message: 'Error interno' });
    }
};

exports.runCronCheck = async (req, res) => {
    try {
        const { runReservationCheck } = require('../services/cronJob');
        const result = await runReservationCheck();
        res.json({ status: 'success', message: 'Revisión de reservas completada', data: result });
    } catch (error) {
        console.error('Error al ejecutar cron manual:', error);
        res.status(500).json({ status: 'error', message: error.message || 'Error al ejecutar cron' });
    }
};
