-- MySQL 8.0. Run this ENTIRE file using the Workbench root/admin connection.
-- Stop the backend during migration; leave the MySQL80 service running.
-- Existing location codes, user assignments and existing contact values are kept.
USE sumithra_inventory;

DELIMITER $$
DROP PROCEDURE IF EXISTS sumithra_migrate_locations$$
CREATE PROCEDURE sumithra_migrate_locations()
BEGIN
  DECLARE v_exists INT DEFAULT 0;
  DECLARE v_safe_updates BOOLEAN DEFAULT TRUE;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    SET SESSION SQL_SAFE_UPDATES = v_safe_updates;
    RESIGNAL;
  END;
  SET v_safe_updates = @@SESSION.SQL_SAFE_UPDATES;

  IF EXISTS (SELECT name FROM locations GROUP BY name HAVING COUNT(*) > 1) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Duplicate existing location names; resolve them before migration.';
  END IF;

  SELECT COUNT(*) INTO v_exists FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'locations'
    AND column_name = 'contact_number';
  IF v_exists = 0 THEN
    ALTER TABLE locations ADD COLUMN contact_number VARCHAR(30) NULL AFTER name;
  END IF;

  SELECT COUNT(*) INTO v_exists FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'locations' AND column_name = 'version';
  IF v_exists = 0 THEN
    ALTER TABLE locations ADD COLUMN version INT UNSIGNED NOT NULL DEFAULT 1;
  END IF;

  SELECT COUNT(*) INTO v_exists FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'locations'
    AND index_name = 'uq_locations_name';
  IF v_exists = 0 THEN
    ALTER TABLE locations ADD UNIQUE KEY uq_locations_name (name);
  END IF;

  SET SESSION SQL_SAFE_UPDATES = FALSE;
  START TRANSACTION;
  -- Only fill missing numbers for the four code/name pairs supplied by the owner.
  -- Do not overwrite a number already saved in the DB or assign it to a renamed location.
  UPDATE locations SET contact_number = '0376737585', updated_at = updated_at
    WHERE code = 'LOC-001' AND name = 'Polgahawela'
      AND (contact_number IS NULL OR contact_number = '');
  UPDATE locations SET contact_number = '0477587435', updated_at = updated_at
    WHERE code = 'LOC-002' AND name = 'Weeraketiya'
      AND (contact_number IS NULL OR contact_number = '');
  UPDATE locations SET contact_number = '0336589495', updated_at = updated_at
    WHERE code = 'LOC-003' AND name = 'Wattala'
      AND (contact_number IS NULL OR contact_number = '');
  UPDATE locations SET contact_number = '0554467689', updated_at = updated_at
    WHERE code = 'LOC-004' AND name = 'Hasalaka'
      AND (contact_number IS NULL OR contact_number = '');
  COMMIT;
  SET SESSION SQL_SAFE_UPDATES = v_safe_updates;
  SELECT 'Storage locations migration applied successfully.' AS message;
END$$
CALL sumithra_migrate_locations()$$
DROP PROCEDURE IF EXISTS sumithra_migrate_locations$$
DELIMITER ;

SELECT code, name, contact_number, is_active, version FROM locations ORDER BY code;
