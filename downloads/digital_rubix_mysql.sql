-- Digital Rubix — MySQL Schema
-- Import this via phpMyAdmin: Database → Import → Choose File
-- Compatible with MySQL 8.0+

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET foreign_key_checks = 0;

-- ─── Users ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `users` (
  `id`                  VARCHAR(36)  NOT NULL,
  `clerk_id`            VARCHAR(255) DEFAULT NULL UNIQUE,
  `email`               VARCHAR(255) NOT NULL UNIQUE,
  `name`                VARCHAR(255) DEFAULT NULL,
  `password_hash`       VARCHAR(255) DEFAULT NULL,
  `google_id`           VARCHAR(255) DEFAULT NULL UNIQUE,
  `facebook_id`         VARCHAR(255) DEFAULT NULL UNIQUE,
  `linkedin_id`         VARCHAR(255) DEFAULT NULL UNIQUE,
  `avatar_url`          VARCHAR(500) DEFAULT NULL,
  `plan`                ENUM('free','plus','pro','max') NOT NULL DEFAULT 'free',
  `tool_calls_used`     INT NOT NULL DEFAULT 0,
  `tool_calls_reset_at` DATETIME     DEFAULT NULL,
  `default_account_ids` JSON         DEFAULT NULL,
  `created_at`          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─── Connected Accounts ───────────────────────────────────
CREATE TABLE IF NOT EXISTS `connected_accounts` (
  `id`                    INT          NOT NULL AUTO_INCREMENT,
  `user_id`               VARCHAR(36)  NOT NULL,
  `platform`              ENUM('google_ads','meta_ads','linkedin_ads','tiktok_ads') NOT NULL,
  `account_id`            VARCHAR(255) NOT NULL,
  `account_name`          VARCHAR(255) DEFAULT NULL,
  `access_token`          TEXT         NOT NULL,
  `refresh_token`         TEXT         DEFAULT NULL,
  `token_expires_at`      DATETIME     DEFAULT NULL,
  `scopes`                TEXT         DEFAULT NULL,
  `metadata`              JSON         DEFAULT NULL,
  `google_customer_id`    VARCHAR(50)  DEFAULT NULL,
  `meta_account_id`       VARCHAR(100) DEFAULT NULL,
  `tiktok_advertiser_id`  VARCHAR(100) DEFAULT NULL,
  `linkedin_account_urn`  VARCHAR(200) DEFAULT NULL,
  `created_at`            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_user_platform` (`user_id`, `platform`),
  KEY `idx_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─── API Keys ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `api_keys` (
  `id`           INT          NOT NULL AUTO_INCREMENT,
  `user_id`      VARCHAR(36)  NOT NULL,
  `key_hash`     VARCHAR(255) NOT NULL UNIQUE,
  `key_prefix`   VARCHAR(12)  NOT NULL,
  `name`         VARCHAR(255) DEFAULT 'Default Key',
  `last_used_at` DATETIME     DEFAULT NULL,
  `created_at`   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─── Tool Calls ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `tool_calls` (
  `id`               INT          NOT NULL AUTO_INCREMENT,
  `user_id`          VARCHAR(36)  NOT NULL,
  `api_key_id`       INT          DEFAULT NULL,
  `tool_name`        VARCHAR(255) NOT NULL,
  `platform`         VARCHAR(50)  DEFAULT NULL,
  `status`           ENUM('success','error','rate_limited') NOT NULL DEFAULT 'success',
  `duration_ms`      INT          DEFAULT NULL,
  `request_payload`  JSON         DEFAULT NULL,
  `response_payload` JSON         DEFAULT NULL,
  `created_at`       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`),
  KEY `idx_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─── Subscriptions ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `subscriptions` (
  `id`                      INT          NOT NULL AUTO_INCREMENT,
  `user_id`                 VARCHAR(36)  NOT NULL UNIQUE,
  `stripe_customer_id`      VARCHAR(255) DEFAULT NULL,
  `stripe_subscription_id`  VARCHAR(255) DEFAULT NULL,
  `plan`                    VARCHAR(20)  NOT NULL DEFAULT 'free',
  `status`                  ENUM('active','canceled','past_due','trialing') NOT NULL DEFAULT 'active',
  `current_period_start`    DATETIME     DEFAULT NULL,
  `current_period_end`      DATETIME     DEFAULT NULL,
  `created_at`              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─── Assets ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS `assets` (
  `id`          INT           NOT NULL AUTO_INCREMENT,
  `user_id`     VARCHAR(36)   NOT NULL,
  `platform`    VARCHAR(50)   NOT NULL,
  `asset_type`  VARCHAR(20)   NOT NULL,
  `external_id` VARCHAR(500)  DEFAULT NULL,
  `public_url`  VARCHAR(1000) DEFAULT NULL,
  `name`        VARCHAR(255)  DEFAULT NULL,
  `created_at`  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─── Campaign Drafts ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS `campaign_drafts` (
  `id`             INT         NOT NULL AUTO_INCREMENT,
  `user_id`        VARCHAR(36) NOT NULL,
  `platform`       VARCHAR(50) NOT NULL,
  `step_completed` VARCHAR(100) DEFAULT NULL,
  `draft_data`     JSON         DEFAULT NULL,
  `status`         ENUM('draft','live','failed') NOT NULL DEFAULT 'draft',
  `created_at`     DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`     DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─── Platform Settings ────────────────────────────────────
CREATE TABLE IF NOT EXISTS `platform_settings` (
  `key`        VARCHAR(100) NOT NULL,
  `value`      TEXT         NOT NULL,
  `updated_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ─── Sessions (express-session / express-mysql-session) ───
CREATE TABLE IF NOT EXISTS `sessions` (
  `session_id` VARCHAR(128) NOT NULL,
  `expires`    INT          UNSIGNED NOT NULL,
  `data`       MEDIUMTEXT,
  PRIMARY KEY (`session_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET foreign_key_checks = 1;

-- ─── Done ─────────────────────────────────────────────────
-- All 8 tables created. Now go to your .env and set:
-- DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
