import { v7 as uuidv7, validate, version } from "uuid";

/** UUIDv7: time ordered, generated on clients too so offline records have final ids. */
export function newId(): string {
  return uuidv7();
}

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && validate(v) && [4, 7].includes(version(v));
}
