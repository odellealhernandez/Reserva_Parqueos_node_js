const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { User } = require('../models');
const { Op } = require('sequelize');
const emailService = require('../services/emailService');

const normalizeIdentificacion = (val) => String(val || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

const formatearFechaExpiracionCR = (dateObj) => {
    try {
        return new Intl.DateTimeFormat('es-CR', {
            timeZone: 'America/Costa_Rica',
            dateStyle: 'medium',
            timeStyle: 'short'
        }).format(dateObj);
    } catch (_) {
        return dateObj.toISOString();
    }
};

const getBaseUrlFromReq = (req) => {
    const origin = req && (req.headers.origin || req.headers.referer) || '';
    if (origin) {
        try {
            const parsed = new URL(origin);
            return `${parsed.protocol}//${parsed.host}`;
        } catch (_) {}
    }
    return process.env.APP_URL || 'https://reservas-parqueo.exosynergyhub.com';
};

const isAdminRole = (user) => {
    const role = String(user && (user.role || user.rol) || '').toUpperCase();
    return role === 'SUPER_ADMIN' || role === 'ADMIN_PARQUEO';
};

const generateUniqueCarnetCode = async () => {
    let code = '';
    let exists = true;
    let attempts = 0;
    while (exists && attempts < 50) {
        attempts++;
        const rnd = Math.floor(100000000 + Math.random() * 900000000);
        code = `DVU${rnd}`;
        const u = await User.findOne({ where: { codigoCarnet: code } });
        if (!u) exists = false;
    }
    return code;
};

exports.getAllUsers = async (req, res) => {
    try {
        // Desbloquear automáticamente cualquier suspensión temporal ya vencida antes de devolver el listado
        try {
            const [unlocked] = await User.update(
                { bloqueado: false, bloqueadoHasta: null, motivoBloqueo: null },
                {
                    where: {
                        bloqueado: true,
                        bloqueadoHasta: { [Op.ne]: null, [Op.lte]: new Date() }
                    }
                }
            );
            if (unlocked > 0) {
                console.log(`[getAllUsers] ✅ ${unlocked} usuario(s) desbloqueado(s) automáticamente por suspensión vencida.`);
            }
        } catch (unlockErr) {
            console.warn('[getAllUsers] Advertencia limpiando bloqueos vencidos:', unlockErr.message);
        }

        let users;
        try {
            users = await User.findAll({
                attributes: [
                    'id', 'name', 'identificacion', 'identificacionNorm', 'email', 'role',
                    'estadoActivacion', 'tokenActivacion', 'tokenActivacionExpira', 'fechaActivacion',
                    'loginPorTokenHabilitado',
                    'bloqueado', 'bloqueadoHasta', 'motivoBloqueo',
                    'vehiclePlate', 'vehicleModel', 'deduccionPlanillaVerificada',
                    'codigoCarnet', 'tokenPerfil', 'tokenPerfilFecha',
                    'eliminado', 'fechaEliminacion', 'eliminadoPor',
                    'createdAt'
                ],
                order: [['name', 'ASC']]
            });
        } catch (colErr) {
            console.warn('[getAllUsers] Fallback por columnas nuevas pendientes en MariaDB:', colErr.message);
            users = await User.findAll({
                attributes: [
                    'id', 'name', 'email', 'role', 'bloqueado', 'bloqueadoHasta', 'motivoBloqueo',
                    'vehiclePlate', 'vehicleModel', 'createdAt'
                ],
                order: [['name', 'ASC']]
            });
        }
        res.json({ status: 'success', data: users });
    } catch (error) {
        console.error('Error al obtener usuarios:', error);
        res.status(500).json({ status: 'error', message: 'Error al obtener usuarios: ' + error.message });
    }
};

exports.getUserByCarnet = async (req, res) => {
    try {
        const { code } = req.params;
        if (!code) {
            return res.status(400).json({ status: 'error', message: 'Código requerido' });
        }
        const cleanCode = String(code).trim();
        const normUpper = cleanCode.toUpperCase();
        const normLower = cleanCode.toLowerCase();

        let user = null;
        try {
            // Buscar por codigoCarnet exacto (con o sin prefijo DVU), correo electrónico o tokenPerfil
            const searchConditions = [
                { codigoCarnet: normUpper },
                { email: normLower },
                { tokenPerfil: cleanCode }
            ];

            if (normUpper.startsWith('DVU')) {
                searchConditions.push({ codigoCarnet: normUpper.replace('DVU', '') });
            } else {
                searchConditions.push({ codigoCarnet: `DVU${normUpper}` });
            }

            const identSearchNorm = normalizeIdentificacion(cleanCode);
            if (identSearchNorm) {
                searchConditions.push({ identificacionNorm: identSearchNorm });
            }

            user = await User.findOne({
                where: { [Op.or]: searchConditions },
                attributes: [
                    'id', 'name', 'email', 'role', 'vehiclePlate', 'vehicleModel',
                    'codigoCarnet', 'tokenPerfil', 'tokenPerfilFecha', 'bloqueado', 'bloqueadoHasta', 'motivoBloqueo',
                    'deduccionPlanillaVerificada'
                ]
            });
        } catch (findErr) {
            console.warn('[getUserByCarnet] Fallback por columnas nuevas:', findErr.message);
            user = await User.findOne({
                where: { email: normLower },
                attributes: ['id', 'name', 'email', 'role', 'vehiclePlate', 'vehicleModel', 'bloqueado', 'bloqueadoHasta', 'motivoBloqueo']
            });
        }

        if (!user) {
            return res.status(404).json({ status: 'error', message: `Usuario no encontrado para código o carnet: ${code}` });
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
                vehiclePlate: user.vehiclePlate,
                vehiculoPlaca: user.vehiclePlate,
                vehicleModel: user.vehicleModel,
                vehiculoModelo: user.vehicleModel,
                codigoCarnet: user.codigoCarnet || cleanCode,
                tokenPerfil: user.tokenPerfil || null,
                bloqueado: !!user.bloqueado,
                bloqueadoHasta: user.bloqueadoHasta,
                motivoBloqueo: user.motivoBloqueo
            }
        });
    } catch (error) {
        console.error('Error al buscar usuario por carnet:', error);
        res.status(500).json({ status: 'error', message: 'Error al buscar usuario por carnet: ' + error.message });
    }
};

