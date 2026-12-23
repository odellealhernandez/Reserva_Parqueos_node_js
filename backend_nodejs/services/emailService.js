const nodemailer = require('nodemailer');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

let cachedTransporter = null;
let cachedFrom = null;

/**
 * Obtiene o inicializa el transporte de nodemailer
 */
async function getTransporter() {
  if (cachedTransporter) return { transporter: cachedTransporter, from: cachedFrom };

  const isConfigured = process.env.SMTP_USER && process.env.SMTP_PASS && process.env.SMTP_USER !== 'tu_correo@gmail.com';

  if (isConfigured) {
    cachedTransporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'exosynergyhub.com',
      port: Number(process.env.SMTP_PORT) || 465,
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
      }
    });
    cachedFrom = process.env.SMTP_USER;
  } else {
    // Fallback transparente a Ethereal para pruebas locales
    const testAccount = await nodemailer.createTestAccount();
    cachedTransporter = nodemailer.createTransport({
      host: testAccount.smtp.host,
      port: testAccount.smtp.port,
      secure: testAccount.smtp.secure,
      auth: {
        user: testAccount.user,
        pass: testAccount.pass
      }
    });
    cachedFrom = testAccount.user;
  }

  return { transporter: cachedTransporter, from: cachedFrom };
}

/**
 * Normaliza los datos de la reserva recibida en diferentes formatos
 */
function normalizeReservation(target, fallbackDetails = {}) {
  let res = {};

  if (typeof target === 'string') {
    res.userEmail = target;
    if (fallbackDetails && typeof fallbackDetails === 'object') {
      const raw = fallbackDetails.toJSON ? fallbackDetails.toJSON() : fallbackDetails;
      res = { ...res, ...raw };
    }
  } else if (target && typeof target === 'object') {
    const raw = target.toJSON ? target.toJSON() : target;
    res = { ...raw };
    if (fallbackDetails && typeof fallbackDetails === 'object') {
      const extra = fallbackDetails.toJSON ? fallbackDetails.toJSON() : fallbackDetails;
      res = { ...res, ...extra };
    }
  }

  // Normalizar campos comunes
  const code = res.code || res.reservationCode || 'DAV-PK-0000';
  const userName = res.userName || (res.User && res.User.name) || res.colaborador || 'Colaborador';
  const userEmail = res.userEmail || (res.User && res.User.email) || res.email || '';
  const spaceCode = res.spaceCode || (res.ParkingSpace && res.ParkingSpace.spaceCode) || 'A-01';
  const zone = res.zone || (res.ParkingSpace && res.ParkingSpace.zone) || 'Sede Central';
  const vehiclePlate = res.vehiclePlate || res.placa || 'N/A';
  const vehicleModel = res.vehicleModel || res.modelo || 'Vehículo';
  const date = res.date || '';
  const startTime = res.startTime || '07:30';
  const endTime = res.endTime || '18:30';
  const metodoPago = res.metodoPago || res.paymentMethod || 'GRATIS';
  const estadoPago = res.estadoPago || res.paymentStatus || 'Pendiente';

  const amountVal = Number(res.amount || res.totalPagar || res.montoCobrado || 0);
  const isGratis = res.isGratis !== undefined
    ? res.isGratis
    : (metodoPago === 'GRATIS' || amountVal === 0);

  const esPago = (res.esPago === true) ||
    (!isGratis) ||
    (metodoPago === 'PLANILLA') ||
    (res.autorizaPlanilla === 'SI') ||
    (amountVal > 0);

  const diasSuspension = res.diasSuspension || 2;
  const finBloqueo = res.finBloqueo || 'próximo ciclo';
  const fechaHoraIngreso = res.fechaHoraIngreso || res.gateEntryTime || new Date().toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit' });

  const baseUrl = process.env.APP_URL || 'https://reservas-parqueo.exosynergyhub.com';

  return {
    ...res,
    code,
    userName,
    userEmail,
    spaceCode,
    zone,
    vehiclePlate,
    vehicleModel,
    date,
    startTime,
    endTime,
    metodoPago,
    estadoPago,
    isGratis,
    esPago,
    diasSuspension,
    finBloqueo,
    fechaHoraIngreso,
    baseUrl
  };
}

/**
 * =========================================================================
 * PLANTILLA 1: PASE DIGITAL Y QR DE CONFIRMACIÓN DE RESERVA
 * =========================================================================
 */
async function sendReservationEmail(toOrRes, details = {}) {
  try {
    const res = normalizeReservation(toOrRes, details);
    if (!res.userEmail || !res.userEmail.includes('@')) {
      console.warn('[EmailService] No se proporcionó un correo válido para enviar reserva.');
      return false;
    }

    const { transporter, from } = await getTransporter();

    const scanUrl = `${res.baseUrl}/?scan=${encodeURIComponent(res.code)}`;
    const detalleUrl = `${res.baseUrl}/?detalle=${encodeURIComponent(res.code)}`;
    const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&data=${encodeURIComponent(scanUrl)}`;

    const esPagoConComprobante = (!res.isGratis && res.metodoPago !== 'PLANILLA') || res.metodoPago === 'COMPROBANTE' || res.estadoPago === 'PEND. CONFIRM. PAGO';

    // Bloque prominente de Tarifa / Monto a pagar
    const montoFormateado = Number(res.amount || res.totalPagar || 0).toLocaleString('es-CR');
    const tipoTarifaTexto = (res.tipoTarifa === 'DIA') ? 'Tarifa por Día Completo' : ((res.tipoTarifa === 'TURNO') ? 'Tarifa por Turno' : 'Tarifa por Hora');
    const detalleMontoTexto = res.detalleTarifa ? `(${res.detalleTarifa})` : '';

    const bloqueMontoHTML = res.esPago ? `
            <tr>
              <td style="padding:0 24px 16px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F8FAFC;border:2px solid #E2E8F0;border-radius:16px;overflow:hidden;">
                  <tr>
                    <td style="padding:14px 18px;text-align:center;background:linear-gradient(135deg, #1E293B 0%, #0F172A 100%);color:#FFFFFF;">
                      <div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#94A3B8;margin-bottom:4px;">
                        💰 DETALLE DE TARIFA Y MONTO A PAGAR
                      </div>
                      <div style="font-size:28px;font-weight:900;color:#22C55E;font-family:'Segoe UI',Roboto,monospace;letter-spacing:1px;line-height:1.2;">
                        ₡${montoFormateado} <span style="font-size:14px;color:#CBD5E1;font-weight:700;">CRC</span>
                      </div>
                      <div style="font-size:12px;color:#E2E8F0;font-weight:600;margin-top:4px;">
                        Modalidad: <strong>${tipoTarifaTexto}</strong> ${detalleMontoTexto}
                      </div>
                      <div style="font-size:11px;color:#94A3B8;margin-top:2px;">
                        Método: <strong>${res.metodoPago === 'PLANILLA' ? 'Deducción de Planilla (Autorizado)' : 'Comprobante Externo (SINPE / Transf.)'}</strong>
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
        ` : `
            <tr>
              <td style="padding:0 24px 16px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F0FDF4;border:2px solid #BBF7D0;border-radius:16px;overflow:hidden;">
                  <tr>
                    <td style="padding:12px 18px;text-align:center;background:linear-gradient(135deg, #065F46 0%, #047857 100%);color:#FFFFFF;">
                      <div style="font-size:10px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#A7F3D0;margin-bottom:2px;">
                        TARIFA DE ESTACIONAMIENTO
                      </div>
                      <div style="font-size:24px;font-weight:900;color:#FFFFFF;letter-spacing:2px;font-family:'Segoe UI',Roboto,sans-serif;">
                        GRATIS
                      </div>
                      <div style="font-size:11px;color:#D1FAE5;font-weight:600;margin-top:2px;">
                        Espacio de parqueo sin costo para colaborador
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
        `;

    const badgeEstadoHTML = esPagoConComprobante
      ? '<div style="display:inline-block;padding:6px 14px;background-color:#FEF3C7;border:1px solid #FDE68A;border-radius:20px;color:#92400E;font-size:12px;font-weight:800;letter-spacing:0.5px;margin-bottom:12px;">🟡 PENDIENTE DE VERIFICACIÓN DE PAGO</div>'
      : '<div style="display:inline-block;padding:6px 14px;background-color:#ECFDF5;border:1px solid #A7F3D0;border-radius:20px;color:#065F46;font-size:12px;font-weight:800;letter-spacing:0.5px;margin-bottom:12px;">✓ RESERVA CONFIRMADA Y VÁLIDA</div>';

    const disclaimerHTML = esPagoConComprobante ? `
            <tr>
              <td style="padding:0 24px 16px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#FFFBEB;border:1px solid #FCD34D;border-left:5px solid #F59E0B;border-radius:14px;overflow:hidden;">
                  <tr>
                    <td style="padding:14px 16px;">
                      <div style="font-size:11px;font-weight:900;color:#B45309;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:4px;">
                        ⚠️ IMPORTANTE: RESERVA SUJETA A VERIFICACIÓN DE PAGO
                      </div>
                      <div style="font-size:12px;color:#92400E;line-height:1.5;">
                        Esta reserva de espacio tarifado se registró con comprobante externo y se encuentra <strong>en proceso de validación</strong>. En caso de no confirmarse o vencerse el plazo, el espacio será liberado automáticamente para otros usuarios.
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
        ` : '';

    const asunto = `🚗 Pase de Acceso Parqueo #${res.code} - Dv`;

    const cuerpoHTML = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
  </head>
  <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:25px 10px;">
      <tr>
        <td align="center">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 10px 25px rgba(0,0,0,0.08);border:1px solid #E5E7EB;">
            <tr>
              <td style="background-color:#ED1C24;padding:28px 24px;text-align:center;">
                <div style="color:#FFFFFF;font-size:22px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;margin:0;">
                  BANCO DV
                </div>
                <div style="color:#FEE2E2;font-size:12px;font-weight:600;letter-spacing:0.8px;margin-top:4px;text-transform:uppercase;">
                  Control de Acceso Vehicular • Pase Digital
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 28px 12px 28px;text-align:center;">
                ${badgeEstadoHTML}
                <h2 style="margin:0;font-size:20px;font-weight:800;color:#111827;">
                  ¡Hola, ${res.userName}!
                </h2>
                <p style="margin:8px 0 0 0;font-size:13px;color:#6B7280;line-height:1.5;">
                  ${esPagoConComprobante ? 'Su solicitud de reserva ha sido registrada y está sujeta a la validación del comprobante de pago.' : 'Su espacio de estacionamiento ha sido reservado exitosamente. Presente este pase digital o el código QR al ingresar a la aguja vehicular.'}
                </p>
              </td>
            </tr>
            ${disclaimerHTML}
            ${bloqueMontoHTML}
            <tr>
              <td style="padding:10px 24px 20px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F9FAFB;border-radius:18px;border:1px solid #E5E7EB;overflow:hidden;">
                  <tr>
                    <td style="background-color:#FEF2F2;border-bottom:1px dashed #FCA5A5;padding:14px 20px;text-align:center;">
                      <span style="font-size:10px;font-weight:700;color:#991B1B;text-transform:uppercase;letter-spacing:1px;display:block;">
                        Código de Validación
                      </span>
                      <span style="font-size:24px;font-weight:900;color:#DC2626;font-family:monospace;letter-spacing:2px;display:block;margin-top:2px;">
                        ${res.code}
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:18px 20px;">
                      <table width="100%" border="0" cellspacing="0" cellpadding="0">
                        <tr>
                          <td style="padding-bottom:12px;vertical-align:top;">
                            <span style="font-size:10px;color:#9CA3AF;font-weight:600;text-transform:uppercase;display:block;">Espacio Asignado:</span>
                            <span style="font-size:18px;font-weight:900;color:#111827;font-family:monospace;display:block;">
                              ${res.spaceCode}
                            </span>
                            <span style="font-size:10px;color:#6B7280;font-weight:500;">${res.zone}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="border-top:1px solid #E5E7EB;padding:12px 0;vertical-align:top;">
                            <span style="font-size:10px;color:#9CA3AF;font-weight:600;text-transform:uppercase;display:block;">Placa del Vehículo:</span>
                            <span style="font-size:18px;font-weight:900;color:#111827;font-family:monospace;display:block;">
                              ${res.vehiclePlate}
                            </span>
                            <span style="font-size:10px;color:#6B7280;font-weight:500;">${res.vehicleModel}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="border-top:1px solid #E5E7EB;padding-top:12px;">
                            <span style="font-size:10px;color:#9CA3AF;font-weight:600;text-transform:uppercase;display:block;">Fecha y Horario Autorizado:</span>
                            <span style="font-size:13px;font-weight:700;color:#1F2937;display:block;margin-top:2px;">
                              📅 ${res.date} &nbsp;•&nbsp; ⏰ ${res.startTime} a ${res.endTime}
                            </span>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="background-color:#FFFFFF;border-top:1px dashed #E5E7EB;padding:20px;text-align:center;">
                      <div style="display:inline-block;padding:10px;background-color:#FFFFFF;border-radius:16px;border:1px solid #E5E7EB;box-shadow:0 4px 10px rgba(0,0,0,0.04);">
                        <img src="${qrImageUrl}" alt="Código QR de Acceso" width="180" height="180" style="display:block;border-radius:8px;" />
                      </div>
                      <div style="font-size:11px;font-weight:600;color:#4B5563;margin-top:10px;">
                        Apunte este código hacia el lector de la aguja vehicular
                      </div>
                      <div style="font-size:10px;color:#9CA3AF;margin-top:2px;">
                        También puede dictar su código: <strong>${res.code}</strong>
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:0 28px 24px 28px;">
                <a href="${detalleUrl}" target="_blank" style="display:inline-block;width:85%;max-width:320px;padding:14px 20px;background-color:#ED1C24;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:800;border-radius:14px;letter-spacing:0.5px;box-shadow:0 4px 12px rgba(237,28,36,0.3);text-align:center;">
                  ABRIR PASE DIGITAL EN NAVEGADOR
                </a>
              </td>
            </tr>
            <tr>
              <td style="background-color:#F9FAFB;border-top:1px solid #E5E7EB;padding:20px 24px;text-align:center;color:#9CA3AF;font-size:10px;line-height:1.5;">
                <strong style="color:#6B7280;">Banco DV Costa Rica</strong> • Sistema Automatizado de Parqueos<br>
                Este es un mensaje institucional generado automáticamente. Por favor no responda a este correo.<br>
                Si tiene consultas sobre su reserva, diríjase con el Administrador de Parqueos de Sede Central.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>
        `;

    const cuerpoTextoPlano = "Pase de Acceso Parqueo DV\n" +
      "Código: " + res.code + "\n" +
      "Espacio: " + res.spaceCode + "\n" +
      "Placa: " + res.vehiclePlate + "\n" +
      "Fecha: " + res.date + " (" + res.startTime + " - " + res.endTime + ")\n" +
      "Ver Pase Digital: " + scanUrl;

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: res.userEmail,
      subject: asunto,
      text: cuerpoTextoPlano,
      html: cuerpoHTML
    });

    console.log(`[EmailService] Pase de reserva #${res.code} enviado a ${res.userEmail}:`, info.messageId);
    return true;
  } catch (error) {
    console.error('[EmailService] Error enviando correo de reserva:', error);
    return false;
  }
}

