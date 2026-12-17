-- True only between creating an enterprise and its creator first entering the
-- workspace. Existing accounts stay false, so they never see the intro.
ALTER TABLE "User" ADD COLUMN "introPending" BOOLEAN NOT NULL DEFAULT false;
