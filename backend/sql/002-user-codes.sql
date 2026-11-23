-- MySQL 8.0: run the ENTIRE file in Workbench using the root/admin connection.
-- Stop the backend (all instances) while applying this migration.
-- No user IDs, password hashes, foreign keys or sessions are replaced.
-- Existing canonical numeric IDs such as U003 keep the corresponding display code.
-- Other existing users are numbered after the largest reserved number.
USE sumithra_inventory;

DELIMITER $$

DROP PROCEDURE IF EXISTS sumithra_migrate_user_codes$$
CREATE PROCEDURE sumithra_migrate_user_codes()
migration: BEGIN
  DECLARE v_exists INT DEFAULT 0;
  DECLARE v_complete INT DEFAULT 0;
  DECLARE v_done BOOLEAN DEFAULT FALSE;
  DECLARE v_id VARCHAR(36);
  DECLARE v_next BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_safe_updates BOOLEAN DEFAULT TRUE;
  DECLARE missing_codes CURSOR FOR
    SELECT id FROM users WHERE user_number IS NULL ORDER BY created_at, id;
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = TRUE;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    SET SESSION SQL_SAFE_UPDATES = v_safe_updates;
    RESIGNAL;
  END;

  SET v_safe_updates = @@SESSION.SQL_SAFE_UPDATES;
  SELECT COUNT(*) INTO v_exists
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'users'
    AND column_name = 'user_number';

  SELECT COUNT(*) INTO v_complete
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'users'
    AND column_name = 'user_number' AND extra LIKE '%auto_increment%';

  IF v_complete > 0 THEN
    SELECT 'User-code migration already applied.' AS message;
    LEAVE migration;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'users'
      AND column_name <> 'user_number' AND extra LIKE '%auto_increment%'
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Another AUTO_INCREMENT column exists; migration stopped.';
  END IF;

  IF v_exists = 0 THEN
    ALTER TABLE users ADD COLUMN user_number INT UNSIGNED NULL AFTER id;
  END IF;

  SET SESSION SQL_SAFE_UPDATES = FALSE;
  START TRANSACTION;

  -- Preserve U003 -> 3, U001 -> 1, etc. Setting updated_at to itself preserves it.
  UPDATE users
  SET user_number = CAST(SUBSTRING(id, 2) AS UNSIGNED), updated_at = updated_at
  WHERE user_number IS NULL
    AND (CASE
      WHEN REGEXP_LIKE(id, '^U[0-9]{1,10}$', 'c')
      THEN CAST(SUBSTRING(id, 2) AS UNSIGNED)
      ELSE 0
    END) BETWEEN 1 AND 4294967294;

  IF EXISTS (
    SELECT user_number FROM users WHERE user_number IS NOT NULL
    GROUP BY user_number HAVING COUNT(*) > 1
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Conflicting existing user numbers; no IDs changed.';
  END IF;

  SELECT COALESCE(MAX(user_number), 0) INTO v_next FROM users;
  OPEN missing_codes;
  allocate_codes: LOOP
    FETCH missing_codes INTO v_id;
    IF v_done THEN
      LEAVE allocate_codes;
    END IF;
    IF v_next >= 4294967294 THEN
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'User number range exhausted; migration stopped.';
    END IF;
    SET v_next = v_next + 1;
    UPDATE users SET user_number = v_next, updated_at = updated_at WHERE id = v_id;
  END LOOP;
  CLOSE missing_codes;
  COMMIT;

  -- DDL has its own commit in MySQL. Stop the backend until this step succeeds.
  -- If interrupted before this ALTER, rerun this file to complete the migration.
  ALTER TABLE users
    MODIFY COLUMN user_number INT UNSIGNED NOT NULL AUTO_INCREMENT,
    ADD UNIQUE KEY uq_users_number (user_number);

  SET SESSION SQL_SAFE_UPDATES = v_safe_updates;
  SELECT 'User-code migration applied successfully.' AS message;
END$$

CALL sumithra_migrate_user_codes()$$
DROP PROCEDURE IF EXISTS sumithra_migrate_user_codes$$
DELIMITER ;

-- GREATEST avoids truncating U1000 or larger codes to three digits.
SELECT
  id,
  CONCAT('U', LPAD(CAST(user_number AS CHAR),
    GREATEST(3, CHAR_LENGTH(CAST(user_number AS CHAR))), '0')) AS user_code,
  full_name, username
FROM users
ORDER BY user_number;
