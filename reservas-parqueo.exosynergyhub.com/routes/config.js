const express = require('express');
const router = express.Router();
const configController = require('../controllers/configController');
const authMiddleware = require('../middleware/auth');

// Rutas públicas (lectura de excepciones y parámetros para todos los usuarios)
router.get('/exceptions', configController.getExceptions);
router.get('/system', configController.getConfig);

// Rutas protegidas (creación, edición y eliminación)
router.use(authMiddleware);
router.post('/exceptions', configController.createException);
router.delete('/exceptions/:id', configController.deleteException);
router.put('/system', configController.updateConfig);
router.post('/run-cron', configController.runCronCheck);
router.post('/factory-reset', configController.factoryResetMariaDB);

module.exports = router;