/**
 * =========================================================================
 * PLANTILLA 2: CONFIRMACIÓN DE INGRESO EN AGUJA VEHICULAR
 * =========================================================================
 */
async function sendGateEntryEmail(toOrRes, details = {}) {
  try {
    const res = normalizeReservation(toOrRes, details);
    if (!res.userEmail || !res.userEmail.includes('@')) {
      console.warn('[EmailService] No se proporcionó correo válido para confirmación de ingreso.');
      return false;
    }

    const { transporter, from } = await getTransporter();
    const detalleUrl = `${res.baseUrl}/?detalle=${encodeURIComponent(res.code)}`;
    const asunto = `✅ Ingreso Confirmado a Parqueo #${res.code} - DV`;

    const cuerpoHTML = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
  </head>
  <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:25px 10px;">
      <tr>
        <td align="center">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 10px 25px rgba(0,0,0,0.08);border:1px solid #E5E7EB;">
            <tr>
              <td style="background-color:#059669;padding:28px 24px;text-align:center;">
                <div style="color:#FFFFFF;font-size:22px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;margin:0;">
                  BANCO DV
                </div>
                <div style="color:#D1FAE5;font-size:12px;font-weight:600;letter-spacing:0.8px;margin-top:4px;text-transform:uppercase;">
                  Control de Acceso Vehicular • Ingreso Validado
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 28px 12px 28px;text-align:center;">
                <div style="display:inline-block;padding:6px 16px;background-color:#ECFDF5;border:1px solid #A7F3D0;border-radius:20px;color:#065F46;font-size:12px;font-weight:800;letter-spacing:0.5px;margin-bottom:12px;">
                  ✓ INGRESO CONFIRMADO EN AGUJA
                </div>
                <h2 style="margin:0;font-size:20px;font-weight:800;color:#111827;">
                  ¡Bienvenido(a), ${res.userName}!
                </h2>
                <p style="margin:8px 0 0 0;font-size:13px;color:#4B5563;line-height:1.5;">
                  Su ingreso vehicular fue validado y registrado correctamente en la aguja de acceso de Sede Central a las <strong>${res.fechaHoraIngreso}</strong>.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:10px 24px 16px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F9FAFB;border-radius:18px;border:1px solid #E5E7EB;overflow:hidden;">
                  <tr>
                    <td style="background-color:#ECFDF5;border-bottom:1px dashed #A7F3D0;padding:12px 20px;text-align:center;">
                      <span style="font-size:10px;font-weight:700;color:#065F46;text-transform:uppercase;letter-spacing:1px;display:block;">
                        Reserva Activa en Uso
                      </span>
                      <span style="font-size:20px;font-weight:900;color:#047857;font-family:monospace;letter-spacing:1.5px;display:block;margin-top:2px;">
                        ${res.code}
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:18px 20px;">
                      <table width="100%" border="0" cellspacing="0" cellpadding="0">
                        <tr>
                          <td style="padding-bottom:12px;vertical-align:top;">
                            <span style="font-size:10px;color:#9CA3AF;font-weight:600;text-transform:uppercase;display:block;">Espacio Asignado:</span>
                            <span style="font-size:18px;font-weight:900;color:#111827;font-family:monospace;display:block;">
                              ${res.spaceCode}
                            </span>
                            <span style="font-size:10px;color:#6B7280;font-weight:500;">${res.zone}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="border-top:1px solid #E5E7EB;padding:12px 0;vertical-align:top;">
                            <span style="font-size:10px;color:#9CA3AF;font-weight:600;text-transform:uppercase;display:block;">Placa del Vehículo:</span>
                            <span style="font-size:18px;font-weight:900;color:#111827;font-family:monospace;display:block;">
                              ${res.vehiclePlate}
                            </span>
                            <span style="font-size:10px;color:#6B7280;font-weight:500;">${res.vehicleModel}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="border-top:1px solid #E5E7EB;padding-top:12px;">
                            <span style="font-size:10px;color:#9CA3AF;font-weight:600;text-transform:uppercase;display:block;">Fecha y Horario Autorizado:</span>
                            <span style="font-size:13px;font-weight:700;color:#1F2937;display:block;margin-top:2px;">
                              📅 ${res.date} &nbsp;•&nbsp; ⏰ ${res.startTime} a ${res.endTime}
                            </span>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 16px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#EFF6FF;border:1px solid #BFDBFE;border-left:5px solid #3B82F6;border-radius:14px;overflow:hidden;">
                  <tr>
                    <td style="padding:14px 16px;">
                      <div style="font-size:11px;font-weight:900;color:#1E40AF;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:4px;">
                        ℹ️ INFORMACIÓN IMPORTANTE DE SALIDA
                      </div>
                      <div style="font-size:12px;color:#1E3A8A;line-height:1.5;">
                        Al retirarse de las instalaciones, la aguja vehicular registrará su salida automáticamente liberando la bahía para el aprovechamiento de otros compañeros. ¡Que tenga un excelente día!
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:8px 28px 24px 28px;">
                <a href="${detalleUrl}" target="_blank" style="display:inline-block;width:85%;max-width:320px;padding:14px 20px;background-color:#059669;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:800;border-radius:14px;letter-spacing:0.5px;box-shadow:0 4px 12px rgba(5,150,105,0.3);text-align:center;">
                  VER DETALLE DE MI RESERVA
                </a>
              </td>
            </tr>
            <tr>
              <td style="background-color:#F9FAFB;border-top:1px solid #E5E7EB;padding:20px 24px;text-align:center;color:#9CA3AF;font-size:10px;line-height:1.5;">
                <strong style="color:#6B7280;">Banco DV Costa Rica</strong> • Sistema Automatizado de Parqueos<br>
                Este es un mensaje institucional generado automáticamente. Por favor no responda a este correo.<br>
                Administración de Parqueos Sede Central.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>
        `;

    const cuerpoTextoPlano = "Ingreso Confirmado en Aguja - Banco DV\n" +
      "Hola " + res.userName + ",\n" +
      "Su ingreso vehicular para la reserva " + res.code + " ha sido validado exitosamente en aguja.\n" +
      "Espacio: " + res.spaceCode + " • Placa: " + res.vehiclePlate + "\n" +
      "Fecha: " + res.date + " • Hora de Ingreso: " + res.fechaHoraIngreso + "\n" +
      "Al retirarse, la aguja registrará su salida automáticamente.";

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: res.userEmail,
      subject: asunto,
      text: cuerpoTextoPlano,
      html: cuerpoHTML
    });

    console.log(`[EmailService] Correo de ingreso confirmado #${res.code} enviado a ${res.userEmail}:`, info.messageId);
    return true;
  } catch (error) {
    console.error('[EmailService] Error enviando correo de ingreso confirmado:', error);
    return false;
  }
}

/**
 * =========================================================================
 * PLANTILLA 3: NOTIFICACIÓN DE AUSENCIA (INASISTENCIA) Y SUSPENSIÓN
 * =========================================================================
 */
