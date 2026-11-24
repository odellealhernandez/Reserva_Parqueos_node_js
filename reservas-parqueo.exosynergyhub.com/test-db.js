const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const mariadb = require('mariadb');

async function testConnection() {
    console.log('--- Diagnóstico de Conexión a Base de Datos MariaDB ---');
    console.log('Parámetros leídos de .env:');
    console.log(`- DB_HOST: ${process.env.DB_HOST}`);
    console.log(`- DB_USER: ${process.env.DB_USER}`);
    console.log(`- DB_NAME: ${process.env.DB_NAME}`);
    console.log(`- DB_PASSWORD: ${process.env.DB_PASSWORD ? '****** (longitud: ' + process.env.DB_PASSWORD.length + ')' : '(VACÍA)'}`);

    // Prueba 1: Conectar con DB_HOST configurado
    console.log(`\n[Prueba 1] Intentando conectar a ${process.env.DB_HOST || 'localhost'}...`);
    try {
        const conn = await mariadb.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            database: process.env.DB_NAME
        });
        console.log('✅ ¡CONEXIÓN EXITOSA! Las credenciales y permisos son correctos.');
        const rows = await conn.query('SELECT DATABASE() as db, USER() as user, VERSION() as version');
        console.log('Información del servidor:', rows[0]);
        await conn.end();
        return;
    } catch (err) {
        console.error('❌ Falló la Prueba 1:', err.message);
    }

    // Prueba 2: Si era localhost, intentar con 127.0.0.1 (TCP en vez de socket UNIX)
    if (process.env.DB_HOST === 'localhost' || !process.env.DB_HOST) {
        console.log('\n[Prueba 2] Intentando conectar usando 127.0.0.1 (TCP)...');
        try {
            const conn = await mariadb.createConnection({
                host: '127.0.0.1',
                port: 3306,
                user: process.env.DB_USER,
                password: process.env.DB_PASSWORD,
                database: process.env.DB_NAME
            });
            console.log('✅ ¡CONEXIÓN EXITOSA usando 127.0.0.1!');
            console.log('💡 Consejo: En tu archivo .env, cambia DB_HOST=localhost por DB_HOST=127.0.0.1');
            await conn.end();
            return;
        } catch (err2) {
            console.error('❌ Falló la Prueba 2 (127.0.0.1):', err2.message);
        }
    }
}

testConnection();
