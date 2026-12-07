import { statfs } from "node:fs/promises";

export async function inspectRuntimeReadiness({ db, gopeed, storageRoot }) {
  const checks = { database: false, gopeed: false, storage: false };

  try {
    await db.query("SELECT 1");
    checks.database = true;
  } catch {}

  try {
    await gopeed.listTasks();
    checks.gopeed = true;
  } catch {}

  try {
    const disk = await statfs(storageRoot, { bigint: true });
    checks.storage = disk.bavail * disk.bsize > 0n;
  } catch {}

  return {
    ok: Object.values(checks).every(Boolean),
    checks
  };
}
