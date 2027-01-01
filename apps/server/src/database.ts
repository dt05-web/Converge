import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { mkdir } from 'node:fs/promises';
import type { Config } from './config.js';
import { projectFields, projectId } from './assistant/project-key.js';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

const schema = `
CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY, email text NOT NULL UNIQUE, name text NOT NULL,
  password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE TABLE IF NOT EXISTS call_devices (
  id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS documents (
  id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS document_members (
  document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','editor','viewer')),
  PRIMARY KEY(document_id,user_id)
);
CREATE TABLE IF NOT EXISTS branches (
  id text PRIMARY KEY, document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  name text NOT NULL, is_main boolean NOT NULL DEFAULT false,
  parent_branch_id text REFERENCES branches(id) ON DELETE SET NULL,
  state bytea NOT NULL, base_state bytea NOT NULL, revision integer NOT NULL DEFAULT 0,
  created_by text NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(document_id,name)
);
CREATE INDEX IF NOT EXISTS branches_document_idx ON branches(document_id);
CREATE TABLE IF NOT EXISTS document_updates (
  id text PRIMARY KEY, branch_id text NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  actor_id text NOT NULL REFERENCES users(id), update_data bytea NOT NULL,
  revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS updates_branch_idx ON document_updates(branch_id,revision);
CREATE TABLE IF NOT EXISTS document_snapshots (
  id text PRIMARY KEY, branch_id text NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  state bytea NOT NULL, revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS merge_requests (
  id text PRIMARY KEY, document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  source_branch_id text NOT NULL REFERENCES branches(id), target_branch_id text NOT NULL REFERENCES branches(id),
  base_state bytea NOT NULL, source_revision integer NOT NULL, target_revision integer NOT NULL,
  title text NOT NULL, author_id text NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','merged','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(), merged_at timestamptz, accepted_revision integer
);
CREATE TABLE IF NOT EXISTS sync_audit (
  id text PRIMARY KEY, document_id text REFERENCES documents(id) ON DELETE CASCADE,
  branch_id text REFERENCES branches(id) ON DELETE CASCADE,
  actor_id text REFERENCES users(id), event_type text NOT NULL, payload jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO schema_migrations(version) VALUES(1) ON CONFLICT DO NOTHING;
`;

const chatMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS chat_messages (
  id text PRIMARY KEY,
  document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id),
  client_message_id text NOT NULL,
  body text NOT NULL CHECK (char_length(btrim(body))>0 AND char_length(body)<=2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(document_id,user_id,client_message_id)
);
CREATE INDEX IF NOT EXISTS chat_document_history_idx ON chat_messages(document_id,created_at DESC,id DESC);
INSERT INTO schema_migrations(version) VALUES(2) ON CONFLICT DO NOTHING;
COMMIT;
`;

const messagingMigration = `
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS recipient_id text REFERENCES users(id);
CREATE INDEX IF NOT EXISTS chat_direct_history_idx ON chat_messages(document_id,user_id,recipient_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS chat_reads (
  document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_key text NOT NULL,
  last_message_id text REFERENCES chat_messages(id) ON DELETE SET NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(document_id,user_id,channel_key)
);
INSERT INTO schema_migrations(version) VALUES(3) ON CONFLICT DO NOTHING;
COMMIT;
`;

const reviewMigration = `
BEGIN;
ALTER TABLE document_snapshots ADD COLUMN IF NOT EXISTS name text;
ALTER TABLE document_snapshots ADD COLUMN IF NOT EXISTS actor_id text REFERENCES users(id);
ALTER TABLE document_snapshots ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'automatic';
CREATE INDEX IF NOT EXISTS snapshots_branch_history_idx ON document_snapshots(branch_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS review_comments (
  id text PRIMARY KEY, branch_id text NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  author_id text NOT NULL REFERENCES users(id), body text NOT NULL,
  anchor jsonb, resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS review_comments_branch_idx ON review_comments(branch_id,created_at,id);
CREATE TABLE IF NOT EXISTS review_comment_replies (
  id text PRIMARY KEY, comment_id text NOT NULL REFERENCES review_comments(id) ON DELETE CASCADE,
  author_id text NOT NULL REFERENCES users(id), body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS review_suggestions (
  id text PRIMARY KEY, branch_id text NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  author_id text NOT NULL REFERENCES users(id), title text NOT NULL,
  base_revision integer NOT NULL, base_state bytea NOT NULL, proposed_content jsonb NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz,
  reviewed_by text REFERENCES users(id), accepted_revision integer
);
CREATE INDEX IF NOT EXISTS review_suggestions_branch_idx ON review_suggestions(branch_id,created_at DESC,id DESC);
INSERT INTO document_snapshots(id,branch_id,state,revision,name,actor_id,kind)
 SELECT 'initial:'||b.id,b.id,b.base_state,0,'Bản đầu tiên',b.created_by,'initial'
 FROM branches b WHERE NOT EXISTS (SELECT 1 FROM document_snapshots s WHERE s.branch_id=b.id AND s.revision=0);
INSERT INTO schema_migrations(version) VALUES(4) ON CONFLICT DO NOTHING;
COMMIT;
`;

const recoveryMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS recovery_reviews (
  id text PRIMARY KEY, branch_id text NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  actor_id text NOT NULL REFERENCES users(id), revision integer NOT NULL,
  items jsonb NOT NULL DEFAULT '[]', resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz,
  resolved_by text REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS recovery_reviews_branch_idx ON recovery_reviews(branch_id,resolved,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS recovery_notifications (
  recovery_id text NOT NULL REFERENCES recovery_reviews(id) ON DELETE CASCADE,
  recipient_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at timestamptz,
  PRIMARY KEY (recovery_id,recipient_id)
);
CREATE INDEX IF NOT EXISTS recovery_notifications_unread_idx ON recovery_notifications(recipient_id) WHERE read_at IS NULL;
INSERT INTO schema_migrations(version) VALUES(5) ON CONFLICT DO NOTHING;
COMMIT;
`;

const suggestionReceiptMigration = `
BEGIN;
ALTER TABLE review_suggestions ADD COLUMN IF NOT EXISTS client_request_id text;
CREATE UNIQUE INDEX IF NOT EXISTS review_suggestions_receipt_idx
 ON review_suggestions(branch_id,author_id,client_request_id) WHERE client_request_id IS NOT NULL;
INSERT INTO schema_migrations(version) VALUES(6) ON CONFLICT DO NOTHING;
COMMIT;
`;

// Sequence allocation takes a row lock per conversation until the insert commits.
// A sequence/identity assigned without that lock could become visible out of order.
const chatDeliveryMigration = `
BEGIN;
CREATE OR REPLACE FUNCTION chat_conversation_key(sender text, recipient text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN recipient IS NULL THEN 'group'
              ELSE 'dm:' || least(sender,recipient) || ':' || greatest(sender,recipient) END
$$;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS conversation_key text
 GENERATED ALWAYS AS (chat_conversation_key(user_id,recipient_id)) STORED;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS channel_sequence bigint;
ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS reply_to_id text REFERENCES chat_messages(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS chat_channel_sequences (
 document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
 conversation_key text NOT NULL, last_sequence bigint NOT NULL,
 PRIMARY KEY (document_id,conversation_key)
);
WITH numbered AS (
 SELECT id,row_number() OVER (PARTITION BY document_id,conversation_key ORDER BY created_at,id) AS position
 FROM chat_messages WHERE channel_sequence IS NULL
)
UPDATE chat_messages m SET channel_sequence=n.position FROM numbered n WHERE n.id=m.id;
INSERT INTO chat_channel_sequences (document_id,conversation_key,last_sequence)
 SELECT document_id,conversation_key,max(channel_sequence) FROM chat_messages
 WHERE NOT EXISTS (SELECT 1 FROM schema_migrations WHERE version=7)
 GROUP BY document_id,conversation_key
 ON CONFLICT (document_id,conversation_key) DO NOTHING;
ALTER TABLE chat_messages ALTER COLUMN channel_sequence SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chat_channel_order_idx ON chat_messages(document_id,conversation_key,channel_sequence);
CREATE OR REPLACE FUNCTION assign_chat_sequence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO chat_channel_sequences(document_id,conversation_key,last_sequence)
 VALUES(NEW.document_id,chat_conversation_key(NEW.user_id,NEW.recipient_id),1)
 ON CONFLICT(document_id,conversation_key) DO UPDATE SET last_sequence=chat_channel_sequences.last_sequence+1
 RETURNING last_sequence INTO NEW.channel_sequence;
 RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS assign_chat_sequence ON chat_messages;
CREATE TRIGGER assign_chat_sequence BEFORE INSERT ON chat_messages
 FOR EACH ROW EXECUTE FUNCTION assign_chat_sequence();
INSERT INTO schema_migrations(version) VALUES(7) ON CONFLICT DO NOTHING;
COMMIT;
`;

const emailVerificationMigration = `
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
CREATE TABLE IF NOT EXISTS email_challenges (
  token_hash text PRIMARY KEY, email text NOT NULL, purpose text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), minute_slot bigint NOT NULL,
  UNIQUE(email, purpose, minute_slot)
);
CREATE INDEX IF NOT EXISTS email_challenges_created_idx ON email_challenges(created_at);
INSERT INTO schema_migrations(version) VALUES(8) ON CONFLICT DO NOTHING;
COMMIT;
`;

const emailOtpMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS email_otps (
  email text NOT NULL, purpose text NOT NULL CHECK (purpose IN ('register','login','reset')),
  nonce text NOT NULL, code_hash text NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now()+interval '15 minutes'),
  attempts_remaining integer NOT NULL DEFAULT 5 CHECK (attempts_remaining BETWEEN 0 AND 5),
  PRIMARY KEY (email,purpose)
);
CREATE INDEX IF NOT EXISTS email_otps_expiry_idx ON email_otps(expires_at);
INSERT INTO schema_migrations(version) VALUES(9) ON CONFLICT DO NOTHING;
COMMIT;
`;

const documentOrganizationMigration = `
BEGIN;
ALTER TABLE document_members ADD COLUMN IF NOT EXISTS favorite boolean NOT NULL DEFAULT false;
ALTER TABLE document_members ADD COLUMN IF NOT EXISTS folder_name text NOT NULL DEFAULT '';
ALTER TABLE document_members ADD COLUMN IF NOT EXISTS trashed_at timestamptz;
INSERT INTO schema_migrations(version) VALUES(10) ON CONFLICT DO NOTHING;
COMMIT;
`;

const reviewCommentEditingMigration = `
BEGIN;
ALTER TABLE review_comments ADD COLUMN IF NOT EXISTS edited_at timestamptz;
ALTER TABLE review_comments ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
INSERT INTO schema_migrations(version) VALUES(11) ON CONFLICT DO NOTHING;
COMMIT;
`;

const commentPermissionsMigration = `
BEGIN;
ALTER TABLE document_members DROP CONSTRAINT IF EXISTS document_members_role_check;
ALTER TABLE document_members ADD CONSTRAINT document_members_role_check CHECK (role IN ('owner','editor','commenter','viewer'));
ALTER TABLE review_comment_replies ADD COLUMN IF NOT EXISTS edited_at timestamptz;
ALTER TABLE review_comment_replies ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
INSERT INTO schema_migrations(version) VALUES(13) ON CONFLICT DO NOTHING;
COMMIT;
`;

const sharingMigration = `
BEGIN;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS link_role text CHECK (link_role IN ('viewer','commenter','editor'));
ALTER TABLE documents ADD COLUMN IF NOT EXISTS link_token_hash text;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS transfer_to text REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE document_members ADD COLUMN IF NOT EXISTS grant_source text NOT NULL DEFAULT 'direct' CHECK (grant_source IN ('direct','link'));
CREATE TABLE IF NOT EXISTS document_link_blocks (document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(document_id,user_id));
CREATE TABLE IF NOT EXISTS document_access_requests (
 id text PRIMARY KEY,document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 requested_role text NOT NULL CHECK(requested_role IN ('viewer','commenter','editor')),message text NOT NULL DEFAULT '',status text NOT NULL CHECK(status IN ('pending','approved','denied')),created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(document_id,user_id)
);
INSERT INTO schema_migrations(version) VALUES(14) ON CONFLICT DO NOTHING;
COMMIT;
`;

const sharingPolicyMigration = `
BEGIN;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS allow_download boolean NOT NULL DEFAULT true;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS allow_print boolean NOT NULL DEFAULT true;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS allow_copy boolean NOT NULL DEFAULT true;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS editors_can_share boolean NOT NULL DEFAULT false;
ALTER TABLE document_members ADD COLUMN IF NOT EXISTS access_expires_at timestamptz;
INSERT INTO schema_migrations(version) VALUES(15) ON CONFLICT DO NOTHING;
COMMIT;
`;

const reviewActivityMigration = `
BEGIN;
ALTER TABLE review_comments ADD COLUMN IF NOT EXISTS assigned_to text REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE review_comments ADD COLUMN IF NOT EXISTS task_done boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS review_comment_events(sequence bigserial NOT NULL UNIQUE,id text PRIMARY KEY,comment_id text NOT NULL REFERENCES review_comments(id) ON DELETE CASCADE,actor_id text NOT NULL REFERENCES users(id),kind text NOT NULL,detail jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS review_comment_events_idx ON review_comment_events(comment_id,created_at,id);
CREATE TABLE IF NOT EXISTS review_notifications(id text PRIMARY KEY,comment_id text NOT NULL REFERENCES review_comments(id) ON DELETE CASCADE,recipient_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,actor_id text NOT NULL REFERENCES users(id),kind text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),read_at timestamptz);
CREATE INDEX IF NOT EXISTS review_notifications_recipient_idx ON review_notifications(recipient_id,created_at);
INSERT INTO schema_migrations(version) VALUES(16) ON CONFLICT DO NOTHING;
COMMIT;
`;

const approvalMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS branch_approvals(sequence bigserial NOT NULL UNIQUE,id text PRIMARY KEY,branch_id text NOT NULL REFERENCES branches(id) ON DELETE CASCADE,revision integer NOT NULL,requester_id text NOT NULL REFERENCES users(id),reviewer_id text NOT NULL REFERENCES users(id),status text NOT NULL CHECK(status IN ('pending','approved','rejected','cancelled')),created_at timestamptz NOT NULL DEFAULT now(),decided_at timestamptz);
CREATE UNIQUE INDEX IF NOT EXISTS branch_one_pending_approval ON branch_approvals(branch_id) WHERE status='pending';
INSERT INTO schema_migrations(version) VALUES(17) ON CONFLICT DO NOTHING;
COMMIT;
`;

const publicReadMigration = `
BEGIN;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS link_public_read boolean NOT NULL DEFAULT false;
INSERT INTO schema_migrations(version) VALUES(18) ON CONFLICT DO NOTHING;
COMMIT;
`;

const documentAssetMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS document_assets (
  id text PRIMARY KEY,
  document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  uploaded_by text NOT NULL REFERENCES users(id),
  sha256 text NOT NULL CHECK (char_length(sha256)=64),
  filename text NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 180),
  mime_type text NOT NULL CHECK (mime_type IN ('image/png','image/jpeg','image/webp')),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 1 AND 8388608),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 8192),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 8192),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(document_id,sha256),
  CHECK (width::bigint * height::bigint <= 12000000)
);
CREATE INDEX IF NOT EXISTS document_assets_list_idx ON document_assets(document_id,created_at DESC,id DESC);
INSERT INTO schema_migrations(version) VALUES(12) ON CONFLICT DO NOTHING;
COMMIT;
`;

const richTemplateMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS personal_rich_templates(
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 160),
 content jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,title)
);
INSERT INTO schema_migrations(version) VALUES(1201) ON CONFLICT DO NOTHING;
COMMIT;
`;
const languageToolsMigration = `
BEGIN;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'vi' CHECK(language IN ('vi','en'));
CREATE TABLE IF NOT EXISTS personal_dictionary(user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,language text NOT NULL CHECK(language IN ('vi','en')),word text NOT NULL CHECK(char_length(word) BETWEEN 1 AND 80),PRIMARY KEY(user_id,language,word));
INSERT INTO schema_migrations(version) VALUES(1401) ON CONFLICT DO NOTHING;
COMMIT;
`;

const personalFolderMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS personal_folders (
 id text PRIMARY KEY,user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 parent_id text,name text NOT NULL CHECK(char_length(name) BETWEEN 1 AND 80),
 favorite boolean NOT NULL DEFAULT false,trashed_at timestamptz,
 revision integer NOT NULL DEFAULT 0,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,user_id),FOREIGN KEY(parent_id,user_id) REFERENCES personal_folders(id,user_id)
);
CREATE INDEX IF NOT EXISTS personal_folders_user_idx ON personal_folders(user_id,parent_id);
ALTER TABLE document_members ADD COLUMN IF NOT EXISTS folder_id text;
ALTER TABLE document_members ADD COLUMN IF NOT EXISTS organization_revision integer NOT NULL DEFAULT 0;
INSERT INTO personal_folders(id,user_id,name)
 SELECT DISTINCT 'legacy-'||md5(user_id||':'||folder_name),user_id,folder_name FROM document_members
 WHERE folder_name<>'' AND NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=1101)
 ON CONFLICT DO NOTHING;
UPDATE document_members SET folder_id='legacy-'||md5(user_id||':'||folder_name)
 WHERE folder_id IS NULL AND folder_name<>'' AND NOT EXISTS(SELECT 1 FROM schema_migrations WHERE version=1101);
