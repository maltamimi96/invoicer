import { APP_REACHABILITY_MARKER } from "@/lib/app-reachability";

export function GET() {
  return new Response(APP_REACHABILITY_MARKER, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });
}