async function sendNoShowEmail(toOrRes, details = {}) {
  try {
    const res = normalizeReservation(toOrRes, details);
    if (!res.userEmail || !res.userEmail.includes('@')) {
      console.warn('[EmailService] No se proporcionó correo válido para notificación de ausencia.');
      return false;
    }

    const { transporter, from } = await getTransporter();

    const asunto = res.esPago
      ? `ℹ️ Notificación: Reserva de Parqueo #${res.code} no utilizada (Ausente) - DV`
      : `⚠️ Notificación: Inasistencia a Parqueo #${res.code} y Suspensión - DV`;

    const encabezadoColor = res.esPago ? "#1E3A8A" : "#DC2626";
    const subtituloTexto = res.esPago
      ? "Control de Parqueos • Registro de Inasistencia (Espacio de Pago)"
      : "Control de Parqueos • Notificación de Inasistencia";

    const badgeHtml = res.esPago
      ? `<div style="display:inline-block;padding:6px 16px;background-color:#EFF6FF;border:1px solid #BFDBFE;border-radius:20px;color:#1E40AF;font-size:12px;font-weight:800;letter-spacing:0.5px;margin-bottom:12px;">
                 ℹ️ ESPACIO DE PAGO NO UTILIZADO (AUSENTE)
               </div>`
      : `<div style="display:inline-block;padding:6px 16px;background-color:#FEF2F2;border:1px solid #FCA5A5;border-radius:20px;color:#991B1B;font-size:12px;font-weight:800;letter-spacing:0.5px;margin-bottom:12px;">
                 ⚠️ INASISTENCIA REGISTRADA (AUSENTE)
               </div>`;

    const parrafoIntro = res.esPago
      ? `Le informamos que su reserva de parqueo <strong>#${res.code}</strong> para el día de hoy <strong>${res.date}</strong> (${res.startTime} a ${res.endTime}) en el espacio <strong>${res.spaceCode}</strong> se mantuvo reservada y disponible a su nombre durante la totalidad del horario contratado. Al haber concluido dicho periodo sin haberse registrado su ingreso en la aguja vehicular, la reserva ha sido cerrada con estado de <strong>AUSENTE</strong>.`
      : `Le informamos que su reserva de parqueo <strong>#${res.code}</strong> para el día de hoy <strong>${res.date}</strong> a las <strong>${res.startTime}</strong> fue <strong>cancelada automáticamente</strong> debido a que transcurrieron los 30 minutos del periodo de gracia sin que se confirmara su ingreso en la aguja vehicular.`;

    const montoNumNoShow = Number(res.amount || res.totalPagar || res.montoCobrado || 0);
    const montoFormateadoNoShow = montoNumNoShow > 0 ? montoNumNoShow.toLocaleString('es-CR') : '';
    const esPlanillaNoShow = (res.metodoPago === 'PLANILLA' || res.autorizaPlanilla === 'SI');

    const textoCobroNoShow = esPlanillaNoShow
      ? `Al haber seleccionado el método de <strong>Deducción de Planilla</strong>, <strong>se hará efectiva la deducción del monto de ₡${montoFormateadoNoShow} CRC</strong> en su próximo ciclo de nómina corporativa.`
      : `Al haber sido pagada mediante <strong>${res.metodoPago === 'COMPROBANTE' ? 'comprobante externo (SINPE Móvil / Transferencia)' : (res.metodoPago || 'método prepagado')}</strong>, el monto cancelado de <strong>₡${montoFormateadoNoShow} CRC NO SERÁ REEMBOLSABLE</strong>, conforme a la política y condiciones de reserva de espacios tarifados.`;

    const cardMontoNoShowHtml = (res.esPago && montoNumNoShow > 0) ? `
      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-top:14px;background-color:#1E293B;border-radius:12px;overflow:hidden;">
        <tr>
          <td style="padding:12px 16px;text-align:center;color:#FFFFFF;">
            <div style="font-size:10px;font-weight:800;letter-spacing:0.8px;text-transform:uppercase;color:#94A3B8;">
              ${esPlanillaNoShow ? 'DEDUCCIÓN EN PLANILLA APLICABLE' : 'MONTO NO REEMBOLSABLE'}
            </div>
            <div style="font-size:24px;font-weight:900;color:${esPlanillaNoShow ? '#38BDF8' : '#F87171'};font-family:'Segoe UI',Roboto,monospace;margin-top:2px;">
              ₡${montoFormateadoNoShow} <span style="font-size:13px;color:#CBD5E1;font-weight:700;">CRC</span>
            </div>
            <div style="font-size:11px;color:#E2E8F0;margin-top:2px;">
              ${esPlanillaNoShow ? 'Se aplicará la deducción efectiva en nómina' : 'Monto no reembolsable por inasistencia'}
            </div>
          </td>
        </tr>
      </table>
    ` : '';

    const seccionPolitica = res.esPago
      ? `<table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#EFF6FF;border:1px solid #93C5FD;border-left:5px solid #2563EB;border-radius:14px;overflow:hidden;">
                 <tr>
                   <td style="padding:16px 18px;">
                     <div style="font-size:12px;font-weight:900;color:#1E40AF;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:6px;">
                       💳 POLÍTICA DE ESPACIOS DE PAGO • SIN PENALIZACIÓN
                     </div>
                     <div style="font-size:12px;color:#1E3A8A;line-height:1.55;">
                       Al tratarse de un espacio de pago o tarifado, <strong>no se le aplicará ninguna sanción ni suspensión de su cuenta</strong>.<br><br>
                       ${textoCobroNoShow}
                     </div>
                     ${cardMontoNoShowHtml}
                   </td>
                 </tr>
               </table>`
      : `<table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#FFFBEB;border:1px solid #FCD34D;border-left:5px solid #DC2626;border-radius:14px;overflow:hidden;">
                 <tr>
                   <td style="padding:16px 18px;">
                     <div style="font-size:12px;font-weight:900;color:#991B1B;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:6px;">
                       🚫 POLÍTICA DE USO: SUSPENSIÓN TEMPORAL ACTIVA
                     </div>
                     <div style="font-size:12px;color:#92400E;line-height:1.55;">
                       Con el objetivo de garantizar la equidad y el aprovechamiento responsable de las bahías de parqueo, de acuerdo a la normativa institucional su cuenta ha sido suspendida para realizar nuevas reservas por un periodo de <strong>${res.diasSuspension} días hábiles</strong> (hasta el <strong>${res.finBloqueo}</strong>).<br><br>
                       El espacio <strong>${res.spaceCode}</strong> fue liberado inmediatamente para beneficio de otros compañeros que requerían cupo.
                     </div>
                   </td>
                 </tr>
               </table>`;

    const motivoCierreTexto = res.esPago
      ? "Inasistencia (Horario contratado finalizado sin ingreso en aguja - Espacio de Pago)"
      : "Inasistencia (Periodo de gracia de 30 min superado)";

    const metodoPagoFila = res.esPago
      ? `<tr>
                 <td style="color:#6B7280;">Método / Condición:</td>
                 <td style="color:#111827;font-weight:700;">${res.metodoPago === 'PLANILLA' ? 'Deducción de Planilla' : (res.metodoPago || 'Pago externo')} ${montoFormateadoNoShow ? `(₡${montoFormateadoNoShow} CRC)` : ''} - Sin suspensión</td>
               </tr>`
      : "";

    const cuerpoHTML = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
  </head>
  <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:25px 10px;">
      <tr>
        <td align="center">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 10px 25px rgba(0,0,0,0.08);border:1px solid #E5E7EB;">
            <tr>
              <td style="background-color:${encabezadoColor};padding:28px 24px;text-align:center;">
                <div style="color:#FFFFFF;font-size:22px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;margin:0;">
                  BANCO DV
                </div>
                <div style="color:#FEE2E2;font-size:12px;font-weight:600;letter-spacing:0.8px;margin-top:4px;text-transform:uppercase;">
                  ${subtituloTexto}
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 28px 12px 28px;text-align:center;">
                ${badgeHtml}
                <h2 style="margin:0;font-size:20px;font-weight:800;color:#111827;">
                  Estimado(a) ${res.userName},
                </h2>
                <p style="margin:8px 0 0 0;font-size:13px;color:#4B5563;line-height:1.5;">
                  ${parrafoIntro}
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 16px 24px;">
                ${seccionPolitica}
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 20px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F9FAFB;border-radius:18px;border:1px solid #E5E7EB;overflow:hidden;">
                  <tr>
                    <td style="background-color:#F3F4F6;border-bottom:1px solid #E5E7EB;padding:12px 20px;text-align:center;">
                      <span style="font-size:11px;font-weight:700;color:#4B5563;text-transform:uppercase;letter-spacing:1px;">
                        Detalle de la Reserva
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:16px 20px;">
                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="font-size:12px;line-height:1.8;">
                        <tr>
                          <td style="color:#6B7280;width:40%;">Código:</td>
                          <td style="color:#111827;font-weight:700;font-family:monospace;">${res.code}</td>
                        </tr>
                        <tr>
                          <td style="color:#6B7280;">Espacio / Zona:</td>
                          <td style="color:#111827;font-weight:700;">${res.spaceCode} (${res.zone})</td>
                        </tr>
                        <tr>
                          <td style="color:#6B7280;">Vehículo / Placa:</td>
                          <td style="color:#111827;font-weight:700;font-family:monospace;">${res.vehiclePlate}</td>
                        </tr>
                        <tr>
                          <td style="color:#6B7280;">Fecha y Horario:</td>
                          <td style="color:#111827;font-weight:700;">📅 ${res.date} • ⏰ ${res.startTime} a ${res.endTime}</td>
                        </tr>
                        ${metodoPagoFila}
                        <tr>
                          <td style="color:#6B7280;">Motivo de Cierre:</td>
                          <td style="color:${res.esPago ? "#1E40AF" : "#DC2626"};font-weight:700;">${motivoCierreTexto}</td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 24px 24px;">
                <div style="background-color:#F9FAFB;border-radius:14px;border:1px dashed #D1D5DB;padding:14px 16px;font-size:11px;color:#6B7280;line-height:1.5;">
                  💬 <strong>¿Consultas sobre su servicio de parqueo?</strong><br>
                  Si tiene alguna consulta o se presentó una eventualidad justificada en la aguja, por favor diríjase con el <strong>Administrador de Parqueos de Sede Central</strong>.
                </div>
              </td>
            </tr>
            <tr>
              <td style="background-color:#F9FAFB;border-top:1px solid #E5E7EB;padding:20px 24px;text-align:center;color:#9CA3AF;font-size:10px;line-height:1.5;">
                <strong style="color:#6B7280;">Banco DV Costa Rica</strong> • Sistema Automatizado de Parqueos<br>
                Este es un mensaje institucional generado automáticamente. Por favor no responda a este correo.<br>
                Administración de Parqueos Sede Central.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>
        `;

    const cuerpoTextoPlano = "Notificación de Inasistencia y Suspensión - Banco DV\n" +
      "Estimado(a) " + res.userName + ",\n" +
      "Su reserva #" + res.code + " para el día " + res.date + " a las " + res.startTime + " ha sido cancelada por inasistencia (superó los 30 min de gracia).\n" +
      (res.esPago ? "Al ser espacio tarifado, no se aplica suspensión." : "De conformidad con las normas de uso, su cuenta ha sido suspendida para reservas por " + res.diasSuspension + " días hábiles.\n") +
      "El espacio " + res.spaceCode + " ha sido liberado.\n" +
      "Para consultas comuníquese con el Administrador de Parqueos.";

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: res.userEmail,
      subject: asunto,
      text: cuerpoTextoPlano,
      html: cuerpoHTML
    });

    console.log(`[EmailService] Notificación de ausencia #${res.code} enviada a ${res.userEmail}:`, info.messageId);
    return true;
  } catch (error) {
    console.error('[EmailService] Error enviando correo de inasistencia:', error);
    return false;
  }
}

/**
 * =========================================================================
 * PLANTILLA 4: AVISO DE PRONTO VENCIMIENTO (15 MIN ANTES DE FIN DE TURNO MAÑANA)
 * =========================================================================
 */
