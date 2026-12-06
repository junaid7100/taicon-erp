import { Card, PageHeader } from "@/components/ui";

/** Shell for a module whose chunk has not been built yet.
 *  The page exists (the link never 404s), shows what the chunk will contain,
 *  and states the spec sections it implements. */
export default function ModulePlaceholder({ title, subtitle, chunk, spec }: { title: string; subtitle: string; chunk: number; spec: string }) {
  return (
    <div>
      <PageHeader title={title} subtitle={subtitle} />
      <Card className="p-6">
        <p className="text-sm text-slate-600">
          This module is part of <strong>Chunk {chunk}</strong> and has not been built yet.
          The navigation, layout and company context already work; the registers, forms
          and calculations arrive with that chunk.
        </p>
        <p className="mt-3 text-sm text-slate-500">Spec: {spec}</p>
        <p className="mt-1 text-xs text-slate-400">No data has been created here. When the chunk lands, its own MD file in chunks/ documents exactly what was built.</p>
      </Card>
    </div>
  );
}
