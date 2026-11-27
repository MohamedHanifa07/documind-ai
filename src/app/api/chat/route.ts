import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, type Content } from "@google/genai";

export const maxDuration = 60;

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_HISTORY_MESSAGES = 10;
const MAX_DOCUMENT_CHARS = 350_000;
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

const MODEL_FALLBACK_CHAIN = ["gemini-2.5-flash"] as const;

function sanitizeEnvKey(raw: string | undefined): string {
  if (!raw) return "";
  return raw.trim().replace(/^["']|["']$/g, "").trim();
}

function formatModelLabel(provider: "gemini" | "groq", model: string): string {
  const knownLabels: Record<string, string> = {
    "gemini-2.5-flash": "Gemini 2.5 Flash",
    "gemini-3.8-flash": "Gemini 3.8 Flash",
    "gemini-2.5-flash-lite": "Gemini 2.5 Flash-Lite",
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

function getErrorStatus(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number") return status;
  }
  return undefined;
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

function buildSystemInstruction(
  fileName: string,
  totalPages: number,
  documentText: string,
  maxChars: number
): string {
  const truncated = documentText.length > maxChars;
  const boundedDocumentText = truncated
    ? `${documentText.slice(0, maxChars)}\n\n[Document truncated due to length]`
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
Total Pages: ${totalPages}
${truncated ? "Note: Document text was truncated to fit context limits.\n" : ""}
<DOCUMENT>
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
    const isArabicQuestion = containsArabic(question);
    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const { PDFParse, PasswordException } = await import("pdf-parse");
    const parser = new PDFParse({ data: buffer });
    let totalPages = 0;
    let documentText = "";

    try {
      const textResult = await parser.getText();
      totalPages = textResult.total;

      if (textResult.pages.length > 0) {
        documentText = textResult.pages
          .map((page) => {
            const cleanedPage = page.text
              .normalize("NFKC")
              .replace(/[ \t]{2,}/g, " ")
              .replace(/\n{3,}/g, "\n\n")
              .trim();
            return `=== Page ${page.num} of ${textResult.total} ===\n${cleanedPage}`;
          })
          .join("\n\n");
      } else {
        documentText = textResult.text
          .normalize("NFKC")
          .replace(/[ \t]{2,}/g, " ")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
      }
    } catch (pdfError: unknown) {
      if (pdfError instanceof PasswordException) {
        return NextResponse.json(
          {
            error:
              "This PDF is password-protected. Please upload an unlocked PDF.",
          },
          { status: 422 }
        );
      }

      console.error("PDF parse error:", pdfError);
      const pdfReason = extractCompactErrorReason(pdfError);
      return NextResponse.json(
        {
          error: `Failed to parse the uploaded PDF (${pdfReason}). Ensure the file is a valid PDF document.`,
        },
        { status: 422 }
      );
    } finally {
      try {
        await parser.destroy();
      } catch {
        // Ignore cleanup errors
      }
    }

    const strippedText = documentText
      .replace(/=== Page \d+ of \d+ ===/g, "")
      .trim();

    if (!strippedText) {
      return NextResponse.json(
        {
          error: isArabicQuestion
            ? "لم يتم العثور على نص قابل للقراءة في ملف PDF. قد يكون الملف ممسوحاً ضوئياً كصور."
            : "No readable text could be extracted from this PDF. It may be a scanned image-only document.",
        },
        { status: 422 }
      );
    }

    const history = parseHistory(historyEntry);
    const geminiContents: Content[] = [
      ...history.map((item) => ({
        role: item.role === "user" ? "user" : "model",
        parts: [{ text: item.content }],
      })),
      {
        role: "user",
        parts: [{ text: question }],
      },
    ];

    let answer: string | undefined;
    let modelUsed: string = MODEL_FALLBACK_CHAIN[0];
    let provider: "gemini" | "groq" = "gemini";
    let lastError: unknown;
    let lastGeminiReason: string | null = null;
    let lastGroqReason: string | null = null;
    let hitRateLimit = false;

    if (geminiApiKey) {
      const geminiSystemInstruction = buildSystemInstruction(
        fileEntry.name,
        totalPages,
        documentText,
        MAX_DOCUMENT_CHARS
      );
      const ai = new GoogleGenAI({ apiKey: geminiApiKey, apiVersion: "v1beta" });

      for (const model of MODEL_FALLBACK_CHAIN) {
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

            // Non-retriable Gemini error: log exact message & stop Gemini chain so Groq fallback can handle it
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

    // Automatic Groq fallback chain if Gemini was not configured, hit 429, or failed
    if (!answer && groqApiKey) {
      const groqSystemInstruction = buildSystemInstruction(
        fileEntry.name,
        totalPages,
        documentText,
        MAX_GROQ_DOCUMENT_CHARS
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

          // Non-retriable Groq error (e.g., invalid GROQ_API_KEY)
          break;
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
      pageCount: totalPages,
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