exports.regenerateCarnet = async (req, res) => {
    try {
        let userId = req.user ? (req.user.id || (req.user.user && req.user.user.id)) : null;
        const userEmail = req.user ? (req.user.email || (req.user.user && req.user.user.email)) : (req.body && req.body.userEmail);

        if (!userId && userEmail) {
            try {
                const u = await User.findOne({ where: { email: String(userEmail).trim().toLowerCase() }, attributes: ['id', 'email', 'name'] });
                if (u) userId = u.id;
            } catch (_) {}
        }

        if (!userId && !userEmail) {
            return res.status(401).json({ status: 'error', message: 'No autenticado' });
        }

        const newCode = await generateUniqueCarnetCode();
        const now = new Date();
        const { tokenPerfil } = req.body || {};

        const updateData = {
            codigoCarnet: newCode,
            tokenPerfilFecha: now
        };
        if (tokenPerfil) {
            updateData.tokenPerfil = tokenPerfil;
        }

        try {
            if (userId) {
                await User.update(updateData, { where: { id: userId } });
            } else if (userEmail) {
                await User.update(updateData, { where: { email: String(userEmail).trim().toLowerCase() } });
            }
        } catch (errUp) {
            console.warn('[regenerateCarnet] Fallback update:', errUp.message);
        }

        res.json({
            status: 'success',
            message: 'Código de carnet regenerado exitosamente',
            data: {
                codigoCarnet: newCode,
                tokenPerfil: tokenPerfil || null,
                tokenPerfilFecha: now
            },
            codigoCarnet: newCode,
            tokenPerfil: tokenPerfil || null,
            tokenPerfilFecha: now
        });
    } catch (error) {
        console.error('Error al regenerar carnet:', error);
        res.status(500).json({ status: 'error', message: 'Error al regenerar carnet: ' + error.message });
    }
};

