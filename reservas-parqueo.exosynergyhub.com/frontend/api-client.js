// api-client.js
// Este archivo reemplaza las interacciones de firebase-config.js y firestore

// Detección inteligente de entorno (Desarrollo vs Producción)
const isLocalhost = typeof window !== 'undefined' && (
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.protocol === 'file:'
);

// En producción en el subdominio usa la ruta relativa '/api'; en local con Live Server usa 'http://localhost:3000/api'
const API_BASE_URL = (isLocalhost && window.location.port !== '3000')
    ? 'http://localhost:3000/api'
    : '/api';

window.apiClient = {
    API_URL: API_BASE_URL,

    healthCheck: async function () {
        const response = await fetch(`${API_BASE_URL}/health`);
        return await response.json();
    },

    // Función para Registro
    register: async function (userData) {
        const response = await fetch(`${API_BASE_URL}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(userData)
        });
        return await response.json();
    },

    // Función para Login
    login: async function (email, password) {
        const response = await fetch(`${API_BASE_URL}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });
        const data = await response.json();
        if (data.status === 'success') {
            localStorage.setItem('token', data.token); // Guardar JWT
            localStorage.setItem('user', JSON.stringify(data.user));
        }
        return data;
    },

    // Función para Solicitar Recuperación de Contraseña
    forgotPassword: async function (email) {
        const response = await fetch(`${API_BASE_URL}/auth/forgot-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email })
        });
        return await response.json();
    },

    // Función para Restablecer Contraseña con Token
    resetPassword: async function (token, newPassword) {
        const response = await fetch(`${API_BASE_URL}/auth/reset-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, newPassword })
        });
        return await response.json();
    },

    _fetchJson: async function (url, options = {}) {
        const response = await fetch(url, options);
        try {
            const renewedToken = response.headers.get('X-Renewed-Token');
            if (renewedToken) {
                localStorage.setItem('token', renewedToken);
            }
        } catch (_) {}
        return await response.json();
    },

    getAuthHeaders: function (includeContentType = true) {
        const token = localStorage.getItem('token');
        const headers = {};
        if (includeContentType) headers['Content-Type'] = 'application/json';
        if (token && token !== 'null' && token !== 'undefined') {
            headers['Authorization'] = `Bearer ${token}`;
        }
        return headers;
    },

    // Función para obtener Espacios
    getSpaces: async function () {
        return await this._fetchJson(`${API_BASE_URL}/spaces`, {
            method: 'GET',
            headers: this.getAuthHeaders()
        });
    },

    // Gestión CRUD de Espacios
    createSpace: async function (spaceData) {
        return await this._fetchJson(`${API_BASE_URL}/spaces`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(spaceData)
        });
    },

    updateSpace: async function (spaceId, spaceData) {
        return await this._fetchJson(`${API_BASE_URL}/spaces/${encodeURIComponent(spaceId)}`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(spaceData)
        });
    },

    deleteSpace: async function (spaceId) {
        return await this._fetchJson(`${API_BASE_URL}/spaces/${encodeURIComponent(spaceId)}`, {
            method: 'DELETE',
            headers: this.getAuthHeaders()
        });
    },

    reorderSpaces: async function (spacesList) {
        return await this._fetchJson(`${API_BASE_URL}/spaces/reorder`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify({ spaces: spacesList })
        });
    },

    // Función para obtener Reservas
    getReservations: async function () {
        return await this._fetchJson(`${API_BASE_URL}/reservations`, {
            method: 'GET',
            headers: this.getAuthHeaders()
        });
    },

    // Función para crear Reserva
    createReservation: async function (reservationData) {
        return await this._fetchJson(`${API_BASE_URL}/reservations`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(reservationData)
        });
    },

    // Usuarios
    getUsers: async function () {
        return await this._fetchJson(`${API_BASE_URL}/users`, {
            method: 'GET',
            headers: this.getAuthHeaders(false)
        });
    },

    // Consulta de usuario por carnet (código DVU... o token JWT o email)
    getUserByCarnet: async function (code) {
        return await this._fetchJson(`${API_BASE_URL}/users/by-carnet/${encodeURIComponent(code)}`, {
            method: 'GET',
            headers: this.getAuthHeaders(false)
        });
    },

    // Regenerar carnet digital del usuario logueado
    regenerateCarnet: async function (tokenPerfil = null) {
        const bodyObj = { tokenPerfil };
        if (typeof usuarioActual !== 'undefined' && usuarioActual && usuarioActual.email) {
            bodyObj.userEmail = usuarioActual.email;
        }
        return await this._fetchJson(`${API_BASE_URL}/users/profile/regenerate-carnet`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(bodyObj)
        });
    },

    updateProfile: async function (profileData) {
        if (!profileData) profileData = {};
        if (!profileData.userEmail && typeof usuarioActual !== 'undefined' && usuarioActual && usuarioActual.email) {
            profileData.userEmail = usuarioActual.email;
        }
        return await this._fetchJson(`${API_BASE_URL}/users/profile`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(profileData)
        });
    },

    updateUserRole: async function (userId, role) {
        const response = await fetch(`${API_BASE_URL}/users/${userId}/role`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify({ role })
        });
        return await response.json();
    },

    toggleBlockUser: async function (userId, bloqueado, motivoBloqueo = null) {
        const response = await fetch(`${API_BASE_URL}/users/${userId}/block`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify({ bloqueado, motivoBloqueo })
        });
        return await response.json();
    },

    toggleDeleteUser: async function (userId, eliminado) {
        return await this._fetchJson(`${API_BASE_URL}/users/${userId}/delete`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify({ eliminado })
        });
    },

    updateUserAdmin: async function (userId, adminData) {
        return await this._fetchJson(`${API_BASE_URL}/users/${userId}/admin`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(adminData)
        });
    },

    // Configuración y Excepciones
    getConfig: async function () {
        const response = await fetch(`${API_BASE_URL}/config/system`, {
            method: 'GET',
            headers: this.getAuthHeaders(false)
        });
        return await response.json();
    },

    updateConfig: async function (configData) {
        const response = await fetch(`${API_BASE_URL}/config/system`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(configData)
        });
        return await response.json();
    },

    runCronCheck: async function () {
        const response = await fetch(`${API_BASE_URL}/config/run-cron`, {
            method: 'POST',
            headers: this.getAuthHeaders()
        });
        return await response.json();
    },

    getExceptions: async function () {
        const response = await fetch(`${API_BASE_URL}/config/exceptions`, {
            method: 'GET',
            headers: this.getAuthHeaders(false)
        });
        return await response.json();
    },

    createException: async function (exceptionData) {
        const response = await fetch(`${API_BASE_URL}/config/exceptions`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(exceptionData)
        });
        return await response.json();
    },

    deleteException: async function (exceptionId) {
        const response = await fetch(`${API_BASE_URL}/config/exceptions/${exceptionId}`, {
            method: 'DELETE',
            headers: this.getAuthHeaders(false)
        });
        return await response.json();
    },

    toggleSpaceMaintenance: async function (spaceId, inMaintenance) {
        const response = await fetch(`${API_BASE_URL}/spaces/${spaceId}/maintenance`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify({ inMaintenance })
        });
        return await response.json();
    },

    // Confirmación de aguja: Ingreso y Salida
    confirmGateEntry: async function (reservaIdOrCode) {
        const response = await fetch(`${API_BASE_URL}/reservations/${encodeURIComponent(reservaIdOrCode)}/gate-entry`, {
            method: 'POST',
            headers: this.getAuthHeaders()
        });
        return await response.json();
    },

    confirmGateExit: async function (reservaIdOrCode, exitData = {}) {
        const response = await fetch(`${API_BASE_URL}/reservations/${encodeURIComponent(reservaIdOrCode)}/gate-exit`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(exitData)
        });
        return await response.json();
    },

    // Cancelar y Modificar Reservas
    cancelReservation: async function (reservaIdOrCode, cancelData = {}) {
        const response = await fetch(`${API_BASE_URL}/reservations/${encodeURIComponent(reservaIdOrCode)}/cancel`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(cancelData)
        });
        return await response.json();
    },

    // Liberación anticipada y voluntaria de espacio de pago
    releaseReservationEarly: async function (reservaIdOrCode) {
        const response = await fetch(`${API_BASE_URL}/reservations/${encodeURIComponent(reservaIdOrCode)}/release-early`, {
            method: 'POST',
            headers: this.getAuthHeaders()
        });
        return await response.json();
    },

    updateReservation: async function (reservaIdOrCode, updateData = {}) {
        const response = await fetch(`${API_BASE_URL}/reservations/${encodeURIComponent(reservaIdOrCode)}`, {
            method: 'PUT',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(updateData)
        });
        return await response.json();
    },

    // Despacho de eventos de webhook / email
    notifyEvent: async function (eventData) {
        return await this._fetchJson(`${API_BASE_URL}/reservations/notify-event`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(eventData)
        });
    },

    // Bloqueos temporales de espacios (Retención en tiempo real)
    lockSpace: async function (spaceId, lockData = {}) {
        try {
            const response = await fetch(`${API_BASE_URL}/spaces/${encodeURIComponent(spaceId)}/lock`, {
                method: 'POST',
                headers: this.getAuthHeaders(),
                body: JSON.stringify(lockData)
            });
            let data = {};
            try {
                data = await response.json();
            } catch (_) {}
            if (response.status === 409) {
                data.isConflict = true;
            }
            return data;
        } catch (netErr) {
            console.warn('[apiClient.lockSpace] Fallo de conexión:', netErr);
            return { status: 'warning', message: 'Modo sin conexión' };
        }
    },

    unlockSpace: async function (spaceId) {
        const response = await fetch(`${API_BASE_URL}/spaces/${encodeURIComponent(spaceId)}/lock`, {
            method: 'DELETE',
            headers: this.getAuthHeaders(false)
        });
        return await response.json();
    },

    // Estado consolidado en vivo (reservas y bloqueos)
    getLiveStatus: async function (date = null) {
        const query = date ? `?date=${encodeURIComponent(date)}` : '';
        const response = await fetch(`${API_BASE_URL}/spaces/live-status${query}`, {
            method: 'GET',
            headers: this.getAuthHeaders(false)
        });
        return await response.json();
    },

    // ---- Fase 2: Identificación, Activación, Admin CRUD, CSV y Reportes ----
    createUserAdmin: async function (userData) {
        return await this._fetchJson(`${API_BASE_URL}/users/admin`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(userData)
        });
    },

    reactivateUser: async function (userId) {
        return await this._fetchJson(`${API_BASE_URL}/users/${encodeURIComponent(userId)}/reactivate`, {
            method: 'POST',
            headers: this.getAuthHeaders()
        });
    },

    bulkImportUsersCSV: async function (payload) {
        return await this._fetchJson(`${API_BASE_URL}/users/bulk-csv`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(payload)
        });
    },

    getActivationStatus: async function (token) {
        const response = await fetch(`${API_BASE_URL}/auth/activation-status?token=${encodeURIComponent(token)}`, {
            method: 'GET',
            headers: this.getAuthHeaders(false)
        });
        return await response.json();
    },

    activateAccount: async function (token, password) {
        const response = await fetch(`${API_BASE_URL}/auth/activate-account`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, password })
        });
        return await response.json();
    },

    getAccountStatusByEmail: async function (email) {
        const response = await fetch(`${API_BASE_URL}/users/account-status/${encodeURIComponent(email)}`, {
            method: 'GET',
            headers: this.getAuthHeaders(false)
        });
        return await response.json();
    },

    sendRangeReportEmail: async function (payload) {
        return await this._fetchJson(`${API_BASE_URL}/reservations/send-report`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify(payload)
        });
    },

    factoryResetMariaDB: async function (password, confirmWord) {
        return await this._fetchJson(`${API_BASE_URL}/config/factory-reset`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify({ password, confirmWord })
        });
    },

    // Inicio de sesión mediante código único (OTP 15 min, un solo uso, sin enlaces)
    requestLoginCode: async function (email) {
        const response = await fetch(`${API_BASE_URL}/auth/request-login-code`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email })
        });
        return await response.json();
    },

    verifyLoginCode: async function (email, code) {
        const response = await fetch(`${API_BASE_URL}/auth/verify-login-code`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, code })
        });
        const data = await response.json();
        if (data.status === 'success' && data.token && data.user) {
            localStorage.setItem('token', data.token);
            localStorage.setItem('user', JSON.stringify(data.user));
        }
        return data;
    }
};

