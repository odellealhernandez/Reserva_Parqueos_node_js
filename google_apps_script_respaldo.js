/**
 * ============================================================================
 * GOOGLE APPS SCRIPT — RESPALDO INDEPENDIENTE (NODE.JS + MARIADB → SHEETS)
 * Sistema de Reservas de Parqueo DV
 * ============================================================================
 * Este script es 100% independiente de Firebase y NO envía correos electrónicos
 * (los correos los envía exclusivamente su servidor Node.js por SMTP).
 *
 * Funciones soportadas:
 *   - GET  /exec                      -> Diagnóstico básico del endpoint.
 *   - POST action: "PING"             -> Prueba de conexión sin enviar correos.
 *   - POST action: "SINCRONIZAR_TODO" -> Respalda las 5 pestañas en Google Sheets:
 *       1. Reservas_Parqueo
 *       2. Espacios_Parqueo
 *       3. Usuarios
 *       4. Configuracion_Sistema
 *       5. Excepciones_Calendario
 *
 * Instrucciones de implementación:
 *   1. Cree una hoja nueva en Google Sheets.
 *   2. Vaya a Extensiones > Apps Script.
 *   3. Borre el contenido actual y pegue todo este archivo.
 *   4. Guarde (Ctrl+S) y haga clic en Implementar > Nueva implementación.
 *   5. Tipo: Aplicación web | Ejecutar como: Yo | Acceso: Cualquier persona.
 *   6. Copie la URL que termina en /exec y guárdela en el panel de
 *      administración de su sistema Node.js.
 * ============================================================================
 */

var ZONA_HORARIA_CR = "America/Costa_Rica";

function respuestaJSON(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  return respuestaJSON({
    status: "OK",
    servicio: "Respaldo Parqueos DV (Node.js + MariaDB → Google Sheets)",
    horaCR: Utilities.formatDate(new Date(), ZONA_HORARIA_CR, "yyyy-MM-dd HH:mm:ss"),
    nota: "Use POST con action='PING' o action='SINCRONIZAR_TODO'."
  });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return respuestaJSON({ status: "error", message: "Cuerpo de solicitud vacío" });
    }

    var payload = JSON.parse(e.postData.contents);
    var action = String(payload.action || "").toUpperCase();

    // 1. Prueba de conectividad (sin envío de correos)
    if (action === "PING") {
      return respuestaJSON({
        status: "success",
        message: "Conexión de respaldo exitosa con Google Sheets",
        horaCR: Utilities.formatDate(new Date(), ZONA_HORARIA_CR, "yyyy-MM-dd HH:mm:ss")
      });
    }

    // 2. Respaldo completo de las 5 hojas
    if (action === "SINCRONIZAR_TODO" || action === "SINCRONIZAR_TODAS") {
      var resumen = sincronizarColeccionesCompletas(payload);
      return respuestaJSON({
        status: "success",
        message: "Respaldo completo actualizado en Google Sheets.",
        horaCR: Utilities.formatDate(new Date(), ZONA_HORARIA_CR, "yyyy-MM-dd HH:mm:ss"),
        resumen: resumen
      });
    }

    return respuestaJSON({
      status: "ignored",
      message: "Acción no procesada en modo solo respaldo: " + action
    });
  } catch (err) {
    console.error("Error en doPost:", err);
    return respuestaJSON({
      status: "error",
      message: String(err && err.message ? err.message : err)
    });
  }
}

function obtenerOCrearHoja(ss, nombreHoja) {
  var sheet = ss.getSheetByName(nombreHoja);
  if (!sheet) {
    sheet = ss.insertSheet(nombreHoja);
  }
  return sheet;
}

function formatearTextoValor(val) {
  if (val === null || val === undefined) return "";
  if (typeof val === "boolean") return val ? "SI" : "NO";
  if (typeof val === "object") {
    if (val instanceof Date) {
      return Utilities.formatDate(val, ZONA_HORARIA_CR, "yyyy-MM-dd HH:mm:ss");
    }
    try {
      return JSON.stringify(val);
    } catch (_) {
      return String(val);
    }
  }
  return String(val);
}

