import { NextResponse } from "next/server";
import { sendWhatsAppProduct } from "@/lib/api/meta";
import { getServiceSupabase } from "@/lib/supabase/server";
import { requireRole } from "@/lib/server/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const roleCheck = await requireRole(request, ["admin", "merchant"]);
    if (roleCheck.error) return roleCheck.error;

    const body = await request.json();
    const { phoneNumber, productId, bodyText, footerText } = body;

    if (!phoneNumber || !productId) {
      return NextResponse.json(
        { error: "phoneNumber and productId are required" },
        { status: 400 }
      );
    }

    // Verify Product Exists in Supabase
    const supabase = getServiceSupabase();
    const { data: product, error } = await supabase
      .from("products")
      .select("id")
      .eq("id", productId.toString())
      .maybeSingle();

    if (error || !product) {
      return NextResponse.json({ error: "Product not found in database" }, { status: 404 });
    }

    // Send via WhatsApp
    const result = await sendWhatsAppProduct({
      phoneNumber,
      sku: productId.toString(),
      bodyText,
      footerText,
    });

    return NextResponse.json({
      success: true,
      productId,
      whatsapp: result,
    });
  } catch (error: any) {
    console.error("WhatsApp Send Error:", error.response?.data || error.message);
    return NextResponse.json(
      {
        success: false,
        error: error.response?.data || error.message,
      },
      { status: 500 }
    );
  }
}
