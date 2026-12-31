/// <reference lib="webworker" />
/** Runs dispatch jobs off the main thread and keeps the HiGHS solver loaded. */
import loadHighs from "highs";
import wasmUrl from "highs/runtime?url";

import { runBenchmark } from "./benchmark";
import { runBatch, runReplay, runSweep, type Job, type WorkerMessage } from "./jobs";
import type { MipEngine } from "./solver";

const scope = self as unknown as {
  postMessage(message: WorkerMessage): void;
  onmessage: ((event: MessageEvent<{ id: number; job: Job }>) => void) | null;
};

let enginePromise: Promise<MipEngine> | null = null;

function getEngine(): Promise<MipEngine> {
  enginePromise ??= loadHighs({ locateFile: () => wasmUrl }).then(
    (highs) => highs as unknown as MipEngine,
  );
  return enginePromise;
}

scope.onmessage = async (event) => {
  const { id, job } = event.data;
  const progress = (done: number, total: number, label: string) =>
    scope.postMessage({ id, type: "progress", done, total, label });
  try {
    progress(0, 1, "Loading solver");
    const engine = await getEngine();
    const result =
      job.kind === "batch"
        ? runBatch(job.params, engine)
        : job.kind === "replay"
          ? runReplay(job.params, engine, progress)
          : job.kind === "sweep"
            ? runSweep(job.params, engine, progress)
            : runBenchmark(job.params, engine, progress);
    scope.postMessage({ id, type: "result", result });
  } catch (error) {
    // A crashed WebAssembly instance cannot be reused; load a fresh one next time.
    enginePromise = null;
    scope.postMessage({
      id,
      type: "error",
      message: error instanceof Error ? error.message : "The run failed unexpectedly",
    });
  }
};
