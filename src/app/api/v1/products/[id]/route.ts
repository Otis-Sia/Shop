import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { updateProductSchema } from "@/lib/products/validator";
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

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const repo = new SupabaseProductRepository();
    const service = new ProductService(repo);

    const product = await service.getProduct(id);
    if (!product) {
      return NextResponse.json({ success: false, error: "Not found" }, { status: 404 });
    }

    let isPrivileged = false;
    const auth = await verifyRequestAuth(request);
    if (auth) {
      const supabase = getServiceSupabase();
      const { data: profile } = await supabase
        .from("users")
        .select("role")
        .eq("uid", auth.uid)
        .maybeSingle();
      isPrivileged = profile?.role === "admin" || product.merchantId === auth.uid;
    }

    return NextResponse.json({
      success: true,
      data: isPrivileged ? product : sanitizePublicV1Product(product),
    });
  } catch (err) {
    console.error("Error fetching product:", err);
    return NextResponse.json({ success: false, error: "InternalServerError" }, { status: 500 });
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const roleCheck = await requireRole(request, ["admin", "merchant"]);
    if (roleCheck.error) return roleCheck.error;

    const { uid, isAdmin } = roleCheck.auth;
    const { id } = await params;

    const repo = new SupabaseProductRepository();
    const service = new ProductService(repo);
    const existing = await service.getProduct(id);

    if (!existing) {
      return NextResponse.json({ success: false, error: "Product not found" }, { status: 404 });
    }

    if (!isAdmin && existing.merchantId !== uid) {
      return NextResponse.json(
        { success: false, error: "Forbidden: You do not own this product" },
        { status: 403 }
      );
    }

    const body = await request.json();
    // Prevent non-admins from reassigning product ownership
    if (!isAdmin) {
      delete body.merchantId;
    }

    if (body.productType && (body.productType !== "service" || !body.service || Object.keys(body.service).length === 0 || !body.service.durationMinutes)) {
      delete body.service;
    }
    if (body.productType && (body.productType !== "physical" || !body.shipping || Object.keys(body.shipping).length === 0)) {
      delete body.shipping;
    }
    if (body.productType && (body.productType !== "digital" || !body.downloadUrl)) {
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
          price: v.price !== undefined && v.price !== null && v.price !== "" ? Number(v.price) : (body.pricing?.price !== undefined ? Number(body.pricing.price) : undefined),
          stockQuantity: v.stockQuantity !== undefined && v.stockQuantity !== null && v.stockQuantity !== "" ? Number(v.stockQuantity) : 0,
        };
      });
    }

    const parsed = updateProductSchema.parse(body);
    const updated = await service.updateProduct(id, parsed);

    return NextResponse.json({ success: true, data: updated });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json({
        success: false,
        error: "ValidationError",
        issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message }))
      }, { status: 422 });
    }
    if (err instanceof DuplicateSkuError || err instanceof SlugCollisionError) {
      return NextResponse.json({ success: false, error: err.name, message: err.message }, { status: 409 });
    }
    console.error("Error updating product:", err);
    return NextResponse.json({
      success: false,
      error: "InternalServerError",
      message: err instanceof Error ? err.message : "Something went wrong while updating the product"
    }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const roleCheck = await requireRole(request, ["admin", "merchant"]);
    if (roleCheck.error) return roleCheck.error;

    const { uid, isAdmin } = roleCheck.auth;
    const { id } = await params;

    const repo = new SupabaseProductRepository();
    const service = new ProductService(repo);
    const existing = await service.getProduct(id);

    if (!existing) {
      return NextResponse.json({ success: false, error: "Product not found" }, { status: 404 });
    }

    if (!isAdmin && existing.merchantId !== uid) {
      return NextResponse.json(
        { success: false, error: "Forbidden: You do not own this product" },
        { status: 403 }
      );
    }

    await service.deleteProduct(id);

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Error deleting product:", err);
    return NextResponse.json({ success: false, error: "InternalServerError" }, { status: 500 });
  }
}
