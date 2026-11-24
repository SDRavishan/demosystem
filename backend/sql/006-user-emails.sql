-- Run this entire file using the Workbench root/admin connection.
-- Existing users/passwords/sessions stay intact. Missing emails remain NULL.
USE sumithra_inventory;

DELIMITER $$
DROP PROCEDURE IF EXISTS sumithra_add_user_email$$
CREATE PROCEDURE sumithra_add_user_email()
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'email'
  ) THEN
    ALTER TABLE users ADD COLUMN email VARCHAR(254) NULL AFTER username;
  END IF;
  SELECT 'User email field is ready. Add real addresses through User Management.' AS message;
END$$
CALL sumithra_add_user_email()$$
DROP PROCEDURE IF EXISTS sumithra_add_user_email$$
DELIMITER ;

SELECT id, username, role, assigned_location, email FROM users ORDER BY created_at;
