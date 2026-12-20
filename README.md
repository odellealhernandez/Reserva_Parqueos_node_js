# Sistema de Reservas de Parqueo • DV (Node.js + MariaDB)

Plataforma web independiente para la gestión, control de acceso vehicular y reserva de espacios de estacionamiento, construida con **Node.js, Express 5, Sequelize y MariaDB**, con envío directo de correos por **SMTP (Nodemailer)**, tareas programadas en zona horaria de **Costa Rica (`America/Costa_Rica`, UTC-6)** y respaldo opcional independiente hacia **Google Sheets**.

---

## ✨ Funcionalidades Principales

- **Gestión de Reservas:** Espacios gratuitos, tarifados (hora/turno/día) y carpooling con autocompletado de usuarios registrados e inserción libre.
- **Croquis Interactivo SVG (Zona 1 y Zona 2):** Vista visual para colaboradores (zoom, enfoque por sector, pantalla completa y listado rápido en escritorio) y vista visual administrativa para gestión rápida de mantenimiento y etiquetas.
- **Control de Aguja Vehicular con QR:** Validación rápida con cámara (detención no bloqueante), ingreso/retiro, reversión de ingreso erróneo, liberación voluntaria anticipada de espacios de pago y búsqueda por código de reserva, carnet (`DVU...`), identificación o correo.
- **Temporizadores de Gracia en Vivo:** Seguimiento en tiempo real del tiempo restante para ingreso según hora de Costa Rica y modal detallado de estado del espacio.
- **Gestión Avanzada de Usuarios:**
  - Campo `identificacion` (formato original) e `identificacionNorm` (alfanumérico en mayúsculas sin espacios ni guiones para unicidad y búsqueda exacta).
  - Alta de usuarios desde administración con **activación por correo electrónico** (vigencia de 3 días) y **reactivación** de cuentas vencidas o dadas de baja.
  - **Carga masiva CSV con Drag & Drop** (`AGREGAR`, `MODIFICAR`, `SOFT_DELETE`, `DELETE_REAL`), validación previa y log descargable.
  - **Desbloqueo automático** de suspensiones temporales vencidas (desde cron, `getAllUsers` y `login`).
- **Correos Transaccionales SMTP (1 columna, móvil y ustedeo):** Confirmación con QR, ingreso en aguja, inasistencia (ausente), recordatorio 15 minutos antes de inicio (si se reservó con > 1 hora de anticipación), aviso de vencimiento, cancelación, recuperación de contraseña, activación y confirmación de cuenta activada.
- **Reportes y Respaldos:**
  - Reporte autoservicio por rango de fechas en formato Excel (`.xls` / `.xlsx`) y envío por correo desde el panel administrativo.
  - Reporte automático de **cierre diario** (y **mensual** el último día del mes) con archivo Excel adjunto a administradores.
  - Respaldo opcional independiente hacia **Google Sheets** (manual y nocturno) sin duplicar correos.
- **Pruebas A/B de Interfaz:**
  - **Diseño A (Clásico):** `/` (`frontend/index.html`)
  - **Diseño B (Versión 2 — Tarjetas Táctiles & Bottom Sheets móvil iOS):** `/index2.html` (`frontend/index2.html` + `frontend/v2-theme.css`)
- **Reinicio de Fábrica Seguro:** Opción **"Inicializar Tablas MariaDB (1-Clic)"** protegida en servidor con verificación de rol administrador, **contraseña actual (`bcrypt`)** y palabra de confirmación **`INICIAR`**.

---

## 📋 Requisitos del Sistema

- **Node.js:** v18+ o v20+ (recomendado v20 en cPanel).
- **Base de Datos:** MariaDB 10.2+ (compatible con `ADD COLUMN IF NOT EXISTS` y `REGEXP_REPLACE`).
- **Servidor Web (Producción):** Hosting con cPanel / CloudLinux Passenger o LiteSpeed.
- **Correo Electrónico:** Cuenta SMTP válida (puerto `465` SSL/TLS o `587` STARTTLS).
- **Opcional:** Cuenta de Google con Google Sheets / Apps Script para el respaldo nocturno.

---

## 📁 Estructura del Repositorio