exports.updateProfile = async (req, res) => {
    try {
        let userId = req.user ? (req.user.id || (req.user.user && req.user.user.id)) : null;
        const userEmail = req.user ? (req.user.email || (req.user.user && req.user.user.email)) : (req.body.userEmail || req.body.email);
        
        if (!userId && userEmail) {
            try {
                const u = await User.findOne({ 
                    where: { email: String(userEmail).trim().toLowerCase() },
                    attributes: ['id', 'name', 'email', 'role']
                });
                if (u) userId = u.id;
            } catch (errFind) {
                console.warn('[updateProfile] findOne fallback:', errFind.message);
            }
        }

        if (!userId && !userEmail) {
            return res.status(401).json({ status: 'error', message: 'No autenticado o sesión expirada' });
        }
        const { name, identificacion, vehiclePlate, vehicleModel, deduccionPlanillaVerificada, codigoCarnet, tokenPerfil, loginPorTokenHabilitado } = req.body;
        
        const updateData = {};
        if (name !== undefined) updateData.name = name;
        // PRIVACIDAD: Solo el propio usuario autenticado puede activar/desactivar su inicio de sesión por código único
        if (loginPorTokenHabilitado !== undefined) {
            const reqUserId = req.user && (req.user.id || (req.user.user && req.user.user.id));
            const reqUserEmail = req.user && String(req.user.email || (req.user.user && req.user.user.email) || '').trim().toLowerCase();
            const isSelf = (reqUserId && userId && String(reqUserId) === String(userId)) ||
                           (reqUserEmail && userEmail && reqUserEmail === String(userEmail).trim().toLowerCase());
            if (!isSelf) {
                return res.status(403).json({
                    status: 'error',
                    message: 'Por privacidad, solo el propio usuario puede activar o desactivar el inicio de sesión por código único.'
                });
            }
            updateData.loginPorTokenHabilitado = Boolean(loginPorTokenHabilitado);
            if (!updateData.loginPorTokenHabilitado) {
                updateData.loginTokenHash = null;
                updateData.loginTokenExpira = null;
                updateData.loginTokenUsado = true;
            }
        }
        if (identificacion !== undefined) {
            const cleanIdent = String(identificacion || '').trim();
            if (cleanIdent) {
                if (cleanIdent.length > 35) {
                    return res.status(400).json({ status: 'error', message: 'La identificación no puede superar los 35 caracteres.' });
                }
                const identNorm = normalizeIdentificacion(cleanIdent) || null;
                try {
                    const dup = identNorm ? await User.findOne({
                        where: {
                            identificacionNorm: identNorm,
                            ...(userId ? { id: { [Op.ne]: userId } } : {})
                        }
                    }) : null;
                    if (dup) {
                        return res.status(400).json({ status: 'error', message: `La identificación ${cleanIdent} ya está asignada a otro usuario.` });
                    }
                } catch (_) {}
                updateData.identificacion = cleanIdent;
                updateData.identificacionNorm = identNorm;
            }
        }
        if (vehiclePlate !== undefined) updateData.vehiclePlate = vehiclePlate;
        if (vehicleModel !== undefined) updateData.vehicleModel = vehicleModel;
        if (deduccionPlanillaVerificada !== undefined) updateData.deduccionPlanillaVerificada = deduccionPlanillaVerificada;
        if (codigoCarnet !== undefined) updateData.codigoCarnet = codigoCarnet;
        if (tokenPerfil !== undefined) {
            updateData.tokenPerfil = tokenPerfil;
            updateData.tokenPerfilFecha = new Date();
        }

        let currentUser = null;
        if (userId) {
            try {
                currentUser = await User.findByPk(userId);
            } catch (findErr) {
                console.warn('[updateProfile] findByPk fallback:', findErr.message);
                try {
                    currentUser = await User.findByPk(userId, { attributes: ['id', 'name', 'email', 'vehiclePlate', 'vehicleModel'] });
                } catch (_) {}
            }
        }

        if (currentUser && !currentUser.codigoCarnet && !updateData.codigoCarnet) {
            try {
                updateData.codigoCarnet = await generateUniqueCarnetCode();
            } catch (_) {}
        }

        try {
            if (userId) {
                await User.update(updateData, { where: { id: userId } });
            } else if (userEmail) {
                await User.update(updateData, { where: { email: String(userEmail).trim().toLowerCase() } });
            }
        } catch (upErr) {
            console.warn('[updateProfile] Reintentando update con campos base:', upErr.message);
            const basicUpdate = {};
            if (name !== undefined) basicUpdate.name = name;
            if (vehiclePlate !== undefined) basicUpdate.vehiclePlate = vehiclePlate;
            if (vehicleModel !== undefined) basicUpdate.vehicleModel = vehicleModel;
            if (userId) {
                await User.update(basicUpdate, { where: { id: userId } });
            } else if (userEmail) {
                await User.update(basicUpdate, { where: { email: String(userEmail).trim().toLowerCase() } });
            }
        }

        res.json({
            status: 'success',
            message: 'Perfil actualizado exitosamente',
            codigoCarnet: updateData.codigoCarnet || (currentUser ? currentUser.codigoCarnet : null)
        });
    } catch (error) {
        console.error('Error al actualizar perfil:', error);
        res.status(500).json({ status: 'error', message: 'Error al actualizar perfil: ' + error.message });
    }
};

