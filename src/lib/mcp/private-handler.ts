import { PRIVATE_NO_STORE } from "@/lib/private-response";

/** Copy immutable SDK headers, preserving status and the streaming body. */
export function privateMcpHandler(handler: (request: Request) => Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    const response = await handler(request);
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", PRIVATE_NO_STORE);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}