```text
Reserva_Parqueos_node_js/
├── reservas-parqueo.exosynergyhub.com/  # Carpeta principal de despliegue en hosting
│   ├── app.js                           # Servidor Express, migrador de arranque y cron
│   ├── config/database.js               # Conexión Sequelize a MariaDB
│   ├── controllers/                     # Lógica de auth, users, spaces, reservations, config
│   ├── frontend/                        # Fuente única servida por Express (index.html, index2.html, v2-theme.css, api-client.js, firebase-node-bridge.js)
│   ├── middleware/auth.js               # Validación JWT y renovación de token
│   ├── models/                          # Modelos Sequelize (User, ParkingSpace, Reservation, SystemConfig, CalendarException)
│   ├── public/                          # Carpeta vacía esperada por cPanel/Passenger (.gitkeep)
│   ├── routes/                          # Rutas REST /api/*
│   ├── services/                        # cronJob.js y emailService.js
│   ├── migration_phase1.sql             # Migración SQL inicial
│   ├── migration_phase2.sql             # Migración SQL Fase 2 (identificación y activación)
│   ├── run-migrations.js                # Ejecución automática/programática de migraciones MariaDB
│   ├── seed.js                          # Sembrado inicial de datos
│   └── package.json                     # Dependencias Node.js
├── backend_nodejs/                      # Copia sincronizada del backend
├── frontend/                            # Copia sincronizada del frontend
├── google_apps_script_respaldo.js       # Script independiente solo-respaldo para Google Sheets
├── .gitignore                           # Excluye node_modules/, .env, tmp/, logs, etc.
└── README.md                            # Esta documentación
```

---

## ⚙️ Variables de Entorno (`.env`)

Cree un archivo `.env` en `reservas-parqueo.exosynergyhub.com/.env` (este archivo está excluido de Git por seguridad):

```env
# Servidor y Zona Horaria
PORT=3000
TZ=America/Costa_Rica
APP_URL=https://su-dominio.com

# Base de Datos MariaDB
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=nombre_base_datos
DB_USER=usuario_mariadb
DB_PASSWORD=contrasena_segura

# Autenticación JWT
JWT_SECRET=clave_secreta_larga_y_aleatoria

# Correo SMTP (Nodemailer)
SMTP_HOST=mail.su-dominio.com
SMTP_PORT=465
SMTP_USER=notificaciones@su-dominio.com
SMTP_PASS=contrasena_smtp
```

---

## 🚀 Instalación y Despliegue

### 1. Instalación de dependencias
Dentro de la carpeta del proyecto (`reservas-parqueo.exosynergyhub.com/`):

```bash
npm install
```

### 2. Migraciones de Base de Datos (MariaDB)
Ejecute en **phpMyAdmin** o su cliente MariaDB los scripts SQL en orden:
1. `migration_phase1.sql`
2. `migration_phase2.sql` (agrega columnas de identificación, `identificacionNorm`, activación y sus índices, además de recalcular `identificacionNorm` en registros existentes).

> Al iniciar el servidor, `app.js` y `run-migrations.js` también verifican y agregan automáticamente cualquier columna faltante de manera idempotente.

Si es una base de datos nueva desde cero, puede ejecutar:

```bash
node seed.js
```

### 3. Despliegue en Hosting cPanel / LiteSpeed (Passenger)
1. Suba el contenido de `reservas-parqueo.exosynergyhub.com/` al directorio de la aplicación en el hosting (sin subir `node_modules/` ni sobrescribir el `.env` de producción).
2. En **Setup Node.js App** de cPanel, asegúrese de que el archivo de inicio sea **`app.js`** y ejecute **Run NPM Install** si cambió `package.json`.
3. **Importante:** mantenga la carpeta `public/` **vacía** en el hosting para evitar que LiteSpeed sirva copias antiguas antes de pasar por `app.js` (todos los archivos estáticos se sirven desde `frontend/`).
4. Reinicie la aplicación (en servidores **LiteSpeed** el aviso `"activation is deferred and is not verified by the Passenger API"` es normal: la activación ocurre en la primera petición HTTP).
5. Verifique el arranque abriendo:
   ```text
   https://su-dominio.com/api/health
   ```
   Debe responder `"status": "OK"`, zona horaria `America/Costa_Rica` y `database_time` válido.

### 4. Pruebas de Diagnóstico (Opcional)
```bash
node test-db.js
node test-smtp.js
```

---

