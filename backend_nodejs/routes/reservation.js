const express = require('express');
const router = express.Router();
const reservationController = require('../controllers/reservationController');
const authMiddleware = require('../middleware/auth');
const jwt = require('jsonwebtoken');

// Middleware opcional de autenticación (extrae usuario si viene token válido)
const optionalAuth = (req, res, next) => {
    const authHeader = req.header('Authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        if (token && token !== 'null' && token !== 'undefined') {
            try {
                const decoded = jwt.verify(token, process.env.JWT_SECRET);
                req.user = decoded.user ? { ...decoded, ...decoded.user } : decoded;
            } catch (err) {
                if (err.name === 'TokenExpiredError') {
                    try {
                        const decoded = jwt.verify(token, process.env.JWT_SECRET, { ignoreExpiration: true });
                        req.user = decoded.user ? { ...decoded, ...decoded.user } : decoded;
                    } catch (_) {
                        req.user = null;
                    }
                } else {
                    req.user = null;
                }
            }
        }
    }
    next();
};

// Consulta de reservas: pública/opcional para mapa y cálculo de disponibilidad
router.get('/', optionalAuth, reservationController.getAllReservations);

// Despacho de eventos de notificación (compatible con frontend y webhooks)
router.post('/notify-event', reservationController.handleNotifyEvent);

// Confirmación de ingreso y retiro en aguja (soporta autenticación opcional para permitir validación en barrera)
router.post('/:id/gate-entry', optionalAuth, reservationController.confirmGateEntry);
router.post('/:id/gate-exit', optionalAuth, reservationController.confirmGateExit);

// Cancelación de reservas (por ID numérico o código DAV-PK-XXXX)
router.post('/:id/cancel', optionalAuth, reservationController.cancelReservation);
router.delete('/:id', optionalAuth, reservationController.cancelReservation);

// Liberación anticipada voluntaria de espacio (tras retiro en aguja)
router.post('/:id/release-early', optionalAuth, reservationController.releaseReservationEarly);

// Modificación de datos de reserva
router.put('/:id', optionalAuth, reservationController.updateReservation);

// Envío manual de reporte por rango de fechas en Excel (Solo Admins)
router.post('/send-report', authMiddleware, reservationController.sendRangeReport);

// Creación de reservas (procesa con authMiddleware resiliente)
router.post('/', authMiddleware, reservationController.createReservation);

module.exports = router;

