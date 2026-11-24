const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const SystemConfig = sequelize.define('SystemConfig', {
    configKey: {
        type: DataTypes.STRING,
        primaryKey: true,
        allowNull: false
    },
    configValue: {
        type: DataTypes.TEXT,
        allowNull: false
    },
    description: {
        type: DataTypes.STRING,
        allowNull: true
    }
}, {
    tableName: 'system_configs',
    timestamps: true
});

module.exports = SystemConfig;
