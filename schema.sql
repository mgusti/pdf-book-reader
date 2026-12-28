CREATE DATABASE IF NOT EXISTS pdf_book_reader
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE pdf_book_reader;

CREATE TABLE IF NOT EXISTS books (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  filename VARCHAR(255) NULL DEFAULT NULL,
  original_name VARCHAR(255) NULL DEFAULT NULL,
  file_size BIGINT NOT NULL DEFAULT 0,
  total_pages INT NOT NULL DEFAULT 0,
  last_page INT NOT NULL DEFAULT 1,
  view_mode ENUM('portrait', 'landscape') NOT NULL DEFAULT 'landscape',
  zoom_mode ENUM('fit-screen', 'fit-width', 'custom') NOT NULL DEFAULT 'fit-screen',
  zoom_level DECIMAL(4,2) NOT NULL DEFAULT 1.00,
  video_url VARCHAR(1000) NULL DEFAULT NULL,
  video_studied_at TIMESTAMP NULL DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_read_at TIMESTAMP NULL DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS book_parts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  book_id INT NOT NULL,
  filename VARCHAR(255) NOT NULL UNIQUE,
  original_name VARCHAR(255) NOT NULL,
  file_size BIGINT NOT NULL DEFAULT 0,
  total_pages INT NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_book_parts_book
    FOREIGN KEY (book_id) REFERENCES books(id)
    ON DELETE CASCADE,
  KEY idx_book_parts_book_order (book_id, sort_order, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bookmarks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  book_id INT NOT NULL,
  page_number INT NOT NULL,
  label VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_bookmarks_book
    FOREIGN KEY (book_id) REFERENCES books(id)
    ON DELETE CASCADE,
  UNIQUE KEY uq_book_page (book_id, page_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
