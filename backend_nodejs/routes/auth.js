const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');

// Rutas Públicas (No requieren Token)
router.post('/register', authController.register);
router.post('/login', authController.login);
router.post('/forgot-password', authController.forgotPassword);
router.post('/reset-password', authController.resetPassword);
router.get('/activation-status', authController.getActivationStatus);
router.post('/activate-account', authController.activateAccount);
router.post('/request-login-code', authController.requestLoginCode);
router.post('/verify-login-code', authController.verifyLoginCode);

module.exports = router;
