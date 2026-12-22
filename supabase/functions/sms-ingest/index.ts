// Supabase Edge Function: sms-ingest
// Receives Indian bank / UPI debit SMS from iPhone Shortcuts or Android MacroDroid,
// validates the user's private webhook_token, parses amount / merchant / bank / date / category,
// ignores OTPs / credits / failed alerts / duplicates, and saves into public.expenses.
//
// Deploy with:
//   supabase functions deploy sms-ingest --no-verify-jwt
// (Token validation happens inside this function using webhook_token.)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const BANK_PATTERNS: Array<[RegExp, string]> = [
  [/\b(?:bank of baroda|bob|baroda)\b/i, "Bank of Baroda"],
  [/\b(?:kotak|kmb)\b/i, "Kotak Mahindra"],
  [/\b(?:state bank|sbi)\b/i, "SBI"],
  [/\bhdfc\b/i, "HDFC"],
  [/\bicici\b/i, "ICICI"],
  [/\baxis\b/i, "Axis Bank"],
  [/\b(?:punjab national|pnb)\b/i, "PNB"],
  [/\bcanara\b/i, "Canara Bank"],
  [/\bunion bank\b/i, "Union Bank"],
  [/\bidfc\b/i, "IDFC FIRST"],
  [/\bindusind\b/i, "IndusInd"],
  [/\bfederal\b/i, "Federal Bank"],
  [/\byes bank\b/i, "Yes Bank"],
  [/\bbank of india|\bboi\b/i, "Bank of India"],
  [/\bindian bank\b/i, "Indian Bank"],
  [/\bphonepe\b/i, "PhonePe"],
  [/\bpaytm\b/i, "Paytm"],
  [/\b(?:google pay|gpay)\b/i, "Google Pay"],
  [/\bcred\b/i, "CRED"],
  [/\bbhim\b/i, "BHIM"],
];