INSERT INTO schema_migrations(version) VALUES(1101) ON CONFLICT DO NOTHING;
COMMIT;
`;

const sharedTrashMigration = `
BEGIN;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS shared_trashed_at timestamptz;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS trash_revision integer NOT NULL DEFAULT 0;
INSERT INTO schema_migrations(version) VALUES(1102) ON CONFLICT DO NOTHING;
COMMIT;
`;

const assistantHistoryMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS assistant_private_history (
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
 branch_id text NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('policy','conversation','plan','receipt','response')),
 item_id text NOT NULL,payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL,
 PRIMARY KEY(user_id,document_id,branch_id,kind,item_id)
);
CREATE INDEX IF NOT EXISTS assistant_history_expiry_idx ON assistant_private_history(expires_at);
INSERT INTO schema_migrations(version) VALUES(1901) ON CONFLICT DO NOTHING;
COMMIT;
`;

const workspaceAssistantMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS workspace_assistant_conversations (
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 id text NOT NULL,
 title text NOT NULL,
 turns jsonb NOT NULL DEFAULT '[]',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(user_id,id)
);
CREATE INDEX IF NOT EXISTS workspace_assistant_recent_idx ON workspace_assistant_conversations(user_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS workspace_assistant_expiry_idx ON workspace_assistant_conversations(expires_at);
INSERT INTO schema_migrations(version) VALUES(1902) ON CONFLICT DO NOTHING;
COMMIT;
`;

const assistantMemoryMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS assistant_memory_settings (
 user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS assistant_user_memories (
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 memory_key text NOT NULL,
 value text NOT NULL CHECK (char_length(value) BETWEEN 1 AND 160),
 source_conversation_id text,
 source_message_id text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,memory_key)
);
CREATE INDEX IF NOT EXISTS assistant_memory_recent_idx ON assistant_user_memories(user_id,updated_at DESC);
INSERT INTO schema_migrations(version) VALUES(1904) ON CONFLICT DO NOTHING;
COMMIT;
`;

const assistantLearningMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS assistant_learning_feedback (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 conversation_id text NOT NULL, turn_id text NOT NULL,
 rating text NOT NULL CHECK(rating IN ('up','down')),
 reason text NOT NULL, sample jsonb, status text NOT NULL CHECK(status IN ('signal','pending','approved','rejected')),
 reviewer_id text REFERENCES users(id) ON DELETE SET NULL, review jsonb,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',
 UNIQUE(user_id,conversation_id,turn_id),
 FOREIGN KEY(user_id,conversation_id) REFERENCES workspace_assistant_conversations(user_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS assistant_learning_queue_idx ON assistant_learning_feedback(status,expires_at);
CREATE TABLE IF NOT EXISTS assistant_learning_run (
 id text PRIMARY KEY, day text NOT NULL, data_hash text NOT NULL, report jsonb NOT NULL,
 candidate jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO schema_migrations(version) VALUES(1903) ON CONFLICT DO NOTHING;
COMMIT;
`;

const supportToolsMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS document_attachments (
 id text PRIMARY KEY, document_id text NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
 uploader_id text NOT NULL REFERENCES users(id), filename text NOT NULL,
 mime_type text NOT NULL CHECK(mime_type IN ('application/pdf','text/plain')),
 byte_size integer NOT NULL CHECK(byte_size BETWEEN 1 AND 1048576),
 sha256 text NOT NULL, data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(octet_length(data)=byte_size), UNIQUE(document_id,sha256)
);
CREATE TABLE IF NOT EXISTS personal_extensions (
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 extension_id text NOT NULL, PRIMARY KEY(user_id,extension_id)
);
CREATE TABLE IF NOT EXISTS support_reports (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 description text NOT NULL CHECK(char_length(description) BETWEEN 1 AND 4000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_reports_user_idx ON support_reports(user_id,created_at);
INSERT INTO schema_migrations(version) VALUES(1701) ON CONFLICT DO NOTHING;
COMMIT;
`;

const extensionPackagesMigration = `
BEGIN;
CREATE TABLE IF NOT EXISTS personal_extension_packages (
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 extension_id text NOT NULL, manifest jsonb NOT NULL,
 PRIMARY KEY(user_id,extension_id)
);
INSERT INTO schema_migrations(version) VALUES(1702) ON CONFLICT DO NOTHING;
COMMIT;
`;
export class Database implements Queryable {
  private pool?: pg.Pool;
  private embedded?: PGlite;
  private tail: Promise<void> = Promise.resolve();

  constructor(readonly config: Config) {}

  async open(): Promise<void> {
    if (this.config.databaseUrl) {
      this.pool = new pg.Pool({ connectionString: this.config.databaseUrl, max: 10 });
      await this.pool.query(schema);
      await this.pool.query(chatMigration);
      await this.pool.query(messagingMigration);
      await this.pool.query(reviewMigration);
      await this.pool.query(recoveryMigration);
      await this.pool.query(suggestionReceiptMigration);
      await this.pool.query(chatDeliveryMigration);
      await this.pool.query(emailVerificationMigration);
      await this.pool.query(emailOtpMigration);
      await this.pool.query(documentOrganizationMigration);
      await this.pool.query(reviewCommentEditingMigration);
      await this.pool.query(documentAssetMigration);
      await this.pool.query(commentPermissionsMigration);
      await this.pool.query(sharingMigration);
      await this.pool.query(sharingPolicyMigration);
      await this.pool.query(reviewActivityMigration);
      await this.pool.query(approvalMigration);
      await this.pool.query(publicReadMigration);
      await this.pool.query(personalFolderMigration);
      await this.pool.query(languageToolsMigration);
      await this.pool.query(richTemplateMigration);
      await this.pool.query(sharedTrashMigration);
      await this.pool.query(assistantHistoryMigration);
      await this.pool.query(workspaceAssistantMigration);
      await this.pool.query(assistantMemoryMigration);
      await this.pool.query(assistantLearningMigration);
      await this.pool.query(supportToolsMigration);
      await this.pool.query(extensionPackagesMigration);
    } else {
      if (this.config.dataDir!=='memory://') await mkdir(this.config.dataDir,{recursive:true});
      this.embedded = new PGlite(this.config.dataDir);
      await this.embedded.waitReady;
      await this.embedded.exec(schema);
      await this.embedded.exec(chatMigration);
      await this.embedded.exec(messagingMigration);
      await this.embedded.exec(reviewMigration);
      await this.embedded.exec(recoveryMigration);
      await this.embedded.exec(suggestionReceiptMigration);
      await this.embedded.exec(chatDeliveryMigration);
      await this.embedded.exec(emailVerificationMigration);
      await this.embedded.exec(emailOtpMigration);
      await this.embedded.exec(documentOrganizationMigration);
      await this.embedded.exec(reviewCommentEditingMigration);
      await this.embedded.exec(documentAssetMigration);
      await this.embedded.exec(commentPermissionsMigration);
      await this.embedded.exec(sharingMigration);
      await this.embedded.exec(sharingPolicyMigration);
      await this.embedded.exec(reviewActivityMigration);
      await this.embedded.exec(approvalMigration);
      await this.embedded.exec(publicReadMigration);
      await this.embedded.exec(personalFolderMigration);
      await this.embedded.exec(languageToolsMigration);
      await this.embedded.exec(richTemplateMigration);
      await this.embedded.exec(sharedTrashMigration);
      await this.embedded.exec(assistantHistoryMigration);
      await this.embedded.exec(workspaceAssistantMigration);
      await this.embedded.exec(assistantMemoryMigration);
      await this.embedded.exec(assistantLearningMigration);
      await this.embedded.exec(supportToolsMigration);
      await this.embedded.exec(extensionPackagesMigration);
    }
    await this.migrateProjectKeys();
    if (this.config.production || this.config.smtp) {
      await this.query('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email_verified_at IS NULL)');
    }
  }

  private async migrateProjectKeys(): Promise<void> {
    await this.transaction(async tx => {
      const migration = await tx.query('INSERT INTO schema_migrations(version) VALUES(1905) ON CONFLICT DO NOTHING RETURNING version');
      if (!migration.rows.length) return;
      const projects = await tx.query<{user_id:string; memory_key:string; value:string}>(
        "SELECT user_id, memory_key, value FROM assistant_user_memories WHERE memory_key LIKE 'project:%'"
      );
      for (const row of projects.rows) {
        const oldScope = row.memory_key.slice('project:'.length);
        const scope = projectId(row.value);
        if (oldScope === scope) continue;
        for (const field of projectFields) {
          await tx.query('UPDATE assistant_user_memories SET memory_key=$3 WHERE user_id=$1 AND memory_key=$2',
            [row.user_id, field + ':' + oldScope, field + ':' + scope]);
        }
        await tx.query('UPDATE assistant_memory_settings SET revision=revision+1 WHERE user_id=$1', [row.user_id]);
      }
    });
  }

  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise(resolve => { release = resolve; });
    await previous;
    try { return await fn(); } finally { release(); }
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<{ rows: T[] }> {
    if (this.pool) return { rows: (await this.pool.query(sql, params)).rows as T[] };
    return this.exclusive(async () => this.embedded!.query<T>(sql, params));
  }

  async transaction<T>(fn: (db: Queryable) => Promise<T>): Promise<T> {
    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({ query: async <R>(sql: string, params: unknown[] = []) => ({ rows: (await client.query(sql, params)).rows as R[] }) });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally { client.release(); }
    }
    return this.exclusive(async () => {
      await this.embedded!.exec('BEGIN');
      try {
        const result = await fn({ query: async <R>(sql: string, params: unknown[] = []) => this.embedded!.query<R>(sql, params) });
        await this.embedded!.exec('COMMIT');
        return result;
      } catch (error) {
        await this.embedded!.exec('ROLLBACK');
        throw error;
      }
    });
  }

  async close(): Promise<void> {
    if (this.pool) await this.pool.end();
    if (this.embedded) await this.embedded.close();
  }
}

export function binary(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (typeof value === 'string' && value.startsWith('\\x')) return Buffer.from(value.slice(2), 'hex');
  throw new Error('Invalid stored binary document');
}
