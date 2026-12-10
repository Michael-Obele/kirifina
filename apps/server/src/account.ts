import { and, eq, like, or } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { ENTITY_DEFS } from "./entities.ts";
import { session, user, verification } from "./db/schema.ts";

/**
 * Account deletion: in one transaction, delete every sync record
 * owned by the account, its password-reset verification rows
 * (keyed by email), then the account row itself (sessions and
 * auth accounts cascade from it). Afterwards, inside the same
 * transaction, confirm zero entity rows remain for the owner and
 * the account row is gone; any failure rolls the whole delete
 * back rather than leaving a half-deleted account.
 */
export async function deleteAccount(
  db: Db,
  ownerId: string,
  email: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    for (const def of ENTITY_DEFS) {
      await tx.delete(def.table).where(eq(def.table.ownerId, ownerId));
    }
    if (email) {
      await tx.delete(verification).where(eq(verification.identifier, email));
    }
    // Password-reset rows are keyed reset-password:<token> with the
    // account id stored as the value (Better Auth); also match the
    // email value so no reset row naming this account survives.
    await tx
      .delete(verification)
      .where(
        and(
          like(verification.identifier, "reset-password:%"),
          or(eq(verification.value, ownerId), ...(email ? [eq(verification.value, email)] : [])),
        ),
      );
    await tx.delete(session).where(eq(session.userId, ownerId));
    await tx.delete(user).where(eq(user.id, ownerId));

    for (const def of ENTITY_DEFS) {
      const remaining = await tx
        .select({ id: def.table.id })
        .from(def.table)
        .where(eq(def.table.ownerId, ownerId))
        .limit(1);
      if (remaining.length > 0) {
        throw new Error("account deletion left sync records behind");
      }
    }
    const gone = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, ownerId))
      .limit(1);
    if (gone.length > 0) {
      throw new Error("account deletion left the account behind");
    }
  });
}