// Forzar zona horaria a Costa Rica (UTC-6) a nivel de proceso Node.js
process.env.TZ = process.env.TZ || 'America/Costa_Rica';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const { sequelize } = require('./models');

// Importar Rutas
const authRoutes = require('./routes/auth');
const reservationRoutes = require('./routes/reservation');
const spaceRoutes = require('./routes/space');
const { startCronJobs } = require('./services/cronJob');

const app = express();
const PORT = process.env.PORT || 3000;

// Middlewares
app.use(cors({ exposedHeaders: ['X-Renewed-Token'] }));
app.use(express.json({ limit: '5mb' })); // Para parsear JSON (incluye cargas CSV)
app.use(express.urlencoded({ extended: true }));

// Servir frontend estático de forma flexible (soporta estructura local y de hosting)
const frontendDir = fs.existsSync(path.join(__dirname, 'frontend'))
    ? path.join(__dirname, 'frontend')
    : path.join(__dirname, '../frontend');

app.use(express.static(frontendDir));

// Montar Rutas de la API
app.use('/api/auth', authRoutes);
app.use('/api/reservations', reservationRoutes);
app.use('/api/spaces', spaceRoutes);
app.use('/api/users', require('./routes/users'));
app.use('/api/config', require('./routes/config'));

app.get('/api/health', async (req, res) => {
    let dbTime = null;
    try {
        const [results] = await sequelize.query('SELECT NOW() as db_now, @@global.time_zone as global_tz, @@session.time_zone as session_tz');
        dbTime = results && results[0] ? results[0] : null;
    } catch (e) {
        dbTime = { error: e.message };
    }

    const now = new Date();
    res.json({
        status: 'OK',
        message: 'Servidor Node.js funcionando correctamente',
        timezone: {
            process_tz: process.env.TZ,
            target: 'America/Costa_Rica (UTC-6)',
            node_local_time: now.toString(),
            node_iso: now.toISOString(),
            costa_rica_formatted: new Intl.DateTimeFormat('es-CR', {
                timeZone: 'America/Costa_Rica',
                dateStyle: 'full',
                timeStyle: 'long'
            }).format(now)
        },
        database_time: dbTime
    });
});


// Enrutamiento web para la aplicación (SPA compatible con Express v4 y v5)
app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api') && fs.existsSync(path.join(frontendDir, 'index.html'))) {
        return res.sendFile(path.join(frontendDir, 'index.html'));
    }
    next();
});

// Iniciar servidor inmediatamente para responder a Phusion Passenger sin 503
app.listen(PORT, () => {
    console.log(`Servidor ejecutándose en el puerto ${PORT}`);
});

// Función auxiliar para agregar columnas de forma segura en MariaDB y MySQL
const ensureColumnExists = async (tableName, columnName, columnDefinition) => {
    const tableVariants = [tableName, tableName.charAt(0).toUpperCase() + tableName.slice(1)];
    for (const tbl of tableVariants) {
        try {
            const [cols] = await sequelize.query(`SHOW COLUMNS FROM \`${tbl}\` LIKE '${columnName}';`);
            if (cols && cols.length > 0) {
                return;
            }
            console.log(`[Migrator] Agregando columna \`${columnName}\` a \`${tbl}\`...`);
            await sequelize.query(`ALTER TABLE \`${tbl}\` ADD COLUMN \`${columnName}\` ${columnDefinition};`);
            console.log(`[Migrator] ✅ Columna \`${columnName}\` creada en \`${tbl}\`.`);
            return;
        } catch (err) {
            if (err.message && err.message.toLowerCase().includes("doesn't exist")) {
                continue;
            }
            console.warn(`[Migrator Warning] Columna \`${columnName}\` en \`${tbl}\`:`, err.message);
            break;
        }
    }
};

const runMigrations = require('./run-migrations');

