CREATE TABLE IF NOT EXISTS posts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  body            TEXT    NOT NULL DEFAULT '',
  category        TEXT    NOT NULL DEFAULT 'info',      -- info | apk
  link_url        TEXT,
  link_label      TEXT,
  media_type      TEXT,                                  -- photo | video | NULL
  media_file_id   TEXT,
  media_thumb_id  TEXT,
  media_mime      TEXT,
  media_w         INTEGER,
  media_h         INTEGER,
  media_size      INTEGER,
  media_duration  INTEGER,
  tg_message_id   INTEGER,
  pinned          INTEGER NOT NULL DEFAULT 0,
  likes           INTEGER NOT NULL DEFAULT 0,
  comments        INTEGER NOT NULL DEFAULT 0,
  shares          INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_pinned  ON posts(pinned, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_type    ON posts(media_type, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_cat     ON posts(category, id DESC);

CREATE TABLE IF NOT EXISTS comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id     INTEGER NOT NULL,
  author      TEXT    NOT NULL,
  body        TEXT    NOT NULL,
  ip_hash     TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, id DESC);

CREATE TABLE IF NOT EXISTS likes (
  post_id  INTEGER NOT NULL,
  voter    TEXT    NOT NULL,
  PRIMARY KEY (post_id, voter)
);

CREATE TABLE IF NOT EXISTS rate (
  key       TEXT PRIMARY KEY,
  n         INTEGER NOT NULL,
  reset_at  INTEGER NOT NULL
);
