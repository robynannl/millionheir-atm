// Netlify Edge Function: /api/chat
// Checks the member passcode, then streams the guide's reply from Claude.
// The API key and passcode live in Netlify's environment variables, never in this code.
// Conversations are not stored or logged here.

import { SYSTEM_PROMPT } from "./prompt.js";

const MODEL = "claude-sonnet-5-5";
const MAX_MESSAGES = 300;
const MAX_CHARS_PER_MESSAGE = 12000;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// The Ivorey tag that starts the ATM Welcome Sequence workflow.
const IVOREY_TAG = "millionheir atm";
const IVOREY_API = "https://services.leadconnectorhq.com";
// Robyn-Ann's Ivorey sub-account. Not a secret; IVOREY_LOCATION_ID overrides it.
const DEFAULT_IVOREY_LOCATION_ID = "JVSm1L9bFljXu1wiHwjb";

// Adds the signup to Ivorey (HighLevel) as a contact tagged "millionheir atm",
// which starts the ATM Welcome Sequence. Needs IVOREY_API_TOKEN (a Private
// Integration token). Only the first name and email are sent, never anything
// from the conversation. If IVOREY_API_TOKEN isn't set, falls back to the
// optional IVOREY_WEBHOOK_URL.
async function sendToEmailList(body) {
  const email = String(body.email || "").trim().slice(0, 120);
  const name = String(body.name || "").trim().slice(0, 40);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;

  const token = Netlify.env.get("IVOREY_API_TOKEN");
  if (token) {
    const locationId = Netlify.env.get("IVOREY_LOCATION_ID") || DEFAULT_IVOREY_LOCATION_ID;
    const headers = {
      Authorization: `Bearer ${token}`,
      Version: "2021-07-28",
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    try {
      // 1. Create the contact, or update the existing one with the same email.
      const upsert = await fetch(`${IVOREY_API}/contacts/upsert`, {
        method: "POST",
        headers,
        body: JSON.stringify({ locationId, email, firstName: name || undefined, source: "The Millionheir's ATM" }),
        signal: AbortSignal.timeout(5000),
      });
      const data = await upsert.json().catch(() => ({}));
      const contactId = data?.contact?.id;
      if (!upsert.ok || !contactId) {
        console.error("Ivorey contact upsert failed", upsert.status);
        return;
      }
      // 2. Add the tag separately so the contact's existing tags are kept.
      const tagged = await fetch(`${IVOREY_API}/contacts/${contactId}/tags`, {
        method: "POST",
        headers,
        body: JSON.stringify({ tags: [IVOREY_TAG] }),
        signal: AbortSignal.timeout(5000),
      });
      if (!tagged.ok) console.error("Ivorey tag failed", tagged.status);
    } catch {
      // Never block sign-in because the email list didn't answer.
    }
    return;
  }

  const url = Netlify.env.get("IVOREY_WEBHOOK_URL");
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ first_name: name, email, source: "The Millionheir's ATM", tag: IVOREY_TAG }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Never block sign-in because the email list didn't answer.
  }
}

export default async (request) => {
  // Open to everyone when ATM_PUBLIC is "true"; otherwise members need ATM_PASSCODE.
  const isPublic = String(Netlify.env.get("ATM_PUBLIC") || "").trim().toLowerCase() === "true";
  if (request.method === "GET") return json(200, { public: isPublic });
  if (request.method !== "POST") return json(405, { error: "Method not allowed" });

  const apiKey = Netlify.env.get("ANTHROPIC_API_KEY");
  const passcode = Netlify.env.get("ATM_PASSCODE") || "";
  if (!apiKey || (!isPublic && !passcode)) return json(500, { error: "The app isn't fully set up yet." });

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "Bad request" });
  }

  if (!isPublic && !safeEqual(String(body.passcode || "").trim().toLowerCase(), passcode.trim().toLowerCase())) {
    return json(401, { error: "That passcode isn't right." });
  }

  // Sign-in: passcode check, plus send the new contact to the email list (Ivorey) if set up.
  if (body.check) {
    await sendToEmailList(body);
    return json(200, { ok: true });
  }

  const messages = Array.isArray(body.messages) ? body.messages : null;
  if (!messages || messages.length === 0 || messages.length > MAX_MESSAGES) {
    return json(400, { error: "Bad request" });
  }
  const clean = [];
  for (const m of messages) {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") {
      return json(400, { error: "Bad request" });
    }
    const content = m.content.slice(0, MAX_CHARS_PER_MESSAGE);
    if (!content.trim()) continue;
    clean.push({ role: m.role, content });
  }
  if (!clean.length || clean[clean.length - 1].role !== "user") return json(400, { error: "Bad request" });

  // Prompt caching: cache the instructions and the conversation so far,
  // so each new message doesn't pay full price to resend history.
  const apiMessages = clean.map((m) => ({ role: m.role, content: [{ type: "text", text: m.content }] }));
  apiMessages[apiMessages.length - 1].content[0].cache_control = { type: "ephemeral" };

  const upstream = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 8000,
      stream: true,
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: apiMessages,
    }),
  });

  if (!upstream.ok || !upstream.body) {
    const status = upstream.status === 429 || upstream.status === 529 ? 503 : 502;
    return json(status, { error: "The guide is catching her breath. Please try again in a moment." });
  }

  // Turn Claude's event stream into a plain text stream of the reply.
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  const stream = new ReadableStream({
    async start(controller) {
      const reader = upstream.body.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, idx).trim();
            buffer = buffer.slice(idx + 1);
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (!data) continue;
            let evt;
            try {
              evt = JSON.parse(data);
            } catch {
              continue;
            }
            if (evt.type === "content_block_delta" && evt.delta && evt.delta.type === "text_delta") {
              controller.enqueue(encoder.encode(evt.delta.text));
            } else if (evt.type === "error") {
              controller.enqueue(encoder.encode("\n\n[[ERROR]]"));
            }
          }
        }
      } catch {
        controller.enqueue(encoder.encode("\n\n[[ERROR]]"));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
};
