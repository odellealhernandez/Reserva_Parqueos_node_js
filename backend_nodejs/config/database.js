const { Sequelize } = require('sequelize');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

// Parche de compatibilidad para Sequelize con el dialecto MariaDB (evita "Cannot delete property 'meta' of [object Array]")
try {
    const MariadbQuery = require('sequelize/lib/dialects/mariadb/query');
    if (MariadbQuery && MariadbQuery.prototype && MariadbQuery.prototype.formatResults) {
        const origFormatResults = MariadbQuery.prototype.formatResults;
        MariadbQuery.prototype.formatResults = function (data) {
            if (this.isRawQuery() && data) {
                const meta = data.meta;
                return [data, meta];
            }
            return origFormatResults.call(this, data);
        };
    }
} catch (ePatch) {
    console.warn('[DB Patch] No se pudo aplicar parche MariadbQuery:', ePatch.message);
}

const sequelize = new Sequelize(
    process.env.DB_NAME || 'reserva_parqueos',
    process.env.DB_USER || 'root',
    process.env.DB_PASSWORD || '',
    {
        host: process.env.DB_HOST || 'localhost',
        dialect: 'mariadb',
        timezone: '-06:00', // UTC-6 Costa Rica
        dialectOptions: {
            timezone: '-06:00'
        },
        logging: false, // Puedes ponerlo en console.log para ver las consultas SQL
        pool: {
            max: 5,
            min: 0,
            acquire: 30000,
            idle: 10000
        }
    }
);

module.exports = sequelize;

