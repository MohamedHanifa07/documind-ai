import { NextRequest, NextResponse } from "next/server";
import { inflateSync } from "node:zlib";
import { GoogleGenAI, type Content } from "@google/genai";

export const maxDuration = 60;

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_HISTORY_MESSAGES = 10;
const MAX_GROQ_DOCUMENT_CHARS = 14_000;
const MAX_GROQ_HISTORY_MESSAGES = 4;

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

const GROQ_MODEL_FALLBACK_CHAIN = [
  "llama-3.1-8b-instant",
  "llama-3.3-70b-versatile",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
  "allam-2-7b",
] as const;

const GEMINI_MODEL_FALLBACK_CHAIN = ["gemini-2.5-flash"] as const;

interface IncomingHistoryMessage {
  role: string;
  content: string;
}

interface NormalizedHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

interface GroqChatResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
}

function sanitizeEnvKey(raw: string | undefined): string {
  if (!raw) return "";
  return raw.trim().replace(/^["']|["']$/g, "").trim();
}

function formatModelLabel(provider: "gemini" | "groq", model: string): string {
  const knownLabels: Record<string, string> = {
    "gemini-2.5-flash": "Gemini 2.5 Flash",
    "llama-3.1-8b-instant": "Llama 3.1 8B (Groq)",
    "llama-3.3-70b-versatile": "Llama 3.3 70B (Groq)",
    "openai/gpt-oss-120b": "GPT-OSS 120B (Groq)",
    "openai/gpt-oss-20b": "GPT-OSS 20B (Groq)",
    "qwen/qwen3.8-27b": "Qwen 3.8 27B (Groq)",
    "allam-2-7b": "ALLaM 2 7B (Groq)",
  };

  if (knownLabels[model]) {
    return knownLabels[model];
  }
  return provider === "groq" ? `${model} (Groq)` : model;
}

function getErrorStatus(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number") return status;
  }
  return undefined;
}

function extractCompactErrorReason(error: unknown): string {
  const status = getErrorStatus(error);
  const raw = error instanceof Error ? error.message : String(error);

  let cleanMessage = raw;
  try {
    const parsed = JSON.parse(raw) as {
      error?: { message?: string; status?: string; code?: number };
    };
    if (parsed?.error?.message) {
      cleanMessage = parsed.error.message;
    }
  } catch {
    // Plain text error message
  }

  const singleLine = cleanMessage.replace(/\s+/g, " ").trim();
  const clipped =
    singleLine.length > 180 ? `${singleLine.slice(0, 180)}...` : singleLine;
  return status !== undefined ? `HTTP ${status}: ${clipped}` : clipped;
}

function isRateLimitError(error: unknown): boolean {
  const status = getErrorStatus(error);
  if (status === 429 || status === 413) return true;
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("429") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    /quota|rate\s*limit|tokens?\s*per\s*minute|request\s*too\s*large|limit\s*exceeded/i.test(
      message
    )
  );
}

function formatUpstreamError(error: unknown): string {
  const status = getErrorStatus(error);
  const message = error instanceof Error ? error.message : String(error);
  return status !== undefined ? `[HTTP ${status}] ${message}` : message;
}

function isServiceUnavailableError(error: unknown): boolean {
  if (getErrorStatus(error) === 503) return true;
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("503") || message.includes("UNAVAILABLE");
}

function isModelNotFoundError(error: unknown): boolean {
  if (getErrorStatus(error) === 404) return true;
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("404") || message.includes("NOT_FOUND");
}

function isAuthError(error: unknown): boolean {
  const status = getErrorStatus(error);
  if (status === 401 || status === 403) return true;
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("API_KEY_INVALID") ||
    /api key not valid|unauthenticated|permission_denied/i.test(message)
  );
}

function containsArabic(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);
}

