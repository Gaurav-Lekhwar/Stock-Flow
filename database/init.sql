-- Run once when Compose initializes an empty PostgreSQL volume.
\getenv app_password APP_DB_PASSWORD
CREATE ROLE stockflow LOGIN PASSWORD :'app_password';
\getenv migration_password MIGRATION_DB_PASSWORD
CREATE ROLE stockflow_migrator LOGIN PASSWORD :'migration_password';
GRANT CREATE ON SCHEMA public TO stockflow_migrator;
