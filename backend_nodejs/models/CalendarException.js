const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const CalendarException = sequelize.define('CalendarException', {
    id: {
        type: DataTypes.INTEGER,
        autoIncrement: true,
        primaryKey: true
    },
    exceptionDate: {
        type: DataTypes.DATEONLY,
        allowNull: false,
        unique: true
    },
    description: {
        type: DataTypes.STRING,
        allowNull: true
    },
    isBlocked: {
        type: DataTypes.BOOLEAN,
        defaultValue: true
    }
}, {
    tableName: 'calendar_exceptions',
    timestamps: true
});

module.exports = CalendarException;