exports.updateUserRole = async (req, res) => {
    try {
        const { id } = req.params;
        const { role } = req.body;
        
        await User.update({ role }, { where: { id } });
        res.json({ status: 'success', message: 'Rol actualizado' });
    } catch (error) {
        console.error('Error al actualizar rol:', error);
        res.status(500).json({ status: 'error', message: 'Error al actualizar rol' });
    }
};

exports.toggleBlockUser = async (req, res) => {
    try {
        const { id } = req.params;
        const { bloqueado, motivoBloqueo } = req.body;

        await User.update({ bloqueado, motivoBloqueo, bloqueadoHasta: null }, { where: { id } });
        res.json({ status: 'success', message: 'Estado de bloqueo actualizado' });
    } catch (error) {
        console.error('Error al bloquear/desbloquear usuario:', error);
        res.status(500).json({ status: 'error', message: 'Error al actualizar estado del usuario' });
    }
};

// Soft Delete y Reversión de Eliminación (Exclusivo Super Admin)
exports.toggleDeleteUser = async (req, res) => {
    try {
        const { id } = req.params;
        const { eliminado } = req.body;
        const currentUser = req.user;

        // Verificar rol
        const userRole = (currentUser && (currentUser.role || currentUser.rol || '')).toUpperCase();
        if (userRole !== 'SUPER_ADMIN') {
            return res.status(403).json({ 
                status: 'error', 
                message: 'Permiso denegado. Solo el Super Admin puede eliminar o restaurar usuarios.' 
            });
        }

        // Evitar auto-eliminación
        const targetUser = await User.findByPk(id);
        if (!targetUser) {
            return res.status(404).json({ status: 'error', message: 'Usuario no encontrado' });
        }

        if (String(targetUser.id) === String(currentUser.id) || 
            (targetUser.email && targetUser.email.toLowerCase() === (currentUser.email || '').toLowerCase())) {
            return res.status(400).json({ 
                status: 'error', 
                message: 'No puedes dar de baja tu propia cuenta en sesión.' 
            });
        }

        const isDeleting = Boolean(eliminado);
        await User.update({
            eliminado: isDeleting,
            fechaEliminacion: isDeleting ? new Date() : null,
            eliminadoPor: isDeleting ? (currentUser.email || 'SUPER_ADMIN') : null
        }, { where: { id } });

        res.json({
            status: 'success',
            message: isDeleting ? 'Usuario dado de baja (Soft Delete)' : 'Usuario restaurado exitosamente',
            eliminado: isDeleting
        });
    } catch (error) {
        console.error('Error en toggleDeleteUser:', error);
        res.status(500).json({ status: 'error', message: 'Error al actualizar estado de eliminación: ' + error.message });
    }
};

