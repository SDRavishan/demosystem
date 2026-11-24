-- Run this whole file with Workbench root/admin after migrations 001-008.
-- No stock balances or browser requests are imported/deleted.
USE sumithra_inventory;
CREATE TABLE IF NOT EXISTS stock_adjustment_requests (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  requested_by VARCHAR(36) NOT NULL,
  requested_by_name VARCHAR(120) NOT NULL,
  location_code VARCHAR(20) NOT NULL,
  location_name VARCHAR(120) NOT NULL,
  material_code VARCHAR(20) NOT NULL,
  material_name VARCHAR(120) NOT NULL,
  unit ENUM('m','pcs','rolls','kg','litres') NOT NULL,
  system_quantity DECIMAL(12,3) NOT NULL,
  physical_quantity DECIMAL(12,3) NOT NULL,
  stock_version INT UNSIGNED NOT NULL,
  reason VARCHAR(500) NOT NULL,
  status ENUM('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  pending_slot TINYINT GENERATED ALWAYS AS (CASE WHEN status = 'PENDING' THEN 1 ELSE NULL END) STORED,
  submitted_date DATE NOT NULL,
  created_at DATETIME(3) NOT NULL,
  reviewed_by VARCHAR(36) NULL,
  reviewed_by_name VARCHAR(120) NULL,
  reviewed_at DATETIME(3) NULL,
  rejection_reason VARCHAR(500) NOT NULL DEFAULT '',
  applied_transaction_id INT UNSIGNED NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  UNIQUE KEY uq_pending_adjustment (location_code, material_code, pending_slot),
  UNIQUE KEY uq_adjustment_transaction (applied_transaction_id),
  KEY idx_adjustment_owner (requested_by, location_code, id),
  KEY idx_adjustment_location (location_code, id),
  CONSTRAINT fk_adjustment_owner FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_adjustment_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_adjustment_location FOREIGN KEY (location_code) REFERENCES locations(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_adjustment_material FOREIGN KEY (material_code) REFERENCES materials(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_adjustment_stock FOREIGN KEY (location_code, material_code) REFERENCES warehouse_stock(location_code, material_code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_adjustment_transaction FOREIGN KEY (applied_transaction_id) REFERENCES stock_transactions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_adjustment_quantities CHECK (system_quantity >= 0 AND physical_quantity >= 0 AND system_quantity <> physical_quantity AND stock_version > 0),
  CONSTRAINT chk_adjustment_review CHECK (
    (status = 'PENDING' AND reviewed_by IS NULL AND reviewed_by_name IS NULL AND reviewed_at IS NULL AND applied_transaction_id IS NULL AND rejection_reason = '')
    OR (status = 'APPROVED' AND reviewed_by IS NOT NULL AND reviewed_by_name IS NOT NULL AND reviewed_at IS NOT NULL AND applied_transaction_id IS NOT NULL AND rejection_reason = '')
    OR (status = 'REJECTED' AND reviewed_by IS NOT NULL AND reviewed_by_name IS NOT NULL AND reviewed_at IS NOT NULL AND applied_transaction_id IS NULL AND CHAR_LENGTH(TRIM(rejection_reason)) > 0)
  )
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS stock_adjustment_operations (
  actor_id VARCHAR(36) NOT NULL,
  request_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  kind ENUM('CREATE','REVIEW') NOT NULL,
  adjustment_id INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (actor_id, request_key),
  CONSTRAINT fk_adjustment_op_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_adjustment_op_request FOREIGN KEY (adjustment_id) REFERENCES stock_adjustment_requests(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;
SELECT 'Stock adjustment tables ready. Approval applies a version-checked stock change and one history record.' AS message;
