import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { getServiceSupabase } from '@/lib/supabase/server';
import { searchProductImages } from '@/lib/images/search';
import { sanitizeCatalogImageUrls } from '@/lib/images/catalog-images';
import { requireRole, isSafeExternalImageUrl } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function POST(req: Request) {
  try {
    const roleCheck = await requireRole(req, ['admin', 'merchant']);
    if (roleCheck.error) return roleCheck.error;

    const { rawDetails = '', images = [], currentName = '', findImages = false } = await req.json();
    if (!rawDetails && (!images || images.length === 0)) {
      return NextResponse.json({ error: 'Please provide either raw details or at least one image.' }, { status: 400 });
    }
    if (!process.env.GEMINI_API_KEY && !process.env.GROQ_API_KEY && !process.env.DEEPSEEK_API_KEY) {
      return NextResponse.json({ error: 'No AI provider API key is configured.' }, { status: 500 });
    }
    const supabase = getServiceSupabase();

    // Fetch existing categories for AI context
    const { data: existingCategories } = await supabase.from('system_categories').select('*');
    const categoriesContext = existingCategories ? existingCategories.map(c => ({
      groupCategory: c.name,
      categories: (typeof c.categories === 'string' ? JSON.parse(c.categories) : c.categories).map((cat: any) => ({
        name: cat.name,
        subcategories: cat.subcategories || []
      }))
    })) : [];

    const ai = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;
    const prompt = `
You are an expert e-commerce copywriter, merchandiser, and data extraction specialist.
We are creating or updating a product. Below is the available context:
${currentName ? `Current Product Name: ${currentName}
` : ''}${rawDetails ? `Raw product details/notes:
"""${rawDetails}"""
` : ''}${images && images.length > 0 ? `(Images are also provided as visual context)
` : ''}
Existing categories (for reference):
${JSON.stringify(categoriesContext)}

Return a JSON object containing the following fields based on the provided text and/or images. If a field cannot be determined, make an intelligent estimate or return null.
- name: concise, high-converting product title/name.
- shortDescription: 1‑2 sentence punchy summary.
- description: comprehensive, well-structured product description.
- brand: brand name if identifiable, otherwise "Generic".
- countryOfOrigin: country of origin (e.g. "Kenya", "China", "Germany", "USA", "Japan", etc.). Default to "Kenya" if local/generic or unknown.
- currency: "KES" (Kenyan Shilling - default currency for all products).
- weight: realistic estimated product weight in kilograms as a clean number (e.g. 1.8 for 1.8kg, 0.35 for 350g, 5.0 for 5kg) estimated from product category, materials, dimensions, and image.
- weightUnit: "kg".
- attributes: detailed key-value object containing all product specifications and attributes extracted from text and image (e.g., {"Material": "Stainless Steel", "Capacity": "1.8L", "Power": "350W", "Voltage": "220-240V", "Color": "White", "Model": "TYB-202-A", "Warranty": "1 Year"}).
- supplierName: supplier, vendor, dropshipper, or manufacturer name if mentioned (otherwise null).
- sku: product SKU, model number, or generate a professional 6-8 character SKU if none exists.
- costPrice: merchant's wholesale sourcing cost / buying price in KES as a clean number (e.g. 1200.00). CRITICAL: ANY cost, price, or monetary quote found in the raw text or supplier notes (e.g. "1500", "Ksh 1800", "2200/=", "Cost: 1200", "@ 950") MUST be placed into this costPrice field as the Buying Price!
- price: recommended customer retail selling price in KES as a clean number (e.g. 1700.00). MUST be strictly higher than costPrice (recommend a realistic Kenyan retail market selling price with a 35% to 50% retail margin above costPrice, rounded up to the nearest 50 KES).
- salePrice: discounted / promotional / sale price in KES as a clean number if applicable (must be strictly between costPrice and price, or null).
- stock: inventory quantity / units available as an integer (e.g. 50 or null if not found).
- colors: array of distinct color names mentioned or visible in the image (e.g. ["Black", "White"]).
- sizes: array of distinct sizes or dimensions mentioned (e.g. ["S", "M", "L", "XL"]).
- grades: array of distinct grades or qualities mentioned (e.g. ["Grade A", "Premium"]).
- capacity: product capacity or volume if mentioned (e.g. "1.8ltr").
- power: product power rating or wattage if mentioned (e.g. "350 Watts").
- features: array of 4-7 punchy bullet-point feature highlights, key specs, and selling points (e.g. ["1.8ltr Jug Capacity", "350 Watts Powerful Motor", "Model TYB-202-A", "High-Quality Borosilicate Glass", "Airtight Snap-Lock Lids", "Microwave and Oven Safe"]).
- variants: array of variant objects whenever multiple colors, sizes, capacities, materials, or options are mentioned or detected.
  CRITICAL RULES FOR EVERY VARIANT OBJECT:
  * "name": A descriptive title for the variant (e.g. "Green", "Blue", "500ml Set", "Pink / 1040ml"). NEVER output generic placeholders like "Option 1" or "Variant 1".
  * "color": Distinct color name if applicable (e.g. "Green", "Blue", "Clear", "Pink") or null.
  * "size": Distinct size/capacity/dimensions if applicable (e.g. "500ml", "1040ml", "Set of 3") or null.
  * "sku": Unique variant SKU (e.g. "Dyta-MCE6-GRN", "Dyta-MCE6-BLU").
  * "costPrice": Variant wholesale buying cost in KES if different across options, or null.
  * "price": Variant retail selling price in KES as a number strictly higher than costPrice (default to base price if not different).
  * "stock": Estimated stock quantity (e.g. 15).
  * "attributes": Array of key-value attributes (e.g. [{"name": "Color", "value": "Green"}]).
  If multiple colors or sizes are listed in the description (e.g. Green, Blue, Clear, Pink), ALWAYS generate a corresponding variant object for each choice!
- groupCategory: broad top-level grouping (e.g. "Home & Kitchen", "Electronics", "Fashion"). Match an existing groupCategory if applicable, or create a fitting new one.
- category: primary category under the group (e.g. "Kitchen Appliances", "Smartphones", "Men's Clothing"). Match existing category if applicable, or create an appropriate new category.
- subcategories: array of 1-4 specific subcategory names (e.g. ["Blenders & Mixers", "Food Processors"]). Match existing subcategories if applicable, or create fitting new subcategories.
- tags: array of 5-8 relevant search tags.
- labels: array of 1-3 promotional labels (e.g. "Featured", "New Arrival").
- imageAltTexts: array of 2-3 descriptive image alt text strings based on the product.

Do not include markdown code fences (like \`\`\`json). Output raw valid JSON only.`;


    // Process up to 3 images for AI vision (with SSRF protection and size cap)
    const imageParts = await Promise.all(
      (Array.isArray(images) ? images : []).slice(0, 3).map(async (url: string) => {
        try {
          if (!isSafeExternalImageUrl(url)) {
            return null;
          }
          const imgRes = await fetch(url);
          if (!imgRes.ok) return null;
          const mimeType = (imgRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if (!mimeType.startsWith('image/')) return null;
          const contentLength = Number(imgRes.headers.get('content-length') || 0);
          if (contentLength > MAX_IMAGE_BYTES) return null;
          const arrayBuffer = await imgRes.arrayBuffer();
          if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_IMAGE_BYTES) return null;
          const base64Data = Buffer.from(arrayBuffer).toString('base64');
          return {
            inlineData: {
              data: base64Data,
              mimeType
            }
          };
        } catch (e) {
          console.error("Failed to process image:", url, e);
          return null;
        }
      })
    );
    const validImageParts = imageParts.filter(Boolean);

    const requestContents = [
      {
        role: 'user',
        parts: [
          { text: prompt },
          ...validImageParts
        ]
      }
    ];

    let responseText = '';

    
    // 1. Try gemini-3.6-flash first
    try {
      if (!ai) throw new Error('GEMINI_API_KEY is not configured.');
      const response = await ai.models.generateContent({
        model: 'gemini-3.6-flash',
        contents: requestContents as any,
        config: { responseMimeType: 'application/json' }
      });
      responseText = response.text || '';
      JSON.parse(responseText.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').replace(/```json\n?/gi, '').replace(/```\n?/gi, '').trim());
    } catch (genAiError1: any) {
      console.warn('Gemini 3.6 Flash failed, attempting Gemini 3.7 Flash:', genAiError1.message);
      
      try {
        // 2. Fallback to gemini-3.7-flash
        if (!ai) throw new Error('GEMINI_API_KEY is not configured.');
        const response2 = await ai.models.generateContent({
          model: 'gemini-3.7-flash',
          contents: requestContents as any,
          config: { responseMimeType: 'application/json' }
        });
        responseText = response2.text || '';
        JSON.parse(responseText.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').replace(/```json\n?/gi, '').replace(/```\n?/gi, '').trim());
      } catch (genAiError2: any) {
        console.warn('Gemini 3.7 Flash failed, attempting Groq fallback:', genAiError2.message);
        
        try {
          // 3. Fallback to Groq (Qwen)
          if (!process.env.GROQ_API_KEY) throw new Error('GROQ_API_KEY is not configured.');
          
          const groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${process.env.GROQ_API_KEY}`
            },
            body: JSON.stringify({
              model: 'qwen/qwen3.6-27b',
              max_tokens: 3000,
              messages: [{ role: 'user', content: prompt }]
            })
          });
          
          if (!groqResponse.ok) {
            const errText = await groqResponse.text();
            throw new Error(`Groq API failed: ${groqResponse.status} ${errText}`);
          }
          
          const groqData = await groqResponse.json();
          responseText = groqData.choices?.[0]?.message?.content || '';
          JSON.parse(responseText.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').replace(/```json\n?/gi, '').replace(/```\n?/gi, '').trim());
        } catch (groqError: any) {
          console.warn('Groq failed, attempting DeepSeek fallback:', groqError.message);
          
          // 4. Fallback to DeepSeek
          if (!process.env.DEEPSEEK_API_KEY) {
            throw new Error('All other models failed and DEEPSEEK_API_KEY is not configured.');
          }
          
          const dsResponse = await fetch('https://api.deepseek.com/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${process.env.DEEPSEEK_API_KEY}`
            },
            body: JSON.stringify({
              model: 'deepseek-chat',
              max_tokens: 3000,
              messages: [{ role: 'user', content: prompt }]
            })
          });
          
          if (!dsResponse.ok) {
            const errText = await dsResponse.text();
            throw new Error(`DeepSeek API failed: ${dsResponse.status} ${errText}`);
          }
          
          const dsData = await dsResponse.json();
          responseText = dsData.choices?.[0]?.message?.content || '';
          JSON.parse(responseText.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').replace(/```json\n?/gi, '').replace(/```\n?/gi, '').trim());
        }
      }
    }

    if (responseText) {
      const cleanJson = responseText
        .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
        .replace(/```json\n?/gi, '')
        .replace(/```\n?/gi, '')
        .trim();
      const parsed = JSON.parse(cleanJson);

      // Insert or update categories if needed
      if (parsed.groupCategory && parsed.category) {
        const groupName = parsed.groupCategory;
        const catName = parsed.category;
        const subcats = parsed.subcategories || [];
        let existingGroup = existingCategories?.find(c => c.name.toLowerCase() === groupName.toLowerCase());
        if (existingGroup) {
          let catsArray = typeof existingGroup.categories === 'string' ? JSON.parse(existingGroup.categories) : existingGroup.categories;
          if (!Array.isArray(catsArray)) catsArray = [];
          const catIndex = catsArray.findIndex((c: any) => c.name.toLowerCase() === catName.toLowerCase());
          let updated = false;
          if (catIndex >= 0) {
            const currentSubs = catsArray[catIndex].subcategories || [];
            const newSubs = subcats.filter((s: string) => !currentSubs.some((cs: string) => cs.toLowerCase() === s.toLowerCase()));
            if (newSubs.length > 0) {
              catsArray[catIndex].subcategories = [...currentSubs, ...newSubs];
              updated = true;
            }
          } else {
            catsArray.push({ name: catName, subcategories: subcats });
            updated = true;
          }
          if (updated) {
            await supabase.from('system_categories')
              .update({ categories: catsArray, updated_at: new Date().toISOString() })
              .eq('id', existingGroup.id);
          }
        } else {
          const newId = `cat_${Date.now()}_${Math.random().toString(36).substring(2,7)}`;
          await supabase.from('system_categories').insert({
            id: newId,
            name: groupName,
            categories: [{ name: catName, subcategories: subcats }],
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          });
        }
      }
      // Auto-discover high-quality product photos from the web if explicitly requested
      const productNameQuery = parsed.name || currentName || '';
      if (findImages && productNameQuery) {
        try {
          const brandPart = (parsed.brand && parsed.brand !== 'Generic') ? `${parsed.brand} ` : '';
          const searchQuery = `${brandPart}${productNameQuery}`.trim();
          const foundImages = await searchProductImages(searchQuery, 6);
          const foundUrls = foundImages.map(img => img.url).filter(Boolean);
          
          const existingImages = Array.isArray(images) ? images.filter(Boolean) : [];
          const combined = [...existingImages];
          foundUrls.forEach(url => {
            if (!combined.includes(url)) combined.push(url);
          });
          
          parsed.imageUrls = sanitizeCatalogImageUrls(combined);
        } catch (imgErr) {
          console.warn('Image auto-discovery error:', imgErr);
        }
      }

      return NextResponse.json(parsed);
    }
    return NextResponse.json({ error: 'Failed to generate content.' }, { status: 500 });
  } catch (error: any) {
    console.error('AI Details Error:', error);
    return NextResponse.json({ error: error.message || 'An error occurred during AI processing.' }, { status: 500 });
  }
}
