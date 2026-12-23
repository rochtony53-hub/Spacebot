-- Nom d'application (APK) ou titre de tutoriel, saisi par l'admin. Les categories sont : info | apk | tuto.
ALTER TABLE posts ADD COLUMN title TEXT;
CREATE INDEX IF NOT EXISTS idx_posts_title ON posts(category, title);
