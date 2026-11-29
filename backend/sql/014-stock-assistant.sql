-- Run with Workbench root/admin. No stock, user, history or mail data is changed.
USE sumithra_inventory;
CREATE TABLE IF NOT EXISTS stock_assistant_usage (
  bucket_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  used_count INT UNSIGNED NOT NULL DEFAULT 0,
  expires_at DATETIME(3) NOT NULL,
  KEY idx_assistant_usage_expiry (expires_at)
) ENGINE=InnoDB;
SELECT 'Assistant quota counters ready. No chat messages or model responses are stored here.' AS message;