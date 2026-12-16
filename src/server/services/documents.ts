import { and, eq, inArray } from "drizzle-orm";
import { AppError } from "@/lib/errors";
import { db, type DbOrTx } from "../db/client";
import { document, type DOCUMENT_OWNERS } from "../db/schema";
import type { Actor } from "../policy";
import { checkFile, putFile, signedPath } from "../storage";

type OwnerType = (typeof DOCUMENT_OWNERS)[number];

/** Checks type and size from the bytes, stores the file privately, and records it. */
export async function storeUpload(tx: DbOrTx, actor: Actor, owner: { type: OwnerType; id: string }, file: File, allow: "any" | "image" = "any", clientVisible = false) {
  const bytes = Buffer.from(await file.arrayBuffer());
  const { contentType, ext } = checkFile(bytes, allow);
  const { storageKey, sha256 } = await putFile(bytes, contentType, ext);
  const fileName = (file.name || `file.${ext}`).replace(/[^\w.\- ()]/g, "_").slice(-120);
  const [row] = await tx
    .insert(document)
    .values({ ownerType: owner.type, ownerId: owner.id, fileName, contentType, sizeBytes: bytes.length, sha256, storageKey, uploadedBy: actor.userId, clientVisible })
    .returning({ id: document.id });
  return { id: row!.id, sha256, bytes, contentType };
}

/** Files from a form field, ignoring the empty entry browsers send when nothing was chosen. */
export function filesFrom(data: FormData, field: string, max = 10): File[] {
  const files = data.getAll(field).filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > max) throw new AppError("tooManyFiles", { max });
  return files;
}

/** The files of some records, each with a link that works for 10 minutes. The caller has already checked access. */
export async function documentsFor(type: OwnerType, ids: string[]) {
  if (ids.length === 0) return [];
  const rows = await db.select().from(document).where(and(eq(document.ownerType, type), inArray(document.ownerId, ids)));
  return rows.map((d) => ({ id: d.id, ownerId: d.ownerId, fileName: d.fileName, contentType: d.contentType, sizeBytes: d.sizeBytes, clientVisible: d.clientVisible, url: signedPath(d.id) }));
}