// Actualización administrativa general (Datos Generales, Identificación, Vehículo, Planilla, Rol)
exports.updateUserAdmin = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, email, identificacion, role, vehiclePlate, vehicleModel, deduccionPlanillaVerificada } = req.body;
        const updateData = {};

        if (name !== undefined) updateData.name = String(name).trim();
        if (email !== undefined) {
            const cleanEmail = String(email).trim().toLowerCase();
            if (cleanEmail) {
                const dupEmail = await User.findOne({ where: { email: cleanEmail, id: { [Op.ne]: id } } });
                if (dupEmail) {
                    return res.status(400).json({ status: 'error', message: `El correo ${cleanEmail} ya está registrado en otro usuario.` });
                }
                updateData.email = cleanEmail;
            }
        }
        if (identificacion !== undefined) {
            const cleanIdent = String(identificacion || '').trim();
            if (cleanIdent.length > 35) {
                return res.status(400).json({ status: 'error', message: 'La identificación no puede superar los 35 caracteres.' });
            }
            if (cleanIdent) {
                const identNorm = normalizeIdentificacion(cleanIdent) || null;
                try {
                    const dupIdent = identNorm ? await User.findOne({ where: { identificacionNorm: identNorm, id: { [Op.ne]: id } } }) : null;
                    if (dupIdent) {
                        return res.status(400).json({ status: 'error', message: `La identificación ${cleanIdent} ya está asignada a otro usuario.` });
                    }
                } catch (_) {}
                updateData.identificacion = cleanIdent;
                updateData.identificacionNorm = identNorm;
            } else {
                updateData.identificacion = null;
                updateData.identificacionNorm = null;
            }
        }
        if (role !== undefined) updateData.role = role;
        if (vehiclePlate !== undefined) updateData.vehiclePlate = String(vehiclePlate).trim().toUpperCase();
        if (vehicleModel !== undefined) updateData.vehicleModel = String(vehicleModel).trim();
        if (deduccionPlanillaVerificada !== undefined) updateData.deduccionPlanillaVerificada = Boolean(deduccionPlanillaVerificada);

        try {
            await User.update(updateData, { where: { id } });
        } catch (colErr) {
            console.warn('[updateUserAdmin] Fallback sin columnas Fase 2:', colErr.message);
            delete updateData.identificacion;
            delete updateData.identificacionNorm;
            await User.update(updateData, { where: { id } });
        }
        res.json({ status: 'success', message: 'Usuario actualizado exitosamente' });
    } catch (error) {
        console.error('Error en updateUserAdmin:', error);
        res.status(500).json({ status: 'error', message: 'Error al actualizar usuario: ' + error.message });
    }
};

// Estado público de cuenta por correo (auxiliar para flujo de activación/login)
exports.getAccountStatusByEmail = async (req, res) => {
    try {
        const email = String(req.params.email || req.query.email || '').trim().toLowerCase();
        if (!email) {
            return res.status(400).json({ status: 'error', message: 'Correo requerido' });
        }
        let user;
        try {
            user = await User.findOne({
                where: { email },
                attributes: ['id', 'name', 'email', 'role', 'estadoActivacion', 'tokenActivacionExpira', 'eliminado', 'bloqueado', 'loginPorTokenHabilitado']
            });
        } catch (_) {
            user = await User.findOne({
                where: { email },
                attributes: ['id', 'name', 'email', 'role', 'eliminado', 'bloqueado']
            });
        }
        if (!user) {
            return res.status(404).json({ status: 'error', message: 'Usuario no encontrado' });
        }
        res.json({
            status: 'success',
            data: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                estadoActivacion: user.estadoActivacion || 'ACTIVO',
                tokenActivacionExpira: user.tokenActivacionExpira || null,
                eliminado: !!user.eliminado,
                bloqueado: !!user.bloqueado,
                loginPorTokenHabilitado: !!user.loginPorTokenHabilitado
            }
        });
    } catch (error) {
        console.error('Error en getAccountStatusByEmail:', error);
        res.status(500).json({ status: 'error', message: 'Error consultando estado de cuenta' });
    }
};

