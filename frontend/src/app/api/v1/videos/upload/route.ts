import type { NextRequest } from "next/server";

import { streamProxyToBackend } from "@/lib/streamProxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<Response> {
  return streamProxyToBackend(request, "/api/v1/videos/upload");
}
