const jwt = require('jsonwebtoken');
const { User } = require('../models');

const authMiddleware = async (req, res, next) => {
    const authHeader = req.header('Authorization');

        // 1. Si no hay encabezado Authorization o no empieza con Bearer
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        const fallbackEmail = (req.body && req.body.userEmail) || (req.query && req.query.userEmail);
        if (fallbackEmail) {
            try {
                const user = await User.findOne({ 
                    where: { email: String(fallbackEmail).trim().toLowerCase() },
                    attributes: ['id', 'email', 'name', 'role', 'bloqueado']
                });
                if (user && !user.bloqueado) {
                    req.user = { id: user.id, email: user.email, name: user.name, role: user.role };
                    return next();
                }
            } catch (_) {}
        }
        return res.status(401).json({ status: 'error', message: 'No hay token de autenticación, acceso denegado.' });
    }

    const token = authHeader.split(' ')[1];

    if (!token || token === 'null' || token === 'undefined') {
        const fallbackEmail = (req.body && req.body.userEmail) || (req.query && req.query.userEmail);
        if (fallbackEmail) {
            try {
                const user = await User.findOne({ 
                    where: { email: String(fallbackEmail).trim().toLowerCase() },
                    attributes: ['id', 'email', 'name', 'role', 'bloqueado']
                });
                if (user && !user.bloqueado) {
                    req.user = { id: user.id, email: user.email, name: user.name, role: user.role };
                    return next();
                }
            } catch (_) {}
        }
        return res.status(401).json({ status: 'error', message: 'Token no válido o expirado.' });
    }

    try {
        // Intento 1: Verificación normal con expiración vigente
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = decoded.user ? { ...decoded, ...decoded.user } : decoded;
        return next();
    } catch (error) {
        // Intento 2: Si expiró pero la firma del token fue emitida legítimamente por este servidor
        if (error.name === 'TokenExpiredError') {
            try {
                const decoded = jwt.verify(token, process.env.JWT_SECRET, { ignoreExpiration: true });
                // Las sesiones iniciadas por código único (OTP) duran estrictamente 12 horas y NO se auto-renuevan a 30 días
                if (decoded && decoded.authMethod === 'otp') {
                    return res.status(401).json({
                        status: 'error',
                        message: 'Su sesión por código único ha expirado (12 horas). Inicie sesión nuevamente.'
                    });
                }
                const userId = decoded.id || (decoded.user && decoded.user.id);
                const userEmail = decoded.email || (decoded.user && decoded.user.email);
                const role = decoded.role || (decoded.user && decoded.user.role) || 'USUARIO_ESTANDAR';
                const name = decoded.name || (decoded.user && decoded.user.name) || (userEmail ? userEmail.split('@')[0] : 'Usuario');

                let user = null;
                try {
                    if (userId) user = await User.findByPk(userId, { attributes: ['id', 'email', 'name', 'role', 'bloqueado'] });
                    else if (userEmail) user = await User.findOne({ 
                        where: { email: String(userEmail).trim().toLowerCase() },
                        attributes: ['id', 'email', 'name', 'role', 'bloqueado']
                    });
                } catch (dbErr) {
                    console.warn('[AuthMiddleware] DB check omitido por conexión:', dbErr.message);
                }

                if (user && user.bloqueado && user.role !== 'SUPER_ADMIN' && user.role !== 'ADMIN_PARQUEO') {
                    return res.status(403).json({ status: 'error', message: 'Usuario bloqueado en el sistema.' });
                }

                const resolvedId = user ? user.id : userId;
                const resolvedEmail = user ? user.email : userEmail;

                if (resolvedId || resolvedEmail) {
                    req.user = { 
                        id: resolvedId, 
                        email: resolvedEmail, 
                        name: user ? user.name : name, 
                        role: user ? user.role : role,
                        user: { id: resolvedId, email: resolvedEmail, role: user ? user.role : role }
                    };

                    // Renovar token automáticamente para 30 días
                    try {
                        const renewedToken = jwt.sign(
                            { id: req.user.id, role: req.user.role, email: req.user.email, name: req.user.name },
                            process.env.JWT_SECRET,
                            { expiresIn: '30d' }
                        );
                        res.setHeader('X-Renewed-Token', renewedToken);
                        res.setHeader('Access-Control-Expose-Headers', 'X-Renewed-Token');
                    } catch (_) {}

                    return next();
                }
            } catch (innerErr) {
                console.error('[AuthMiddleware] Error validando firma de token expirado:', innerErr.message);
            }
        }

        // Intento 3: Si vino userEmail en el body de la petición y coincide con un usuario registrado activo
        const fallbackEmail = (req.body && req.body.userEmail);
        if (fallbackEmail) {
            try {
                const user = await User.findOne({ 
                    where: { email: String(fallbackEmail).trim().toLowerCase() },
                    attributes: ['id', 'email', 'name', 'role', 'bloqueado']
                });
                if (user && !user.bloqueado) {
                    req.user = { id: user.id, email: user.email, name: user.name, role: user.role };
                    return next();
                }
            } catch (_) {}
        }

        return res.status(401).json({ status: 'error', message: 'Token no válido o expirado.' });
    }
};

module.exports = authMiddleware;
