-- English becomes the default interface and report language. Thai remains available per user.
ALTER TABLE "users" ALTER COLUMN "language" SET DEFAULT 'en';
ALTER TABLE "reports" ALTER COLUMN "language" SET DEFAULT 'en';
UPDATE "users" SET "language" = 'en' WHERE "language" = 'th';
