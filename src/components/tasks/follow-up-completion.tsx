"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setFollowUpCompletion, type Task } from "@/lib/actions/tasks";

export function FollowUpCompletion({ task, disabled = false, onUpdated }: {
  task: Pick<Task, "id" | "status">;
  disabled?: boolean;
  onUpdated?: (task: Task) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return <div className="space-y-1">
    <button type="button" disabled={pending || disabled} className="min-h-11 rounded-md border px-3 text-sm disabled:opacity-50"
      onClick={() => {
        setError(null);
        startTransition(async () => {
          try {
            const updated = await setFollowUpCompletion({ id: task.id, completed: task.status !== "done" });
            onUpdated?.(updated);
            router.refresh();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not update follow-up. Please retry.");
          }
        });
      }}>
      {pending ? "Updating…" : task.status === "done" ? "Reopen" : "Mark complete"}
    </button>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
  </div>;
}
