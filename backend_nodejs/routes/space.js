const express = require('express');
const router = express.Router();
const spaceController = require('../controllers/spaceController');

// Rutas públicas (cualquiera puede ver los espacios y su estado en vivo)
router.get('/', spaceController.getAllSpaces);
router.get('/live-status', spaceController.getLiveStatus);

// Bloqueo y desbloqueo temporal (accesibles para usuarios autenticados o con correo en body)
router.post('/:id/lock', spaceController.lockSpace);
router.delete('/:id/lock', spaceController.unlockSpace);

// Rutas de administración protegidas
router.use(require('../middleware/auth'));
router.put('/reorder', spaceController.reorderSpaces);
router.put('/:id/maintenance', spaceController.toggleMaintenance);
router.post('/', spaceController.createSpace);
router.put('/:id', spaceController.updateSpace);
router.delete('/:id', spaceController.deleteSpace);

module.exports = router;