## ⏰ Tareas Programadas (Cron Jobs Internos)

Todas se ejecutan dentro de `services/cronJob.js` con zona horaria **`America/Costa_Rica`**:

| Frecuencia | Hora CR | Función |
| :--- | :--- | :--- |
| Cada 5 minutos | Continuo (`*/5 * * * *`) | Desbloquea usuarios con suspensión vencida, marca inasistencias (No-Show) pasado el tiempo de gracia, envía recordatorios de 15 min (inicio y vencimiento) y auto-cancela comprobantes expirados. |
| Diario | 19:00 (`0 19 * * *`) | Envía el reporte de **cierre diario** en Excel (`.xls`) a administradores. El **último día del mes** envía además el acumulado **mensual**. |
| Diario | 19:05 (`5 19 * * *`) | Si existe una URL de Webhook guardada en `system_configs`, ejecuta el **respaldo completo en Google Sheets** sin enviar correos duplicados. |

---

## 📊 Respaldo Opcional en Google Sheets (`google_apps_script_respaldo.js`)

El respaldo a Google Sheets es **100% independiente de Firebase** y **no envía correos electrónicos** (solo Node.js SMTP emite correos).

1. Cree una hoja nueva en Google Sheets y abra **Extensiones → Apps Script**.
2. Borre el contenido inicial, pegue todo el contenido de [`google_apps_script_respaldo.js`](google_apps_script_respaldo.js) y guarde (`Ctrl + S`).
3. Vaya a **Implementar → Nueva implementación → Aplicación web**:
   - **Ejecutar como:** `Yo`
   - **Quién tiene acceso:** `Cualquier persona`
4. Autorice los permisos y copie la URL terminada en **`/exec`**.
5. En el panel administrativo de su sistema Node.js, pegue la URL en **Webhook de Google Apps Script**, haga clic en **Guardar** (quedará almacenada en MariaDB) y pruebe con **Sincronizar Historial a Google Sheets**.

Pestañas generadas automáticamente: `Reservas_Parqueo`, `Espacios_Parqueo`, `Usuarios` *(sin contraseñas)*, `Configuracion_Sistema` y `Excepciones_Calendario`.

---

## 🔌 Endpoints Principales de la API

- **Salud y migraciones:** `GET /api/health`, `GET /api/run-migrations`
- **Autenticación:** `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `GET /api/auth/activation-status`, `POST /api/auth/activate-account`
- **Usuarios:** `GET /api/users`, `GET /api/users/by-carnet/:code`, `GET /api/users/account-status/:email`, `PUT /api/users/profile`, `POST /api/users/profile/regenerate-carnet`, `POST /api/users/admin`, `PUT /api/users/:id/admin`, `PUT /api/users/:id/role`, `PUT /api/users/:id/block`, `PUT /api/users/:id/delete`, `POST /api/users/:id/reactivate`, `POST /api/users/bulk-csv`
- **Espacios:** `GET /api/spaces`, `GET /api/spaces/live-status`, `POST /api/spaces/:id/lock`, `DELETE /api/spaces/:id/lock`, `POST /api/spaces`, `PUT /api/spaces/:id`, `PUT /api/spaces/:id/maintenance`, `PUT /api/spaces/reorder`, `DELETE /api/spaces/:id`
- **Reservas:** `GET /api/reservations`, `POST /api/reservations`, `PUT /api/reservations/:id`, `POST /api/reservations/:id/cancel`, `POST /api/reservations/:id/gate-entry`, `POST /api/reservations/:id/gate-exit`, `POST /api/reservations/:id/release-early`, `POST /api/reservations/notify-event`, `POST /api/reservations/send-report`
- **Configuración:** `GET /api/config/system`, `PUT /api/config/system`, `GET /api/config/exceptions`, `POST /api/config/exceptions`, `DELETE /api/config/exceptions/:id`, `POST /api/config/run-cron`, `POST /api/config/factory-reset`

---

## 🧪 Pruebas A/B de Interfaz

- **Diseño A (Clásico):** `https://su-dominio.com/`
- **Diseño B (Versión 2 con Tarjetas Táctiles y Bottom Sheets móvil):** `https://su-dominio.com/index2.html`

---

## 📄 Licencia

Consulte el archivo [LICENSE](LICENSE) en la raíz del repositorio.
