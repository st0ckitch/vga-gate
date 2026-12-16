"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { enqueue } from "@/server/jobs";
import { IMPORT_FIELDS } from "@/server/lot-sources/fields";
import { queueImport, saveMapping } from "@/server/services/imports";

export async function saveMappingAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const columns: Record<string, number | null> = {};
    for (const f of IMPORT_FIELDS) {
      const v = str(data, `col_${f.key}`);
      columns[f.key] = v === "" ? null : Number(v);
    }
    await saveMapping(actor, str(data, "id"), { columns, dateFormat: str(data, "dateFormat"), defaultTimeZone: str(data, "defaultTimeZone"), auction: str(data, "auction") });
    revalidatePath("/imports", "layout");
  });
}

export async function startImportAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const id = await queueImport(actor, str(data, "id"));
    await enqueue("import-run", { batchId: id }, { singletonKey: `import:${id}` });
    revalidatePath("/imports", "layout");
  });
}
