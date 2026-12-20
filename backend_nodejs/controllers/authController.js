const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { User } = require('../models');
const emailService = require('../services/emailService');

const normalizeIdentificacion = (val) => String(val || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

exports.register = async (req, res) => {
    try {
        const { name, email, password, role, vehiclePlate, vehicleModel, phone, identificacion } = req.body;
        const cleanEmail = String(email || '').trim().toLowerCase();
        const cleanIdent = identificacion ? String(identificacion).trim() : null;
        const identNorm = cleanIdent ? (normalizeIdentificacion(cleanIdent) || null) : null;

        if (!cleanEmail || !password) {
            return res.status(400).json({ status: 'error', message: 'Correo electrónico y contraseña son requeridos' });
        }

        // Verificar si usuario existe
        let user = await User.findOne({ where: { email: cleanEmail } });
        if (user) {
            return res.status(400).json({ status: 'error', message: 'El usuario ya existe' });
        }

        if (identNorm) {
            try {
                const dupIdent = await User.findOne({ where: { identificacionNorm: identNorm } });
                if (dupIdent) {
                    return res.status(400).json({ status: 'error', message: `Ya existe un usuario registrado con la identificación ${cleanIdent}.` });
                }
            } catch (_) {}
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
        try {
            user = await User.create({
                name,
                identificacion: cleanIdent,
                identificacionNorm: identNorm,
                email: cleanEmail,
                password: hashedPassword,
                role: role || 'USUARIO_ESTANDAR',
                vehiclePlate,
                vehicleModel,
                phone,
                estadoActivacion: 'ACTIVO',
                codigoCarnet
            });
        } catch (colErr) {
            console.warn('[register] Fallback sin columnas Fase 2:', colErr.message);
            user = await User.create({
                name,
                email: cleanEmail,
                password: hashedPassword,
                role: role || 'USUARIO_ESTANDAR',
                vehiclePlate,
                vehicleModel,
                phone,
                codigoCarnet
            });
        }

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

        if (user.estadoActivacion === 'PENDIENTE_ACTIVACION') {
            return res.status(403).json({
                status: 'error',
                message: 'Su cuenta aún está pendiente de activación. Revise su correo electrónico y abra el enlace para crear su contraseña.'
            });
        }

        if (user.estadoActivacion === 'BLOQUEADO_EXPIRACION') {
            return res.status(403).json({
                status: 'error',
                message: 'Su enlace de activación ha expirado y la cuenta se bloqueó automáticamente. Solicite una reactivación al Administrador de Parqueos.'
            });
        }

        // Verificar contraseña
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ status: 'error', message: 'Credenciales inválidas' });
        }

        // Desbloquear automáticamente si la suspensión temporal ya venció
        if (user.bloqueado && user.bloqueadoHasta) {
            const bloqueoMs = new Date(user.bloqueadoHasta).getTime();
            if (!isNaN(bloqueoMs) && bloqueoMs <= Date.now()) {
                try {
                    user.bloqueado = false;
                    user.bloqueadoHasta = null;
                    user.motivoBloqueo = null;
                    await user.save();
                    console.log(`[Login] ✅ Usuario ${user.email} desbloqueado automáticamente por suspensión vencida.`);
                } catch (uErr) {
                    console.warn('[Login Warning] No se pudo limpiar bloqueo vencido:', uErr.message);
                }
            }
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
                    identificacion: user.identificacion || '',
                    identificacionNorm: user.identificacionNorm || '',
                    estadoActivacion: user.estadoActivacion || 'ACTIVO',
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

exports.getActivationStatus = async (req, res) => {
    try {
        const token = String(req.query.token || req.params.token || '').trim();
        if (!token) {
            return res.status(400).json({ status: 'error', message: 'Token de activación requerido' });
        }

        const user = await User.findOne({ where: { tokenActivacion: token } });
        if (!user) {
            return res.status(404).json({ status: 'error', message: 'El enlace de activación no es válido o ya fue utilizado.' });
        }

        const now = Date.now();
        const expMs = user.tokenActivacionExpira ? new Date(user.tokenActivacionExpira).getTime() : 0;
        if (expMs && now > expMs) {
            if (user.estadoActivacion !== 'BLOQUEADO_EXPIRACION') {
                user.estadoActivacion = 'BLOQUEADO_EXPIRACION';
                await user.save();
            }
            return res.status(410).json({
                status: 'expired',
                message: 'Este enlace de activación venció. Solicite a un administrador que reactive su cuenta.',
                data: {
                    name: user.name,
                    email: user.email,
                    estadoActivacion: 'BLOQUEADO_EXPIRACION',
                    tokenActivacionExpira: user.tokenActivacionExpira
                }
            });
        }

        res.json({
            status: 'success',
            data: {
                id: user.id,
                name: user.name,
                nombre: user.name,
                email: user.email,
                role: user.role,
                rol: user.role,
                identificacion: user.identificacion || '',
                vehiclePlate: user.vehiclePlate || '',
                vehicleModel: user.vehicleModel || '',
                estadoActivacion: user.estadoActivacion || 'PENDIENTE_ACTIVACION',
                tokenActivacionExpira: user.tokenActivacionExpira
            }
        });
    } catch (error) {
        console.error('[AuthController.getActivationStatus] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error verificando enlace de activación' });
    }
};

exports.activateAccount = async (req, res) => {
    try {
        const { token, password } = req.body || {};
        if (!token || !password) {
            return res.status(400).json({ status: 'error', message: 'El token y la contraseña son requeridos' });
        }
        if (String(password).length < 6) {
            return res.status(400).json({ status: 'error', message: 'La contraseña debe tener al menos 6 caracteres' });
        }

        const user = await User.findOne({ where: { tokenActivacion: String(token).trim() } });
        if (!user) {
            return res.status(404).json({ status: 'error', message: 'El enlace de activación no es válido o ya fue utilizado.' });
        }

        const now = Date.now();
        const expMs = user.tokenActivacionExpira ? new Date(user.tokenActivacionExpira).getTime() : 0;
        if (expMs && now > expMs) {
            user.estadoActivacion = 'BLOQUEADO_EXPIRACION';
            await user.save();
            return res.status(410).json({
                status: 'expired',
                message: 'El enlace de activación expiró. Solicite una reactivación al Administrador de Parqueos.'
            });
        }

        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(String(password), salt);
        user.estadoActivacion = 'ACTIVO';
        user.tokenActivacion = null;
        user.tokenActivacionExpira = null;
        user.fechaActivacion = new Date();
        user.eliminado = false;
        await user.save();

        emailService.sendAccountActivatedEmail(user).catch(err =>
            console.error('[AuthController.activateAccount] Error enviando correo de confirmación:', err)
        );

        res.json({
            status: 'success',
            message: 'Su cuenta ha sido activada exitosamente. Ya puede iniciar sesión con su correo y contraseña.'
        });
    } catch (error) {
        console.error('[AuthController.activateAccount] Error:', error);
        res.status(500).json({ status: 'error', message: 'Error al activar la cuenta' });
    }
};
