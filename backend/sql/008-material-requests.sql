-- Run the whole file with root/admin Workbench after migrations 001-007.
-- No browser records or demo requests are imported or deleted.
USE sumithra_inventory;

CREATE TABLE IF NOT EXISTS material_requests (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  requested_by VARCHAR(36) NOT NULL,
  requested_by_name VARCHAR(120) NOT NULL,
  location_code VARCHAR(20) NOT NULL,
  location_name VARCHAR(120) NOT NULL,
  material_code VARCHAR(20) NOT NULL,
  material_name VARCHAR(120) NOT NULL,
  quantity DECIMAL(12,3) NOT NULL,
  unit ENUM('m','pcs','rolls','kg','litres') NOT NULL,
  required_date DATE NOT NULL,
  reason VARCHAR(500) NOT NULL,
  status ENUM('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  submitted_date DATE NOT NULL,
  created_at DATETIME(3) NOT NULL,
  reviewed_by VARCHAR(36) NULL,
  reviewed_by_name VARCHAR(120) NULL,
  reviewed_at DATETIME(3) NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  KEY idx_material_request_store (location_code, id),
  KEY idx_material_request_owner (requested_by, location_code, id),
  KEY idx_material_request_status (location_code, status, id),
  CONSTRAINT fk_material_request_owner FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_material_request_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_material_request_location FOREIGN KEY (location_code) REFERENCES locations(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_material_request_material FOREIGN KEY (material_code) REFERENCES materials(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_material_request_quantity CHECK (quantity > 0),
  CONSTRAINT chk_material_request_dates CHECK (required_date >= submitted_date),
  CONSTRAINT chk_material_request_review CHECK (
    (status = 'PENDING' AND reviewed_by IS NULL AND reviewed_by_name IS NULL AND reviewed_at IS NULL)
    OR (status IN ('APPROVED','REJECTED') AND reviewed_by IS NOT NULL AND reviewed_by_name IS NOT NULL AND reviewed_at IS NOT NULL)
  )
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS material_request_operations (
  actor_id VARCHAR(36) NOT NULL,
  request_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  kind ENUM('CREATE','REVIEW') NOT NULL,
  material_request_id INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (actor_id, request_key),
  CONSTRAINT fk_material_request_op_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_material_request_op_request FOREIGN KEY (material_request_id) REFERENCES material_requests(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

SELECT 'Material request tables ready. Approval changes status only; issue stock separately via Stock Out.' AS message;
