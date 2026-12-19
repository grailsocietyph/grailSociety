import { NextRequest, NextResponse } from "next/server";

function isAllowedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();

  // Whitelist of authorized Grail Society image domains (matching next.config.ts remotePatterns)
  if (
    lower === "images.unsplash.com" ||
    lower === "assets.grailsocietyph.com" ||
    lower === "grailsocietyph.com" ||
    lower.endsWith(".grailsocietyph.com") ||
    lower === "pub-abb39c535f0f43aa9d52a4a235edb52a.r2.dev" ||
    lower.endsWith(".r2.dev") ||
    lower.endsWith(".supabase.co")
  ) {
    return true;
  }

  // Also allow environment variable R2 public URL host if configured
  const r2PubUrl = process.env.CLOUDFLARE_R2_PUBLIC_URL;
  if (r2PubUrl) {
    try {
      const r2Host = new URL(r2PubUrl).hostname.toLowerCase();
      if (lower === r2Host) return true;
    } catch {}
  }

  return false;
}

const ALLOWED_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

const MAX_IMAGE_SIZE = 15 * 1024 * 1024; // 15MB

function isPrivateIpOrLocalhost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "0.0.0.0" ||
    lower.endsWith(".local")
  ) {
    return true;
  }
  // Check private IPv4 ranges
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      a === 127
    ) {
      return true;
    }
  }
  return false;
}

export async function GET(req: NextRequest) {
  const urlParam = req.nextUrl.searchParams.get("url");
  if (!urlParam) {
    return NextResponse.json({ error: "Missing url parameter" }, { status: 400 });
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(urlParam);
  } catch {
    return NextResponse.json({ error: "Invalid URL format" }, { status: 400 });
  }

  // 1. Scheme validation
  if (targetUrl.protocol !== "https:" && targetUrl.protocol !== "http:") {
    return NextResponse.json({ error: "Invalid URL scheme" }, { status: 400 });
  }

  // 2. SSRF & Private IP protection
  const hostname = targetUrl.hostname;
  if (isPrivateIpOrLocalhost(hostname)) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }

  // 3. Authorized Hostname Whitelist validation
  if (!isAllowedHostname(hostname)) {
    return NextResponse.json({ error: "Forbidden hostname" }, { status: 403 });
  }

  try {
    // 4. Resource limits & redirect protection (redirect: error prevents SSRF redirect bypasses)
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s timeout

    const response = await fetch(targetUrl.toString(), {
      signal: controller.signal,
      redirect: "error",
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      return NextResponse.json({ error: "Failed to fetch upstream image" }, { status: 502 });
    }

    // 5. Content Type Validation
    const contentType = (response.headers.get("content-type") || "").toLowerCase().split(";")[0].trim();
    if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
      return NextResponse.json({ error: "Unsupported content type" }, { status: 415 });
    }

    // 6. Size limit check
    const contentLength = response.headers.get("content-length");
    if (contentLength && parseInt(contentLength, 10) > MAX_IMAGE_SIZE) {
      return NextResponse.json({ error: "Image size exceeds limit" }, { status: 413 });
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_IMAGE_SIZE) {
      return NextResponse.json({ error: "Image size exceeds limit" }, { status: 413 });
    }

    return new NextResponse(arrayBuffer, {
      headers: {
        "Content-Type": contentType,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch (err: any) {
    if (err.name === "AbortError") {
      return NextResponse.json({ error: "Gateway timeout" }, { status: 504 });
    }
    return NextResponse.json({ error: "Internal proxy endpoint error" }, { status: 500 });
  }
}
