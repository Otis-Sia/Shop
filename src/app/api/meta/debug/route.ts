import { NextResponse } from "next/server";
import axios from "axios";
import { requireRole, readRuntimeEnv } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const roleCheck = await requireRole(request, ["admin"]);
  if (roleCheck.error) return roleCheck.error;

  const token = readRuntimeEnv("META_ACCESS_TOKEN");
  const version = readRuntimeEnv("META_GRAPH_VERSION") || "v21.0";
  const catalogId = readRuntimeEnv("META_CATALOG_ID");
  const phoneId = readRuntimeEnv("WHATSAPP_PHONE_NUMBER_ID");

  const results: Record<string, unknown> = {
    env: {
      has_token: !!token,
      has_catalog_id: !!catalogId,
      has_phone_id: !!phoneId,
      version,
    },
    accessible_catalogs: [],
    catalog_test_results: {},
  };

  if (!token) {
    return NextResponse.json({ error: "META_ACCESS_TOKEN is not configured" }, { status: 400 });
  }

  const graph = axios.create({
    baseURL: `https://graph.facebook.com/${version}`,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
  });

  try {
    const catalogsRes = await graph.get(`/me/catalogs?fields=id,name,vertical,product_count`);
    results.accessible_catalogs = catalogsRes.data?.data || [];
  } catch (err: any) {
    results.accessible_catalogs_error = err.response?.data || err.message;
  }

  if (catalogId) {
    try {
      const catInfo = await graph.get(`/${catalogId}?fields=id,name,product_count,is_catalog_segment`);
      results.catalog_test_results = {
        [catalogId]: { status: "ACCESSIBLE", data: catInfo.data },
      };
    } catch (err: any) {
      results.catalog_test_results = {
        [catalogId]: { status: "ERROR", error: err.response?.data || err.message },
      };
    }
  }

  return NextResponse.json(results, { status: 200 });
}
