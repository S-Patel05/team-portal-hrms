/**
 * Shared column helpers. Schema files must import with RELATIVE paths (drizzle-kit
 * loads them outside Next's alias resolution), e.g. `../../platform/db/columns`.
 */
import { bigint, char, timestamp, uuid } from "drizzle-orm/pg-core";
import { newId } from "../ids";

/** UUIDv7 primary key. */
export const pk = (name = "id") => uuid(name).primaryKey().$defaultFn(newId);

/** timestamptz as JS Date. */
export const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const createdAt = () => tstz("created_at").notNull().defaultNow();
export const updatedAt = () =>
  tstz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const timestamps = () => ({ createdAt: createdAt(), updatedAt: updatedAt() });

/** Integer minor units (pair with `currency()`). */
export const moneyMinor = (name: string) => bigint(name, { mode: "number" });
export const currency = (name = "currency") => char(name, { length: 3 });
