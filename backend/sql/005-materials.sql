-- Run the WHOLE file with Workbench's root/admin connection after 004-categories.sql.
-- Creates the material catalog only: no demo materials or stock quantities.
-- Existing compatible data is preserved. Do not DROP tables to fix a mismatch.
USE sumithra_inventory;

CREATE TABLE IF NOT EXISTS materials (
  code VARCHAR(20) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  category_code VARCHAR(20) NOT NULL,
  unit ENUM('m', 'pcs', 'rolls', 'kg', 'litres') NOT NULL,
  minimum_stock DECIMAL(12,3) NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY idx_materials_category (category_code),
  CONSTRAINT fk_materials_category FOREIGN KEY (category_code)
    REFERENCES categories(code) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT chk_materials_minimum_stock CHECK (minimum_stock > 0)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

SHOW COLUMNS FROM materials;
SELECT COUNT(*) AS material_count FROM materials;
