-- Run with root/admin Workbench after 001-010, while backend is stopped.
USE sumithra_inventory;
-- Safe to repeat; existing statuses remain valid. Do not later narrow this ENUM.
ALTER TABLE stock_alert_outbox
  MODIFY COLUMN status ENUM('PENDING','SENT','FAILED','PROCESSING','SKIPPED') NOT NULL DEFAULT 'PENDING';
CREATE TABLE IF NOT EXISTS stock_alert_email_jobs (
  outbox_id INT UNSIGNED NOT NULL PRIMARY KEY,
  initialized BOOLEAN NOT NULL DEFAULT FALSE,
  lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_expires_at DATETIME(3) NULL,
  last_error_code VARCHAR(64) NULL,
  finished_at DATETIME(3) NULL,
  updated_at DATETIME(3) NOT NULL,
  CONSTRAINT fk_email_job_outbox FOREIGN KEY (outbox_id) REFERENCES stock_alert_outbox(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_email_job_lease CHECK ((lease_token IS NULL AND lease_expires_at IS NULL) OR (lease_token IS NOT NULL AND lease_expires_at IS NOT NULL))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS stock_alert_email_deliveries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  outbox_id INT UNSIGNED NOT NULL,
  recipient_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  status ENUM('PENDING','SENT','FAILED','SKIPPED') NOT NULL DEFAULT 'PENDING',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  available_at DATETIME(3) NOT NULL,
  last_error_code VARCHAR(64) NULL,
  smtp_message_id VARCHAR(255) NULL,
  sent_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  UNIQUE KEY uq_email_event_recipient (outbox_id, recipient_email),
  KEY idx_email_pending (outbox_id, status, available_at),
  CONSTRAINT fk_email_delivery_outbox FOREIGN KEY (outbox_id) REFERENCES stock_alert_outbox(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;
-- Old outbox defaults used the MySQL server's local clock. Stock history timestamps
-- were already explicitly UTC. Normalize only unclaimed legacy pending events.
UPDATE stock_alert_outbox o JOIN stock_transactions t ON t.id = o.transaction_id
LEFT JOIN stock_alert_email_jobs j ON j.outbox_id = o.id
SET o.created_at = t.created_at, o.available_at = t.created_at
WHERE o.id > 0 AND o.status = 'PENDING' AND j.outbox_id IS NULL;
SELECT 'Email queue ready. MAIL_ENABLED=false keeps actual delivery off until sender configuration is ready.' AS message;