// Endpoint de diagnóstico y ejecución de migración
app.get('/api/run-migrations', async (req, res) => {
    try {
        const result = await runMigrations();
        res.json(result);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Sincronizar base de datos e iniciar tareas programadas
(async () => {
    try {
        await runMigrations();
    } catch (migErr) {
        console.warn('[Startup Migration Warning]:', migErr.message);
    }
})();

sequelize.authenticate()
    .then(async () => {
        console.log('Conexión con la base de datos MariaDB establecida con éxito.');
        
        const columnsToEnsure = [
            // reservations
            ['reservations', 'entryEmailSent', 'TINYINT(1) DEFAULT 0'],
            ['reservations', 'noShowEmailSent', 'TINYINT(1) DEFAULT 0'],
            ['reservations', 'upcomingEmailSent', 'TINYINT(1) DEFAULT 0'],
            ['reservations', 'expiringEmailSent', 'TINYINT(1) DEFAULT 0'],
            ['reservations', 'vehicleModel', 'VARCHAR(255) NULL'],
            ['reservations', 'notes', 'TEXT NULL'],
            ['reservations', 'isCarPooling', 'TINYINT(1) DEFAULT 0'],
            ['reservations', 'carpoolingCompaneros', 'LONGTEXT NULL'],
            ['reservations', 'modalidadTarifa', 'VARCHAR(50) NULL'],
            ['reservations', 'detalleTarifa', 'VARCHAR(255) NULL'],
            ['reservations', 'minutosExceso', 'INT DEFAULT 0'],
            ['reservations', 'tiempoExcesoTexto', 'VARCHAR(50) NULL'],
            ['reservations', 'aplicaCobroExceso', 'TINYINT(1) DEFAULT 0'],
            ['reservations', 'horaLlegadaEstimada', 'TIME NULL'],
            ['reservations', 'tipoTurno', 'VARCHAR(50) NULL'],
            ['reservations', 'comprobantePagoUrl', 'LONGTEXT NULL'],
            ['reservations', 'aprobadoPor', 'VARCHAR(255) NULL'],
            ['reservations', 'fechaAprobacionPago', 'DATETIME NULL'],

            // users
            ['users', 'identificacion', 'VARCHAR(50) NULL'],
            ['users', 'identificacionNorm', 'VARCHAR(50) NULL'],
            ['users', 'estadoActivacion', "VARCHAR(30) NULL DEFAULT 'ACTIVO'"],
            ['users', 'tokenActivacion', 'VARCHAR(128) NULL'],
            ['users', 'tokenActivacionExpira', 'DATETIME NULL'],
            ['users', 'fechaActivacion', 'DATETIME NULL'],
            ['users', 'loginPorTokenHabilitado', 'TINYINT(1) DEFAULT 0'],
            ['users', 'loginTokenHash', 'VARCHAR(255) NULL'],
            ['users', 'loginTokenExpira', 'DATETIME NULL'],
            ['users', 'loginTokenUsado', 'TINYINT(1) DEFAULT 0'],
            ['users', 'loginTokenIntentos', 'INT NOT NULL DEFAULT 0'],
            ['users', 'codigoCarnet', 'VARCHAR(20) NULL'],
            ['users', 'tokenPerfil', 'TEXT NULL'],
            ['users', 'tokenPerfilFecha', 'DATETIME NULL'],
            ['users', 'deduccionPlanillaVerificada', 'TINYINT(1) DEFAULT 0'],
            ['users', 'vehiclePlate', 'VARCHAR(255) NULL'],
            ['users', 'vehicleModel', 'VARCHAR(255) NULL'],

            // parking_spaces
            ['parking_spaces', 'tarifaHora', 'INT DEFAULT 500']
        ];

        for (const [tbl, col, def] of columnsToEnsure) {
            await ensureColumnExists(tbl, col, def);
        }

        // Asignar códigos de carnet únicos a usuarios existentes que no tengan uno
        try {
            const [usersWithoutCarnet] = await sequelize.query("SELECT id FROM users WHERE codigoCarnet IS NULL OR codigoCarnet = '';");
            if (usersWithoutCarnet && usersWithoutCarnet.length > 0) {
                console.log(`[Migrator] Asignando código de carnet a ${usersWithoutCarnet.length} usuario(s)...`);
                for (const u of usersWithoutCarnet) {
                    const rndCode = 'DVU' + Math.floor(100000000 + Math.random() * 900000000);
                    await sequelize.query(`UPDATE users SET codigoCarnet = '${rndCode}' WHERE id = ${u.id};`);
                }
                console.log('[Migrator] ✅ Códigos de carnet asignados correctamente.');
            }
        } catch (cErr) {
            console.warn('[Migrator Warning] Asignación de carnet:', cErr.message);
        }

        try {
            await sequelize.sync();
        } catch (syncErr) {
            console.warn('[Sequelize Sync Warning]:', syncErr.message);
        }
    })
    .then(() => {
        console.log('Tablas de la base de datos sincronizadas.');
        startCronJobs();
    })
    .catch(err => {
        console.error('Error al conectar con la base de datos MariaDB:', err);
    });
