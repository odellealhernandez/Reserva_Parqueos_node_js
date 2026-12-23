const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const bcrypt = require('bcrypt');
const { sequelize, ParkingSpace, SystemConfig, CalendarException, User } = require('./models');

const defaultSpaces = [
    { spaceCode: 'A-01', orden: 1, zone: 'ZONA-ESTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'A-02', orden: 2, zone: 'ZONA-ESTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'A-03', orden: 3, zone: 'ZONA-ESTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'A-04', orden: 4, zone: 'ZONA-ESTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'A-05', orden: 5, zone: 'ZONA-ESTE', isCovered: true, isVIPOnly: false, isGratis: true, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'B-01', orden: 6, zone: 'ZONA-OESTE', isCovered: false, isVIPOnly: false, isGratis: false, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'B-02', orden: 7, zone: 'ZONA-OESTE', isCovered: false, isVIPOnly: false, isGratis: false, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'B-03', orden: 8, zone: 'ZONA-OESTE', isCovered: false, isVIPOnly: false, isGratis: false, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'B-04', orden: 9, zone: 'ZONA-OESTE', isCovered: false, isVIPOnly: false, isGratis: false, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'C-01', orden: 10, zone: 'ZONA-NORTE', isCovered: true, isVIPOnly: true, isGratis: true, isCarPooling: true, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'C-02', orden: 11, zone: 'ZONA-NORTE', isCovered: true, isVIPOnly: true, isGratis: true, isCarPooling: true, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'B-05', orden: 12, zone: 'ZONA-SUR', isCovered: false, isVIPOnly: false, isGratis: false, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false },
    { spaceCode: 'B-06', orden: 13, zone: 'ZONA-SUR', isCovered: false, isVIPOnly: false, isGratis: false, isCarPooling: false, turnoPermitido: 'TODOS', inMaintenance: false }
];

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
    loginTokenValidezMMSS: '15:00',
    loginTokenValidezSegundos: 900,
    loginTokenMaxIntentos: 5,
    horaLiberacionManana: '18:00',
    diasAnticipacionReserva: 1,
    diasPenalizacionAusente: 2,
    tarifaPorHoraDefault: 500,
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

async function seed() {
    try {
        await sequelize.authenticate();
        console.log('Conectado a la base de datos MariaDB para inicialización...');

        // Asegurar que las tablas existan sin destruirlas si ya tienen datos
        await sequelize.sync({ alter: true });

        // 1. Espacios
        const countSpaces = await ParkingSpace.count();
        if (countSpaces === 0) {
            await ParkingSpace.bulkCreate(defaultSpaces);
            console.log('✅ 13 espacios oficiales insertados con éxito.');
        } else {
            console.log(`ℹ️ Espacios ya existentes (${countSpaces}).`);
        }

        // 2. Parámetros Operativos y Días de la Semana
        const countConfigs = await SystemConfig.count();
        if (countConfigs === 0) {
            const rows = Object.keys(defaultSystemConfigs).map(key => {
                const val = defaultSystemConfigs[key];
                return {
                    configKey: key,
                    configValue: typeof val === 'object' ? JSON.stringify(val) : String(val)
                };
            });
            await SystemConfig.bulkCreate(rows);
            console.log('✅ Parámetros operativos y días de la semana inicializados con éxito.');
        } else {
            // Asegurar que diasSemana exista
            const hasDias = await SystemConfig.findOne({ where: { configKey: 'diasSemana' } });
            if (!hasDias) {
                await SystemConfig.create({
                    configKey: 'diasSemana',
                    configValue: JSON.stringify(defaultSystemConfigs.diasSemana)
                });
                console.log('✅ Capacidad semanal (diasSemana) agregada a la configuración existente.');
            } else {
                console.log('ℹ️ Configuración operativa ya inicializada.');
            }
        }

        // 3. Feriados y Excepciones
        const countEx = await CalendarException.count();
        if (countEx === 0) {
            await CalendarException.bulkCreate(defaultExceptions);
            console.log('✅ Feriados y excepciones inicializados con éxito.');
        } else {
            console.log(`ℹ️ Feriados ya existentes (${countEx}).`);
        }

        // 4. Usuario Administrador por defecto
        const countUsers = await User.count();
        if (countUsers === 0) {
            const salt = await bcrypt.genSalt(10);
            const hashedPassword = await bcrypt.hash('admin123', salt);
            await User.create({
                name: 'Odel Leal Hernandez',
                email: 'odel.leal.hernandez@gmail.com',
                password: hashedPassword,
                role: 'SUPER_ADMIN',
                vehiclePlate: 'BCD-040484',
                vehicleModel: 'Automóvil',
                codigoCarnet: 'DVU100000001'
            });
            console.log('✅ Usuario Administrador inicial creado (odel.leal.hernandez@gmail.com / clave temporal: admin123).');
        } else {
            console.log(`ℹ️ Usuarios ya existentes (${countUsers}).`);
        }

        console.log('\n🎉 ¡Poblado inicial de la base de datos completado exitosamente!');
        process.exit(0);
    } catch (error) {
        console.error('❌ Error haciendo seeding:', error);
        process.exit(1);
    }
}

seed();
