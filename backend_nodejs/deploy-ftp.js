const ftp = require('basic-ftp');
const path = require('path');
const fs = require('fs');

async function deploy() {
    const client = new ftp.Client();
    client.ftp.verbose = false;
    try {
        console.log('Conectando a ftp.exosynergyhub.com...');
        await client.access({
            host: 'ftp.exosynergyhub.com',
            port: 21,
            user: 'manager@exosynergyhub.com',
            password: 'zwoulYPRx5a]FsAN',
            secure: false
        });
        console.log('✔ Conectado a FTP exitosamente.');

        await client.cd('/reservas-parqueo.exosynergyhub.com');

        const filesToUpload = [
            {
                local: path.join(__dirname, '../frontend/index.html'),
                remotes: ['frontend/index.html', 'public/index.html']
            },
            {
                local: path.join(__dirname, '../frontend/api-client.js'),
                remotes: ['frontend/api-client.js', 'public/api-client.js']
            },
            {
                local: path.join(__dirname, 'app.js'),
                remotes: ['app.js']
            },
            {
                local: path.join(__dirname, 'run-migrations.js'),
                remotes: ['run-migrations.js']
            },
            {
                local: path.join(__dirname, 'config/database.js'),
                remotes: ['config/database.js']
            },
            {
                local: path.join(__dirname, 'middleware/auth.js'),
                remotes: ['middleware/auth.js']
            },
            {
                local: path.join(__dirname, 'services/cronJob.js'),
                remotes: ['services/cronJob.js']
            },
            {
                local: path.join(__dirname, 'controllers/authController.js'),
                remotes: ['controllers/authController.js']
            },
            {
                local: path.join(__dirname, 'controllers/userController.js'),
                remotes: ['controllers/userController.js']
            },
            {
                local: path.join(__dirname, 'controllers/reservationController.js'),
                remotes: ['controllers/reservationController.js']
            },
            {
                local: path.join(__dirname, 'routes/users.js'),
                remotes: ['routes/users.js']
            },
            {
                local: path.join(__dirname, 'routes/reservation.js'),
                remotes: ['routes/reservation.js']
            },
            {
                local: path.join(__dirname, 'models/index.js'),
                remotes: ['models/index.js']
            },
            {
                local: path.join(__dirname, 'models/User.js'),
                remotes: ['models/User.js']
            },
            {
                local: path.join(__dirname, 'models/ParkingSpace.js'),
                remotes: ['models/ParkingSpace.js']
            },
            {
                local: path.join(__dirname, 'models/Reservation.js'),
                remotes: ['models/Reservation.js']
            },
            {
                local: path.join(__dirname, 'models/SystemConfig.js'),
                remotes: ['models/SystemConfig.js']
            }
        ];

        for (const item of filesToUpload) {
            if (!fs.existsSync(item.local)) {
                console.warn(`[SKIP] Local file not found: ${item.local}`);
                continue;
            }
            for (const remotePath of item.remotes) {
                process.stdout.write(`Subiendo ${remotePath}... `);
                await client.uploadFrom(item.local, remotePath);
                console.log('✔ OK');
            }
        }

        // Reinicio automático de la app Node en cPanel (Passenger)
        try {
            const { Readable } = require('stream');
            await client.cd('/reservas-parqueo.exosynergyhub.com/tmp');
            const restartStream = Readable.from([new Date().toISOString()]);
            await client.uploadFrom(restartStream, 'restart.txt');
            console.log('✔ Servidor Node.js reiniciado mediante tmp/restart.txt.');
        } catch (e) {
            console.warn('[AVISO] No se pudo tocar tmp/restart.txt:', e.message);
        }

        console.log('\n🚀 ¡Despliegue y sincronización completados con éxito en producción!');
    } catch (err) {
        console.error('❌ Error en el despliegue FTP:', err);
    } finally {
        client.close();
    }
}

deploy();
