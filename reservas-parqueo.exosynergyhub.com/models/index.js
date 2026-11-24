const sequelize = require('../config/database');

// Importar Modelos
const User = require('./User');
const ParkingSpace = require('./ParkingSpace');
const Reservation = require('./Reservation');
const SystemConfig = require('./SystemConfig');
const CalendarException = require('./CalendarException');

// Definir Relaciones (Associations)
User.hasMany(Reservation, { foreignKey: 'userId' });
Reservation.belongsTo(User, { foreignKey: 'userId' });

ParkingSpace.hasMany(Reservation, { foreignKey: 'parkingSpaceId' });
Reservation.belongsTo(ParkingSpace, { foreignKey: 'parkingSpaceId' });

module.exports = {
    sequelize,
    User,
    ParkingSpace,
    Reservation,
    SystemConfig,
    CalendarException
};
