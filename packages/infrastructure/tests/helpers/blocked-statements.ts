import type { PrismaClient } from '@prisma/client';

/** Waits until this many statements in the database wait for a lock. */
export async function waitForBlockedStatements(client: PrismaClient, count: number): Promise<void> {
  const deadline = Date.now() + 4000;
  for (;;) {
    const blocked = await client.$queryRaw<unknown[]>`
      SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (blocked.length >= count) return;
    if (Date.now() > deadline) throw new Error(`only ${blocked.length} statements wait for a lock`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
