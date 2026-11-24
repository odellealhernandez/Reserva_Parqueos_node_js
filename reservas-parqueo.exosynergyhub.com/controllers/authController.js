const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { User } = require('../models');
const emailService = require('../services/emailService');

exports.register = async (req, res) => {
    try {
        const { name, email, password, role, vehiclePlate, vehicleModel, phone } = req.body;

        // Verificar si usuario existe
        let user = await User.findOne({ where: { email } });
        if (user) {
            return res.status(400).json({ status: 'error', message: 'El usuario ya existe' });
        }

        // Encriptar contraseña
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        let codigoCarnet = req.body.codigoCarnet;
        if (!codigoCarnet) {
            const rnd = Math.floor(100000000 + Math.random() * 900000000);
            codigoCarnet = `DVU${rnd}`;
        }

        // Crear usuario
        user = await User.create({
            name,
            email,
            password: hashedPassword,
            role,
            vehiclePlate,
            vehicleModel,
            phone,
            codigoCarnet
        });

        res.status(201).json({ status: 'success', message: 'Usuario registrado exitosamente', codigoCarnet });
    } catch (error) {
        console.error(error);
        res.status(500).json({ status: 'error', message: 'Error en el servidor al registrar usuario' });
    }
};

exports.login = async (req, res) => {
    try {
        const { email, password } = req.body;
        const cleanEmail = (email || '').trim().toLowerCase();

        // Buscar usuario con fallback seguro si alguna columna nueva no existe aún en la base de datos
        let user;
        try {
            user = await User.findOne({ where: { email: cleanEmail } });
        } catch (findErr) {
            console.warn('[Login Warning] Buscando con atributos básicos por error de columnas:', findErr.message);
            user = await User.findOne({ 
                where: { email: cleanEmail },
                attributes: ['id', 'name', 'email', 'password', 'role']
            });
        }

        if (!user) {
            return res.status(400).json({ status: 'error', message: 'Credenciales inválidas' });
        }

        if (user.eliminado) {
            return res.status(403).json({ 
                status: 'error', 
                message: 'Su cuenta ha sido dada de baja del sistema (Soft Delete). Contacte al Administrador.' 
            });
        }

        // Verificar contraseña
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ status: 'error', message: 'Credenciales inválidas' });
        }

        // Asegurar que el usuario tenga un código de carnet permanente (con try-catch por si la columna aún no está creada)
        if (user.codigoCarnet !== undefined && !user.codigoCarnet) {
            try {
                const rnd = Math.floor(100000000 + Math.random() * 900000000);
                user.codigoCarnet = `DVU${rnd}`;
                await user.save();
            } catch (cErr) {
                console.warn('[Login Warning] No se pudo guardar codigoCarnet:', cErr.message);
            }
        }

        // Crear Payload y generar Token
        const jwtSecret = process.env.JWT_SECRET || 'super_secreto_para_jwt_reserva_parqueos_123';
        const carnetActual = user.codigoCarnet || `DVU${Math.floor(100000000 + Math.random() * 900000000)}`;

        const payload = {
            id: user.id,
            role: user.role,
            name: user.name,
            email: user.email,
            user: {
                id: user.id,
                role: user.role,
                name: user.name,
                email: user.email,
                codigoCarnet: carnetActual
            }
        };

        jwt.sign(payload, jwtSecret, { expiresIn: '30d' }, (err, token) => {
            if (err) throw err;
            res.json({
                status: 'success',
                token,
                user: { 
                    id: user.id, 
                    name: user.name, 
                    email: user.email, 
                    role: user.role,
                    bloqueado: !!user.bloqueado,
                    bloqueadoHasta: user.bloqueadoHasta || null,
                    motivoBloqueo: user.motivoBloqueo || null,
                    vehiclePlate: user.vehiclePlate || '',
                    vehicleModel: user.vehicleModel || '',
                    deduccionPlanillaVerificada: !!user.deduccionPlanillaVerificada,
                    eliminado: !!user.eliminado,
                    codigoCarnet: carnetActual,
                    tokenPerfil: user.tokenPerfil || '',
                    tokenPerfilFecha: user.tokenPerfilFecha || null
                }
            });
        });
    } catch (error) {
        console.error('[Login Error]', error);
        res.status(500).json({ status: 'error', message: 'Error en el servidor al iniciar sesión', detail: error.message });
    }
};

exports.forgotPassword = async (req, res) => {
    try {
        const { email } = req.body;
        if (!email || !email.includes('@')) {
            return res.status(400).json({ status: 'error', message: 'Debe proporcionar un correo electrónico válido' });
        }

        const user = await User.findOne({ where: { email: email.trim().toLowerCase() } });
        if (!user) {
            return res.json({ 
                status: 'success', 
                message: 'Si el correo electrónico se encuentra registrado en el sistema, recibirá un enlace seguro para restablecer su contraseña.' 
            });
        }

        // Generar token JWT seguro con expiración de 2 horas
        const resetToken = jwt.sign(
            { id: user.id, email: user.email, type: 'reset_password' },
            process.env.JWT_SECRET,
            { expiresIn: '2h' }
        );

        // Detectar base URL dinámicamente
        const origin = req.headers.origin || req.headers.referer || '';
        let baseUrl = 'https://reservas-parqueo.exosynergyhub.com';
        if (origin) {
            try {
                const parsed = new URL(origin);
                baseUrl = `${parsed.protocol}//${parsed.host}`;
            } catch (_) {}
        }

        const resetUrl = `${baseUrl}/?resetToken=${encodeURIComponent(resetToken)}`;

        // Despachar correo institucional
        emailService.sendPasswordResetEmail(user.email, user.name, resetUrl)
            .catch(err => console.error('[AuthController] Error enviando correo de reset:', err));

        res.json({
            status: 'success',
            message: 'Se ha enviado un correo con las instrucciones y el enlace seguro para restablecer su contraseña.'
        });
    } catch (error) {
        console.error('[AuthController.forgotPassword] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error en el servidor al solicitar recuperación de contraseña' });
    }
};

exports.resetPassword = async (req, res) => {
    try {
        const { token, newPassword } = req.body;
        if (!token || !newPassword) {
            return res.status(400).json({ status: 'error', message: 'El token y la nueva contraseña son requeridos' });
        }

        if (String(newPassword).length < 6) {
            return res.status(400).json({ status: 'error', message: 'La nueva contraseña debe tener al menos 6 caracteres' });
        }

        let decoded;
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET);
        } catch (jwtErr) {
            return res.status(400).json({ 
                status: 'error', 
                message: 'El enlace de recuperación es inválido o ha expirado. Por favor solicite uno nuevo.' 
            });
        }

        if (decoded.type !== 'reset_password' || !decoded.id) {
            return res.status(400).json({ status: 'error', message: 'Token de restablecimiento no válido' });
        }

        const user = await User.findByPk(decoded.id);
        if (!user) {
            return res.status(404).json({ status: 'error', message: 'Usuario no encontrado' });
        }

        // Encriptar y actualizar contraseña
        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(newPassword, salt);
        await user.save();

        res.json({
            status: 'success',
            message: 'Su contraseña ha sido restablecida exitosamente. Ya puede iniciar sesión con su nueva clave.'
        });
    } catch (error) {
        console.error('[AuthController.resetPassword] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error en el servidor al restablecer contraseña' });
    }
};