async function sendExpiringSoonEmail(toOrRes, details = {}) {
  try {
    const res = normalizeReservation(toOrRes, details);
    if (!res.userEmail || !res.userEmail.includes('@')) {
      console.warn('[EmailService] No se proporcionó correo válido para pronto vencimiento.');
      return false;
    }

    const { transporter, from } = await getTransporter();
    const horaFin = res.endTime || "13:00";
    const asunto = `⏰ Recordatorio: Su reserva en espacio ${res.spaceCode} vence en 15 minutos (${horaFin}) - Banco DV`;

    const cuerpoHTML = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
  </head>
  <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:25px 10px;">
      <tr>
        <td align="center">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 10px 25px rgba(0,0,0,0.08);border:1px solid #E5E7EB;">
            <tr>
              <td style="background-color:#D97706;padding:28px 24px;text-align:center;">
                <div style="color:#FFFFFF;font-size:22px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;margin:0;">
                  BANCO DV
                </div>
                <div style="color:#FEF3C7;font-size:12px;font-weight:600;letter-spacing:0.8px;margin-top:4px;text-transform:uppercase;">
                  Control de Parqueos • Turno Matutino Próximo a Finalizar
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 28px 12px 28px;text-align:center;">
                <div style="display:inline-block;padding:6px 16px;background-color:#FEF3C7;border:1px solid #FCD34D;border-radius:20px;color:#92400E;font-size:12px;font-weight:800;letter-spacing:0.5px;margin-bottom:12px;">
                  ⏰ SU RESERVA FINALIZA EN 15 MINUTOS
                </div>
                <h2 style="margin:0;font-size:20px;font-weight:800;color:#111827;">
                  Estimado(a) ${res.userName},
                </h2>
                <p style="margin:8px 0 0 0;font-size:13px;color:#4B5563;line-height:1.5;">
                  Le informamos que su reserva de parqueo <strong>#${res.code}</strong> para el espacio <strong>${res.spaceCode}</strong> finaliza hoy a las <strong>${horaFin} hrs</strong>.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 16px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#FFFBEB;border:1px solid #FCD34D;border-left:5px solid #D97706;border-radius:14px;overflow:hidden;">
                  <tr>
                    <td style="padding:16px 18px;">
                      <div style="font-size:12px;font-weight:900;color:#92400E;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:6px;">
                        ⚠️ IMPORTANTE: POLÍTICA DE LIBERACIÓN DE FRANJA MATUTINA
                      </div>
                      <div style="font-size:12px;color:#78350F;line-height:1.55;">
                        Por favor tome las previsiones necesarias para retirar su vehículo antes de las <strong>${horaFin} hrs</strong>.<br><br>
                        Si su vehículo permanece en el parqueo después de las ${horaFin}, el sistema registrará su reserva en estado <strong>EXCEDIDO</strong> hasta que se confirme su salida en la aguja vehicular.
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 20px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F9FAFB;border-radius:18px;border:1px solid #E5E7EB;overflow:hidden;">
                  <tr>
                    <td style="background-color:#F3F4F6;border-bottom:1px solid #E5E7EB;padding:12px 20px;text-align:center;">
                      <span style="font-size:11px;font-weight:700;color:#4B5563;text-transform:uppercase;letter-spacing:1px;">
                        Detalle de su Reserva
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:16px 20px;">
                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="font-size:12px;line-height:1.8;">
                        <tr>
                          <td style="color:#6B7280;width:40%;">Código:</td>
                          <td style="color:#111827;font-weight:700;font-family:monospace;">${res.code}</td>
                        </tr>
                        <tr>
                          <td style="color:#6B7280;">Espacio / Zona:</td>
                          <td style="color:#111827;font-weight:700;">${res.spaceCode} (${res.zone})</td>
                        </tr>
                        <tr>
                          <td style="color:#6B7280;">Vehículo / Placa:</td>
                          <td style="color:#111827;font-weight:700;font-family:monospace;">${res.vehiclePlate}</td>
                        </tr>
                        <tr>
                          <td style="color:#6B7280;">Horario de Salida:</td>
                          <td style="color:#D97706;font-weight:800;">📅 Hoy • ⏰ Salida a las ${horaFin}</td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="background-color:#F9FAFB;border-top:1px solid #E5E7EB;padding:20px 24px;text-align:center;color:#9CA3AF;font-size:10px;line-height:1.5;">
                <strong style="color:#6B7280;">Banco DV Costa Rica</strong> • Sistema Automatizado de Parqueos<br>
                Este es un mensaje institucional generado automáticamente. Por favor no responda a este correo.<br>
                Administración de Parqueos Sede Central.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>
        `;

    const cuerpoTextoPlano = "Aviso de Pronto Vencimiento - Banco DV\n" +
      "Estimado(a) " + res.userName + ",\n" +
      "Su reserva de parqueo #" + res.code + " en el espacio " + res.spaceCode + " finaliza hoy a las " + horaFin + " (en 15 minutos).\n" +
      "Por favor tome las previsiones para retirar su vehículo antes de dicha hora.\n" +
      "Administración de Parqueos Banco DV.";

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: res.userEmail,
      subject: asunto,
      text: cuerpoTextoPlano,
      html: cuerpoHTML
    });

    console.log(`[EmailService] Aviso pronto vencimiento #${res.code} enviado a ${res.userEmail}:`, info.messageId);
    return true;
  } catch (error) {
    console.error('[EmailService] Error enviando correo de pronto vencimiento:', error);
    return false;
  }
}

/**
 * =========================================================================
 * PLANTILLA 5: AVISO 15 MIN ANTES DE INICIO DE RESERVA (GRATIS Y CARPOOLING)
 * =========================================================================
 */
async function sendUpcomingReservationEmail(toOrRes, details = {}) {
  try {
    const res = normalizeReservation(toOrRes, details);
    if (!res.userEmail || !res.userEmail.includes('@')) {
      console.warn('[EmailService] No se proporcionó correo válido para inicio de reserva.');
      return false;
    }

    const { transporter, from } = await getTransporter();
    const horaInicio = res.startTime || "07:30";
    const asunto = `🔔 Recordatorio: Su reserva en espacio ${res.spaceCode} inicia en 15 minutos (${horaInicio}) - Banco DV`;

    const cuerpoHTML = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
  </head>
  <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:25px 10px;">
      <tr>
        <td align="center">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 10px 25px rgba(0,0,0,0.08);border:1px solid #E5E7EB;">
            <tr>
              <td style="background-color:#4F46E5;padding:28px 24px;text-align:center;">
                <div style="color:#FFFFFF;font-size:22px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;margin:0;">
                  BANCO DV
                </div>
                <div style="color:#E0E7FF;font-size:12px;font-weight:600;letter-spacing:0.8px;margin-top:4px;text-transform:uppercase;">
                  Control de Parqueos • Recordatorio de Inicio de Reserva
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 28px 12px 28px;text-align:center;">
                <div style="display:inline-block;padding:6px 16px;background-color:#EEF2FF;border:1px solid #C7D2FE;border-radius:20px;color:#3730A3;font-size:12px;font-weight:800;letter-spacing:0.5px;margin-bottom:12px;">
                  🔔 SU RESERVA INICIA EN 15 MINUTOS (${horaInicio} HRS)
                </div>
                <h2 style="margin:0;font-size:20px;font-weight:800;color:#111827;">
                  Estimado(a) ${res.userName},
                </h2>
                <p style="margin:8px 0 0 0;font-size:13px;color:#4B5563;line-height:1.5;">
                  Le recordamos que su reserva de parqueo en el espacio <strong>${res.spaceCode}</strong> inicia hoy a las <strong>${horaInicio} hrs</strong>.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 16px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#FFFBEB;border:1px solid #FCD34D;border-left:5px solid #F59E0B;border-radius:14px;overflow:hidden;">
                  <tr>
                    <td style="padding:16px 18px;">
                      <div style="font-size:12px;font-weight:900;color:#92400E;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:6px;">
                        ⏰ TIEMPO DE ESPERA Y CONTROL DE ASISTENCIA
                      </div>
                      <div style="font-size:12px;color:#78350F;line-height:1.6;">
                        A partir de las <strong>${horaInicio} hrs</strong>, dispondrá de <strong>30 minutos de gracia</strong> para confirmar su entrada en la aguja vehicular.<br><br>
                        ⚠️ <strong>Importante:</strong> De no confirmar su ingreso dentro de los 30 minutos de gracia, el sistema <strong>cancelará automáticamente la reserva, liberará el espacio para otros colaboradores y registrará la inasistencia (AUSENTE)</strong>, aplicando la suspensión de reserva.
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 16px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#EFF6FF;border:1px solid #BFDBFE;border-left:5px solid #2563EB;border-radius:14px;overflow:hidden;">
                  <tr>
                    <td style="padding:14px 18px;">
                      <div style="font-size:12px;font-weight:900;color:#1E40AF;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:4px;">
                        🚪 ¿NO UTILIZARÁ EL ESPACIO HOY?
                      </div>
                      <div style="font-size:12px;color:#1E3A8A;line-height:1.5;">
                        Si por algún motivo no podrá asistir o ya no requiere el parqueo, le solicitamos <strong>cancelar la reserva oportunamente</strong> en la plataforma para evitar sanciones y permitir que otro compañero utilice el cupo.
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 20px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F9FAFB;border-radius:18px;border:1px solid #E5E7EB;overflow:hidden;">
                  <tr>
                    <td style="background-color:#F3F4F6;border-bottom:1px solid #E5E7EB;padding:12px 20px;text-align:center;">
                      <span style="font-size:11px;font-weight:700;color:#4B5563;text-transform:uppercase;letter-spacing:1px;">
                        Detalle de su Reserva
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:16px 20px;">
                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="font-size:12px;line-height:1.8;">
                        <tr>
                          <td style="color:#6B7280;width:40%;">Código:</td>
                          <td style="color:#111827;font-weight:700;font-family:monospace;">${res.code}</td>
                        </tr>
                        <tr>
                          <td style="color:#6B7280;">Espacio / Zona:</td>
                          <td style="color:#111827;font-weight:700;">${res.spaceCode} (${res.zone})</td>
                        </tr>
                        <tr>
                          <td style="color:#6B7280;">Vehículo / Placa:</td>
                          <td style="color:#111827;font-weight:700;font-family:monospace;">${res.vehiclePlate}</td>
                        </tr>
                        <tr>
                          <td style="color:#6B7280;">Horario Reservado:</td>
                          <td style="color:#4F46E5;font-weight:800;">📅 Hoy • ⏰ ${horaInicio} - ${res.endTime}</td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 24px 24px;text-align:center;">
                <a href="${res.baseUrl}" target="_blank"
                   style="display:inline-block;padding:12px 28px;background-color:#4F46E5;color:#FFFFFF;text-decoration:none;font-size:12px;font-weight:800;border-radius:12px;box-shadow:0 4px 10px rgba(79,70,229,0.3);letter-spacing:0.5px;">
                  GESTIONAR MI RESERVA EN LA PLATAFORMA
                </a>
              </td>
            </tr>
            <tr>
              <td style="background-color:#F9FAFB;border-top:1px solid #E5E7EB;padding:20px 24px;text-align:center;color:#9CA3AF;font-size:10px;line-height:1.5;">
                <strong style="color:#6B7280;">Banco DV Costa Rica</strong> • Sistema Automatizado de Parqueos<br>
                Este es un mensaje institucional generado automáticamente. Por favor no responda a este correo.<br>
                Administración de Parqueos Sede Central.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>
        `;

    const cuerpoTextoPlano = "Recordatorio de Reserva - Banco DV\n" +
      "Estimado(a) " + res.userName + ",\n" +
      "Su reserva de parqueo #" + res.code + " en el espacio " + res.spaceCode + " inicia hoy a las " + horaInicio + " hrs.\n" +
      "Dispone de 30 minutos a partir de dicha hora para confirmar su entrada en aguja vehicular. De lo contrario, el espacio será liberado y se registrará ausencia.\n" +
      "Si no utilizará el espacio, por favor proceda a cancelarlo en " + res.baseUrl + "\n" +
      "Administración de Parqueos Banco DV.";

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: res.userEmail,
      subject: asunto,
      text: cuerpoTextoPlano,
      html: cuerpoHTML
    });

    console.log(`[EmailService] Aviso inicio de reserva #${res.code} enviado a ${res.userEmail}:`, info.messageId);
    return true;
  } catch (error) {
    console.error('[EmailService] Error enviando correo de inicio de reserva:', error);
    return false;
  }
}

/**
 * Despachador universal de eventos compatible con el webhook de Google Apps Script
 */
