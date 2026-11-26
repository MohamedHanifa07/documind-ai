import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, type Content } from "@google/genai";
import { PDFParse, PasswordException } from "pdf-parse";

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_HISTORY_MESSAGES = 10;
const MAX_DOCUMENT_CHARS = 350_000;

interface IncomingHistoryMessage {
  role: string;
  content: string;
}

function containsArabic(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);
}

function parseHistory(rawHistory: FormDataEntryValue | null): Content[] {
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
        role: item.role === "user" ? "user" : "model",
        parts: [{ text: item.content.trim() }],
      }));
  } catch {
    return [];
  }
}

export async function POST(request: NextRequest) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "Server configuration error: GEMINI_API_KEY is missing." },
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

    const parser = new PDFParse({ data: buffer });
    let totalPages = 0;
    let documentText = "";

    try {
      const textResult = await parser.getText();
      totalPages = textResult.total;

      if (textResult.pages.length > 0) {
        documentText = textResult.pages
          .map(
            (page) =>
              `=== Page ${page.num} of ${textResult.total} ===\n${page.text.trim()}`
          )
          .join("\n\n");
      } else {
        documentText = textResult.text.trim();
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
      return NextResponse.json(
        {
          error:
            "Failed to parse the uploaded PDF. Ensure the file is a valid PDF document.",
        },
        { status: 422 }
      );
    } finally {
      await parser.destroy();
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

    const truncated = documentText.length > MAX_DOCUMENT_CHARS;
    const boundedDocumentText = truncated
      ? `${documentText.slice(0, MAX_DOCUMENT_CHARS)}\n\n[Document truncated due to length]`
      : documentText;

    const systemInstruction = `You are DocuMind AI, a precise bilingual (English and Arabic) UAE Document Assistant.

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
Filename: ${fileEntry.name}
Total Pages: ${totalPages}
${truncated ? "Note: Document text was truncated to fit context limits.\n" : ""}
<DOCUMENT>
${boundedDocumentText}
</DOCUMENT>`;

    const history = parseHistory(historyEntry);
    const contents: Content[] = [
      ...history,
      {
        role: "user",
        parts: [{ text: question }],
      },
    ];

    const ai = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });

    let response;
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await ai.models.generateContent({
          model: "gemini-2.5-flash",
          contents,
          config: {
            systemInstruction,
            temperature: 0.2,
          },
        });
        break;
      } catch (err: unknown) {
        lastError = err;
        const errMessage = err instanceof Error ? err.message : String(err);
        const isTransient =
          errMessage.includes("503") ||
          errMessage.includes("UNAVAILABLE") ||
          errMessage.includes("429") ||
          errMessage.includes("RESOURCE_EXHAUSTED");

        if (!isTransient || attempt === 2) {
          throw err;
        }
        await new Promise((resolve) =>
          setTimeout(resolve, 1000 * (attempt + 1))
        );
      }
    }

    if (!response) {
      throw lastError ?? new Error("Failed to get response from Gemini.");
    }

    const answer = response.text?.trim();
    if (!answer) {
      return NextResponse.json(
        { error: "The AI model returned an empty response. Please try again." },
        { status: 502 }
      );
    }

    return NextResponse.json({
      answer,
      pageCount: totalPages,
      fileName: fileEntry.name,
      detectedLanguage: containsArabic(answer) ? "ar" : "en",
    });
  } catch (error: unknown) {
    console.error("Chat API error:", error);
    const rawMessage =
      error instanceof Error
        ? error.message
        : "An unexpected error occurred while processing your request.";

    if (rawMessage.includes("503") || rawMessage.includes("UNAVAILABLE")) {
      return NextResponse.json(
        {
          error:
            "Gemini is temporarily experiencing high demand (503). Please try again in a few seconds.",
        },
        { status: 503 }
      );
    }

    return NextResponse.json({ error: rawMessage }, { status: 500 });
  }
}
