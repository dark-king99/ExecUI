/**
 * Decrypt an outside backup so pg_restore can read it.
 *
 *   BACKUP_ENCRYPTION_KEY=… node scripts/open-backup.mjs <file.enc> <database.dump>
 */
const [from, to] = process.argv.slice(2);
if (!from || !to || !process.env.BACKUP_ENCRYPTION_KEY) {
  console.error("Usage: BACKUP_ENCRYPTION_KEY=… node scripts/open-backup.mjs <file.enc> <database.dump>");
  process.exit(1);
}
const { decryptTo } = await import("../src/lib/backupFile.js");
await decryptTo(to, from);
console.log(`Opened. The data in ${to} is not encrypted: delete it when you are done.`);
