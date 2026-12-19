import { StateGlyph } from "@/components/shell/glyphs";
import { requirePagePermission } from "@/platform/authz";
import { loadDocContext } from "@/modules/specs/server/page-data";
import { QuestionRegister } from "@/modules/specs/components/question-register";
import type { BlockOf } from "@/modules/specs/model/blocks";

export const metadata = { title: "Open questions" };

export default async function QuestionsPage({ params }: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await params;
  const actor = await requirePagePermission("specs.read");
  const spec = await loadDocContext(actor, id, docId);
  const questions = spec.blocks.filter((b): b is BlockOf<"open_question"> => b.type === "open_question");
  const assumptions = spec.blocks.filter((b): b is BlockOf<"assumption"> => b.type === "assumption");
  const canEdit = spec.capabilities.canEdit && spec.draft.editable;
  return (
    <div className="space-y-4">
      {!spec.draft.editable && spec.draft.lockReason && (
        <p className="flex items-start gap-2 text-cell text-ink-muted">
          <StateGlyph shape="dash" color="muted" size={8} className="mt-1.5" />
          {spec.draft.lockReason}
        </p>
      )}
      <QuestionRegister documentId={docId} questions={questions} assumptions={assumptions} canEdit={canEdit} />
    </div>
  );
}
