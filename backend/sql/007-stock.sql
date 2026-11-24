-- Run the WHOLE file with Workbench's root/admin connection, after 001-006.
-- No demo rows, opening balances or browser data are imported.
USE sumithra_inventory;

CREATE TABLE IF NOT EXISTS warehouse_stock (
  location_code VARCHAR(20) NOT NULL,
  material_code VARCHAR(20) NOT NULL,
  quantity DECIMAL(12,3) NOT NULL DEFAULT 0,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  low_alert_open BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (location_code, material_code),
  CONSTRAINT fk_stock_location FOREIGN KEY (location_code) REFERENCES locations(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_stock_material FOREIGN KEY (material_code) REFERENCES materials(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_stock_quantity CHECK (quantity >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS stock_transactions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  transaction_date DATE NOT NULL,
  type ENUM('STOCK_IN','STOCK_OUT','ADJUSTMENT','TRANSFER_OUT','TRANSFER_IN') NOT NULL,
  location_code VARCHAR(20) NOT NULL,
  material_code VARCHAR(20) NOT NULL,
  material_name VARCHAR(120) NOT NULL,
  quantity DECIMAL(12,3) NOT NULL,
  unit ENUM('m','pcs','rolls','kg','litres') NOT NULL,
  previous_quantity DECIMAL(12,3) NOT NULL,
  new_quantity DECIMAL(12,3) NOT NULL,
  performed_by VARCHAR(36) NOT NULL,
  performed_by_name VARCHAR(120) NOT NULL,
  notes VARCHAR(200) NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_stock_history_location (location_code, id),
  KEY idx_stock_history_material (material_code, id),
  KEY idx_stock_history_date (transaction_date, id),
  CONSTRAINT fk_stock_history_location FOREIGN KEY (location_code) REFERENCES locations(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_stock_history_material FOREIGN KEY (material_code) REFERENCES materials(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_stock_history_user FOREIGN KEY (performed_by) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_stock_history_quantity CHECK (quantity > 0 AND previous_quantity >= 0 AND new_quantity >= 0 AND quantity = ABS(new_quantity - previous_quantity))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS stock_operations (
  actor_id VARCHAR(36) NOT NULL,
  request_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  response_json JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (actor_id, request_key),
  CONSTRAINT fk_stock_operation_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

-- Durable notification events only. No mail worker/delivery is installed yet.
CREATE TABLE IF NOT EXISTS stock_alert_outbox (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  transaction_id INT UNSIGNED NOT NULL,
  payload_json JSON NOT NULL,
  status ENUM('PENDING','SENT','FAILED') NOT NULL DEFAULT 'PENDING',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  available_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_stock_alert_transaction (transaction_id),
  KEY idx_stock_alert_pending (status, available_at, id),
  CONSTRAINT fk_stock_alert_transaction FOREIGN KEY (transaction_id) REFERENCES stock_transactions(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

SELECT 'Stock tables ready. Existing browser ledger has not been imported or deleted.' AS message;