async function dispatchEmailEvent(action, reserva, extraData = {}) {
  const res = { ...reserva, ...extraData };
  switch (action) {
    case 'NUEVA_RESERVA':
      return await sendReservationEmail(res);
    case 'CONFIRMAR_INGRESO':
    case 'INGRESO_CONFIRMADO':
      return await sendGateEntryEmail(res);
    case 'NOTIFICAR_AUSENTE':
    case 'RESERVA_AUSENTE':
      return await sendNoShowEmail(res);
    case 'AVISO_PRONTO_VENCIMIENTO':
    case 'NOTIFICAR_PRONTO_VENCIMIENTO':
      return await sendExpiringSoonEmail(res);
    case 'AVISO_INICIO_RESERVA':
    case 'NOTIFICAR_INICIO_RESERVA':
      return await sendUpcomingReservationEmail(res);
    case 'RESERVA_CANCELADA':
    case 'CANCELAR_RESERVA':
      return await sendCancellationEmail(res, extraData);
    case 'BIENVENIDA_USUARIO_NUEVO':
      return await sendAccountActivationEmail(res.usuario || res, res.enlaceActivacion, res.fechaExpiracionStr, false);
    case 'REACTIVAR_USUARIO':
      return await sendAccountActivationEmail(res.usuario || res, res.enlaceActivacion, res.fechaExpiracionStr, true);
    case 'CUENTA_ACTIVADA':
      return await sendAccountActivatedEmail(res.usuario || res);
    case 'REPORTE_CIERRE_DIARIO':
    case 'ENVIAR_REPORTE_CIERRE_DIARIO':
      return await sendClosingReportEmail(res.recipients || [], res.reservations || [], extraData);
    default:
      console.warn(`[EmailService] Acción de correo desconocida: ${action}`);
      return false;
  }
}

/**
 * =========================================================================
 * PLANTILLA: RESTABLECIMIENTO DE CONTRASEÑA
 * =========================================================================
 */
async function sendPasswordResetEmail(userEmail, userName = 'Colaborador', resetUrl) {
  try {
    if (!userEmail || !userEmail.includes('@')) {
      console.warn('[EmailService] Correo no válido para recuperación de contraseña:', userEmail);
      return false;
    }

    const { transporter, from } = await getTransporter();

    const asunto = `🔐 Restablecer su Contraseña - Sistema de Reservas Banco DV`;

    const cuerpoHTML = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
  </head>
  <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:25px 10px;">
      <tr>
        <td align="center">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 10px 25px rgba(0,0,0,0.08);border:1px solid #E5E7EB;">
            <tr>
              <td style="background-color:#ED1C24;padding:28px 24px;text-align:center;">
                <div style="color:#FFFFFF;font-size:20px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;margin:0;">
                  BANCO DV
                </div>
                <div style="color:#FFE4E6;font-size:12px;font-weight:600;letter-spacing:1px;text-transform:uppercase;margin-top:4px;">
                  SISTEMA DE RESERVAS DE PARQUEO
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:32px 28px 20px 28px;text-align:center;">
                <div style="font-size:48px;line-height:1;margin-bottom:12px;">🔐</div>
                <h2 style="font-size:20px;font-weight:800;color:#111827;margin:0 0 10px 0;">Recuperación de Contraseña</h2>
                <p style="font-size:14px;color:#4B5563;line-height:1.6;margin:0 0 20px 0;">
                  Hola <strong>${userName}</strong>, recibimos una solicitud para restablecer la contraseña de su cuenta en la plataforma de reservas de parqueo.
                </p>
                <div style="margin:24px 0;">
                  <a href="${resetUrl}" style="background-color:#ED1C24;color:#FFFFFF;font-size:14px;font-weight:700;text-decoration:none;padding:14px 28px;border-radius:12px;display:inline-block;box-shadow:0 4px 12px rgba(237,28,36,0.3);letter-spacing:0.5px;">
                    Restablecer mi Contraseña
                  </a>
                </div>
                <p style="font-size:12px;color:#6B7280;line-height:1.5;margin:16px 0 0 0;">
                  Este enlace es de uso único y tiene una validez de <strong>2 horas</strong> por motivos de seguridad.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 28px 20px 28px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F9FAFB;border:1px solid #E5E7EB;border-radius:12px;padding:14px;">
                  <tr>
                    <td style="font-size:11px;color:#6B7280;line-height:1.5;">
                      <strong>¿No solicitó este cambio?</strong> Si usted no solicitó restablecer su contraseña, puede ignorar este mensaje sin problema; su contraseña continuará siendo la misma.
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 28px 24px 28px;font-size:11px;color:#9CA3AF;line-height:1.4;word-break:break-all;">
                Si el botón no funciona, copie y pegue el siguiente enlace en su navegador:<br>
                <a href="${resetUrl}" style="color:#ED1C24;text-decoration:underline;">${resetUrl}</a>
              </td>
            </tr>
            <tr>
              <td style="background-color:#F9FAFB;padding:20px;text-align:center;border-top:1px solid #E5E7EB;color:#9CA3AF;font-size:11px;">
                © ${new Date().getFullYear()} Banco DV (Costa Rica) S.A. Todos los derechos reservados.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>
        `;

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: userEmail,
      subject: asunto,
      html: cuerpoHTML
    });

    console.log(`[EmailService] Correo de recuperación de contraseña enviado con éxito a ${userEmail}. MsgID: ${info.messageId}`);
    return true;
  } catch (error) {
    console.error(`[EmailService] Error enviando correo de recuperación de contraseña a ${userEmail}:`, error);
    return false;
  }
}

/**
 * =========================================================================
 * PLANTILLA: RESERVA CANCELADA Y ESPACIO LIBERADO (1 COLUMNA, USTEDEO)
 * =========================================================================
 */
async function sendCancellationEmail(target, extraData = {}) {
  try {
    const res = normalizeReservation(target, extraData);
    if (!res.userEmail || !res.userEmail.includes('@')) return false;

    const { transporter, from } = await getTransporter();
    const canceladoPor = res.canceladoPor || res.cancelledBy || res.modificadoPor || 'Usuario titular';
    const dentroDeGracia = res.dentroDeGracia === true;
    const motivoTexto = res.motivoCancelacion || res.cancelReason || (dentroDeGracia
      ? 'Cancelación voluntaria dentro del periodo de gracia.'
      : 'Cancelación anticipada antes del inicio del turno.');

    const asunto = `✅ Reserva Cancelada y Espacio Liberado #${res.code} (${res.spaceCode}) - Banco DV`;
    const tituloCondicion = res.esPago ? '💳 SIN COBRO APLICADO' : '✓ SIN PENALIZACIÓN';
    const detalleCondicion = res.esPago
      ? 'Al haberse cancelado antes del inicio del turno o dentro del periodo de gracia, <strong>no se aplicará ningún cobro ni deducción de planilla</strong> y su cuenta no recibe penalización.'
      : 'Al haber cancelado oportunamente y liberado el espacio a tiempo, <strong>no se aplica ninguna suspensión ni penalización a su cuenta</strong>.';

    const cuerpoHTML = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
  </head>
  <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:25px 10px;">
      <tr>
        <td align="center">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 10px 25px rgba(0,0,0,0.08);border:1px solid #E5E7EB;">
            <tr>
              <td style="background-color:#0F172A;padding:28px 24px;text-align:center;">
                <div style="color:#FFFFFF;font-size:22px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;margin:0;">
                  BANCO DV
                </div>
                <div style="color:#CBD5E1;font-size:12px;font-weight:600;letter-spacing:0.8px;margin-top:4px;text-transform:uppercase;">
                  Control de Parqueos • Reserva Cancelada y Espacio Liberado
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 28px 12px 28px;text-align:center;">
                <div style="display:inline-block;padding:6px 16px;background-color:#ECFDF5;border:1px solid #A7F3D0;border-radius:20px;color:#065F46;font-size:12px;font-weight:800;letter-spacing:0.5px;margin-bottom:12px;">
                  ✅ ESPACIO LIBERADO INMEDIATAMENTE
                </div>
                <h2 style="margin:0;font-size:20px;font-weight:800;color:#111827;">
                  Estimado(a) ${escapeHtmlEmail(res.userName)},
                </h2>
                <p style="margin:8px 0 0 0;font-size:13px;color:#4B5563;line-height:1.5;">
                  Le confirmamos que su reserva de parqueo <strong>#${escapeHtmlEmail(res.code)}</strong> ha sido <strong>CANCELADA</strong> y el espacio <strong>${escapeHtmlEmail(res.spaceCode)}</strong> quedó liberado de inmediato para su uso por otros colaboradores.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 16px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F0FDF4;border:1px solid #BBF7D0;border-left:5px solid #16A34A;border-radius:14px;overflow:hidden;">
                  <tr>
                    <td style="padding:14px 18px;">
                      <div style="font-size:12px;font-weight:900;color:#166534;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:4px;">
                        ${tituloCondicion}
                      </div>
                      <div style="font-size:12px;color:#14532D;line-height:1.55;">
                        ${detalleCondicion}
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 24px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F9FAFB;border-radius:18px;border:1px solid #E5E7EB;overflow:hidden;">
                  <tr>
                    <td style="background-color:#F3F4F6;border-bottom:1px solid #E5E7EB;padding:12px 20px;text-align:center;">
                      <span style="font-size:11px;font-weight:700;color:#4B5563;text-transform:uppercase;letter-spacing:1px;">
                        Detalle de Cancelación
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:16px 20px;">
                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="line-height:1.45;">
                        <tr>
                          <td style="padding:0 0 8px 0;">
                            <span style="display:block;font-size:10px;color:#6B7280;text-transform:uppercase;font-weight:700;">Código / Espacio:</span>
                            <span style="display:block;font-size:13px;font-weight:700;color:#111827;font-family:monospace;margin-top:2px;">${escapeHtmlEmail(res.code)} • Espacio ${escapeHtmlEmail(res.spaceCode)}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="border-top:1px solid #E5E7EB;padding:8px 0;">
                            <span style="display:block;font-size:10px;color:#6B7280;text-transform:uppercase;font-weight:700;">Fecha y Horario Original:</span>
                            <span style="display:block;font-size:13px;font-weight:700;color:#111827;margin-top:2px;">📅 ${escapeHtmlEmail(res.date)} • ⏰ ${escapeHtmlEmail(res.startTime)} - ${escapeHtmlEmail(res.endTime)}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="border-top:1px solid #E5E7EB;padding:8px 0;">
                            <span style="display:block;font-size:10px;color:#6B7280;text-transform:uppercase;font-weight:700;">Cancelado por:</span>
                            <span style="display:block;font-size:13px;font-weight:700;color:#111827;margin-top:2px;">${escapeHtmlEmail(canceladoPor)}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="border-top:1px solid #E5E7EB;padding:8px 0 0 0;">
                            <span style="display:block;font-size:10px;color:#6B7280;text-transform:uppercase;font-weight:700;">Motivo / Observación:</span>
                            <span style="display:block;font-size:12px;color:#374151;margin-top:2px;">${escapeHtmlEmail(motivoTexto)}</span>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="background-color:#F9FAFB;border-top:1px solid #E5E7EB;padding:20px 24px;text-align:center;color:#9CA3AF;font-size:10px;line-height:1.5;">
                <strong style="color:#6B7280;">Banco DV Costa Rica</strong> • Sistema Automatizado de Parqueos<br>
                Este es un mensaje institucional generado automáticamente. Por favor no responda a este correo.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>`;

    const cuerpoTextoPlano =
      `Reserva Cancelada y Espacio Liberado - Banco DV\n` +
      `Estimado(a) ${res.userName},\n` +
      `Su reserva #${res.code} en el espacio ${res.spaceCode} (${res.date} ${res.startTime}-${res.endTime}) ha sido cancelada y el espacio quedó liberado de inmediato.\n` +
      (res.esPago ? 'No se aplicará ningún cobro ni penalización.\n' : 'No se aplicará ninguna penalización a su cuenta.\n') +
      `Cancelado por: ${canceladoPor}\n` +
      `Motivo: ${motivoTexto}`;

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: res.userEmail,
      subject: asunto,
      text: cuerpoTextoPlano,
      html: cuerpoHTML
    });
    console.log(`[EmailService] Correo de cancelación #${res.code} enviado a ${res.userEmail}:`, info.messageId);
    return true;
  } catch (error) {
    console.error('[EmailService] Error enviando correo de cancelación:', error);
    return false;
  }
}

