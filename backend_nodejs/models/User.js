const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const User = sequelize.define('User', {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true
    },
    name: {
        type: DataTypes.STRING,
        allowNull: false
    },
    identificacion: {
        type: DataTypes.STRING(50),
        allowNull: true
    },
    identificacionNorm: {
        type: DataTypes.STRING(50),
        allowNull: true
    },
    email: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true
    },
    password: {
        type: DataTypes.STRING,
        allowNull: false
    },
    role: {
        type: DataTypes.STRING,
        defaultValue: 'colaborador' // admin, colaborador, etc.
    },
    vehiclePlate: {
        type: DataTypes.STRING,
        allowNull: true
    },
    vehicleModel: {
        type: DataTypes.STRING,
        allowNull: true
    },
    phone: {
        type: DataTypes.STRING,
        allowNull: true
    },
    status: {
        type: DataTypes.STRING,
        defaultValue: 'activo'
    },
    estadoActivacion: {
        type: DataTypes.STRING(30),
        allowNull: true,
        defaultValue: 'ACTIVO'
    },
    bloqueado: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    bloqueadoHasta: {
        type: DataTypes.DATE,
        allowNull: true
    },
    motivoBloqueo: {
        type: DataTypes.STRING,
        allowNull: true
    },
    deduccionPlanillaVerificada: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    codigoCarnet: {
        type: DataTypes.STRING(20),
        allowNull: true,
        unique: true // Ej: DVU849201538
    },
    tokenPerfil: {
        type: DataTypes.TEXT,
        allowNull: true // JWT firmado permanente
    },
    tokenPerfilFecha: {
        type: DataTypes.DATE,
        allowNull: true
    },
    tokenActivacion: {
        type: DataTypes.STRING(128),
        allowNull: true
    },
    tokenActivacionExpira: {
        type: DataTypes.DATE,
        allowNull: true
    },
    fechaActivacion: {
        type: DataTypes.DATE,
        allowNull: true
    },
    loginPorTokenHabilitado: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false
    },
    loginTokenHash: {
        type: DataTypes.STRING(255),
        allowNull: true
    },
    loginTokenExpira: {
        type: DataTypes.DATE,
        allowNull: true
    },
    loginTokenUsado: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false
    },
    loginTokenIntentos: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0
    },
    eliminado: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    fechaEliminacion: {
        type: DataTypes.DATE,
        allowNull: true
    },
    eliminadoPor: {
        type: DataTypes.STRING,
        allowNull: true
    }
}, {
    tableName: 'users',
    timestamps: true
});

module.exports = User;
