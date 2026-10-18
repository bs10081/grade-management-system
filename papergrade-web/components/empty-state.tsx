import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

export function EmptyState({ title, message }: { title: string; message: string }) {
  return (
    <Empty className="min-h-[330px] border border-dashed border-border bg-card/60 p-10">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="size-[50px] rounded-full bg-accent text-accent-foreground text-xl">↗</EmptyMedia>
        <EmptyTitle className="font-heading text-[26px] font-medium">{title}</EmptyTitle>
        <EmptyDescription className="max-w-[460px]">{message}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent />
    </Empty>
  );
}
