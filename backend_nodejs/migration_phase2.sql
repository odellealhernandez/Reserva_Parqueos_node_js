-- ============================================================================
-- Migración Fase 2 - Reserva de Parqueos DV (Node.js + MariaDB)
-- Agrega campos de Identificación (Cédula / ID) y Flujo de Activación por
-- Correo / Reactivación a la tabla `users`.
-- Compatible con MariaDB 10.2+ (idempotente).
-- Ejecutar en phpMyAdmin o cliente MariaDB del hosting.
-- ============================================================================

ALTER TABLE `users`
  ADD COLUMN IF NOT EXISTS `identificacion` VARCHAR(50) NULL AFTER `name`,
  ADD COLUMN IF NOT EXISTS `identificacionNorm` VARCHAR(50) NULL AFTER `identificacion`,
  ADD COLUMN IF NOT EXISTS `estadoActivacion` VARCHAR(30) NULL DEFAULT 'ACTIVO' AFTER `status`,
  ADD COLUMN IF NOT EXISTS `tokenActivacion` VARCHAR(128) NULL AFTER `tokenPerfilFecha`,
  ADD COLUMN IF NOT EXISTS `tokenActivacionExpira` DATETIME NULL AFTER `tokenActivacion`,
  ADD COLUMN IF NOT EXISTS `fechaActivacion` DATETIME NULL AFTER `tokenActivacionExpira`;

-- Índices para búsquedas rápidas de unicidad de identificación y token de activación
ALTER TABLE `users`
  ADD INDEX IF NOT EXISTS `idx_users_identificacion_norm` (`identificacionNorm`),
  ADD INDEX IF NOT EXISTS `idx_users_token_activacion` (`tokenActivacion`);

-- Garantizar que los usuarios existentes queden marcados como ACTIVO
UPDATE `users`
SET `estadoActivacion` = 'ACTIVO'
WHERE `estadoActivacion` IS NULL OR `estadoActivacion` = '';

-- Recalcular identificacionNorm (solo letras y números en mayúscula, sin guiones ni espacios)
UPDATE `users`
SET `identificacionNorm` = NULLIF(REGEXP_REPLACE(UPPER(TRIM(`identificacion`)), '[^A-Z0-9]', ''), '')
WHERE `identificacion` IS NOT NULL AND TRIM(`identificacion`) <> '';
