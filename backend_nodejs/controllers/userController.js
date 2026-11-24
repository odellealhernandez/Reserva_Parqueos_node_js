const { User } = require('../models');
const { Op } = require('sequelize');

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
        let users;
        try {
            users = await User.findAll({
                attributes: [
                    'id', 'name', 'email', 'role', 'bloqueado', 'bloqueadoHasta', 'motivoBloqueo',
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
        const { name, vehiclePlate, vehicleModel, deduccionPlanillaVerificada, codigoCarnet, tokenPerfil } = req.body;
        
        const updateData = {};
        if (name !== undefined) updateData.name = name;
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

// Actualización administrativa general (Vehículo, Planilla, Rol)
exports.updateUserAdmin = async (req, res) => {
    try {
        const { id } = req.params;
        const { role, vehiclePlate, vehicleModel, deduccionPlanillaVerificada } = req.body;
        const updateData = {};

        if (role !== undefined) updateData.role = role;
        if (vehiclePlate !== undefined) updateData.vehiclePlate = vehiclePlate.trim().toUpperCase();
        if (vehicleModel !== undefined) updateData.vehicleModel = vehicleModel.trim();
        if (deduccionPlanillaVerificada !== undefined) updateData.deduccionPlanillaVerificada = Boolean(deduccionPlanillaVerificada);

        await User.update(updateData, { where: { id } });
        res.json({ status: 'success', message: 'Usuario actualizado exitosamente' });
    } catch (error) {
        console.error('Error en updateUserAdmin:', error);
        res.status(500).json({ status: 'error', message: 'Error al actualizar usuario: ' + error.message });
    }
};
