import fs from "node:fs";
import { NextResponse } from "next/server";
import {
  canServeLocalDevKeepsake,
  resolveLocalDevKeepsakeFile,
} from "@/lib/data/keepsake";
import { EXPECTED_KEEPSAKE_PAGES } from "@/lib/keepsake/pages";
import { requireUnlockedKeepsakeWorld } from "@/lib/keepsake/server-auth";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  context: { params: Promise<{ page: string }> },
) {
  if (process.env.NODE_ENV !== "development" || !canServeLocalDevKeepsake()) {
    return NextResponse.json(
      { error: "Not available" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const auth = await requireUnlockedKeepsakeWorld();
  if (!auth.ok) {
    return auth.response;
  }

  const { page } = await context.params;
  if (!/^\d{1,2}$/.test(page)) {
    return NextResponse.json(
      { error: "Invalid page" },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const pageNum = Number(page);
  if (pageNum < 1 || pageNum > EXPECTED_KEEPSAKE_PAGES) {
    return NextResponse.json(
      { error: "Out of range" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const fileName = `page-${String(pageNum).padStart(2, "0")}.webp`;
  const filePath = resolveLocalDevKeepsakeFile(fileName);
  if (!filePath || !fs.existsSync(filePath)) {
    return NextResponse.json(
      { error: "Missing page asset" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const data = fs.readFileSync(filePath);
  return new NextResponse(data, {
    status: 200,
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
    },
  });
}