function escapeHtmlEmail(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escaparXMLSpreadsheet(val) {
  return String(val === null || val === undefined ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatearFechaDDMMYYYY_CR(fechaISO) {
  if (!fechaISO || typeof fechaISO !== 'string') return '';
  const p = fechaISO.split('-');
  if (p.length !== 3) return fechaISO;
  return `${p[2]}/${p[1]}/${p[0]}`;
}

function formatearAcompanantesCarpooling(val) {
  if (!val) return '';
  let arr = val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) arr = parsed;
      else return val;
    } catch (_) {
      return val;
    }
  }
  if (!Array.isArray(arr)) return String(val);
  return arr.map(item => {
    if (!item) return '';
    if (typeof item === 'string') return item.trim();
    return String(item.nombre || item.name || item.email || '').trim();
  }).filter(Boolean).join(', ');
}

function esUltimoDiaDelMesCR(fechaISO) {
  if (!fechaISO || typeof fechaISO !== 'string') return false;
  const p = fechaISO.split('-');
  if (p.length !== 3) return false;
  const anio = parseInt(p[0], 10);
  const mes = parseInt(p[1], 10);
  const dia = parseInt(p[2], 10);
  if (isNaN(anio) || isNaN(mes) || isNaN(dia)) return false;
  const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return dia === ultimoDia;
}

function obtenerClaveEstadoNormalizado(res, fechaHoyCR) {
  if (!res) return 'ACTIVA';
  const raw = res.toJSON ? res.toJSON() : res;
  const st = String(raw.status || '').toLowerCase();
  if (st === 'ausente') return 'AUSENTE';
  if (st === 'cancelada' || st === 'cancelled') {
    if (raw.estadoAsistencia === 'AUSENTE' || String(raw.cancelReason || '').toLowerCase().includes('inasistencia')) {
      return 'AUSENTE';
    }
    return 'CANCELADA';
  }
  if (st === 'finalizada' || raw.exitConfirmedAt || raw.vehicleExited) return 'RETIRADO';
  const hoyStr = fechaHoyCR || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
  if (raw.entryConfirmedAt || raw.gateConfirmed) {
    const horaCR = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Costa_Rica', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    if ((raw.date && raw.date < hoyStr) || (raw.date === hoyStr && raw.endTime && horaCR > String(raw.endTime).slice(0, 5))) {
      return 'EXCEDIDA';
    }
    return 'EN_AGUJA';
  }
  const paySt = String(raw.paymentStatus || raw.estadoPago || '').toLowerCase();
  if (st === 'pending_payment' || paySt.includes('pend. confirm')) {
    return 'PENDIENTE_PAGO';
  }
  return 'ACTIVA';
}

function resumirEstadosReservasReporte(reservasLista, fechaHoyCR) {
  const resumen = {
    total: reservasLista.length,
    activas: 0,
    enAguja: 0,
    retiradas: 0,
    excedidas: 0,
    ausentes: 0,
    canceladas: 0,
    pendientesPago: 0,
    gratis: 0,
    tarifadas: 0,
    carpooling: 0,
    totalCobradoCRC: 0
  };
  for (const item of reservasLista) {
    const r = item.toJSON ? item.toJSON() : item;
    const clave = obtenerClaveEstadoNormalizado(r, fechaHoyCR);
    if (clave === 'ACTIVA') resumen.activas++;
    else if (clave === 'EN_AGUJA') resumen.enAguja++;
    else if (clave === 'RETIRADO') resumen.retiradas++;
    else if (clave === 'EXCEDIDA') resumen.excedidas++;
    else if (clave === 'AUSENTE') resumen.ausentes++;
    else if (clave === 'CANCELADA') resumen.canceladas++;
    else if (clave === 'PENDIENTE_PAGO') resumen.pendientesPago++;

    const esCarp = Boolean(r.isCarPooling || (r.ParkingSpace && r.ParkingSpace.isCarPooling));
    const metodo = String(r.paymentMethod || r.metodoPago || 'GRATIS').toUpperCase();
    const esGratis = r.ParkingSpace ? !!r.ParkingSpace.isGratis : (metodo === 'GRATIS' && Number(r.amount || 0) === 0);
    if (esCarp) resumen.carpooling++;
    else if (!esGratis || (metodo && metodo !== 'GRATIS' && metodo !== 'CARPOOLING')) resumen.tarifadas++;
    else resumen.gratis++;

    const monto = Number(r.amount || r.montoCobrado || r.montoTarifa || 0);
    if (!isNaN(monto) && monto > 0 && clave !== 'CANCELADA' && clave !== 'AUSENTE') {
      resumen.totalCobradoCRC += monto;
    }
  }
  return resumen;
}

