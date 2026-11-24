const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Reservation = sequelize.define('Reservation', {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true
    },
    reservationCode: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true // Ej: DAV-PK-1234
    },
    status: {
        type: DataTypes.STRING,
        defaultValue: 'Pendiente' // Pendiente, Confirmada, Ingresada, Finalizada, Cancelada, Ausente
    },
    date: {
        type: DataTypes.DATEONLY,
        allowNull: false
    },
    startTime: {
        type: DataTypes.TIME,
        allowNull: false
    },
    endTime: {
        type: DataTypes.TIME,
        allowNull: false
    },
    vehiclePlate: {
        type: DataTypes.STRING,
        allowNull: false
    },
    vehicleModel: {
        type: DataTypes.STRING,
        allowNull: true
    },
    notes: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    isCarPooling: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    carpoolingCompaneros: {
        type: DataTypes.JSON,
        allowNull: true
    },
    modalidadTarifa: {
        type: DataTypes.STRING,
        allowNull: true // HORA, TURNO, DIA, GRATIS
    },
    detalleTarifa: {
        type: DataTypes.STRING,
        allowNull: true
    },
    minutosExceso: {
        type: DataTypes.INTEGER,
        defaultValue: 0
    },
    tiempoExcesoTexto: {
        type: DataTypes.STRING,
        allowNull: true
    },
    aplicaCobroExceso: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    horaLlegadaEstimada: {
        type: DataTypes.TIME,
        allowNull: true
    },
    tipoTurno: {
        type: DataTypes.STRING,
        allowNull: true // Mañana, Tarde, Completo
    },
    comprobantePagoUrl: {
        type: DataTypes.TEXT('long'),
        allowNull: true
    },
    aprobadoPor: {
        type: DataTypes.STRING,
        allowNull: true
    },
    fechaAprobacionPago: {
        type: DataTypes.DATE,
        allowNull: true
    },
    paymentMethod: {
        type: DataTypes.STRING,
        allowNull: true
    },
    paymentStatus: {
        type: DataTypes.STRING,
        defaultValue: 'Pendiente'
    },
    amount: {
        type: DataTypes.DECIMAL(10, 2),
        defaultValue: 0.00
    },
    // Auditoría
    entryConfirmedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    exitConfirmedAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    cancelledAt: {
        type: DataTypes.DATE,
        allowNull: true
    },
    cancelReason: {
        type: DataTypes.STRING,
        allowNull: true
    },
    qrCodeLink: {
        type: DataTypes.STRING,
        allowNull: true
    },
    // Blindaje contra correos duplicados / SPAMMING
    entryEmailSent: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    noShowEmailSent: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    upcomingEmailSent: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    expiringEmailSent: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    }
}, {
    tableName: 'reservations',
    timestamps: true
});

module.exports = Reservation;