// Crear usuario desde panel administrativo con flujo de activación por correo
exports.createUserAdmin = async (req, res) => {
    try {
        if (!isAdminRole(req.user)) {
            return res.status(403).json({ status: 'error', message: 'Permiso denegado. Solo administradores pueden crear usuarios.' });
        }
        const { identificacion, name, email, role, vehiclePlate, vehicleModel, deduccionPlanillaVerificada, enviarCorreo = true } = req.body || {};
        const cleanName = String(name || '').trim();
        const cleanEmail = String(email || '').trim().toLowerCase();
        const cleanIdent = String(identificacion || '').trim();
        const identNorm = cleanIdent ? (normalizeIdentificacion(cleanIdent) || null) : null;

        if (!cleanName || !cleanEmail || !cleanEmail.includes('@')) {
            return res.status(400).json({ status: 'error', message: 'Nombre y correo electrónico válido son obligatorios.' });
        }
        if (cleanIdent && cleanIdent.length > 35) {
            return res.status(400).json({ status: 'error', message: 'La identificación no puede superar los 35 caracteres.' });
        }

        const existingEmail = await User.findOne({ where: { email: cleanEmail } });
        if (existingEmail) {
            return res.status(400).json({ status: 'error', message: `Ya existe un usuario con el correo ${cleanEmail}.` });
        }

        if (identNorm) {
            try {
                const dupIdent = await User.findOne({ where: { identificacionNorm: identNorm } });
                if (dupIdent) {
                    return res.status(400).json({ status: 'error', message: `Ya existe un usuario con la identificación ${cleanIdent}.` });
                }
            } catch (_) {}
        }

        const codigoCarnet = await generateUniqueCarnetCode();
        const tokenActivacion = crypto.randomBytes(24).toString('hex');
        const expiraDate = new Date(Date.now() + 72 * 60 * 60 * 1000);
        const tempPass = crypto.randomBytes(16).toString('hex');
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(tempPass, salt);

        const newUser = await User.create({
            name: cleanName,
            identificacion: cleanIdent || null,
            identificacionNorm: identNorm,
            email: cleanEmail,
            password: hashedPassword,
            role: role || 'USUARIO_ESTANDAR',
            vehiclePlate: vehiclePlate ? String(vehiclePlate).trim().toUpperCase() : null,
            vehicleModel: vehicleModel ? String(vehicleModel).trim() : null,
            deduccionPlanillaVerificada: Boolean(deduccionPlanillaVerificada),
            codigoCarnet,
            estadoActivacion: 'PENDIENTE_ACTIVACION',
            loginPorTokenHabilitado: false,
            tokenActivacion,
            tokenActivacionExpira: expiraDate,
            eliminado: false,
            bloqueado: false
        });

        const baseUrl = getBaseUrlFromReq(req);
        const enlaceActivacion = `${baseUrl}/?activar=${encodeURIComponent(tokenActivacion)}`;
        const expiracionStr = formatearFechaExpiracionCR(expiraDate);

        if (enviarCorreo !== false) {
            emailService.sendAccountActivationEmail(newUser, enlaceActivacion, expiracionStr, false)
                .catch(err => console.error('[createUserAdmin] Error enviando correo de activación:', err));
        }

        res.status(201).json({
            status: 'success',
            message: 'Usuario creado exitosamente. Se ha enviado el enlace de activación por correo electrónico.',
            enlaceActivacion,
            tokenActivacionExpira: expiraDate,
            data: {
                id: newUser.id,
                name: newUser.name,
                identificacion: newUser.identificacion,
                email: newUser.email,
                role: newUser.role,
                vehiclePlate: newUser.vehiclePlate,
                vehicleModel: newUser.vehicleModel,
                estadoActivacion: newUser.estadoActivacion,
                codigoCarnet: newUser.codigoCarnet,
                tokenActivacionExpira: expiraDate
            }
        });
    } catch (error) {
        console.error('Error en createUserAdmin:', error);
        res.status(500).json({ status: 'error', message: 'Error al crear usuario: ' + error.message });
    }
};