function buildExcelSpreadsheetXML(reservasLista, { fechaInicioISO, fechaFinISO, resumen, nombreBase, esMensual = false } = {}) {
  const hoyCR = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
  const fIni = fechaInicioISO || hoyCR;
  const fFin = fechaFinISO || fIni;
  const resResumen = resumen || resumirEstadosReservasReporte(reservasLista, hoyCR);
  const tituloPeriodo = esMensual
    ? `Cierre Mensual del ${formatearFechaDDMMYYYY_CR(fIni)} al ${formatearFechaDDMMYYYY_CR(fFin)}`
    : (fIni === fFin ? `Al ${formatearFechaDDMMYYYY_CR(fIni)}` : `Del ${formatearFechaDDMMYYYY_CR(fIni)} al ${formatearFechaDDMMYYYY_CR(fFin)}`);

  const ahoraCR = new Date().toLocaleString('es-CR', { timeZone: 'America/Costa_Rica' });
  const xmlRowsResumen = [
    ['BANCO DV - REPORTE DE CIERRE DE PARQUEO', ''],
    ['Período del Reporte', tituloPeriodo],
    ['Generado en', `${ahoraCR} (CR)`],
    ['Total de Reservas', resResumen.total],
    ['Activas / Confirmadas', resResumen.activas],
    ['En Aguja / Ingresadas', resResumen.enAguja],
    ['Retiradas (Completadas)', resResumen.retiradas],
    ['Excedidas en Parqueo', resResumen.excedidas],
    ['Ausentes', resResumen.ausentes],
    ['Canceladas', resResumen.canceladas],
    ['Pendiente Confirmación Pago', resResumen.pendientesPago],
    ['Espacios Gratuitos', resResumen.gratis],
    ['Espacios Tarifados', resResumen.tarifadas],
    ['Carpooling', resResumen.carpooling],
    ['Monto Total Estimado (CRC)', resResumen.totalCobradoCRC]
  ];

  const encabezados = [
    'Código', 'Estado Normalizado', 'Estado Raw', 'Fecha', 'Hora Inicio', 'Hora Fin',
    'Espacio', 'Zona', 'Titular', 'Identificación', 'Correo', 'Placa', 'Modelo',
    'Carpooling', 'Acompañantes Carpooling', 'Método Pago', 'Estado Pago', 'Monto (CRC)',
    'Ingreso Aguja', 'Retiro Aguja', 'Fecha Cancelación', 'Motivo / Notas'
  ];

  const buildRow = (cells, styleId) => {
    let out = '<Row>';
    for (const val of cells) {
      const isNum = typeof val === 'number' && !isNaN(val);
      const attrStyle = styleId ? ` ss:StyleID="${styleId}"` : '';
      out += `<Cell${attrStyle}><Data ss:Type="${isNum ? 'Number' : 'String'}">${escaparXMLSpreadsheet(val)}</Data></Cell>`;
    }
    return out + '</Row>';
  };

  const rowsDetalle = reservasLista.map(item => {
    const r = item.toJSON ? item.toJSON() : item;
    const estadoNorm = obtenerClaveEstadoNormalizado(r, hoyCR);
    const spaceCode = r.spaceCode || (r.ParkingSpace && r.ParkingSpace.spaceCode) || '';
    const zone = r.zone || (r.ParkingSpace && r.ParkingSpace.zone) || '';
    const titular = r.userName || (r.User && r.User.name) || '';
    const identificacion = r.userIdentificacion || (r.User && r.User.identificacion) || '';
    const email = r.userEmail || (r.User && r.User.email) || '';
    return [
      r.reservationCode || r.code || '',
      estadoNorm,
      r.status || '',
      r.date || '',
      r.startTime ? String(r.startTime).slice(0, 5) : '',
      r.endTime ? String(r.endTime).slice(0, 5) : '',
      spaceCode,
      zone,
      titular,
      identificacion,
      email,
      r.vehiclePlate || '',
      r.vehicleModel || '',
      r.isCarPooling ? 'SI' : 'NO',
      formatearAcompanantesCarpooling(r.carpoolingCompaneros || r.acompanantesCarpooling),
      r.paymentMethod || 'GRATIS',
      r.paymentStatus || '',
      Number(r.amount || 0),
      r.entryConfirmedAt ? new Date(r.entryConfirmedAt).toLocaleString('es-CR', { timeZone: 'America/Costa_Rica' }) : '',
      r.exitConfirmedAt ? new Date(r.exitConfirmedAt).toLocaleString('es-CR', { timeZone: 'America/Costa_Rica' }) : '',
      r.cancelledAt ? new Date(r.cancelledAt).toLocaleString('es-CR', { timeZone: 'America/Costa_Rica' }) : '',
      r.cancelReason || r.notes || ''
    ];
  });

  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<?mso-application progid="Excel.Sheet"?>\n' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n' +
    '<Styles>' +
    '<Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#ED1C27" ss:Pattern="Solid"/></Style>' +
    '<Style ss:ID="Title"><Font ss:Bold="1" ss:Size="13" ss:Color="#0F172A"/></Style>' +
    '</Styles>\n' +
    '<Worksheet ss:Name="Resumen"><Table>\n' +
    buildRow(xmlRowsResumen[0], 'Title') + '\n' +
    xmlRowsResumen.slice(1).map(r => buildRow(r)).join('\n') +
    '\n</Table></Worksheet>\n' +
    '<Worksheet ss:Name="Detalle_Reservas"><Table>\n' +
    buildRow(encabezados, 'Header') + '\n' +
    rowsDetalle.map(r => buildRow(r)).join('\n') +
    '\n</Table></Worksheet>\n</Workbook>';

  const fIniFmt = formatearFechaDDMMYYYY_CR(fIni).replace(/\//g, '-');
  const fFinFmt = formatearFechaDDMMYYYY_CR(fFin).replace(/\//g, '-');
  const mmYyyy = fIni.length >= 7 ? `${fIni.slice(5, 7)}-${fIni.slice(0, 4)}` : fFinFmt;
  const filename = (nombreBase || (esMensual
    ? `Reporte_Cierre_Mensual_${mmYyyy}`
    : (fIni === fFin ? `Reporte_Cierre_Diario_${fIniFmt}` : `Reporte_Reservas_${fIniFmt}_al_${fFinFmt}`))) + '.xls';

  return { xml, filename, resumen: resResumen };
}

/**
 * =========================================================================
 * PLANTILLA: ACTIVACIÓN / REACTIVACIÓN DE CUENTA (1 COLUMNA, USTEDEO)
 * =========================================================================
 */
async function sendAccountActivationEmail(usuario, enlaceActivacion, fechaExpiracionStr, esReactivacion = false) {
  try {
    const destinatario = usuario && usuario.email;
    if (!destinatario || !destinatario.includes('@')) return false;

    const { transporter, from } = await getTransporter();
    const nombreUsuario = usuario.nombre || usuario.name || 'Colaborador';
    const rolRaw = usuario.rol || usuario.role || 'USUARIO_ESTANDAR';
    const mapaRoles = {
      SUPER_ADMIN: 'Super Administrador',
      ADMIN_PARQUEO: 'Administrador de Parqueo',
      USUARIO_AGUJA: 'Operador de Aguja Vehicular',
      USUARIO_ESTANDAR: 'Colaborador Estándar'
    };
    const rolLegible = mapaRoles[rolRaw] || rolRaw;
    const placa = String(usuario.vehiculoPlaca || usuario.vehiclePlate || usuario.placa || '').trim();
    const modelo = String(usuario.vehiculoModelo || usuario.vehicleModel || usuario.modelo || '').trim();
    const vehiculoStr = placa ? (placa + (modelo ? ` • ${modelo}` : '')) : modelo;
    const expiracionTexto = fechaExpiracionStr || '72 horas desde el envío';

    const nombreSafe = escapeHtmlEmail(nombreUsuario);
    const emailSafe = escapeHtmlEmail(destinatario);
    const rolSafe = escapeHtmlEmail(rolLegible);
    const vehiculoSafe = escapeHtmlEmail(vehiculoStr);
    const expiracionSafe = escapeHtmlEmail(expiracionTexto);
    const enlaceSafe = escapeHtmlEmail(enlaceActivacion);

    const asunto = esReactivacion === true
      ? '🔄 Reactivación de Acceso — Sistema de Parqueos DV (Válido 3 días)'
      : '🔐 Bienvenido al Sistema de Parqueos DV — Active su cuenta (Válido 3 días)';

    const badgeEstadoHTML = esReactivacion === true
      ? '<div style="display:inline-block;padding:6px 14px;background-color:#FEF3C7;border:1px solid #FDE68A;border-radius:20px;color:#92400E;font-size:12px;font-weight:800;letter-spacing:0.5px;margin-bottom:12px;">🔄 REACTIVACIÓN DE CUENTA • VIGENCIA 3 DÍAS</div>'
      : '<div style="display:inline-block;padding:6px 14px;background-color:#ECFDF5;border:1px solid #A7F3D0;border-radius:20px;color:#065F46;font-size:12px;font-weight:800;letter-spacing:0.5px;margin-bottom:12px;">🔐 ALTA DE USUARIO • ACTIVACIÓN REQUERIDA</div>';

    const tituloAccion = esReactivacion === true
      ? 'Su acceso ha sido reactivado'
      : 'Bienvenido al Sistema de Parqueos DV';

    const subtituloAccion = esReactivacion === true
      ? 'Un administrador ha habilitado nuevamente su cuenta en el Sistema de Parqueos DV. Para completar la reactivación, debe abrir el enlace seguro y definir de inmediato su nueva contraseña personal.'
      : 'Se ha creado su cuenta en el Sistema de Parqueos DV. Para comenzar a gestionar sus reservas de estacionamiento, abra el enlace seguro y cree de inmediato su contraseña personal para ingresar al sistema.';

    const bloqueVehiculoHTML = vehiculoSafe
      ? `<tr><td style="border-top:1px solid #1E293B;padding-top:12px;"><span style="font-size:10px;color:#94A3B8;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;display:block;">Vehículo Registrado:</span><span style="font-size:14px;font-weight:800;color:#F8FAFC;font-family:monospace;display:block;margin-top:3px;">🚗 ${vehiculoSafe}</span></td></tr>`
      : '';

    const cuerpoHTML = `
  <!DOCTYPE html>
  <html>
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
  <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:25px 10px;">
      <tr><td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 10px 25px rgba(0,0,0,0.08);border:1px solid #E5E7EB;">
          <tr><td style="background-color:#ED1C27;padding:28px 24px;text-align:center;">
            <div style="color:#FFFFFF;font-size:22px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;">BANCO DV</div>
            <div style="color:#FEE2E2;font-size:12px;font-weight:600;letter-spacing:0.8px;margin-top:4px;text-transform:uppercase;">Sistema de Parqueos DV • Gestión de Acceso</div>
          </td></tr>
          <tr><td style="padding:28px 28px 14px 28px;text-align:center;">
            ${badgeEstadoHTML}
            <h2 style="margin:0;font-size:20px;font-weight:800;color:#111827;">¡Hola, ${nombreSafe}!</h2>
            <p style="margin:6px 0 0 0;font-size:14px;font-weight:700;color:#ED1C27;">${tituloAccion}</p>
            <p style="margin:8px 0 0 0;font-size:13px;color:#4B5563;line-height:1.55;">${subtituloAccion}</p>
          </td></tr>
          <tr><td style="padding:8px 24px 16px 24px;">
            <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#0b1120;border-radius:18px;border:1px solid #1E293B;overflow:hidden;">
              <tr><td style="background-color:#111827;border-bottom:1px solid #1E293B;padding:12px 20px;text-align:left;">
                <span style="font-size:10px;font-weight:800;color:#F87171;text-transform:uppercase;letter-spacing:1px;">Credenciales y Perfil Asignado</span>
              </td></tr>
              <tr><td style="padding:18px 20px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0">
                  <tr><td style="padding-bottom:12px;">
                    <span style="font-size:10px;color:#94A3B8;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;display:block;">Correo Asignado:</span>
                    <span style="font-size:13px;font-weight:700;color:#FFFFFF;word-break:break-all;display:block;margin-top:3px;">${emailSafe}</span>
                  </td></tr>
                  <tr><td style="border-top:1px solid #1E293B;padding-top:12px;padding-bottom:12px;">
                    <span style="font-size:10px;color:#94A3B8;font-weight:700;text-transform:uppercase;letter-spacing:0.8px;display:block;">Rol en el Sistema:</span>
                    <span style="display:inline-block;margin-top:4px;padding:3px 10px;background-color:#1E293B;border:1px solid #334155;border-radius:12px;font-size:11px;font-weight:700;color:#93C5FD;">${rolSafe}</span>
                  </td></tr>
                  ${bloqueVehiculoHTML}
                </table>
              </td></tr>
            </table>
          </td></tr>
          <tr><td style="padding:0 24px 16px 24px;">
            <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#FFFBEB;border:1px solid #FCD34D;border-left:5px solid #DC2626;border-radius:14px;">
              <tr><td style="padding:14px 16px;">
                <div style="font-size:11px;font-weight:900;color:#B91C1C;text-transform:uppercase;letter-spacing:0.8px;margin-bottom:4px;">⚠️ VIGENCIA LIMITADA: VÁLIDO POR 3 DÍAS</div>
                <div style="font-size:12px;color:#78350F;line-height:1.55;">
                  Este enlace de activación es válido por <strong>3 días</strong> (vence: <strong>${expiracionSafe}</strong>, hora de Costa Rica).<br>
                  Si no completa la activación y creación de su contraseña dentro de este plazo, su cuenta se <strong>bloqueará automáticamente</strong> y deberá solicitar una reactivación al Administrador de Parqueos.
                </div>
              </td></tr>
            </table>
          </td></tr>
          <tr><td align="center" style="padding:6px 28px 14px 28px;">
            <a href="${enlaceSafe}" target="_blank" style="display:inline-block;width:85%;max-width:340px;padding:15px 20px;background-color:#ED1C27;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:800;border-radius:14px;box-shadow:0 4px 12px rgba(237,28,39,0.3);text-align:center;">
              Activar Cuenta y Crear Contraseña
            </a>
            <p style="margin:10px 0 0 0;font-size:11px;color:#6B7280;line-height:1.45;">Al abrir este enlace se le solicitará crear de inmediato su contraseña personal para ingresar al sistema.</p>
          </td></tr>
          <tr><td style="padding:4px 24px 22px 24px;">
            <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F9FAFB;border:1px solid #E5E7EB;border-radius:12px;">
              <tr><td style="padding:12px 14px;text-align:left;">
                <div style="font-size:10px;font-weight:700;color:#6B7280;text-transform:uppercase;margin-bottom:4px;">¿Problemas con el botón? Copie y pegue este enlace en su navegador:</div>
                <div style="font-size:11px;color:#0b1120;font-family:monospace;word-break:break-all;">${enlaceSafe}</div>
              </td></tr>
            </table>
          </td></tr>
          <tr><td style="background-color:#0b1120;border-top:1px solid #1E293B;padding:20px 24px;text-align:center;color:#94A3B8;font-size:10px;line-height:1.5;">
            <strong style="color:#FFFFFF;">Banco DV Costa Rica</strong> • Sistema Automatizado de Parqueos<br>
            Este es un mensaje institucional generado automáticamente. Por favor no responda a este correo.
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body></html>`;

    const cuerpoTextoPlano =
      `${esReactivacion ? 'Reactivación de Acceso - Sistema de Parqueos DV' : 'Bienvenido al Sistema de Parqueos DV'}\n\n` +
      `Hola, ${nombreUsuario}.\nCorreo asignado: ${destinatario}\nRol: ${rolLegible}\n` +
      (vehiculoStr ? `Vehículo: ${vehiculoStr}\n` : '') +
      `\nActive su cuenta en: ${enlaceActivacion}\n\n` +
      `Vence: ${expiracionTexto} (hora de Costa Rica).`;

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: destinatario,
      subject: asunto,
      text: cuerpoTextoPlano,
      html: cuerpoHTML
    });
    console.log(`[EmailService] Correo de activación enviado a ${destinatario}:`, info.messageId);
    return true;
  } catch (error) {
    console.error('[EmailService] Error enviando correo de activación:', error);
    return false;
  }
}

/**
 * =========================================================================
 * PLANTILLA: CUENTA ACTIVADA (1 COLUMNA, USTEDEO)
 * =========================================================================
 */
async function sendAccountActivatedEmail(usuario) {
  try {
    const destinatario = usuario && usuario.email;
    if (!destinatario || !destinatario.includes('@')) return false;

    const { transporter, from } = await getTransporter();
    const nombreUsuario = usuario.nombre || usuario.name || 'Colaborador';
    const rolRaw = usuario.rol || usuario.role || 'USUARIO_ESTANDAR';
    const mapaRoles = {
      SUPER_ADMIN: 'Super Administrador',
      ADMIN_PARQUEO: 'Administrador de Parqueo',
      USUARIO_AGUJA: 'Operador de Aguja Vehicular',
      USUARIO_ESTANDAR: 'Colaborador Estándar'
    };
    const rolLegible = mapaRoles[rolRaw] || rolRaw;
    const baseUrl = process.env.APP_URL || 'https://reservas-parqueo.exosynergyhub.com';

    const asunto = '✅ Cuenta Activada — Sistema de Parqueos DV';
    const cuerpoHTML = `
  <!DOCTYPE html>
  <html>
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
  <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:25px 10px;">
      <tr><td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 10px 25px rgba(0,0,0,0.08);border:1px solid #E5E7EB;">
          <tr><td style="background-color:#ED1C27;padding:28px 24px;text-align:center;">
            <div style="color:#FFFFFF;font-size:22px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;">BANCO DV</div>
            <div style="color:#FEE2E2;font-size:12px;font-weight:600;letter-spacing:0.8px;margin-top:4px;text-transform:uppercase;">Sistema de Parqueos DV • Cuenta Activa</div>
          </td></tr>
          <tr><td style="padding:28px 28px 16px 28px;text-align:center;">
            <div style="display:inline-block;padding:6px 14px;background-color:#ECFDF5;border:1px solid #A7F3D0;border-radius:20px;color:#065F46;font-size:12px;font-weight:800;margin-bottom:12px;">✅ ACTIVACIÓN COMPLETADA</div>
            <h2 style="margin:0;font-size:20px;font-weight:800;color:#111827;">¡Excelente, ${escapeHtmlEmail(nombreUsuario)}!</h2>
            <p style="margin:8px 0 0 0;font-size:13px;color:#4B5563;line-height:1.55;">
              Su cuenta con correo <strong>${escapeHtmlEmail(destinatario)}</strong> (${escapeHtmlEmail(rolLegible)}) ha sido activada correctamente. Ya puede ingresar al sistema y gestionar sus reservas de parqueo.
            </p>
          </td></tr>
          <tr><td align="center" style="padding:8px 28px 28px 28px;">
            <a href="${baseUrl}" target="_blank" style="display:inline-block;width:85%;max-width:300px;padding:14px 20px;background-color:#0F172A;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:800;border-radius:14px;text-align:center;">
              Ingresar al Sistema de Parqueos
            </a>
          </td></tr>
          <tr><td style="background-color:#F9FAFB;border-top:1px solid #E5E7EB;padding:18px 24px;text-align:center;color:#9CA3AF;font-size:10px;">
            <strong style="color:#6B7280;">Banco DV Costa Rica</strong> • Sistema Automatizado de Parqueos
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body></html>`;

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: destinatario,
      subject: asunto,
      text: `Su cuenta en el Sistema de Parqueos DV (${destinatario}) ha sido activada. Ingrese en ${baseUrl}`,
      html: cuerpoHTML
    });
    console.log(`[EmailService] Correo cuenta activada enviado a ${destinatario}:`, info.messageId);
    return true;
  } catch (error) {
    console.error('[EmailService] Error enviando correo de cuenta activada:', error);
    return false;
  }
}

