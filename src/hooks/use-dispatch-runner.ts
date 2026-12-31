import { useCallback, useEffect, useRef, useState } from "react";

import type { Job, WorkerMessage } from "@/lib/dispatch/jobs";

export interface RunnerState<R> {
  status: "idle" | "running" | "done" | "error";
  progress: { fraction: number; label: string } | null;
  result: R | null;
  error: string | null;
}

/** Runs dispatch jobs in a background worker; the latest run wins. */
export function useDispatchRunner<R>() {
  const workerRef = useRef<Worker | null>(null);
  const jobIdRef = useRef(0);
  const busyRef = useRef(false);
  const [state, setState] = useState<RunnerState<R>>({
    status: "idle",
    progress: null,
    result: null,
    error: null,
  });

  const stopWorker = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
    busyRef.current = false;
  }, []);

  useEffect(() => stopWorker, [stopWorker]);

  const run = useCallback(
    (job: Job) => {
      // A busy worker cannot be interrupted, so replace it.
      if (busyRef.current) stopWorker();
      const id = jobIdRef.current + 1;
      jobIdRef.current = id;
      let worker = workerRef.current;
      if (!worker) {
        worker = new Worker(new URL("../lib/dispatch/worker.ts", import.meta.url), {
          type: "module",
        });
        workerRef.current = worker;
      }
      worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
        const message = event.data;
        if (message.id !== jobIdRef.current) return;
        if (message.type === "progress") {
          setState((prev) => ({
            ...prev,
            progress: {
              fraction: message.total > 0 ? message.done / message.total : 0,
              label: message.label,
            },
          }));
        } else if (message.type === "result") {
          busyRef.current = false;
          setState({ status: "done", progress: null, result: message.result as R, error: null });
        } else {
          busyRef.current = false;
          setState((prev) => ({ ...prev, status: "error", progress: null, error: message.message }));
        }
      };
      worker.onerror = (event) => {
        stopWorker();
        setState((prev) => ({
          ...prev,
          status: "error",
          progress: null,
          error: event.message || "The solver could not be started in this browser",
        }));
      };
      busyRef.current = true;
      setState((prev) => ({
        ...prev,
        status: "running",
        progress: { fraction: 0, label: "Starting" },
        error: null,
      }));
      worker.postMessage({ id, job });
    },
    [stopWorker],
  );

  const cancel = useCallback(() => {
    jobIdRef.current += 1;
    stopWorker();
    setState((prev) => ({ ...prev, status: prev.result ? "done" : "idle", progress: null }));
  }, [stopWorker]);

  return { ...state, run, cancel };
}