function formatearAcompanantes(val) {
  if (!val) return "";
  var arr = val;
  if (typeof val === "string") {
    try {
      var parsed = JSON.parse(val);
      if (Array.isArray(parsed)) arr = parsed;
      else return val;
    } catch (_) {
      return val;
    }
  }
  if (!Array.isArray(arr)) return String(val);
  var out = [];
  for (var i = 0; i < arr.length; i++) {
    var item = arr[i];
    if (!item) continue;
    if (typeof item === "string") {
      if (item.trim()) out.push(item.trim());
    } else if (item.nombre || item.name || item.email) {
      out.push(String(item.nombre || item.name || item.email).trim());
    }
  }
  return out.join(", ");
}

function escribirTablaEnHoja(ss, nombreHoja, encabezados, filas) {
  var sheet = obtenerOCrearHoja(ss, nombreHoja);
  sheet.clearContents();
  sheet.clearFormats();

  var matriz = [encabezados];
  for (var i = 0; i < filas.length; i++) {
    matriz.push(filas[i]);
  }

  var numFilas = matriz.length;
  var numCols = encabezados.length;
  var range = sheet.getRange(1, 1, numFilas, numCols);
  range.setValues(matriz);

  // Encabezado fijo con color corporativo
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, numCols)
    .setBackground("#ED1C27")
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setHorizontalAlignment("center");

  // Filas alternadas para mejor lectura
  if (numFilas > 1) {
    sheet.getRange(2, 1, numFilas - 1, numCols)
      .setFontSize(9)
      .setVerticalAlignment("middle");
    for (var r = 2; r <= numFilas; r += 2) {
      sheet.getRange(r, 1, 1, numCols).setBackground("#F8FAFC");
    }
  }

  try {
    sheet.autoResizeColumns(1, Math.min(numCols, 25));
  } catch (_) {}

  return filas.length;
}

