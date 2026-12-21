-- Run once when Compose initializes an empty PostgreSQL volume.
\getenv app_password APP_DB_PASSWORD
CREATE ROLE stockflow LOGIN PASSWORD :'app_password';