const CATEGORY_RULES: Array<[RegExp, string]> = [
  [/(zomato|swiggy|blinkit|zepto|instamart|dominos|domino's|pizza|burger|kfc|mcdonald|starbucks|cafe|coffee|restaurant|hotel|bakery|tea|chai|biryani|food|eat|mess|canteen|dairy|milk)/i, "Food"],
  [/(uber|ola|rapido|namma|metro|auto|cab|taxi|fuel|petrol|diesel|iocl|hpcl|bpcl|shell|fastag|toll|parking|bmtc|ksrtc|apsrtc|tsrtc)/i, "Transport"],
  [/(irctc|indigo|air india|spicejet|akasa|vistara|makemytrip|mmt|goibibo|redbus|abhibus|cleartrip|yatra|flight|train|bus|airbnb|oyo|agoda)/i, "Travel"],
  [/(amazon|flipkart|myntra|ajio|meesho|nykaa|croma|reliance|dmart|d-mart|bigbasket|jiomart|tata|decathlon|ikea|zudio|westside|store|mart|shop|retail)/i, "Shopping"],
  [/(rent|electricity|bescom|tneb|mseb|tata power|adani|water|gas|indane|hp gas|bharatgas|jio|airtel|\bvi\b|vodafone|bsnl|act fibernet|broadband|wifi|recharge|bill|insurance|emi|loan|\bcred\b|maintenance|dth|tataplay)/i, "Rent & Bills"],
  [/(netflix|prime|hotstar|jiohotstar|spotify|youtube|bookmyshow|pvr|inox|cinema|movie|game|steam|playstation|xbox|sonyliv|zee5)/i, "Entertainment"],
  [/(apollo|pharmeasy|1mg|medplus|netmeds|hospital|clinic|doctor|lab|diagnostic|pharmacy|chemist|medical|health|gym|cult|fitness)/i, "Health"],
];

const MONTH_MAP: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function istToday(): string {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  const d = new Date(istMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (year < 100) year += 2000;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function extractDate(text: string): string {
  // DD-MMM-YY or DD MMM YYYY or DDDec26 (e.g., 22-Dec-26, 05 Jan 2026, 22Dec26)
  let m = text.match(/\b(\d{1,2})[-\s/]*(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[-\s/'.,]*(\d{2,4})\b/i);
  if (m) {
    const iso = toIsoDate(Number(m[3]), MONTH_MAP[m[2].toLowerCase()], Number(m[1]));
    if (iso) return iso;
  }
  // YYYY-MM-DD
  m = text.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (m) {
    const iso = toIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) return iso;
  }
  // YYYY:MM:DD (also accepts YYYY:MM:DD HH:MM:SS)
  m = text.match(/\b(20\d{2})[:-](\d{1,2})[:-](\d{1,2})\b/);
  if (m) {
    const iso = toIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) return iso;
  }
  // DD-MM-YY or DD/MM/YYYY
  m = text.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/);
  if (m) {
    const iso = toIsoDate(Number(m[3]), Number(m[2]), Number(m[1]));
    if (iso) return iso;
  }
  return istToday();
}

function detectBank(text: string, sender: string): string {
  const combined = `${sender} ${text}`;
  for (const [re, name] of BANK_PATTERNS) {
    if (re.test(combined)) return name;
  }
  return "";
}

function guessCategory(merchant: string, text: string): string {
  const target = `${merchant} ${text}`;
  for (const [re, cat] of CATEGORY_RULES) {
    if (re.test(target)) return cat;
  }
  return "Other";
}

function cleanMerchant(raw: string): string {
  return raw
    .replace(/\b(?:on|via|by|using|ref|refno|utr|upi|txn|avl|avbl|bal|balance|info|dated|dt|not you|if not|call|sms|to block)\b.*$/i, "")
    .replace(/\s*-\s*(?:kotak|hdfc|icici|sbi|axis|bob|pnb|canara|union|idfc|indusind|federal|yes)\b.*$/i, "")
    .replace(/[()[\]{}]/g, " ")
    .replace(/^[\s.,:/\-]+|[\s.,:/\-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 50);
}

function extractMerchant(text: string): string {
  const patterns = [
    /\bcr\.?(?:\s+to)?\s+(?:vpa\s+)?([A-Za-z0-9@._&\-\s]{2,55}?)(?=\s+(?:ref|refno|utr|upi|avl|avbl|bal|on|via|dated|dt|from)\b|[.,;]|$)/i,
    /\b(?:trf|transferred|paid|sent|debited(?:\s+by)?(?:\s+(?:rs\.?|inr|₹)?\s*[\d,]+(?:\.\d{1,2})?)?)\s+(?:to|towards)\s+(?:vpa\s+)?([A-Za-z0-9@._&\-\s]{2,55}?)(?=\s+(?:on|via|ref|refno|utr|upi|avl|avbl|bal|if not|not you|from|dt|dated)\b|[.,;]|$)/i,
    /\bspent\s+(?:at|on)\s+([A-Za-z0-9@._&\-\s]{2,55}?)(?=\s+(?:on|via|ref|refno|utr|avl|avbl|bal|if not|not you|from)\b|[.,;]|$)/i,
    /\bupi\/[a-z0-9]+\/(\d+)\/([A-Za-z0-9@._&\-\s]{2,40})/i,
    /\bvpa\s+([A-Za-z0-9._\-]+@[A-Za-z0-9._\-]+)/i,
    /\binfo[:\s]+(?:upi[-/])?([A-Za-z0-9@._&\-\s]{2,45}?)(?=\s+(?:avl|avbl|bal|ref|refno|utr)\b|[.,;]|$)/i,
    /\btowards\s+([A-Za-z][A-Za-z0-9.&'\-\s]{1,40}?)(?=\s+(?:on|via|ref|refno|utr|upi|avl|avbl|bal|if not|not you|from|dt|dated)\b|[.,;]|$)/i,
    /\bto\s+([A-Za-z][A-Za-z0-9.&'\-\s]{1,40}?)(?=\s+(?:on|via|ref|refno|utr|upi|avl|avbl|bal|if not|not you|from|dt|dated)\b|[.,;]|$)/i,
    /\bat\s+([A-Za-z][A-Za-z0-9.&'\-\s]{1,40}?)(?=\s+(?:on|via|ref|refno|utr|upi|avl|avbl|bal|if not|not you|from|dt|dated)\b|[.,;]|$)/i,
  ];

  for (const re of patterns) {
    const m = text.match(re);
    const candidate = re.source.includes("\\/(") ? m?.[2] : m?.[1];
    if (candidate) {
      const cleaned = cleanMerchant(candidate);
      if (cleaned && cleaned.length >= 2 && !/^(your|account|a\/c|ac|bank|card|upi|rs|inr|self)$/i.test(cleaned)) {
        return cleaned;
      }
    }
  }
  return "";
}

function extractRef(text: string): string {
  const m = text.match(/\b(?:upi\s*ref(?:\s*no|no)?|ref(?:\s*no|no|\s*id|id)?|utr(?:\s*no|no)?|txn(?:\s*id|id)?|rrn)[:.\s#\-]*([A-Za-z0-9]{6,22})\b/i);
  if (m) return m[1].toUpperCase();
  const upiSlash = text.match(/\bupi\/[a-z0-9]+\/(\d{6,22})\//i);
  return upiSlash ? upiSlash[1] : "";
}

interface ParsedSms {
  ok: true;
  amount: number;
  date: string;
  merchant: string;
  bank: string;
  category: string;
  note: string;
  ref: string;
}

type ParseResult = ParsedSms | { ok: false; reason: string };

function parseIndianDebitSms(rawText: string, sender = ""): ParseResult {
  const text = String(rawText || "").replace(/\s+/g, " ").trim();
  if (text.length < 8) return { ok: false, reason: "Message too short" };

  // 1. Skip OTPs & verification codes
  if (/\b(otp|one[\s-]?time[\s-]?password|verification code|verify code|cvv|mpin|pin is)\b/i.test(text)) {
    return { ok: false, reason: "Ignored OTP / security message" };
  }

  // 2. Skip failed / declined / reversed / pending / collect requests
  if (/\b(failed|declined|unsuccessful|rejected|reversed|reversal|refund|refunded|collect request|requested money|has requested|will be debited|auto-debit reminder|due on|upcoming)\b/i.test(text)) {
    return { ok: false, reason: "Ignored non-completed / reminder / refund alert" };
  }

  // 3. Require a debit / payment keyword
  const hasDebit = /\b(dr\.?(?:\s+from)?|debited|debit|spent|paid|sent|withdrawn|purchase|txn of|payment of|trf to|transferred)\b/i.test(text);
  const hasCreditOnly = /\b(cr\.?(?:\s+to)?|credited|received|deposited|salary)\b/i.test(text) && !/\b(dr\.?(?:\s+from)?|debited|debit|spent|paid|sent|withdrawn|purchase|txn of|payment of|trf to|transferred)\b/i.test(text);
  if (hasCreditOnly) return { ok: false, reason: "Ignored credit / received money alert" };
  if (!hasDebit) return { ok: false, reason: "No debit/payment keyword found" };

  // 4. Ignore "available balance" numbers when picking the amount
  const amountMatches = [
    // e.g. "debited by Rs.250.00", "INR 1,250.50 debited", "paid ₹45", "Rs 500"
    ...text.matchAll(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/gi),
    ...text.matchAll(/([\d,]+(?:\.\d{1,2})?)\s*(?:rs\.?|inr|₹)/gi),
  ];

  let amount = 0;
  for (const m of amountMatches) {
    const start = m.index ?? 0;
    const before = text.slice(Math.max(0, start - 22), start);
    // Skip balance values like "Avl Bal Rs.12,345.00"
    if (/(?:avl|avbl|avail|available|bal|balance|limit|cl|outstanding|min due|total due)[:.\s]*$/i.test(before)) {
      continue;
    }
    const val = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(val) && val > 0 && val < 10_000_000) {
      amount = Math.round(val * 100) / 100;
      break;
    }
  }

  if (!amount) {
    // Fallback for SBI-style SMS without Rs./INR prefix, e.g. "debited by 35.0 on date..."
    const fb = text.match(/\b(?:dr\.?(?:\s+from)?|debited|spent|paid|sent|withdrawn)\s+(?:by|of|for)?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)(?=\s|\.|,|$)/i);
    if (fb) {
      const val = Number(fb[1].replace(/,/g, ""));
      if (Number.isFinite(val) && val > 0 && val < 10_000_000) {
        amount = Math.round(val * 100) / 100;
      }
    }
  }

  if (!amount) return { ok: false, reason: "Could not find payment amount" };

  const bank = detectBank(text, sender);
  const merchant = extractMerchant(text);
  const date = extractDate(text);
  const ref = extractRef(text);
  const category = guessCategory(merchant, text);

  let note = merchant || "UPI / Bank Payment";
  if (bank && !note.toLowerCase().includes(bank.toLowerCase())) {
    note = `${note} (${bank})`;
  }
  note = note.slice(0, 80);

  return { ok: true, amount, date, merchant, bank, category, note, ref };
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(req.url);
  const authHeader = req.headers.get("authorization") || "";
  const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const token = (
    url.searchParams.get("token") ||
    req.headers.get("x-webhook-token") ||
    bearerToken
  ).trim();

  if (!token || token.length < 16) {
    return jsonResponse({ ok: false, error: "Missing or invalid token" }, 401);
  }

  // Read incoming SMS payload (supports JSON, plain text, form data, or GET ?sms=...)
  let smsText = "";
  let sender = "";
  let source = "sms";

  if (req.method === "GET") {
    smsText = url.searchParams.get("sms") || url.searchParams.get("text") || url.searchParams.get("message") || "";
    sender = url.searchParams.get("sender") || url.searchParams.get("from") || "";
    if (!smsText) {
      // Allow simple health check from browser / test button
      return jsonResponse({ ok: true, status: "ready", message: "Auto-SMS endpoint is ready." });
    }
  } else if (req.method === "POST") {
    const contentType = (req.headers.get("content-type") || "").toLowerCase();
    const rawBody = await req.text();
    if (contentType.includes("application/json")) {
      try {
        const data = JSON.parse(rawBody || "{}");
        smsText = String(data.sms ?? data.text ?? data.message ?? data.body ?? "");
        sender = String(data.sender ?? data.from ?? "");
        if (data.source === "paste") source = "paste";
      } catch {
        smsText = rawBody;
      }
    } else if (contentType.includes("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams(rawBody);
      smsText = params.get("sms") || params.get("text") || params.get("message") || "";
      sender = params.get("sender") || params.get("from") || "";
    } else {
      smsText = rawBody;
    }
  } else {
    return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Look up owner by private webhook token
  const { data: profile, error: profileErr } = await supabase
    .from("user_profiles")
    .select("user_id")
    .eq("webhook_token", token)
    .maybeSingle();

  if (profileErr || !profile) {
    return jsonResponse({ ok: false, error: "Invalid webhook token" }, 401);
  }

  const parsed = parseIndianDebitSms(smsText, sender);
  if (!parsed.ok) {
    return jsonResponse({ ok: true, saved: false, skipped: true, reason: parsed.reason });
  }

  // Deterministic duplicate key (prefers UPI Ref / UTR when present)
  const dedupMaterial = parsed.ref
    ? `${profile.user_id}|ref|${parsed.ref}|${parsed.amount}`
    : `${profile.user_id}|${parsed.date}|${parsed.amount}|${smsText.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 160)}`;
  const smsHash = await sha256Hex(dedupMaterial);

  const row = {
    user_id: profile.user_id,
    amount: parsed.amount,
    category: parsed.category,
    note: parsed.note,
    group_name: "",
    date: parsed.date,
    source,
    bank: parsed.bank,
    merchant: parsed.merchant,
    sms_hash: smsHash,
  };

  const { data: inserted, error: insertErr } = await supabase
    .from("expenses")
    .insert(row)
    .select("id, amount, category, note, date, bank, merchant, source")
    .single();

  if (insertErr) {
    // Unique constraint on (user_id, sms_hash) -> already logged!
    if (insertErr.code === "23505") {
      return jsonResponse({ ok: true, saved: false, skipped: true, reason: "Duplicate transaction already logged" });
    }
    return jsonResponse({ ok: false, error: insertErr.message }, 500);
  }

  return jsonResponse({ ok: true, saved: true, expense: inserted });
});
