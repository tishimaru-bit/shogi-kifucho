-- Neon（Postgres）に適用する。gen_random_uuid() は Neon では追加拡張なしで使える。

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kifus (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  sente text NOT NULL DEFAULT '' CHECK (char_length(sente) <= 100),
  gote text NOT NULL DEFAULT '' CHECK (char_length(gote) <= 100),
  event text NOT NULL DEFAULT '' CHECK (char_length(event) <= 200),
  played_at timestamptz,
  move_count integer NOT NULL DEFAULT 0 CHECK (move_count >= 0),
  kif text NOT NULL CHECK (octet_length(kif) <= 1048576),
  owner uuid NOT NULL REFERENCES users (id),
  created timestamptz NOT NULL DEFAULT now(),
  updated timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_kifus_updated ON kifus (updated DESC);

-- ログイン、利用者登録、パスワード変更の試行。検証の前に記録し、上限で拒否した要求の行と、成功したそのメールの行は消す。直近15分で、同じメールは8回、同じIPは30回まで。
CREATE TABLE login_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL CHECK (char_length(email) <= 254),
  ip text NOT NULL,
  created timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_login_attempts_email ON login_attempts (email, created);
CREATE INDEX idx_login_attempts_ip ON login_attempts (ip, created);

-- ログアウトで削除する。行が無い Cookie は署名が正しくても無効。
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires timestamptz NOT NULL,
  created timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_sessions_expires ON sessions (expires);

-- 棋譜につき一つの閲覧URL。棋譜の削除で消える。有効なのは expires > now() の行だけ。
CREATE TABLE kifu_view_links (
  kifu_id uuid PRIMARY KEY REFERENCES kifus (id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{43}$'),
  expires timestamptz NOT NULL,
  issued timestamptz NOT NULL DEFAULT now()
);
