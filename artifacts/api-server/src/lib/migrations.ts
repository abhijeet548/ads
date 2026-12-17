import { pool } from "@workspace/db";
import { logger } from "./logger.js";
import { runAgenticMigrations } from "../agentic/migrations.js";

export async function runMigrations(): Promise<void> {
  try {
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS connected_accounts_user_platform_idx
      ON connected_accounts (user_id, platform);
    `);

    // OAuth authorization codes table (persisted to survive server restarts)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS oauth_codes (
        id SERIAL PRIMARY KEY,
        code VARCHAR(255) NOT NULL UNIQUE,
        user_id VARCHAR(36) NOT NULL,
        client_id VARCHAR(255) NOT NULL DEFAULT '',
        redirect_uri TEXT NOT NULL DEFAULT '',
        code_challenge VARCHAR(255) NOT NULL DEFAULT '',
        code_challenge_method VARCHAR(10) NOT NULL DEFAULT 'S256',
        expires_at TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT NOW() NOT NULL
      );
    `);

    // Session table for connect-pg-simple (bundled builds lack table.sql next to dist/index.mjs)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "session" (
        "sid" varchar NOT NULL COLLATE "default",
        "sess" json NOT NULL,
        "expire" timestamp(6) NOT NULL,
        CONSTRAINT "session_pkey" PRIMARY KEY ("sid") NOT DEFERRABLE INITIALLY IMMEDIATE
      );
      CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");
    `);

    // Ensure platform enum includes expanded platforms (Amazon, ChatGPT, Microsoft, Pinterest, X, Reddit)
    const newPlatforms = ["amazon_ads", "chatgpt_ads", "microsoft_ads", "pinterest_ads", "x_ads", "reddit_ads"];
    for (const p of newPlatforms) {
      await pool.query(`
        DO $$
        BEGIN
          ALTER TYPE platform ADD VALUE IF NOT EXISTS '${p}';
        EXCEPTION
          WHEN duplicate_object THEN null;
        END $$;
      `);
    }

    // Ensure new account identifier columns exist on connected_accounts
    await pool.query(`
      ALTER TABLE connected_accounts ADD COLUMN IF NOT EXISTS amazon_profile_id VARCHAR(100);
      ALTER TABLE connected_accounts ADD COLUMN IF NOT EXISTS microsoft_account_id VARCHAR(100);
      ALTER TABLE connected_accounts ADD COLUMN IF NOT EXISTS chatgpt_account_id VARCHAR(100);
    `);

    await runAgenticMigrations();

    logger.info("DB migrations applied");
  } catch (err) {
    logger.error({ err }, "DB migration failed");
    throw err;
  }
}
