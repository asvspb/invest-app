/**
 * @fileoverview TD-27: automatic SQLite backups. Spawns the verified backup script
 * (online copy + integrity_check on both sides + rotation) once shortly after
 * startup and then once a day. Failures are logged, never crash the server.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Backup cadence: once a day; the first run waits for the server to finish booting. */
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const BACKUP_STARTUP_DELAY_MS = 15_000;
const BACKUP_TIMEOUT_MS = 60_000;

function runBackupOnce(root: string): void {
  const child = spawn(process.execPath, [path.join(root, "scripts", "backup-db.mjs")], {
    cwd: root,
    stdio: "ignore",
    timeout: BACKUP_TIMEOUT_MS,
  });
  child.on("error", (error) => console.error(`auto-backup spawn failed: ${error.message}`));
  child.on("close", (code) => {
    if (code === 0) console.log(`auto-backup ok (${new Date().toISOString()})`);
    else console.error(`auto-backup failed, exit code ${code}`);
  });
}

export function startAutoBackups(root: string): void {
  const dataDir = process.env.DATA_DIR ?? "data";
  const source = path.join(root, dataDir, "invest.db");
  const timer = setTimeout(() => {
    if (!fs.existsSync(source)) {
      console.log("auto-backup skipped: no database file (nothing to back up yet)");
      return;
    }
    runBackupOnce(root);
    const daily = setInterval(() => runBackupOnce(root), BACKUP_INTERVAL_MS);
    daily.unref();
  }, BACKUP_STARTUP_DELAY_MS);
  timer.unref();
}
