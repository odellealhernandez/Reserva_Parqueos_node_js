const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const mariadb = require('mariadb');

async function runMigrations() {
    let conn;
    try {
        console.log('[Migration] Conectando a MariaDB con driver nativo...');
        conn = await mariadb.createConnection({
            host: process.env.DB_HOST || '127.0.0.1',
            port: Number(process.env.DB_PORT) || 3306,
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            database: process.env.DB_NAME
        });
        console.log('[Migration] Conexión establecida con MariaDB.');

        const statements = [
            // Tabla users
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `identificacion` VARCHAR(50) NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `identificacionNorm` VARCHAR(50) NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `estadoActivacion` VARCHAR(30) NULL DEFAULT 'ACTIVO'",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `tokenActivacion` VARCHAR(128) NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `tokenActivacionExpira` DATETIME NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `fechaActivacion` DATETIME NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `loginPorTokenHabilitado` TINYINT(1) DEFAULT 0",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `loginTokenHash` VARCHAR(255) NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `loginTokenExpira` DATETIME NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `loginTokenUsado` TINYINT(1) DEFAULT 0",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `loginTokenIntentos` INT NOT NULL DEFAULT 0",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `codigoCarnet` VARCHAR(30) NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `tokenPerfil` TEXT NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `tokenPerfilFecha` DATETIME NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `deduccionPlanillaVerificada` TINYINT(1) DEFAULT 0",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `bloqueado` TINYINT(1) DEFAULT 0",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `bloqueadoHasta` DATETIME NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `motivoBloqueo` VARCHAR(255) NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `eliminado` TINYINT(1) DEFAULT 0",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `fechaEliminacion` DATETIME NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `eliminadoPor` VARCHAR(255) NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `vehiclePlate` VARCHAR(255) NULL",
            "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `vehicleModel` VARCHAR(255) NULL",

            // Tabla reservations
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `vehicleModel` VARCHAR(255) NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `notes` TEXT NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `isCarPooling` TINYINT(1) DEFAULT 0",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `carpoolingCompaneros` LONGTEXT NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `modalidadTarifa` VARCHAR(50) NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `detalleTarifa` VARCHAR(255) NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `minutosExceso` INT DEFAULT 0",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `tiempoExcesoTexto` VARCHAR(50) NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `aplicaCobroExceso` TINYINT(1) DEFAULT 0",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `horaLlegadaEstimada` TIME NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `tipoTurno` VARCHAR(50) NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `comprobantePagoUrl` LONGTEXT NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `aprobadoPor` VARCHAR(255) NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `fechaAprobacionPago` DATETIME NULL",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `entryEmailSent` TINYINT(1) DEFAULT 0",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `noShowEmailSent` TINYINT(1) DEFAULT 0",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `upcomingEmailSent` TINYINT(1) DEFAULT 0",
            "ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `expiringEmailSent` TINYINT(1) DEFAULT 0",

            // Tabla parking_spaces
            "ALTER TABLE `parking_spaces` ADD COLUMN IF NOT EXISTS `tarifaHora` INT DEFAULT 500",

            // Índices Fase 2
            "ALTER TABLE `users` ADD INDEX IF NOT EXISTS `idx_users_identificacion_norm` (`identificacionNorm`)",
            "ALTER TABLE `users` ADD INDEX IF NOT EXISTS `idx_users_token_activacion` (`tokenActivacion`)",

            // Normalizar datos Fase 2 existentes
            "UPDATE `users` SET `estadoActivacion` = 'ACTIVO' WHERE `estadoActivacion` IS NULL OR `estadoActivacion` = ''",
            "UPDATE `users` SET `identificacionNorm` = NULLIF(REGEXP_REPLACE(UPPER(TRIM(`identificacion`)), '[^A-Z0-9]', ''), '') WHERE `identificacion` IS NOT NULL AND TRIM(`identificacion`) <> ''"
        ];

        for (const sql of statements) {
            try {
                await conn.query(sql);
                console.log(`[Migration] ✔ ${sql.substring(0, 48)}...`);
            } catch (sErr) {
                if (sErr.message && (sErr.message.includes('Duplicate column') || sErr.message.includes('already exists'))) {
                    // Columna ya existente
                } else {
                    console.warn(`[Migration Warning]:`, sErr.message);
                }
            }
        }

        // Asignar carnet permanente DVUXXXXXX a todos los usuarios existentes que no tengan uno
        const users = await conn.query("SELECT id, name, email, codigoCarnet FROM users");
        console.log(`[Migration] Revisando códigos de carnet para ${users.length} usuario(s)...`);
        for (const u of users) {
            if (!u.codigoCarnet || String(u.codigoCarnet).trim() === '') {
                const rnd = Math.floor(100000000 + Math.random() * 900000000);
                const nuevoCarnet = `DVU${rnd}`;
                await conn.query("UPDATE users SET codigoCarnet = ? WHERE id = ?", [nuevoCarnet, u.id]);
                console.log(`[Migration] Asignado carnet permanente ${nuevoCarnet} a ${u.email} (ID: ${u.id})`);
            } else {
                console.log(`[Migration] Usuario ${u.email} ya posee carnet: ${u.codigoCarnet}`);
            }
        }

        const finalUsers = await conn.query("SELECT id, name, email, role, codigoCarnet FROM users");
        return { status: 'success', message: 'Migración completada con éxito', users: finalUsers };
    } catch (err) {
        console.error('[Migration Error]:', err);
        return { status: 'error', message: err.message };
    } finally {
        if (conn) await conn.end();
    }
}

module.exports = runMigrations;

if (require.main === module) {
    runMigrations().then(console.log).catch(console.error);
}