// Reactivar usuario eliminado o con activación vencida
exports.reactivateUser = async (req, res) => {
    try {
        if (!isAdminRole(req.user)) {
            return res.status(403).json({ status: 'error', message: 'Permiso denegado. Solo administradores pueden reactivar usuarios.' });
        }
        const { id } = req.params;
        const user = await User.findByPk(id);
        if (!user) {
            return res.status(404).json({ status: 'error', message: 'Usuario no encontrado' });
        }

        const requiereToken = user.estadoActivacion === 'PENDIENTE_ACTIVACION' || user.estadoActivacion === 'BLOQUEADO_EXPIRACION';
        user.eliminado = false;
        user.fechaEliminacion = null;
        user.eliminadoPor = null;
        user.bloqueado = false;
        user.bloqueadoHasta = null;
        user.motivoBloqueo = null;

        let enlaceActivacion = null;
        let expiracionStr = null;
        if (requiereToken) {
            const tokenActivacion = crypto.randomBytes(24).toString('hex');
            const expiraDate = new Date(Date.now() + 72 * 60 * 60 * 1000);
            user.estadoActivacion = 'PENDIENTE_ACTIVACION';
            user.tokenActivacion = tokenActivacion;
            user.tokenActivacionExpira = expiraDate;
            await user.save();

            const baseUrl = getBaseUrlFromReq(req);
            enlaceActivacion = `${baseUrl}/?activar=${encodeURIComponent(tokenActivacion)}`;
            expiracionStr = formatearFechaExpiracionCR(expiraDate);

            emailService.sendAccountActivationEmail(user, enlaceActivacion, expiracionStr, true)
                .catch(err => console.error('[reactivateUser] Error enviando correo de reactivación:', err));
        } else {
            user.estadoActivacion = 'ACTIVO';
            await user.save();
        }

        res.json({
            status: 'success',
            message: requiereToken
                ? 'Usuario reactivado. Se envió un nuevo enlace de activación (válido por 3 días).'
                : 'Usuario restaurado y habilitado exitosamente.',
            requiereActivacion: requiereToken,
            enlaceActivacion
        });
    } catch (error) {
        console.error('Error en reactivateUser:', error);
        res.status(500).json({ status: 'error', message: 'Error al reactivar usuario: ' + error.message });
    }
};