function sincronizarColeccionesCompletas(payload) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var resumen = {};

  // 1. Reservas_Parqueo
  var reservas = Array.isArray(payload.reservas) ? payload.reservas : [];
  var encReservas = [
    "Marca Temporal",
    "Código",
    "Estado",
    "Estado Asistencia",
    "Fecha",
    "Hora Inicio",
    "Hora Fin",
    "Espacio",
    "Zona",
    "Titular",
    "Correo",
    "Placa",
    "Modelo",
    "Gratis",
    "Carpooling",
    "Acompañantes Carpooling",
    "Método Pago",
    "Estado Pago",
    "Monto (CRC)",
    "Ingreso Aguja",
    "Retiro Aguja",
    "Motivo / Notas"
  ];
  var filasReservas = reservas.map(function (r) {
    return [
      formatearTextoValor(r.marcaTemporal || r.createdAt || ""),
      formatearTextoValor(r.code || r.reservationCode || ""),
      formatearTextoValor(r.status || ""),
      formatearTextoValor(r.estadoAsistencia || ""),
      formatearTextoValor(r.date || ""),
      formatearTextoValor(r.startTime || ""),
      formatearTextoValor(r.endTime || ""),
      formatearTextoValor(r.spaceCode || ""),
      formatearTextoValor(r.zone || ""),
      formatearTextoValor(r.userName || ""),
      formatearTextoValor(r.userEmail || ""),
      formatearTextoValor(r.vehiclePlate || ""),
      formatearTextoValor(r.vehicleModel || ""),
      r.isGratis === false ? "NO" : (r.isGratis === true ? "SI" : ""),
      r.isCarPooling ? "SI" : "NO",
      formatearAcompanantes(r.acompanantesCarpooling || r.carpoolingCompaneros),
      formatearTextoValor(r.metodoPago || r.paymentMethod || ""),
      formatearTextoValor(r.estadoPago || r.paymentStatus || ""),
      r.montoCobrado !== undefined ? Number(r.montoCobrado || 0) : Number(r.montoTarifa || r.amount || 0),
      r.gateConfirmed ? "SI" : "NO",
      r.vehicleExited ? "SI" : "NO",
      formatearTextoValor(r.cancelReason || r.notes || "")
    ];
  });
  resumen.reservas = escribirTablaEnHoja(ss, "Reservas_Parqueo", encReservas, filasReservas);

  // 2. Espacios_Parqueo
  var espacios = Array.isArray(payload.espacios) ? payload.espacios : [];
  var encEspacios = [
    "Orden",
    "Código",
    "Zona",
    "Techado",
    "Solo VIP",
    "Gratis",
    "Carpooling",
    "Turno Permitido",
    "En Mantenimiento"
  ];
  var filasEspacios = espacios.map(function (s) {
    return [
      s.orden !== undefined && s.orden !== null ? Number(s.orden) : "",
      formatearTextoValor(s.code || s.spaceCode || ""),
      formatearTextoValor(s.zone || ""),
      s.isCovered ? "SI" : "NO",
      s.isVIPOnly ? "SI" : "NO",
      s.isGratis ? "SI" : "NO",
      s.isCarPooling ? "SI" : "NO",
      formatearTextoValor(s.turnoPermitido || "TODOS"),
      s.inMaintenance ? "SI" : "NO"
    ];
  });
  resumen.espacios = escribirTablaEnHoja(ss, "Espacios_Parqueo", encEspacios, filasEspacios);

  // 3. Usuarios
  var usuarios = Array.isArray(payload.usuarios) ? payload.usuarios : [];
  var encUsuarios = [
    "ID",
    "Identificación",
    "Nombre",
    "Correo",
    "Rol",
    "Estado Activación",
    "Placa",
    "Modelo",
    "Planilla Verificada",
    "Código Carnet",
    "Bloqueado",
    "Bloqueado Hasta",
    "Motivo Bloqueo",
    "Eliminado"
  ];
  var filasUsuarios = usuarios.map(function (u) {
    return [
      formatearTextoValor(u.id || ""),
      formatearTextoValor(u.identificacion || ""),
      formatearTextoValor(u.nombre || u.name || ""),
      formatearTextoValor(u.email || ""),
      formatearTextoValor(u.rol || u.role || ""),
      formatearTextoValor(u.estadoActivacion || "ACTIVO"),
      formatearTextoValor(u.vehiculoPlaca || u.vehiclePlate || ""),
      formatearTextoValor(u.vehiculoModelo || u.vehicleModel || ""),
      u.deduccionPlanillaVerificada ? "SI" : "NO",
      formatearTextoValor(u.codigoCarnet || ""),
      u.bloqueado ? "SI" : "NO",
      formatearTextoValor(u.bloqueadoHasta || ""),
      formatearTextoValor(u.motivoBloqueo || ""),
      u.eliminado ? "SI" : "NO"
    ];
  });
  resumen.usuarios = escribirTablaEnHoja(ss, "Usuarios", encUsuarios, filasUsuarios);

  // 4. Configuracion_Sistema
  var config = (payload.configuracion && typeof payload.configuracion === "object")
    ? payload.configuracion
    : {};
  var encConfig = ["Parámetro", "Valor"];
  var clavesConfig = Object.keys(config).sort();
  var filasConfig = clavesConfig.map(function (k) {
    return [k, formatearTextoValor(config[k])];
  });
  filasConfig.push([
    "_ultimaSincronizacionCR",
    Utilities.formatDate(new Date(), ZONA_HORARIA_CR, "yyyy-MM-dd HH:mm:ss")
  ]);
  resumen.configuracion = escribirTablaEnHoja(ss, "Configuracion_Sistema", encConfig, filasConfig);

  // 5. Excepciones_Calendario
  var excepciones = Array.isArray(payload.excepciones) ? payload.excepciones : [];
  var encExcepciones = ["Fecha", "Motivo / Descripción", "Bloqueado"];
  var filasExcepciones = excepciones.map(function (ex) {
    return [
      formatearTextoValor(ex.date || ex.fecha || ex.exceptionDate || ""),
      formatearTextoValor(ex.reason || ex.motivo || ex.description || ""),
      ex.isBlocked === false ? "NO" : "SI"
    ];
  });
  resumen.excepciones = escribirTablaEnHoja(ss, "Excepciones_Calendario", encExcepciones, filasExcepciones);

  // Eliminar la hoja inicial vacía ("Hoja 1" / "Sheet1") si ya existen las 5 pestañas
  try {
    var defaultNames = ["Hoja 1", "Sheet1"];
    for (var d = 0; d < defaultNames.length; d++) {
      var defSheet = ss.getSheetByName(defaultNames[d]);
      if (defSheet && ss.getSheets().length > 1 && defSheet.getLastRow() === 0) {
        ss.deleteSheet(defSheet);
      }
    }
  } catch (_) {}

  SpreadsheetApp.flush();
  return resumen;
}
