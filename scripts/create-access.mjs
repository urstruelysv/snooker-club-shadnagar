import { randomBytes, scryptSync } from "node:crypto";
import { appendFile, writeFile, mkdir } from "node:fs/promises";
await mkdir(".private", { recursive: true });
const password = randomBytes(12).toString("base64url");
const salt = randomBytes(16).toString("hex");
await appendFile(
  ".env.local",
  `STAFF_PASSWORD_HASH=${salt}:${scryptSync(password, salt, 64).toString("hex")}\nSESSION_SECRET=${randomBytes(48).toString("hex")}\n`,
);
await writeFile(
  ".private/staff-access.txt",
  `Snooker's Club Shadnagar\nStaff password: ${password}\nAccess expires after 12 hours; lock shared devices after use.\nThis file is private and excluded from Git.\n`,
  { mode: 0o600 },
);
console.log(
  "Staff credentials generated and stored in .private/staff-access.txt; secrets not printed.",
);
