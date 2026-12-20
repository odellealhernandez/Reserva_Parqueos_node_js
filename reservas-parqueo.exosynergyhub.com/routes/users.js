const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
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

// Ruta pública / accesible para aguja vehicular para consultar carnet o correo
router.get('/by-carnet/:code', userController.getUserByCarnet);
router.get('/carnet/:code', userController.getUserByCarnet);
router.get('/account-status/:email', userController.getAccountStatusByEmail);

// Consulta de usuarios: accesible para panel administrativo y validaciones
router.get('/', optionalAuth, userController.getAllUsers);

// Rutas de perfil personal (accesibles con token o resolución por correo)
router.post('/profile/regenerate-carnet', optionalAuth, userController.regenerateCarnet);
router.put('/profile', optionalAuth, userController.updateProfile);

// Rutas administrativas que requieren autenticación estricta
router.use(authMiddleware);

router.post('/admin', userController.createUserAdmin);
router.post('/bulk-csv', userController.bulkImportUsersCSV);
router.post('/:id/reactivate', userController.reactivateUser);
router.put('/:id/role', userController.updateUserRole);
router.put('/:id/block', userController.toggleBlockUser);
router.put('/:id/delete', userController.toggleDeleteUser);
router.put('/:id/admin', userController.updateUserAdmin);

module.exports = router;
