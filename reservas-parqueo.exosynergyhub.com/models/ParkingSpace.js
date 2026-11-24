const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const ParkingSpace = sequelize.define('ParkingSpace', {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true
    },
    spaceCode: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true // Ej: A-01
    },
    orden: {
        type: DataTypes.INTEGER,
        defaultValue: 1
    },
    zone: {
        type: DataTypes.STRING,
        allowNull: false // Ej: ZONA-ESTE
    },
    isCovered: {
        type: DataTypes.BOOLEAN,
        defaultValue: true
    },
    isVIPOnly: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    isGratis: {
        type: DataTypes.BOOLEAN,
        defaultValue: true
    },
    isCarPooling: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    },
    turnoPermitido: {
        type: DataTypes.STRING,
        defaultValue: 'TODOS'
    },
    inMaintenance: {
        type: DataTypes.BOOLEAN,
        defaultValue: false
    }
}, {
    tableName: 'parking_spaces',
    timestamps: true
});

module.exports = ParkingSpace;
