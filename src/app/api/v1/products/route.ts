import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { createProductSchema } from "@/lib/products/validator";
import { ProductService, SupabaseProductRepository, DuplicateSkuError, SlugCollisionError } from "@/lib/products/service";
import { requireRole, verifyRequestAuth } from "@/lib/server/auth";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function sanitizePublicV1Product(product: any) {
  const pricing = product.pricing ? { ...product.pricing } : undefined;
  if (pricing) delete pricing.costPrice;
  const variants = Array.isArray(product.variants)
    ? product.variants.map((v: any) => {
        const { costPrice: _cp, ...rest } = v;
        return rest;
      })
    : [];
  const { supplierName: _sup, ...rest } = product;
  return { ...rest, pricing, variants };
}

export async function POST(req: Request) {
  try {
    const roleCheck = await requireRole(req, ["admin", "merchant"]);
    if (roleCheck.error) return roleCheck.error;

    const { uid, isAdmin } = roleCheck.auth;
    const body = await req.json();

    // Derive authoritative merchantId from verified token (admins may override if explicitly provided)
    body.merchantId = isAdmin && body.merchantId ? String(body.merchantId) : uid;

    if (!body.sku || !String(body.sku).trim()) {
      body.sku = `SKU-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    }
    if (!body.pricing) {
      body.pricing = { price: Number(body.price || 0), currency: body.currency || "KES", taxable: false };
    }
    if (!body.inventory) {
      body.inventory = { trackInventory: body.trackInventory || false, allowBackorder: body.allowBackorders || false };
    }
    if (!body.shipping && (body.productType === "physical" || !body.productType)) {
      body.shipping = { requiresShipping: true, countryOfOrigin: body.countryOfOrigin || "Kenya" };
    }
    if (!body.categoryIds || (Array.isArray(body.categoryIds) && body.categoryIds.length === 0)) {
      body.categoryIds = body.category ? [body.category] : ["General"];
    }

    if (body.productType !== "service" || !body.service || Object.keys(body.service).length === 0 || !body.service.durationMinutes) {
      delete body.service;
    }
    if (body.productType !== "physical" || !body.shipping || Object.keys(body.shipping).length === 0) {
      delete body.shipping;
    }
    if (body.productType !== "digital" || !body.downloadUrl) {
      delete body.downloadUrl;
    }

    if (Array.isArray(body.variants)) {
      const seenSkus = new Set<string>();
      body.variants = body.variants.map((v: any, idx: number) => {
        const color = v.color || (Array.isArray(v.attributes) ? v.attributes.find((a: any) => a.name?.toLowerCase() === 'color')?.value : '') || '';
        const size = v.size || (Array.isArray(v.attributes) ? v.attributes.find((a: any) => a.name?.toLowerCase() === 'size')?.value : '') || '';
        const attrValues = (Array.isArray(v.attributes) ? v.attributes.map((a: any) => a.value).filter(Boolean) : []);
        const compositeName = (v.name && !v.name.toLowerCase().startsWith('option '))
          ? v.name
          : (attrValues.length > 0 ? attrValues.join(' / ') : [color, size].filter(Boolean).join(' / ')) || `Variant ${idx + 1}`;

        const baseSku = (v.sku && typeof v.sku === 'string' && v.sku.trim())
          ? v.sku.trim()
          : `${body.sku || 'SKU'}-${idx + 1}`;
        let uniqueSku = baseSku;
        let counter = 1;
        while (seenSkus.has(uniqueSku.toUpperCase())) {
          counter++;
          uniqueSku = `${baseSku}-${counter}`;
        }
        seenSkus.add(uniqueSku.toUpperCase());

        return {
          ...v,
          sku: uniqueSku,
          name: compositeName,
          color: color,
          size: size,
          attributes: (Array.isArray(v.attributes) && v.attributes.length > 0)
            ? v.attributes
            : [{ name: "Variant", value: compositeName, isVariantAxis: true }],
          price: v.price !== undefined && v.price !== null && v.price !== "" ? Number(v.price) : Number(body.pricing?.price || body.price || 0),
          stockQuantity: v.stockQuantity !== undefined && v.stockQuantity !== null && v.stockQuantity !== "" ? Number(v.stockQuantity) : 0,
        };
      });
    }

    const parsed = createProductSchema.parse(body);

    const repo = new SupabaseProductRepository();
    const service = new ProductService(repo);
    const product = await service.createProduct(parsed);

    return NextResponse.json({ success: true, data: product }, { status: 201 });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({
        success: false,
        error: "ValidationError",
        issues: err.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      }, { status: 422 });
    }

    if (err instanceof DuplicateSkuError || err instanceof SlugCollisionError) {
      return NextResponse.json({
        success: false,
        error: err.name,
        message: err.message,
      }, { status: 409 });
    }

    console.error("Unexpected error creating product:", err);
    return NextResponse.json({
      success: false,
      error: "InternalServerError",
      message: err instanceof Error ? err.message : "Something went wrong while creating the product",
    }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const merchantId = url.searchParams.get("merchantId");

    let isPrivileged = false;
    const auth = await verifyRequestAuth(request);
    if (auth) {
      const supabase = getServiceSupabase();
      const { data: profile } = await supabase
        .from("users")
        .select("role")
        .eq("uid", auth.uid)
        .maybeSingle();
      isPrivileged = profile?.role === "admin" || profile?.role === "merchant";
    }

    const repo = new SupabaseProductRepository();
    const service = new ProductService(repo);
    let products = await service.getProducts(merchantId || undefined);

    if (!isPrivileged) {
      products = products
        .filter((p) => p.status !== "archived")
        .map(sanitizePublicV1Product);
    }

    return NextResponse.json({ success: true, data: products });
  } catch (err) {
    console.error("Error fetching products:", err);
    return NextResponse.json({ success: false, error: "InternalServerError" }, { status: 500 });
  }
}
