-- Root/admin connection, after 001-012. No stock/catalog data is changed.
USE sumithra_inventory;
CREATE TABLE IF NOT EXISTS report_snapshots (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  actor_role ENUM('ADMIN','STORE_MANAGER') NOT NULL,
  location_code VARCHAR(20) NULL,
  report_type ENUM('STOCK','TRANSACTIONS','REQUESTS','ADJUSTMENTS','TRANSFERS') NOT NULL,
  filters_json JSON NOT NULL,
  report_json JSON NOT NULL,
  row_count INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  KEY idx_report_owner_created (user_id, created_at, id),
  KEY idx_report_expiry (expires_at),
  CONSTRAINT fk_report_owner FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_report_location FOREIGN KEY (location_code) REFERENCES locations(code) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT chk_report_scope CHECK ((actor_role = 'ADMIN' AND location_code IS NULL) OR (actor_role = 'STORE_MANAGER' AND location_code IS NOT NULL)),
  CONSTRAINT chk_report_expiry CHECK (expires_at > created_at)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
SELECT 'Report snapshots ready. Existing stock, requests, users and mail queues are preserved.' AS message;
