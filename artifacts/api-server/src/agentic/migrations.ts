import { pool } from "@workspace/db";

/**
 * Idempotent DDL for the agentic engine, applied at startup (mirrors lib/db/src/schema/agentic.ts
 * so the app works even if `pnpm db:push` hasn't been run).
 */
export async function runAgenticMigrations(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS agent_playbooks (
      id SERIAL PRIMARY KEY,
      key VARCHAR(80) NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      owner_user_id VARCHAR(36),
      platform VARCHAR(30) NOT NULL,
      campaign_type VARCHAR(50) NOT NULL,
      name VARCHAR(200) NOT NULL,
      definition JSON NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS agent_playbooks_key_owner_version
      ON agent_playbooks (key, owner_user_id, version);

    CREATE TABLE IF NOT EXISTS agent_batches (
      id VARCHAR(36) PRIMARY KEY,
      user_id VARCHAR(36) NOT NULL,
      name VARCHAR(200) NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'running',
      total_runs INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS agent_batches_user_idx ON agent_batches (user_id);

    CREATE TABLE IF NOT EXISTS agent_runs (
      id VARCHAR(36) PRIMARY KEY,
      batch_id VARCHAR(36),
      user_id VARCHAR(36) NOT NULL,
      kind VARCHAR(20) NOT NULL DEFAULT 'create',
      platform VARCHAR(30) NOT NULL,
      campaign_type VARCHAR(50) NOT NULL,
      playbook_id INTEGER NOT NULL,
      ad_account_id VARCHAR(100),
      status VARCHAR(30) NOT NULL DEFAULT 'queued',
      stage VARCHAR(30) NOT NULL DEFAULT 'strategize',
      brief JSON NOT NULL,
      strategy JSON,
      research JSON,
      spec JSON,
      validation JSON,
      created_entities JSON,
      source_campaign_id VARCHAR(100),
      error TEXT,
      review_notes TEXT,
      llm_cost_micros INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS agent_runs_user_status_idx ON agent_runs (user_id, status);
    CREATE INDEX IF NOT EXISTS agent_runs_batch_idx ON agent_runs (batch_id);

    CREATE TABLE IF NOT EXISTS agent_run_events (
      id SERIAL PRIMARY KEY,
      run_id VARCHAR(36) NOT NULL,
      stage VARCHAR(30) NOT NULL,
      type VARCHAR(30) NOT NULL,
      message TEXT NOT NULL,
      data JSON,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS agent_run_events_run_idx ON agent_run_events (run_id);

    CREATE TABLE IF NOT EXISTS agent_jobs (
      id SERIAL PRIMARY KEY,
      run_id VARCHAR(36) NOT NULL,
      stage VARCHAR(30) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      group_key VARCHAR(150),
      priority INTEGER NOT NULL DEFAULT 100,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      run_after TIMESTAMP NOT NULL DEFAULT NOW(),
      locked_by VARCHAR(100),
      locked_at TIMESTAMP,
      approval_id INTEGER,
      last_error TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS agent_jobs_claim_idx ON agent_jobs (status, run_after, priority);

    CREATE TABLE IF NOT EXISTS agent_approvals (
      id SERIAL PRIMARY KEY,
      run_id VARCHAR(36) NOT NULL,
      action VARCHAR(30) NOT NULL,
      decision VARCHAR(20) NOT NULL,
      reviewer_user_id VARCHAR(36) NOT NULL,
      notes TEXT,
      payload JSON,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS agent_approvals_run_idx ON agent_approvals (run_id);

    ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS drift_at TIMESTAMP;
    ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS drift JSON;
    ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS synced_at TIMESTAMP;

    CREATE TABLE IF NOT EXISTS knowledge_items (
      id SERIAL PRIMARY KEY,
      owner_user_id VARCHAR(36),
      dataset VARCHAR(50) NOT NULL,
      scope VARCHAR(80) NOT NULL DEFAULT 'all',
      title VARCHAR(200) NOT NULL,
      content TEXT NOT NULL,
      data JSON,
      status VARCHAR(20) NOT NULL DEFAULT 'proposed',
      source VARCHAR(300) NOT NULL,
      evidence JSON,
      proposed_for VARCHAR(10),
      decided_by VARCHAR(36),
      decided_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS knowledge_items_status_idx ON knowledge_items (status, dataset);

    CREATE TABLE IF NOT EXISTS brain_tasks (
      id SERIAL PRIMARY KEY,
      user_id VARCHAR(36) NOT NULL,
      run_id VARCHAR(36),
      stage VARCHAR(60) NOT NULL,
      kind VARCHAR(30) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      system TEXT NOT NULL,
      prompt TEXT NOT NULL,
      output_guide TEXT NOT NULL,
      result JSON,
      errors JSON,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS brain_tasks_open_idx ON brain_tasks (user_id, status, id);

    CREATE TABLE IF NOT EXISTS llm_keys (
      id SERIAL PRIMARY KEY,
      owner_user_id VARCHAR(36),
      provider VARCHAR(20) NOT NULL,
      label VARCHAR(100) NOT NULL,
      encrypted_key TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 100,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      cooldown_until TIMESTAMP,
      last_error TEXT,
      requests_total INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
  `);

  // Panel assistant (chat) + team members — mirrors lib/db/src/schema/chat.ts and users.team_*.
  await pool.query(`
    ALTER TABLE users ADD COLUMN IF NOT EXISTS team_owner_id VARCHAR(36);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS team_role VARCHAR(20);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions JSON;

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id VARCHAR(36) PRIMARY KEY,
      user_id VARCHAR(36) NOT NULL,
      title VARCHAR(200) NOT NULL DEFAULT 'New chat',
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS chat_sessions_user_idx ON chat_sessions (user_id, updated_at);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id SERIAL PRIMARY KEY,
      session_id VARCHAR(36) NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role VARCHAR(16) NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      attachments JSON DEFAULT '[]',
      api_messages JSON DEFAULT '[]',
      meta JSON DEFAULT '{}',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS chat_messages_session_idx ON chat_messages (session_id, id);

    CREATE TABLE IF NOT EXISTS claude_links (
      user_id VARCHAR(36) PRIMARY KEY,
      encrypted_token TEXT NOT NULL,
      hint VARCHAR(40) NOT NULL DEFAULT '',
      last_error VARCHAR(300),
      last_used_at TIMESTAMP,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS login_events (
      id SERIAL PRIMARY KEY,
      user_id VARCHAR(36),
      email VARCHAR(255) NOT NULL DEFAULT '',
      method VARCHAR(30) NOT NULL,
      success INTEGER NOT NULL,
      ip VARCHAR(64),
      user_agent VARCHAR(300),
      detail VARCHAR(200),
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS login_events_user_idx ON login_events (user_id, id);

    CREATE TABLE IF NOT EXISTS chat_files (
      id VARCHAR(36) PRIMARY KEY,
      user_id VARCHAR(36) NOT NULL,
      name VARCHAR(255) NOT NULL,
      mime VARCHAR(120) NOT NULL,
      size INTEGER NOT NULL,
      stored_name VARCHAR(80) NOT NULL,
      public_url VARCHAR(500),
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    ALTER TABLE chat_files ADD COLUMN IF NOT EXISTS project VARCHAR(120);
    ALTER TABLE chat_files ADD COLUMN IF NOT EXISTS session_id VARCHAR(36);
    -- Speed: indexes for the lists the panel loads most (campaign lists, files, admin activity log).
    CREATE INDEX IF NOT EXISTS agent_runs_user_updated_idx ON agent_runs (user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS chat_files_user_created_idx ON chat_files (user_id, created_at DESC);
    ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS chat_session_id VARCHAR(36);
    CREATE INDEX IF NOT EXISTS agent_runs_chat_idx ON agent_runs (chat_session_id) WHERE chat_session_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS tool_calls_created_idx ON tool_calls (created_at DESC);
    CREATE INDEX IF NOT EXISTS tool_calls_user_created_idx ON tool_calls (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS user_skills_user_idx ON user_skills (user_id);
    -- Team access per person + activity log (Team page).
    ALTER TABLE users ADD COLUMN IF NOT EXISTS access JSON;
    CREATE TABLE IF NOT EXISTS activity_log (
      id SERIAL PRIMARY KEY,
      workspace_id VARCHAR(36) NOT NULL,
      actor_id VARCHAR(36),
      actor_email VARCHAR(255),
      kind VARCHAR(20) NOT NULL,
      action VARCHAR(200) NOT NULL,
      target VARCHAR(300),
      ok INTEGER NOT NULL DEFAULT 1,
      via VARCHAR(20),
      ip VARCHAR(64),
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS activity_log_ws_idx ON activity_log (workspace_id, id);
    CREATE INDEX IF NOT EXISTS activity_log_actor_idx ON activity_log (actor_id, id);
  `);
}
