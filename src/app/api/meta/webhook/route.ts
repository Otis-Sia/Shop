import { NextResponse } from "next/server";
import { getServiceSupabase } from "@/lib/supabase/server";
import { constantTimeEqual, readRuntimeEnv } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

async function verifyMetaSignature(rawBody: string, signatureHeader: string, appSecret: string): Promise<boolean> {
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }
  const incomingHex = signatureHeader.slice("sha256=".length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(incomingHex)) {
    return false;
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  const expectedHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return constantTimeEqual(incomingHex, expectedHex);
}

/**
 * GET Handler for Meta Webhook Verification
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token") || "";
  const challenge = searchParams.get("hub.challenge");

  const verifyToken = readRuntimeEnv("META_WEBHOOK_VERIFY_TOKEN");
  if (!verifyToken) {
    return NextResponse.json({ error: "Webhook verify token not configured" }, { status: 503 });
  }

  if (mode === "subscribe" && token && constantTimeEqual(token, verifyToken)) {
    return new NextResponse(challenge, { status: 200 });
  }

  return NextResponse.json({ error: "Verification token mismatch" }, { status: 403 });
}

/**
 * POST Handler for Meta Webhook Events
 * Requires valid X-Hub-Signature-256 signed with META_APP_SECRET.
 */
export async function POST(request: Request) {
  try {
    const appSecret = readRuntimeEnv("META_APP_SECRET");
    if (!appSecret) {
      console.error("META_APP_SECRET is not configured; rejecting unsigned Meta webhook.");
      return NextResponse.json({ error: "Webhook signature verification not configured" }, { status: 503 });
    }

    const rawBody = await request.text();
    const signatureHeader = request.headers.get("x-hub-signature-256") || "";
    const isValidSignature = await verifyMetaSignature(rawBody, signatureHeader, appSecret);

    if (!isValidSignature) {
      console.warn("Rejected Meta webhook with invalid X-Hub-Signature-256.");
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    const payload = JSON.parse(rawBody);
    const supabase = getServiceSupabase();

    if (payload.object === "product_catalog" || payload.entry) {
      const entries = payload.entry || [];

      for (const entry of entries) {
        const changes = entry.changes || [];

        for (const change of changes) {
          const value = change.value || {};
          const item = value.item || value;

          if (change.field === "catalog_item" || change.field === "product_item" || item.id || item.retailer_id) {
            const productId = String(item.retailer_id || item.id || item.product_id || "");
            if (!productId) continue;

            const name = item.title || item.name || "WhatsApp Catalog Product";
            const description = item.description || "";
            const priceNum = parseFloat(String(item.price || "0").replace(/[^0-9.]/g, "")) || 0;
            const currency = item.currency || "KES";
            const imageUrl = item.image_link || item.image_url || "";
            const availability = item.availability === "in stock";

            if (change.verb === "delete" || change.action === "delete") {
              await supabase.from("products").delete().eq("id", productId);
              continue;
            }

            // Strictly select an admin user as fallback owner
            const { data: adminUser } = await supabase
              .from("users")
              .select("uid")
              .eq("role", "admin")
              .limit(1)
              .maybeSingle();

            const merchantId = adminUser?.uid || "admin";

            const { error: upsertError } = await supabase.from("products").upsert(
              {
                id: productId,
                merchant_id: merchantId,
                name,
                description,
                short_description: description.slice(0, 200),
                price: priceNum,
                currency,
                stock: availability ? 10 : 0,
                stock_quantity: availability ? 10 : 0,
                track_inventory: true,
                category: item.category || "General",
                brand: item.brand || "",
                image_urls: imageUrl ? [imageUrl] : [],
                updated_at: new Date().toISOString(),
              },
              { onConflict: "id" }
            );

            if (upsertError) {
              console.error(`Error saving product ${productId} to Supabase:`, upsertError);
            }
          }
        }
      }
    }

    return NextResponse.json({ status: "EVENT_RECEIVED" }, { status: 200 });
  } catch (error: any) {
    console.error("Meta Webhook Processing Error:", error);
    return NextResponse.json({ status: "ERROR_HANDLED", error: error.message }, { status: 200 });
  }
}
