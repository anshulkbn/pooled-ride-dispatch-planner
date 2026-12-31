import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";

import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import type { PoolSize } from "@/lib/dispatch/types";
import { cn } from "@/lib/utils";

export function PageHeader({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-6 max-w-4xl">
      <h1 className="text-2xl font-semibold sm:text-3xl">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{children}</p>
    </div>
  );
}

export function Panel({
  title,
  aside,
  className,
  children,
}: {
  title?: string;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("min-w-0 rounded-lg border bg-card p-4", className)}>
      {title ? (
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="min-w-0 truncate text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            {title}
          </h2>
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: "primary" | "pool" | "warn";
}) {
  return (
    <div className="min-w-0 rounded-lg border bg-card px-3 py-2.5">
      <div className="truncate text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div
        className={cn(
          "num mt-1 truncate text-xl font-medium",
          tone === "primary" && "text-primary",
          tone === "pool" && "text-pool",
          tone === "warn" && "text-destructive",
        )}
      >
        {value}
      </div>
      {hint ? <div className="truncate text-[11px] text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

export function SliderField({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  format,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={id} className="text-sm">
          {label}
        </Label>
        <span className="num text-sm text-primary">{format ? format(value) : value}</span>
      </div>
      <Slider
        id={id}
        aria-label={label}
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(values) => {
          const next = values[0];
          if (next !== undefined) onChange(next);
        }}
      />
    </div>
  );
}

export function SwitchField({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id} className="text-sm font-normal leading-snug">
        {label}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} className="shrink-0" />
    </div>
  );
}

export function RunProgress({
  progress,
}: {
  progress: { fraction: number; label: string } | null;
}) {
  if (!progress) return null;
  return (
    <div className="space-y-1.5" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        <span className="truncate">{progress.label}…</span>
      </div>
      <Progress value={Math.round(progress.fraction * 100)} className="h-1" />
    </div>
  );
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
      {message}
    </p>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-48 items-center justify-center rounded-lg border border-dashed px-6 py-10 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

export const fmt = {
  seconds: (value: number | null | undefined, digits = 1) =>
    value === null || value === undefined ? "—" : `${value.toFixed(digits)} s`,
  ms: (value: number | null | undefined) =>
    value === null || value === undefined ? "—" : `${value.toFixed(1)} ms`,
  pct: (value: number | null | undefined, digits = 1) =>
    value === null || value === undefined ? "—" : `${(value * 100).toFixed(digits)}%`,
  int: (value: number) => value.toLocaleString("en-US"),
};

export function PoolSizeField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: PoolSize;
  onChange: (value: PoolSize) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Largest pool</Label>
      <Select value={String(value)} onValueChange={(v) => onChange(v === "2" ? 2 : v === "3" ? 3 : 4)}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="2">2 requests per vehicle</SelectItem>
          <SelectItem value="3">3 requests per vehicle</SelectItem>
          <SelectItem value="4">4 requests per vehicle</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
