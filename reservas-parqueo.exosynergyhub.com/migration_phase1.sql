-- =====================================================================
-- Migración Fase 1: Sistema de Reservas de Parqueo
-- Sincronización de Modelo Relacional MariaDB con Lógica de Firebase
-- =====================================================================

-- 1. Tabla `users` (Credencial, Carnet Digital y Gestión de Estados/Soft Delete)
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `codigoCarnet` VARCHAR(30) NULL;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `tokenPerfil` TEXT NULL;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `tokenPerfilFecha` DATETIME NULL;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `deduccionPlanillaVerificada` TINYINT(1) DEFAULT 0;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `bloqueado` TINYINT(1) DEFAULT 0;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `bloqueadoHasta` DATETIME NULL;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `motivoBloqueo` VARCHAR(255) NULL;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `eliminado` TINYINT(1) DEFAULT 0;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `fechaEliminacion` DATETIME NULL;
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `eliminadoPor` VARCHAR(255) NULL;

-- Asegurar índice único en codigoCarnet si no existe
SET @existIndex = (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'users' AND index_name = 'users_codigo_carnet_unique');
SET @sqlIndex = IF(@existIndex = 0, 'ALTER TABLE `users` ADD UNIQUE INDEX `users_codigo_carnet_unique` (`codigoCarnet`)', 'SELECT 1');
PREPARE stmt FROM @sqlIndex;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2. Tabla `reservations` (Datos ampliados de reserva, Carpooling, Pagos y Exceso)
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `vehicleModel` VARCHAR(255) NULL;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `notes` TEXT NULL;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `isCarPooling` TINYINT(1) DEFAULT 0;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `carpoolingCompaneros` LONGTEXT NULL;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `modalidadTarifa` VARCHAR(50) NULL;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `detalleTarifa` VARCHAR(255) NULL;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `minutosExceso` INT DEFAULT 0;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `tiempoExcesoTexto` VARCHAR(50) NULL;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `aplicaCobroExceso` TINYINT(1) DEFAULT 0;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `horaLlegadaEstimada` TIME NULL;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `tipoTurno` VARCHAR(50) NULL;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `comprobantePagoUrl` LONGTEXT NULL;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `aprobadoPor` VARCHAR(255) NULL;
ALTER TABLE `reservations` ADD COLUMN IF NOT EXISTS `fechaAprobacionPago` DATETIME NULL;

-- 3. Tabla `parking_spaces` (Tarifa por hora configurable por espacio)
ALTER TABLE `parking_spaces` ADD COLUMN IF NOT EXISTS `tarifaHora` INT DEFAULT 500;

-- Campo para liberación voluntaria anticipada de espacios de pago tras retiro
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS liberadoAnticipado TINYINT(1) DEFAULT 0;
