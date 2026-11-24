const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const nodemailer = require('nodemailer');

async function testSMTP() {
    console.log('--- Probando Servicio de Correo SMTP ---');

    const destEmail = process.argv[2] || process.env.SMTP_USER || 'destinatario@ejemplo.com';
    const isConfigured = process.env.SMTP_USER && process.env.SMTP_PASS && process.env.SMTP_USER !== 'tu_correo@gmail.com';

    let transporter;
    let senderEmail;

    if (isConfigured) {
        console.log(`Configuración detectada en .env:`);
        console.log(`- Host: ${process.env.SMTP_HOST}`);
        console.log(`- Puerto: ${process.env.SMTP_PORT}`);
        console.log(`- Usuario: ${process.env.SMTP_USER}`);
        console.log(`- Modo seguro: ${process.env.SMTP_PORT == 465}`);

        transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: Number(process.env.SMTP_PORT) || 465,
            secure: Number(process.env.SMTP_PORT) === 465,
            auth: {
                user: process.env.SMTP_USER,
                pass: process.env.SMTP_PASS
            }
        });
        senderEmail = process.env.SMTP_USER;

        // Verificar conexión
        try {
            console.log('Verificando conexión con el servidor SMTP...');
            await transporter.verify();
            console.log('✅ Conexión con el servidor SMTP verificada con éxito.');
        } catch (err) {
            console.error('❌ Error al conectar con el servidor SMTP:', err.message);
            return;
        }
    } else {
        console.log('ℹ️ No se detectaron credenciales SMTP personalizadas en .env.');
        console.log('🚀 Creando cuenta de pruebas instantánea en Ethereal Email...');
        const testAccount = await nodemailer.createTestAccount();
        console.log(`✅ Cuenta de prueba creada: ${testAccount.user}`);

        transporter = nodemailer.createTransport({
            host: testAccount.smtp.host,
            port: testAccount.smtp.port,
            secure: testAccount.smtp.secure,
            auth: {
                user: testAccount.user,
                pass: testAccount.pass
            }
        });
        senderEmail = testAccount.user;
    }

    console.log(`Enviando correo de prueba a: ${destEmail}...`);

    try {
        const info = await transporter.sendMail({
            from: `"Banco DV Parqueos" <${senderEmail}>`,
            to: destEmail,
            subject: 'Prueba de Conexión SMTP - Reserva de Parqueos Banco DV',
            html: `
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; rounded: 16px;">
                    <div style="text-align: center; margin-bottom: 20px;">
                        <h2 style="color: #ED1C27; margin: 0;">Banco DV - Sistema de Parqueos</h2>
                        <p style="color: #64748b; font-size: 13px;">Notificaciones Automáticas del Sistema</p>
                    </div>
                    <div style="background-color: #f8fafc; padding: 15px; border-radius: 12px; margin-bottom: 20px;">
                        <h3 style="color: #0f172a; margin-top: 0;">¡Prueba de Correo Exitosa! ✉️</h3>
                        <p style="color: #334155; font-size: 14px; line-height: 1.5;">
                            Este mensaje confirma que el servicio de correo SMTP está correctamente configurado y funcionando para el envío de:
                        </p>
                        <ul style="color: #475569; font-size: 13px;">
                            <li>Confirmación de reservas y pases de acceso QR</li>
                            <li>Alertas de tiempo de espera y tolerancia en aguja</li>
                            <li>Notificaciones de inasistencia (No-Show) y suspensiones</li>
                            <li>Aprobación o rechazo de comprobantes de pago</li>
                        </ul>
                    </div>
                    <p style="color: #94a3b8; font-size: 11px; text-align: center;">
                        Enviado el ${new Date().toLocaleString()} desde el entorno de desarrollo Node.js.
                    </p>
                </div>
            `
        });

        console.log('✅ Correo enviado satisfactoriamente!');
        console.log(`- ID del mensaje: ${info.messageId}`);

        if (!isConfigured) {
            const previewUrl = nodemailer.getTestMessageUrl(info);
            console.log('\n🔗 URL de previsualización en el navegador:');
            console.log(previewUrl);
            console.log('\n(Puedes abrir ese enlace directamente en tu navegador para ver el correo renderizado)');
        } else {
            console.log(`\n📬 Revisa la bandeja de entrada (o carpeta de spam) de ${destEmail}.`);
        }
    } catch (sendErr) {
        console.error('❌ Error al enviar el correo:', sendErr.message);
    }
}

testSMTP();