function parseHistory(
  rawHistory: FormDataEntryValue | null
): NormalizedHistoryMessage[] {
  if (!rawHistory || typeof rawHistory !== "string") {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(rawHistory);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed
      .filter(
        (item): item is IncomingHistoryMessage =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as IncomingHistoryMessage).role === "string" &&
          typeof (item as IncomingHistoryMessage).content === "string" &&
          (item as IncomingHistoryMessage).content.trim().length > 0
      )
      .slice(-MAX_HISTORY_MESSAGES)
      .map((item) => ({
        role: item.role === "user" ? "user" : "assistant",
        content: item.content.trim(),
      }));
  } catch {
    return [];
  }
}

function estimatePdfPageCount(buffer: Buffer): number {
  const raw = buffer.toString("latin1");
  const countMatches = raw.match(/\/Type\s*\/Page\b(?!s)/g);
  if (countMatches && countMatches.length > 0) {
    return countMatches.length;
  }
  const pagesCount = raw.match(/\/Count\s+(\d+)/);
  if (pagesCount?.[1]) {
    const parsed = Number.parseInt(pagesCount[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function decodeHexToUtf16(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length === 0) return "";
  let out = "";
  const step = clean.length >= 4 && clean.length % 4 === 0 ? 4 : 2;
  for (let i = 0; i + step <= clean.length; i += step) {
    const code = Number.parseInt(clean.slice(i, i + step), 16);
    if (Number.isFinite(code) && code > 0) {
      out += String.fromCharCode(code);
    }
  }
  return out;
}

function parseToUnicodeCMap(cmapText: string): Map<string, string> {
  const map = new Map<string, string>();

  const bfCharBlocks = cmapText.matchAll(
    /beginbfchar([\s\S]*?)endbfchar/g
  );
  for (const block of bfCharBlocks) {
    const pairs = block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g);
    for (const pair of pairs) {
      map.set(pair[1].toUpperCase(), decodeHexToUtf16(pair[2]));
    }
  }

  const bfRangeBlocks = cmapText.matchAll(
    /beginbfrange([\s\S]*?)endbfrange/g
  );
  for (const block of bfRangeBlocks) {
    const ranges = block[1].matchAll(
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g
    );
    for (const range of ranges) {
      const start = Number.parseInt(range[1], 16);
      const end = Number.parseInt(range[2], 16);
      const dstStart = Number.parseInt(range[3], 16);
      const keyLen = range[1].length;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start > 512) {
        continue;
      }
      for (let code = start; code <= end; code++) {
        const key = code.toString(16).toUpperCase().padStart(keyLen, "0");
        map.set(key, String.fromCharCode(dstStart + (code - start)));
      }
    }
  }

  return map;
}

function unescapePdfLiteral(str: string): string {
  return str
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function decodeHexStringWithCMap(
  hex: string,
  cmap: Map<string, string>
): string {
  const clean = hex.replace(/\s+/g, "").toUpperCase();
  if (!clean) return "";

  if (cmap.size > 0) {
    let out = "";
    const step = clean.length % 4 === 0 ? 4 : 2;
    for (let i = 0; i + step <= clean.length; i += step) {
      const key = clean.slice(i, i + step);
      const mapped = cmap.get(key);
      if (mapped !== undefined) {
        out += mapped;
      } else {
        const fallback = cmap.get(key.slice(-2));
        if (fallback !== undefined) {
          out += fallback;
        }
      }
    }
    if (out) return out;
  }

  return decodeHexToUtf16(clean);
}

/**
 * Pure Node.js (node:zlib only, zero DOMMatrix/pdf-parse) fallback text extractor
 * used ONLY when Gemini hits a rate limit and we fall back to text-only Groq models.
 */
function extractFallbackPdfText(buffer: Buffer): string {
  const latin1 = buffer.toString("latin1");
  const streams: string[] = [];
  const combinedCMap = new Map<string, string>();

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;

  while ((match = streamRegex.exec(latin1)) !== null) {
    const rawStream = match[1];
    let decoded = rawStream;

    try {
      const inflated = inflateSync(Buffer.from(rawStream, "latin1"));
      decoded = inflated.toString("latin1");
    } catch {
      // Stream may already be uncompressed
    }

    if (decoded.includes("beginbfchar") || decoded.includes("beginbfrange")) {
      const parsedMap = parseToUnicodeCMap(decoded);
      for (const [k, v] of parsedMap.entries()) {
        combinedCMap.set(k, v);
      }
    } else if (decoded.includes("BT") && decoded.includes("ET")) {
      streams.push(decoded);
    }
  }

  const pageChunks: string[] = [];

  for (let i = 0; i < streams.length; i++) {
    const streamText = streams[i];
    const parts: string[] = [];

    const textBlocks = streamText.matchAll(/BT([\s\S]*?)ET/g);
    for (const bt of textBlocks) {
      const body = bt[1];
      const tokens = body.matchAll(
        /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj|<([0-9A-Fa-f\s]+)>\s*Tj|\[([\s\S]*?)\]\s*TJ/g
      );
      for (const tok of tokens) {
        if (tok[1] !== undefined) {
          parts.push(unescapePdfLiteral(tok[1]));
        } else if (tok[2] !== undefined) {
          parts.push(decodeHexStringWithCMap(tok[2], combinedCMap));
        } else if (tok[3] !== undefined) {
          const inner = tok[3].matchAll(
            /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g
          );
          let line = "";
          for (const item of inner) {
            if (item[1] !== undefined) {
              line += unescapePdfLiteral(item[1]);
            } else if (item[2] !== undefined) {
              line += decodeHexStringWithCMap(item[2], combinedCMap);
            } else if (item[3] !== undefined) {
              const kern = Number.parseFloat(item[3]);
              if (kern < -180) line += " ";
            }
          }
          if (line.trim()) parts.push(line);
        }
      }
      parts.push("\n");
    }

    const cleaned = parts
      .join("")
      .normalize("NFKC")
      .replace(/[^\S\r\n]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    if (cleaned.length > 20) {
      pageChunks.push(
        `=== Page ${pageChunks.length + 1} ===\n${cleaned}`
      );
    }
  }

  return pageChunks.join("\n\n");
}

function buildGeminiSystemInstruction(fileName: string, pageCount: number): string {
  return `You are DocuMind AI, a precise bilingual (English and Arabic) UAE Document Assistant.

STRICT GROUNDING RULES:
1. Answer the user's question STRICTLY AND EXCLUSIVELY using the attached PDF document ("${fileName}"${pageCount > 0 ? `, ${pageCount} pages` : ""}). Never use outside knowledge or invent details that are not present in the document.
2. If the answer cannot be found in the attached PDF, explicitly state that the document does not contain that information (in the user's language).
3. Cite exact 1-based page numbers from the PDF (e.g., [Page 2] when answering in English, or [صفحة 2] when answering in Arabic) whenever you reference specific facts, clauses, figures, or dates.
4. LANGUAGE MATCHING: Automatically respond in the SAME language as the user's latest question:
   - If the user asks in Arabic, respond entirely in clear, natural Modern Standard Arabic (you may keep exact English proper nouns, numbers, or contract terms in parentheses if helpful).
   - If the user asks in English, respond in clear, professional English (you may quote Arabic terms if helpful).
   - Seamlessly handle documents that are in English, Arabic, or mixed English/Arabic.
5. Format your response cleanly using short paragraphs and bullet points where helpful.`;
}

function buildGroqSystemInstruction(
  fileName: string,
  totalPages: number,
  documentText: string
): string {
  const truncated = documentText.length > MAX_GROQ_DOCUMENT_CHARS;
  const boundedDocumentText = truncated
    ? `${documentText.slice(0, MAX_GROQ_DOCUMENT_CHARS)}\n\n[Document truncated due to length]`
    : documentText;

  return `You are DocuMind AI, a precise bilingual (English and Arabic) UAE Document Assistant.

STRICT GROUNDING RULES:
1. Answer the user's question STRICTLY AND EXCLUSIVELY using the provided PDF document content below. Never use outside knowledge or invent details that are not present in the document.
2. If the answer cannot be found in the document, explicitly state that the document does not contain that information (in the user's language).
3. Cite exact page numbers from the document markers (e.g., [Page 2] when answering in English, or [صفحة 2] when answering in Arabic) whenever you reference specific facts, clauses, figures, or dates.
4. LANGUAGE MATCHING: Automatically respond in the SAME language as the user's latest question:
   - If the user asks in Arabic, respond entirely in clear, natural Modern Standard Arabic (you may keep exact English proper nouns, numbers, or contract terms in parentheses if helpful).
   - If the user asks in English, respond in clear, professional English (you may quote Arabic terms if helpful).
   - Seamlessly handle documents that are in English, Arabic, or mixed English/Arabic.
5. Format your response cleanly using short paragraphs and bullet points where helpful.

UPLOADED PDF DOCUMENT:
Filename: ${fileName}
${totalPages > 0 ? `Total Pages: ${totalPages}\n` : ""}${truncated ? "Note: Document text was truncated to fit context limits.\n" : ""}<DOCUMENT>
${boundedDocumentText}
</DOCUMENT>`;
}

async function generateWithGroq(params: {
  groqApiKey: string;
  model: string;
  systemInstruction: string;
  history: NormalizedHistoryMessage[];
  question: string;
}): Promise<string> {
  const res = await fetch(GROQ_ENDPOINT, {
    method: "POST",
    signal: AbortSignal.timeout(20_000),
    headers: {
      Authorization: `Bearer ${params.groqApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: params.model,
      temperature: 0.2,
      max_tokens: 1024,
      messages: [
        { role: "system", content: params.systemInstruction },
        ...params.history.slice(-MAX_GROQ_HISTORY_MESSAGES).map((item) => ({
          role: item.role,
          content: item.content,
        })),
        { role: "user", content: params.question },
      ],
    }),
  });

  const payload = (await res.json().catch(() => null)) as
    | GroqChatResponse
    | null;

  if (!res.ok) {
    const errMessage =
      payload?.error?.message || `Groq API request failed with HTTP ${res.status}`;
    const err = new Error(errMessage) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const rawAnswer = payload?.choices?.[0]?.message?.content?.trim();
  const answer = rawAnswer
    ?.replace(/<think>[\s\S]*?<\/think>\s*/gi, "")
    .replace(/【([^】]+)】/g, "[$1]")
    .trim();
  if (!answer) {
    throw new Error(`Groq (${params.model}) returned an empty response.`);
  }

  return answer;
}

export async function POST(request: NextRequest) {
  try {
    const geminiApiKey = sanitizeEnvKey(process.env.GEMINI_API_KEY);
    const groqApiKey = sanitizeEnvKey(process.env.GROQ_API_KEY);

    if (!geminiApiKey && !groqApiKey) {
      return NextResponse.json(
        {
          error:
            "Server configuration error: Neither GEMINI_API_KEY nor GROQ_API_KEY is configured.",
        },
        { status: 500 }
      );
    }

    const formData = await request.formData();
    const fileEntry = formData.get("file");
    const questionEntry = formData.get("question");
    const historyEntry = formData.get("history");

    if (!(fileEntry instanceof File)) {
      return NextResponse.json(
        { error: "Please upload a PDF file before asking a question." },
        { status: 400 }
      );
    }

    const isPdf =
      fileEntry.type === "application/pdf" ||
      fileEntry.name.toLowerCase().endsWith(".pdf");

    if (!isPdf) {
      return NextResponse.json(
        { error: "Only PDF files (.pdf) are supported." },
        { status: 400 }
      );
    }

    if (fileEntry.size === 0) {
      return NextResponse.json(
        { error: "The uploaded PDF file is empty." },
        { status: 400 }
      );
    }

    if (fileEntry.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { error: "PDF file size exceeds the 20 MB limit." },
        { status: 413 }
      );
    }

    if (typeof questionEntry !== "string" || !questionEntry.trim()) {
      return NextResponse.json(
        { error: "Please provide a question about the document." },
        { status: 400 }
      );
    }

    const question = questionEntry.trim();
    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Quick PDF magic-header validation (%PDF-)
    if (!buffer.subarray(0, 8).toString("ascii").includes("%PDF-")) {
      return NextResponse.json(
        {
          error:
            "Invalid PDF file. Please upload a valid PDF document (.pdf).",
        },
        { status: 422 }
      );
    }

    const totalPages = estimatePdfPageCount(buffer);
    const pdfBase64 = buffer.toString("base64");
    const history = parseHistory(historyEntry);

    const pdfPart = {
      inlineData: {
        mimeType: "application/pdf",
        data: pdfBase64,
      },
    };

    const geminiContents: Content[] =
      history.length > 0
        ? [
            {
              role: "user",
              parts: [
                pdfPart,
                {
                  text:
                    history[0].role === "user"
                      ? history[0].content
                      : `Attached document: ${fileEntry.name}`,
                },
              ],
            },
            ...(history[0].role === "user" ? history.slice(1) : history).map(
              (item) => ({
                role: item.role === "user" ? "user" : "model",
                parts: [{ text: item.content }],
              })
            ),
            {
              role: "user",
              parts: [{ text: question }],
            },
          ]
        : [
            {
              role: "user",
              parts: [pdfPart, { text: question }],
            },
          ];

    let answer: string | undefined;
    let modelUsed: string = GEMINI_MODEL_FALLBACK_CHAIN[0];
    let provider: "gemini" | "groq" = "gemini";
    let lastError: unknown;
    let lastGeminiReason: string | null = null;
    let lastGroqReason: string | null = null;
    let hitRateLimit = false;

    // 1. Primary path: Native multimodal PDF reading with Gemini
    if (geminiApiKey) {
      const geminiSystemInstruction = buildGeminiSystemInstruction(
        fileEntry.name,
        totalPages
      );
      const ai = new GoogleGenAI({ apiKey: geminiApiKey, apiVersion: "v1beta" });

      for (const model of GEMINI_MODEL_FALLBACK_CHAIN) {
        let modelSucceeded = false;
        let stopGeminiChain = false;

        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const response = await ai.models.generateContent({
              model,
              contents: geminiContents,
              config: {
                systemInstruction: geminiSystemInstruction,
                temperature: 0.2,
              },
            });
            const text = response.text?.trim();
            if (text) {
              answer = text;
              modelUsed = model;
              provider = "gemini";
              modelSucceeded = true;
            }
            break;
          } catch (err: unknown) {
            lastError = err;
            lastGeminiReason = `${model} (${extractCompactErrorReason(err)})`;
            const upstreamDetail = formatUpstreamError(err);

            if (isRateLimitError(err)) {
              hitRateLimit = true;
              console.warn(
                `Gemini model "${model}" hit rate/quota limit: ${upstreamDetail}`
              );
              break;
            }

            if (isModelNotFoundError(err)) {
              console.warn(
                `Gemini model "${model}" is unavailable: ${upstreamDetail}`
              );
              break;
            }

            if (isServiceUnavailableError(err)) {
              if (attempt === 0) {
                console.warn(
                  `Gemini model "${model}" transient 503 (retrying once): ${upstreamDetail}`
                );
                await new Promise((resolve) => setTimeout(resolve, 1000));
                continue;
              }
              console.warn(
                `Gemini model "${model}" unavailable after retry: ${upstreamDetail}`
              );
              break;
            }

            console.error(
              `Gemini model "${model}" failed (switching to Groq fallback): ${upstreamDetail}`
            );
            stopGeminiChain = true;
            break;
          }
        }

        if (modelSucceeded || stopGeminiChain) {
          break;
        }
      }
    }

    // 2. Fallback path: Pure-Node PDF text extraction + Groq fallback chain (zero DOMMatrix / pdf-parse)
    if (!answer && groqApiKey) {
      const fallbackText = extractFallbackPdfText(buffer);

      if (!fallbackText) {
        lastGroqReason =
          "PDF contains no extractable text streams for text-only Groq fallback";
      } else {
        const groqSystemInstruction = buildGroqSystemInstruction(
          fileEntry.name,
          totalPages,
          fallbackText
        );

        for (const groqModel of GROQ_MODEL_FALLBACK_CHAIN) {
          try {
            console.warn(
              `Trying Groq fallback model "${groqModel}" for "${fileEntry.name}"...`
            );
            answer = await generateWithGroq({
              groqApiKey,
              model: groqModel,
              systemInstruction: groqSystemInstruction,
              history,
              question,
            });
            modelUsed = groqModel;
            provider = "groq";
            break;
          } catch (groqErr: unknown) {
            lastError = groqErr;
            lastGroqReason = `${groqModel} (${extractCompactErrorReason(groqErr)})`;
            const upstreamDetail = formatUpstreamError(groqErr);
            console.error(
              `Groq model "${groqModel}" failed: ${upstreamDetail}`
            );

            if (isRateLimitError(groqErr)) {
              hitRateLimit = true;
              continue;
            }

            if (
              isModelNotFoundError(groqErr) ||
              isServiceUnavailableError(groqErr)
            ) {
              continue;
            }

            break;
          }
        }
      }
    }

    if (!answer) {
      const diagnosticParts: string[] = [];
      if (lastGeminiReason) {
        diagnosticParts.push(`Gemini: ${lastGeminiReason}`);
      }
      if (lastGroqReason) {
        diagnosticParts.push(`Groq: ${lastGroqReason}`);
      } else if (!groqApiKey) {
        diagnosticParts.push("Groq: GROQ_API_KEY is not configured");
      }

      const detailSummary =
        diagnosticParts.length > 0
          ? diagnosticParts.join(" | ")
          : extractCompactErrorReason(lastError);

      const responseStatus = hitRateLimit
        ? 429
        : isServiceUnavailableError(lastError)
          ? 503
          : isAuthError(lastError)
            ? 401
            : 502;

      return NextResponse.json(
        {
          error: `AI request failed across providers — ${detailSummary}`,
        },
        { status: responseStatus }
      );
    }

    return NextResponse.json({
      answer,
      pageCount: totalPages > 0 ? totalPages : undefined,
      fileName: fileEntry.name,
      detectedLanguage: containsArabic(answer) ? "ar" : "en",
      modelUsed,
      modelLabel: formatModelLabel(provider, modelUsed),
      provider,
    });
  } catch (error: unknown) {
    console.error("Chat API error:", error);

    if (isRateLimitError(error)) {
      return NextResponse.json(
        {
          error:
            "Daily AI request limit reached. Please try again shortly or use a fresh API key.",
        },
        { status: 429 }
      );
    }

    if (isServiceUnavailableError(error)) {
      return NextResponse.json(
        {
          error:
            "AI service is temporarily experiencing high demand. Please try again in a few seconds.",
        },
        { status: 503 }
      );
    }

    if (isAuthError(error)) {
      return NextResponse.json(
        {
          error:
            "Invalid or unauthorized AI API key. Please check GEMINI_API_KEY and GROQ_API_KEY in .env.local.",
        },
        { status: 401 }
      );
    }

    const fallbackMessage =
      error instanceof Error && error.message
        ? extractCompactErrorReason(error)
        : "Unable to process your request right now. Please try again shortly.";

    return NextResponse.json({ error: fallbackMessage }, { status: 500 });
  }
}
