-- Run the ENTIRE file using Workbench's root/admin connection.
-- This creates the catalog structure only. No sample categories are inserted.
-- Existing records are preserved; do not DROP a table to resolve a mismatch.
USE sumithra_inventory;

CREATE TABLE IF NOT EXISTS categories (
  code VARCHAR(20) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  default_unit ENUM('m', 'pcs', 'rolls', 'kg', 'litres') NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_categories_name (name)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

SHOW COLUMNS FROM categories;
SELECT COUNT(*) AS category_count FROM categories;