// Carga masiva de usuarios desde CSV (AGREGAR, MODIFICAR, SOFT_DELETE, DELETE_REAL)
exports.bulkImportUsersCSV = async (req, res) => {
    try {
        if (!isAdminRole(req.user)) {
            return res.status(403).json({ status: 'error', message: 'Permiso denegado. Solo administradores pueden realizar cargas masivas.' });
        }
        const { filas, enviarCorreos = true } = req.body || {};
        if (!Array.isArray(filas) || filas.length === 0) {
            return res.status(400).json({ status: 'error', message: 'No se recibieron filas válidas para procesar.' });
        }

        const baseUrl = getBaseUrlFromReq(req);
        const resultados = [];
        let agregados = 0, modificados = 0, softDeleted = 0, deletedReal = 0, errores = 0;
        const currentEmail = String((req.user && req.user.email) || '').toLowerCase();

        for (const fila of filas) {
            const accion = String(fila.accion || 'AGREGAR').toUpperCase();
            const email = String(fila.email || '').trim().toLowerCase();
            const identificacion = String(fila.identificacion || '').trim();
            const identNorm = identificacion ? (normalizeIdentificacion(identificacion) || null) : null;
            const nombre = String(fila.nombre || fila.name || '').trim();
            const rol = String(fila.rol || fila.role || 'USUARIO_ESTANDAR').toUpperCase();
            const placa = fila.vehiculoPlaca !== undefined ? String(fila.vehiculoPlaca || '').trim().toUpperCase() : (fila.vehiclePlate !== undefined ? String(fila.vehiclePlate || '').trim().toUpperCase() : undefined);
            const modelo = fila.vehiculoModelo !== undefined ? String(fila.vehiculoModelo || '').trim() : (fila.vehicleModel !== undefined ? String(fila.vehicleModel || '').trim() : undefined);
            const planilla = fila.deduccionPlanillaVerificada !== undefined ? Boolean(fila.deduccionPlanillaVerificada) : undefined;

            try {
                if (!email || !email.includes('@')) {
                    throw new Error('Correo electrónico inválido.');
                }

                if (accion === 'AGREGAR') {
                    const exist = await User.findOne({ where: { email } });
                    if (exist) throw new Error(`Ya existe un usuario con correo ${email}.`);
                    if (identNorm) {
                        const dupI = await User.findOne({ where: { identificacionNorm: identNorm } });
                        if (dupI) throw new Error(`Identificación duplicada: ${identificacion}.`);
                    }
                    const codigoCarnet = await generateUniqueCarnetCode();
                    const tokenActivacion = crypto.randomBytes(24).toString('hex');
                    const expiraDate = new Date(Date.now() + 72 * 60 * 60 * 1000);
                    const hashedPassword = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);

                    const u = await User.create({
                        name: nombre || email.split('@')[0],
                        identificacion: identNorm ? identificacion : null,
                        identificacionNorm: identNorm,
                        email,
                        password: hashedPassword,
                        role: rol || 'USUARIO_ESTANDAR',
                        vehiclePlate: placa || null,
                        vehicleModel: modelo || null,
                        deduccionPlanillaVerificada: planilla || false,
                        codigoCarnet,
                        estadoActivacion: 'PENDIENTE_ACTIVACION',
                        loginPorTokenHabilitado: false,
                        tokenActivacion,
                        tokenActivacionExpira: expiraDate,
                        eliminado: false,
                        bloqueado: false
                    });

                    if (enviarCorreos !== false) {
                        const enlace = `${baseUrl}/?activar=${encodeURIComponent(tokenActivacion)}`;
                        emailService.sendAccountActivationEmail(u, enlace, formatearFechaExpiracionCR(expiraDate), false).catch(() => {});
                    }
                    agregados++;
                    resultados.push({ fila: fila.numFila || null, email, accion, ok: true, mensaje: 'Usuario creado (correo de activación enviado).' });
                } else if (accion === 'MODIFICAR') {
                    const u = await User.findOne({ where: { email } });
                    if (!u) throw new Error(`Usuario no encontrado: ${email}.`);
                    if (identNorm && identNorm !== u.identificacionNorm) {
                        const dupI = await User.findOne({ where: { identificacionNorm: identNorm, id: { [Op.ne]: u.id } } });
                        if (dupI) throw new Error(`Identificación duplicada: ${identificacion}.`);
                        u.identificacion = identificacion;
                        u.identificacionNorm = identNorm;
                    }
                    if (nombre) u.name = nombre;
                    if (rol) u.role = rol;
                    if (placa !== undefined) u.vehiclePlate = placa;
                    if (modelo !== undefined) u.vehicleModel = modelo;
                    if (planilla !== undefined) u.deduccionPlanillaVerificada = planilla;
                    await u.save();
                    modificados++;
                    resultados.push({ fila: fila.numFila || null, email, accion, ok: true, mensaje: 'Usuario actualizado.' });
                } else if (accion === 'SOFT_DELETE') {
                    if (email === currentEmail) throw new Error('No puede eliminar su propia cuenta.');
                    const u = await User.findOne({ where: { email } });
                    if (!u) throw new Error(`Usuario no encontrado: ${email}.`);
                    u.eliminado = true;
                    u.fechaEliminacion = new Date();
                    u.eliminadoPor = currentEmail || 'ADMIN_CSV';
                    await u.save();
                    softDeleted++;
                    resultados.push({ fila: fila.numFila || null, email, accion, ok: true, mensaje: 'Dado de baja (Soft Delete).' });
                } else if (accion === 'DELETE_REAL') {
                    if (String(req.user.role || req.user.rol || '').toUpperCase() !== 'SUPER_ADMIN') {
                        throw new Error('Solo SUPER_ADMIN puede ejecutar DELETE_REAL.');
                    }
                    if (email === currentEmail) throw new Error('No puede eliminar su propia cuenta.');
                    const u = await User.findOne({ where: { email } });
                    if (!u) throw new Error(`Usuario no encontrado: ${email}.`);
                    await u.destroy();
                    deletedReal++;
                    resultados.push({ fila: fila.numFila || null, email, accion, ok: true, mensaje: 'Eliminado permanentemente.' });
                } else {
                    throw new Error(`Acción CSV desconocida: ${accion}`);
                }
            } catch (rowErr) {
                errores++;
                resultados.push({ fila: fila.numFila || null, email, accion, ok: false, mensaje: rowErr.message });
            }
        }

        res.json({
            status: 'success',
            resumen: { total: filas.length, agregados, modificados, softDeleted, deletedReal, errores },
            resultados
        });
    } catch (error) {
        console.error('Error en bulkImportUsersCSV:', error);
        res.status(500).json({ status: 'error', message: 'Error procesando carga masiva CSV: ' + error.message });
    }
};
