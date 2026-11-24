-- Run the whole file with root/admin Workbench after migrations 001-009.
-- Browser transfer records and existing balances are not imported or deleted.
USE sumithra_inventory;
CREATE TABLE IF NOT EXISTS stock_transfers (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  from_location_code VARCHAR(20) NOT NULL,
  from_location_name VARCHAR(120) NOT NULL,
  to_location_code VARCHAR(20) NOT NULL,
  to_location_name VARCHAR(120) NOT NULL,
  material_code VARCHAR(20) NOT NULL,
  material_name VARCHAR(120) NOT NULL,
  unit ENUM('m','pcs','rolls','kg','litres') NOT NULL,
  quantity DECIMAL(12,3) NOT NULL,
  sent_stock_version INT UNSIGNED NOT NULL,
  reason VARCHAR(500) NOT NULL,
  status ENUM('IN_TRANSIT','RECEIVED','ISSUE_REPORTED') NOT NULL DEFAULT 'IN_TRANSIT',
  sent_by VARCHAR(36) NOT NULL,
  sent_by_name VARCHAR(120) NOT NULL,
  sent_date DATE NOT NULL,
  sent_at DATETIME(3) NOT NULL,
  received_by VARCHAR(36) NULL,
  received_by_name VARCHAR(120) NULL,
  received_at DATETIME(3) NULL,
  issue_reason VARCHAR(500) NOT NULL DEFAULT '',
  issue_reported_by VARCHAR(36) NULL,
  issue_reported_by_name VARCHAR(120) NULL,
  issue_reported_at DATETIME(3) NULL,
  out_transaction_id INT UNSIGNED NOT NULL,
  in_transaction_id INT UNSIGNED NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  UNIQUE KEY uq_transfer_out_transaction (out_transaction_id),
  UNIQUE KEY uq_transfer_in_transaction (in_transaction_id),
  KEY idx_transfer_source (from_location_code, id),
  KEY idx_transfer_destination (to_location_code, id),
  KEY idx_transfer_status (status, id),
  CONSTRAINT fk_transfer_source FOREIGN KEY (from_location_code) REFERENCES locations(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_transfer_destination FOREIGN KEY (to_location_code) REFERENCES locations(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_transfer_material FOREIGN KEY (material_code) REFERENCES materials(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_transfer_sender FOREIGN KEY (sent_by) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_transfer_receiver FOREIGN KEY (received_by) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_transfer_issue_actor FOREIGN KEY (issue_reported_by) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_transfer_out_transaction FOREIGN KEY (out_transaction_id) REFERENCES stock_transactions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_transfer_in_transaction FOREIGN KEY (in_transaction_id) REFERENCES stock_transactions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_transfer_quantity CHECK (quantity > 0 AND sent_stock_version > 0 AND from_location_code <> to_location_code),
  CONSTRAINT chk_transfer_transactions CHECK (in_transaction_id IS NULL OR out_transaction_id <> in_transaction_id),
  CONSTRAINT chk_transfer_receipt CHECK (
    (status = 'RECEIVED' AND received_by IS NOT NULL AND received_by_name IS NOT NULL AND received_at IS NOT NULL AND in_transaction_id IS NOT NULL)
    OR (status IN ('IN_TRANSIT','ISSUE_REPORTED') AND received_by IS NULL AND received_by_name IS NULL AND received_at IS NULL AND in_transaction_id IS NULL)
  ),
  CONSTRAINT chk_transfer_issue CHECK (
    (status = 'IN_TRANSIT' AND issue_reason = '' AND issue_reported_by IS NULL AND issue_reported_by_name IS NULL AND issue_reported_at IS NULL)
    OR (status = 'ISSUE_REPORTED' AND CHAR_LENGTH(TRIM(issue_reason)) > 0 AND issue_reported_by IS NOT NULL AND issue_reported_by_name IS NOT NULL AND issue_reported_at IS NOT NULL)
    OR (status = 'RECEIVED' AND ((issue_reason = '' AND issue_reported_by IS NULL AND issue_reported_by_name IS NULL AND issue_reported_at IS NULL)
      OR (CHAR_LENGTH(TRIM(issue_reason)) > 0 AND issue_reported_by IS NOT NULL AND issue_reported_by_name IS NOT NULL AND issue_reported_at IS NOT NULL)))
  )
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS stock_transfer_operations (
  actor_id VARCHAR(36) NOT NULL,
  request_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  kind ENUM('SEND','RECEIVE','ISSUE') NOT NULL,
  transfer_id INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (actor_id, request_key),
  CONSTRAINT fk_transfer_op_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_transfer_op_transfer FOREIGN KEY (transfer_id) REFERENCES stock_transfers(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;
SELECT 'Transfer tables ready. Send deducts source; confirmed receipt adds destination; issues never move stock.' AS message;