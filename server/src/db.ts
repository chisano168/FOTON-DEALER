import { Prisma, PrismaClient } from '@prisma/client';

export const prisma = new PrismaClient({
  log: process.env.PRISMA_LOG ? ['query', 'warn', 'error'] : ['warn', 'error'],
});

export type Tx = Prisma.TransactionClient;

export interface DbScope {
  /** Dealer ids this context may read/write. */
  dealerIds: string[];
  /** Trusted system context (scheduler, login lookup). Never derived from user input. */
  system?: boolean;
}

/**
 * Run `fn` inside one transaction whose PostgreSQL session carries the tenant
 * context. Row-Level Security policies read these transaction-local settings,
 * so the context is discarded on commit/rollback and never leaks between pooled
 * connections.
 */
export async function withScope<T>(scope: DbScope, fn: (tx: Tx) => Promise<T>, opts?: { timeout?: number }): Promise<T> {
  for (const id of scope.dealerIds) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Invalid dealer id in scope');
  }
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.dealer_ids', ${scope.dealerIds.join(',')}, true), set_config('app.bypass_rls', ${scope.system ? 'on' : 'off'}, true)`;
      return fn(tx);
    },
    { timeout: opts?.timeout ?? 30000, maxWait: 10000 },
  );
}

export function withSystem<T>(fn: (tx: Tx) => Promise<T>, opts?: { timeout?: number }) {
  return withScope({ dealerIds: [], system: true }, fn, opts);
}
