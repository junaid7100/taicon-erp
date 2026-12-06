import { Card, PageHeader } from "@/components/ui";

// Rendered when a signed-in role other than Chief Admin opens the
// Historical import page (spec §18/§20: import tools are an
// Administration capability for Chief Admin only).
export default function ImportForbidden() {
  return (
    <div>
      <PageHeader title="Historical import" subtitle="Chief Admin only." />
      <Card className="p-6 text-sm text-slate-600">
        Historical import is available to Chief Admin only. Importing
        historical data writes directly to the registers, so other roles
        cannot open this page.
      </Card>
    </div>
  );
}