/**
 * =========================================================================
 * REPORTE DE CIERRE DIARIO / MENSUAL / RANGO CON ADJUNTO EXCEL (.xls XML)
 * =========================================================================
 */
async function sendClosingReportEmail(recipients, reservations, opts = {}) {
  const hoyCR = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(new Date());
  let fechaInicio = String(opts.fechaInicio || hoyCR).trim();
  let fechaFin = String(opts.fechaFin || fechaInicio).trim();
  if (fechaFin < fechaInicio) [fechaInicio, fechaFin] = [fechaFin, fechaInicio];
  const esMensual = opts.tipoReporte === 'MENSUAL' || opts.esMensual === true;
  const horaCierreTurno = opts.horaCierreTurno || '';

  const destUnicos = [...new Set((Array.isArray(recipients) ? recipients : [recipients])
    .map(e => String(e || '').trim().toLowerCase())
    .filter(e => e && e.includes('@')))];

  if (!Array.isArray(reservations) || reservations.length === 0) {
    return { enviado: false, motivo: 'SIN_RESERVAS', fechaInicio, fechaFin, totalReservas: 0 };
  }
  if (destUnicos.length === 0) {
    return { enviado: false, motivo: 'SIN_DESTINATARIOS', fechaInicio, fechaFin, totalReservas: reservations.length };
  }

  try {
    const { transporter, from } = await getTransporter();
    const resumen = resumirEstadosReservasReporte(reservations, hoyCR);
    const { xml, filename } = buildExcelSpreadsheetXML(reservations, {
      fechaInicioISO: fechaInicio,
      fechaFinISO: fechaFin,
      resumen,
      esMensual
    });

    const esDiaUnico = !esMensual && fechaInicio === fechaFin;
    const periodoTxt = esDiaUnico
      ? formatearFechaDDMMYYYY_CR(fechaInicio)
      : `del ${formatearFechaDDMMYYYY_CR(fechaInicio)} al ${formatearFechaDDMMYYYY_CR(fechaFin)}`;
    const tituloEncabezado = esMensual
      ? `Reporte cierre mensual ${periodoTxt}`
      : (esDiaUnico ? `Reporte cierre diario al ${periodoTxt}` : `Reporte de reservas ${periodoTxt}`);
    const subtituloTxt = esMensual
      ? `Cierre operativo mensual ${periodoTxt}${horaCierreTurno ? ` · Fin de último turno (${horaCierreTurno} hrs)` : ''}`
      : (esDiaUnico
        ? `Cierre operativo diario al ${periodoTxt}${horaCierreTurno ? ` · Fin de último turno (${horaCierreTurno} hrs)` : ''}`
        : `Reporte consolidado de reservas ${periodoTxt}`);

    const html = `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
    <div style="background:#C8102E;color:#ffffff;padding:20px 24px;">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">Banco DV · Control de Parqueos</div>
      <h2 style="margin:6px 0 4px;font-size:20px;font-weight:800;color:#ffffff;">${escapeHtmlEmail(tituloEncabezado)}</h2>
      <div style="font-size:12px;color:#fee2e2;">${escapeHtmlEmail(subtituloTxt)}</div>
    </div>
    <div style="padding:20px 24px;color:#0f172a;font-size:14px;line-height:1.5;">
      <p style="margin:0 0 14px;">Estimado(a) administrador(a), se adjunta en formato Excel el detalle completo de todas las reservas registradas en el período con todos sus estados de auditoría.</p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="8" style="border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;font-size:13px;">
        <tr><td style="border-bottom:1px solid #e2e8f0;font-weight:700;color:#475569;">Total de reservas</td><td style="border-bottom:1px solid #e2e8f0;text-align:right;font-weight:800;">${resumen.total}</td></tr>
        <tr><td style="border-bottom:1px solid #e2e8f0;color:#475569;">Retiradas (completadas en aguja)</td><td style="border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;">${resumen.retiradas}</td></tr>
        <tr><td style="border-bottom:1px solid #e2e8f0;color:#475569;">En aguja / Ingresadas</td><td style="border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;">${resumen.enAguja}</td></tr>
        <tr><td style="border-bottom:1px solid #e2e8f0;color:#475569;">Activas / Pendientes de ingreso</td><td style="border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;">${resumen.activas}</td></tr>
        <tr><td style="border-bottom:1px solid #e2e8f0;color:#475569;">Excedidas</td><td style="border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;">${resumen.excedidas}</td></tr>
        <tr><td style="border-bottom:1px solid #e2e8f0;color:#475569;">Ausentes</td><td style="border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;">${resumen.ausentes}</td></tr>
        <tr><td style="border-bottom:1px solid #e2e8f0;color:#475569;">Canceladas</td><td style="border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;">${resumen.canceladas}</td></tr>
        <tr><td style="color:#475569;">Pendiente confirmación pago</td><td style="text-align:right;font-weight:700;">${resumen.pendientesPago}</td></tr>
      </table>
      <p style="margin:14px 0 0;font-size:12px;color:#64748b;">El archivo adjunto contiene las pestañas <strong>Resumen</strong> y <strong>Detalle_Reservas</strong> listas para abrir en Microsoft Excel.</p>
    </div>
  </div>`;

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: destUnicos.join(', '),
      subject: `📊 ${tituloEncabezado} - Banco DV`,
      text: `${tituloEncabezado}. Total reservas: ${resumen.total}. Se adjunta archivo Excel (${filename}).`,
      html,
      attachments: [{
        filename,
        content: Buffer.from(xml, 'utf8'),
        contentType: 'application/vnd.ms-excel'
      }]
    });
    console.log(`[EmailService] Reporte cierre enviado a ${destUnicos.join(', ')} (${filename}):`, info.messageId);
    return { enviado: true, messageId: info.messageId, filename, destinatarios: destUnicos, totalReservas: resumen.total, resumen };
  } catch (error) {
    console.error('[EmailService] Error enviando reporte de cierre:', error);
    return { enviado: false, motivo: 'ERROR_SMTP', error: error.message, totalReservas: reservations.length };
  }
}

/**
 * =========================================================================
 * PLANTILLA: CÓDIGO ÚNICO DE INICIO DE SESIÓN (OTP 15 MIN, SIN ENLACES)
 * =========================================================================
 */
async function sendLoginCodeEmail(userEmail, userName = 'Colaborador', code, validezTexto = '15 minutos') {
  try {
    if (!userEmail || !userEmail.includes('@') || !code) {
      return false;
    }

    const { transporter, from } = await getTransporter();
    const safeName = escapeHtmlEmail(userName || 'Colaborador');
    const safeCode = escapeHtmlEmail(String(code).trim());
    const safeValidez = escapeHtmlEmail(String(validezTexto || '15 minutos').trim());
    const asunto = `🔑 Código de acceso único (${safeCode}) - Parqueos DV`;

    // IMPORTANTE: Este correo NO incluye ningún enlace, botón ni URL por seguridad.
    const cuerpoHTML = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
  </head>
  <body style="margin:0;padding:0;background-color:#F3F4F6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F3F4F6;padding:25px 10px;">
      <tr>
        <td align="center">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:520px;background-color:#FFFFFF;border-radius:24px;overflow:hidden;box-shadow:0 10px 25px rgba(0,0,0,0.08);border:1px solid #E5E7EB;">
            <tr>
              <td style="background-color:#0F172A;padding:24px 20px;text-align:center;">
                <div style="color:#FFFFFF;font-size:20px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;">
                  BANCO DV
                </div>
                <div style="color:#CBD5E1;font-size:11px;font-weight:600;letter-spacing:0.8px;margin-top:4px;text-transform:uppercase;">
                  Control de Parqueos • Código de Inicio de Sesión
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 24px 16px 24px;text-align:center;">
                <h2 style="margin:0;font-size:19px;font-weight:800;color:#111827;">
                  Estimado(a) ${safeName},
                </h2>
                <p style="margin:10px 0 0 0;font-size:13px;color:#4B5563;line-height:1.55;">
                  Usted solicitó iniciar sesión mediante un código único de acceso. Digite el siguiente código directamente en la pantalla de ingreso:
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:4px 24px 18px 24px;text-align:center;">
                <div style="display:inline-block;padding:18px 34px;background-color:#F8FAFC;border:2px dashed #ED1C27;border-radius:16px;">
                  <div style="font-size:10px;font-weight:700;color:#6B7280;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">
                    Código Único de Acceso
                  </div>
                  <div style="font-size:34px;font-weight:900;color:#0F172A;font-family:monospace;letter-spacing:8px;">
                    ${safeCode}
                  </div>
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:0 24px 22px 24px;">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#FFFBEB;border:1px solid #FCD34D;border-left:5px solid #F59E0B;border-radius:12px;">
                  <tr>
                    <td style="padding:12px 14px;font-size:12px;color:#78350F;line-height:1.5;">
                      • Válido únicamente por <strong>${safeValidez}</strong>.<br>
                      • Solo puede utilizarse <strong>una sola vez</strong>.<br>
                      • Este mensaje no contiene enlaces. Si usted no solicitó este código, puede ignorarlo con tranquilidad; nadie podrá ingresar sin él.
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="background-color:#F9FAFB;border-top:1px solid #E5E7EB;padding:16px 20px;text-align:center;color:#9CA3AF;font-size:10px;line-height:1.5;">
                <strong style="color:#6B7280;">Banco DV Costa Rica</strong> • Sistema Automatizado de Parqueos
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>`;

    const cuerpoTextoPlano =
      `Código de Inicio de Sesión - Banco DV Parqueos\n\n` +
      `Estimado(a) ${userName || 'Colaborador'},\n` +
      `Su código único de acceso es: ${String(code).trim()}\n\n` +
      `Este código es válido por ${String(validezTexto || '15 minutos').trim()} y solo puede utilizarse una sola vez.\n` +
      `Este correo no contiene enlaces. Si usted no solicitó este código, puede ignorar este mensaje.`;

    const info = await transporter.sendMail({
      from: `"Banco DV Parqueos" <${from}>`,
      to: userEmail,
      subject: asunto,
      text: cuerpoTextoPlano,
      html: cuerpoHTML
    });

    console.log(`[EmailService] Código único de acceso enviado a ${userEmail}. MsgID: ${info.messageId}`);
    return true;
  } catch (error) {
    console.error(`[EmailService] Error enviando código único a ${userEmail}:`, error);
    return false;
  }
}

module.exports = {
  getTransporter,
  sendReservationEmail,
  sendGateEntryEmail,
  sendNoShowEmail,
  sendExpiringSoonEmail,
  sendUpcomingReservationEmail,
  sendCancellationEmail,
  sendAccountActivationEmail,
  sendAccountActivatedEmail,
  sendClosingReportEmail,
  sendLoginCodeEmail,
  buildExcelSpreadsheetXML,
  esUltimoDiaDelMesCR,
  obtenerClaveEstadoNormalizado,
  resumirEstadosReservasReporte,
  formatearAcompanantesCarpooling,
  sendPasswordResetEmail,
  dispatchEmailEvent
};
