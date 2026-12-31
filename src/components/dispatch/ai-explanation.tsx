import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Sparkles } from "lucide-react";
import { useMemo } from "react";

import { Panel } from "@/components/dispatch/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ExplainInput } from "@/lib/explain";
import { explainDispatch } from "@/lib/explain.functions";

/** An on-demand AI reading of one result; a new result starts it fresh. */
export function AiExplanation({
  title,
  facts,
  className,
}: {
  title: string;
  facts: ExplainInput;
  className?: string;
}) {
  const key = useMemo(() => JSON.stringify(facts), [facts]);
  return <ExplanationPanel key={key} title={title} facts={facts} {...(className ? { className } : {})} />;
}

function ExplanationPanel({
  title,
  facts,
  className,
}: {
  title: string;
  facts: ExplainInput;
  className?: string;
}) {
  const explain = useServerFn(explainDispatch);
  const mutation = useMutation({ mutationFn: () => explain({ data: facts }) });
  const outcome = mutation.data;
  const error = mutation.isError
    ? "The AI explanation could not be generated. Try again."
    : outcome && !outcome.ok
      ? outcome.error
      : null;

  return (
    <Panel
      title={title}
      {...(className ? { className } : {})}
      aside={<Sparkles className="size-4 shrink-0 text-primary" aria-hidden="true" />}
    >
      <div aria-live="polite" aria-busy={mutation.isPending} className="space-y-3">
        {mutation.isPending ? (
          <div className="space-y-2" role="status">
            <span className="sr-only">Writing the explanation…</span>
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-11/12" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        ) : outcome?.ok ? (
          <>
            <p className="text-sm font-medium leading-snug">{outcome.explanation.headline}</p>
            <ul className="space-y-2 text-sm leading-relaxed text-muted-foreground">
              {outcome.explanation.points.map((point) => (
                <li key={point} className="border-l-2 border-primary/40 pl-3">
                  {point}
                </li>
              ))}
            </ul>
            <p className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-sm leading-relaxed">
              {outcome.explanation.takeaway}
            </p>
            <p className="text-[11px] text-muted-foreground">
              Written by AI from the figures on this page. Check it against the tables.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Get a plain-language reading of these figures: what limited service, why trips were
              or were not pooled, and what to change next.
            </p>
            {error ? (
              <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
                {error}
              </p>
            ) : null}
            <Button type="button" variant="outline" size="sm" onClick={() => mutation.mutate()}>
              <Sparkles aria-hidden="true" />
              {error ? "Try again" : "Explain this result"}
            </Button>
          </>
        )}
      </div>
    </Panel>
  );
}
