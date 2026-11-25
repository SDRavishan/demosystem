-- Stop ALL backend/old mail workers before running this migration as root/admin.
-- Requires 001-011. Existing SMTP accepted records and stock data are preserved.
USE sumithra_inventory;
ALTER TABLE stock_alert_outbox MODIFY COLUMN status
  ENUM('PENDING','SENT','FAILED','PROCESSING','SKIPPED','QUEUED') NOT NULL DEFAULT 'PENDING';
CREATE TABLE IF NOT EXISTS stock_alert_digest_control (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  CONSTRAINT chk_digest_control CHECK (id = 1)
) ENGINE=InnoDB;
-- Coordination metadata, not demo inventory.
INSERT IGNORE INTO stock_alert_digest_control (id) VALUES (1);
CREATE TABLE IF NOT EXISTS stock_alert_email_digests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  recipient_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  window_start DATETIME(3) NOT NULL,
  window_end DATETIME(3) NOT NULL,
  status ENUM('PENDING','PROCESSING','SENT','FAILED','SKIPPED') NOT NULL DEFAULT 'PENDING',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  available_at DATETIME(3) NOT NULL,
  lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_expires_at DATETIME(3) NULL,
  last_error_code VARCHAR(64) NULL,
  smtp_message_id VARCHAR(255) NULL,
  sent_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  UNIQUE KEY uq_digest_recipient_window (recipient_email, window_start),
  KEY idx_digest_queue (status, available_at, id),
  CONSTRAINT chk_digest_window CHECK (window_end > window_start),
  CONSTRAINT chk_digest_lease CHECK ((lease_token IS NULL AND lease_expires_at IS NULL) OR (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS stock_alert_email_digest_items (
  digest_id BIGINT UNSIGNED NOT NULL,
  delivery_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (digest_id, delivery_id),
  UNIQUE KEY uq_digest_delivery (delivery_id),
  CONSTRAINT fk_digest_item_digest FOREIGN KEY (digest_id) REFERENCES stock_alert_email_digests(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_digest_item_delivery FOREIGN KEY (delivery_id) REFERENCES stock_alert_email_deliveries(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;
-- No active old worker may remain after upgrade. Reclaim only unmapped old jobs.
-- New digest jobs use QUEUED; no previously SENT/FAILED/SKIPPED row is reset.
UPDATE stock_alert_email_jobs j JOIN stock_alert_outbox o ON o.id = j.outbox_id
SET j.lease_expires_at = TIMESTAMPADD(SECOND, -1, UTC_TIMESTAMP(3)), j.updated_at = UTC_TIMESTAMP(3)
WHERE j.outbox_id > 0 AND o.status = 'PROCESSING' AND j.lease_token IS NOT NULL;
SELECT 'Digest queue ready. Default window is 300 seconds. Keep the old single-alert worker stopped.' AS message;