"use client";

import {
  useState,
  useRef,
  useEffect,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
}

interface SampleChip {
  label: string;
  lang: "en" | "ar";
}

const SAMPLE_QUESTIONS: SampleChip[] = [
  {
    label: "Summarize the key points of this document",
    lang: "en",
  },
  {
    label: "What are the main dates, amounts, and obligations?",
    lang: "en",
  },
  {
    label: "List any penalties, fees, or termination clauses with page numbers",
    lang: "en",
  },
  {
    label: "لخّص أهم النقاط في هذا المستند",
    lang: "ar",
  },
  {
    label: "ما هي الالتزامات والتواريخ والمبالغ الرئيسية؟",
    lang: "ar",
  },
  {
    label: "اذكر الشروط الجزائية أو بنود الإنهاء مع أرقام الصفحات",
    lang: "ar",
  },
];

function isArabicText(text: string): boolean {
  const arabicMatches = text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g);
  return Boolean(arabicMatches && arabicMatches.length > 0);
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

let messageCounter = 0;

function nextMessageId(prefix: "user" | "assistant"): string {
  messageCounter += 1;
  return `${prefix}-${messageCounter}`;
}

function getCurrentTimeLabel(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function Home() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  function handleSelectFile(file: File | undefined) {
    if (!file) return;
    setError(null);

    const validPdf =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");

    if (!validPdf) {
      setError("Please upload a valid PDF (.pdf) document.");
      return;
    }

    if (file.size > 20 * 1024 * 1024) {
      setError("File size exceeds the 20 MB limit.");
      return;
    }

    setPdfFile(file);
    setPageCount(null);
    setMessages([]);
  }

  function handleFileInputChange(e: ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0];
    handleSelectFile(selected);
    e.target.value = "";
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    handleSelectFile(dropped);
  }

  function handleRemoveFile() {
    setPdfFile(null);
    setPageCount(null);
    setMessages([]);
    setError(null);
  }

  async function handleLoadSampleContract() {
    if (isLoadingSample || isLoading) return;
    setError(null);
    setIsLoadingSample(true);

    try {
      const response = await fetch("/sample-uae-contract.pdf");
      if (!response.ok) {
        throw new Error("Could not load the sample UAE contract PDF.");
      }

      const blob = await response.blob();
      const sampleFile = new File(
        [blob],
        "UAE-Employment-Tenancy-Contract-Sample.pdf",
        { type: "application/pdf" }
      );

      setPdfFile(sampleFile);
      setPageCount(3);
      setMessages([]);
      textareaRef.current?.focus();
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to load the sample UAE contract.";
      setError(message);
    } finally {
      setIsLoadingSample(false);
    }
  }

  function handleClearChat() {
    setMessages([]);
    setError(null);
  }

  async function sendQuestion(promptText: string) {
    const trimmed = promptText.trim();
    if (!trimmed || isLoading) return;

    if (!pdfFile) {
      setError(
        "Please upload a PDF document first before asking a question."
      );
      return;
    }

    setError(null);

    const userMessage: ChatMessage = {
      id: nextMessageId("user"),
      role: "user",
      content: trimmed,
      timestamp: getCurrentTimeLabel(),
    };

    const historyPayload = messages.map((msg) => ({
      role: msg.role,
      content: msg.content,
    }));

    setMessages((prev) => [...prev, userMessage]);
    setQuestion("");
    setIsLoading(true);

    try {
      const formData = new FormData();
      formData.append("file", pdfFile);
      formData.append("question", trimmed);
      formData.append("history", JSON.stringify(historyPayload));

      const response = await fetch("/api/chat", {
        method: "POST",
        body: formData,
      });

      const data = (await response.json()) as {
        answer?: string;
        pageCount?: number;
        error?: string;
      };

      if (!response.ok || !data.answer) {
        throw new Error(data.error || "Failed to generate a response.");
      }

      if (typeof data.pageCount === "number" && data.pageCount > 0) {
        setPageCount(data.pageCount);
      }

      const assistantMessage: ChatMessage = {
        id: nextMessageId("assistant"),
        role: "assistant",
        content: data.answer,
        timestamp: getCurrentTimeLabel(),
      };

      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Something went wrong while analyzing the document.";
      setError(message);
    } finally {
      setIsLoading(false);
      textareaRef.current?.focus();
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void sendQuestion(question);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendQuestion(question);
    }
  }

  function handleSampleClick(chip: SampleChip) {
    if (!pdfFile) {
      setQuestion(chip.label);
      setError(
        chip.lang === "ar"
          ? "يرجى رفع ملف PDF أولاً للبدء في طرح الأسئلة."
          : "Upload a PDF document first to ask this question."
      );
      return;
    }
    void sendQuestion(chip.label);
  }

  const inputIsArabic = isArabicText(question);

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-slate-950 shadow-lg shadow-emerald-500/20">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
                <polyline points="14 2 14 8 20 8" />
                <path d="M9 15h6" />
                <path d="M9 11h3" />
              </svg>
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-white sm:text-lg">
                DocuMind AI{" "}
                <span className="font-normal text-slate-400">—</span>{" "}
                <span className="text-emerald-400">
                  Bilingual UAE Document Assistant
                </span>
              </h1>
              <p className="text-xs text-slate-400">
                English &amp; العربية • Grounded PDF Q&amp;A with Page Citations
              </p>
            </div>
          </div>

          <div className="hidden items-center gap-2 sm:flex">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Gemini 2.5 Flash
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-5 p-4 sm:p-6 lg:flex-row">
        {/* Left Sidebar: Upload + Sample Questions */}
        <aside className="flex w-full shrink-0 flex-col gap-5 lg:w-80 xl:w-96">
          {/* Upload Card */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 shadow-xl shadow-black/20">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-200">
                Document Upload
              </h2>
              <span className="text-xs text-slate-400" dir="rtl">
                رفع المستند
              </span>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={handleFileInputChange}
              className="hidden"
              aria-label="Upload PDF document"
            />

            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`group flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition-all ${
                isDragging
                  ? "border-emerald-400 bg-emerald-500/10"
                  : "border-slate-700 bg-slate-950/60 hover:border-emerald-500/60 hover:bg-slate-900"
              }`}
            >
              <div
                className={`mb-3 flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
                  isDragging
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-800 text-emerald-400 group-hover:bg-emerald-500/15"
                }`}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-6 w-6"
                  aria-hidden="true"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
              </div>
              <p className="text-sm font-medium text-slate-200">
                Drag &amp; drop a PDF here
              </p>
              <p className="mt-1 text-xs text-slate-400">
                or <span className="text-emerald-400 underline">browse</span>{" "}
                from your device (max 20 MB)
              </p>
              <p className="mt-2 text-xs text-slate-500" dir="rtl">
                اسحب ملف PDF وأفلته هنا أو انقر للاختيار
              </p>
            </div>

            {/* One-Click Demo Sample Contract Button */}
            <div className="mt-3">
              <div className="mb-2.5 flex items-center gap-2 text-[11px] text-slate-500">
                <span className="h-px flex-1 bg-slate-800" />
                <span>or try a built-in demo</span>
                <span className="h-px flex-1 bg-slate-800" />
              </div>
              <button
                type="button"
                onClick={handleLoadSampleContract}
                disabled={isLoadingSample || isLoading}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-left transition-all hover:border-emerald-400/70 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
                    {isLoadingSample ? (
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-emerald-300/40 border-t-emerald-300" />
                    ) : (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-4 w-4"
                        aria-hidden="true"
                      >
                        <path d="M12 3l1.9 5.8L20 10.7l-5 3.6 1.9 5.7-4.9-3.6-4.9 3.6 1.9-5.7-5-3.6 6.1-1.9L12 3z" />
                      </svg>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold text-emerald-200">
                      {isLoadingSample
                        ? "Loading Sample Contract..."
                        : "Load Sample UAE Contract"}
                    </span>
                    <span
                      className="block truncate text-[11px] text-emerald-300/75"
                      dir="rtl"
                    >
                      عقد عمل وإيجار نموذجي (إنجليزي + عربي)
                    </span>
                  </span>
                </span>
                <span className="shrink-0 rounded-md border border-emerald-400/30 bg-emerald-950/70 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                  EN / AR
                </span>
              </button>
            </div>

            {/* Uploaded File Info */}
            {pdfFile && (
              <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-4 w-4"
                        aria-hidden="true"
                      >
                        <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
                        <polyline points="14 2 14 8 20 8" />
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <p
                        className="truncate text-sm font-medium text-emerald-100"
                        title={pdfFile.name}
                      >
                        {pdfFile.name}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-emerald-300/80">
                        <span>{formatFileSize(pdfFile.size)}</span>
                        {pageCount !== null && (
                          <>
                            <span>•</span>
                            <span>
                              {pageCount}{" "}
                              {pageCount === 1 ? "page" : "pages"}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleRemoveFile}
                    className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-800 hover:text-rose-400"
                    title="Remove PDF"
                    aria-label="Remove uploaded PDF"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-4 w-4"
                    >
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Sample Question Chips */}
          <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 shadow-xl shadow-black/20">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-200">
                Quick Prompts
              </h2>
              <span className="text-xs text-slate-400" dir="rtl">
                أسئلة سريعة
              </span>
            </div>

            <div className="space-y-4">
              <div>
                <p className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  English
                </p>
                <div className="flex flex-col gap-2">
                  {SAMPLE_QUESTIONS.filter((q) => q.lang === "en").map(
                    (chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        disabled={isLoading}
                        onClick={() => handleSampleClick(chip)}
                        className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-left text-xs leading-relaxed text-slate-300 transition-all hover:border-emerald-500/50 hover:bg-emerald-500/10 hover:text-emerald-200 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {chip.label}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div className="border-t border-slate-800/80 pt-3">
                <p
                  className="mb-2 text-[11px] font-semibold text-slate-400"
                  dir="rtl"
                >
                  العربية
                </p>
                <div className="flex flex-col gap-2">
                  {SAMPLE_QUESTIONS.filter((q) => q.lang === "ar").map(
                    (chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        dir="rtl"
                        disabled={isLoading}
                        onClick={() => handleSampleClick(chip)}
                        className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-right text-xs leading-relaxed text-slate-300 transition-all hover:border-emerald-500/50 hover:bg-emerald-500/10 hover:text-emerald-200 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {chip.label}
                      </button>
                    )
                  )}
                </div>
              </div>
            </div>
          </section>
        </aside>

        {/* Right Main Chat Panel */}
        <main className="flex min-h-[540px] flex-1 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 shadow-xl shadow-black/20 lg:h-[calc(100vh-7.5rem)]">
          {/* Chat Toolbar */}
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/90 px-4 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  pdfFile
                    ? "bg-emerald-400 shadow-sm shadow-emerald-400/60"
                    : "bg-slate-600"
                }`}
              />
              <span className="truncate text-sm font-medium text-slate-200">
                {pdfFile ? `Chatting with: ${pdfFile.name}` : "No PDF loaded"}
              </span>
            </div>

            <button
              type="button"
              onClick={handleClearChat}
              disabled={messages.length === 0 || isLoading}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-3.5 w-3.5"
                aria-hidden="true"
              >
                <polyline points="3 6 5 6 21 6" />
                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                <path d="M10 11v6" />
                <path d="M14 11v6" />
              </svg>
              Clear Chat
            </button>
          </div>

          {/* Messages Container */}
          <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center py-10 text-center">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-7 w-7"
                    aria-hidden="true"
                  >
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                </div>
                <h3 className="text-lg font-semibold text-white">
                  {pdfFile
                    ? "Document ready — ask anything!"
                    : "Upload a PDF to start chatting"}
                </h3>
                <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-400">
                  {pdfFile
                    ? "Ask questions in English or Arabic. DocuMind AI answers strictly from your uploaded PDF and cites page numbers."
                    : "Drop an English, Arabic, or bilingual UAE contract, policy, or report on the left to ask questions and get cited answers."}
                </p>
                <p
                  className="mt-3 max-w-md text-sm leading-relaxed text-emerald-300/80"
                  dir="rtl"
                >
                  {pdfFile
                    ? "اطرح سؤالك باللغة العربية أو الإنجليزية وسأجيبك بدقة من المستند مع ذكر أرقام الصفحات."
                    : "ارفع مستند PDF باللغة العربية أو الإنجليزية لبدء المحادثة والحصول على إجابات موثّقة بأرقام الصفحات."}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((msg) => {
                  const rtl = isArabicText(msg.content);
                  const isUser = msg.role === "user";

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${
                        isUser ? "items-end" : "items-start"
                      }`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-3 shadow-sm sm:max-w-[78%] ${
                          isUser
                            ? "rounded-br-md bg-emerald-600 text-white"
                            : "rounded-bl-md border border-slate-800 bg-slate-950/90 text-slate-100"
                        }`}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-4 text-[11px]">
                          <span
                            className={`font-semibold ${
                              isUser ? "text-emerald-100" : "text-emerald-400"
                            }`}
                          >
                            {isUser ? "You" : "DocuMind AI"}
                          </span>
                          <span
                            className={
                              isUser ? "text-emerald-100/80" : "text-slate-500"
                            }
                          >
                            {msg.timestamp}
                          </span>
                        </div>

                        <div
                          dir={rtl ? "rtl" : "ltr"}
                          className={`whitespace-pre-wrap text-sm leading-relaxed ${
                            rtl ? "text-right" : "text-left"
                          }`}
                        >
                          {msg.content}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Loading Indicator */}
                {isLoading && (
                  <div className="flex items-start">
                    <div className="rounded-2xl rounded-bl-md border border-slate-800 bg-slate-950/90 px-4 py-3">
                      <div className="mb-1.5 text-[11px] font-semibold text-emerald-400">
                        DocuMind AI
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-1.5">
                          <span className="h-2 w-2 animate-bounce rounded-full bg-emerald-400 [animation-delay:-0.3s]" />
                          <span className="h-2 w-2 animate-bounce rounded-full bg-emerald-400 [animation-delay:-0.15s]" />
                          <span className="h-2 w-2 animate-bounce rounded-full bg-emerald-400" />
                        </div>
                        <span className="text-xs text-slate-400">
                          Analyzing document... • جارٍ تحليل المستند...
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {/* Error Banner */}
          {error && (
            <div className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-xs text-rose-200 sm:mx-6">
              <span dir={isArabicText(error) ? "rtl" : "ltr"}>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="shrink-0 font-semibold text-rose-300 hover:text-white"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Chat Input Area */}
          <form
            onSubmit={handleSubmit}
            className="border-t border-slate-800 bg-slate-950/80 p-3 sm:p-4"
          >
            <div className="flex items-end gap-2.5 rounded-xl border border-slate-700/80 bg-slate-900 p-2 focus-within:border-emerald-500/70 focus-within:ring-1 focus-within:ring-emerald-500/40">
              <textarea
                ref={textareaRef}
                rows={1}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleKeyDown}
                dir={inputIsArabic ? "rtl" : "ltr"}
                disabled={isLoading}
                placeholder={
                  pdfFile
                    ? "Ask a question in English or العربية... (Enter to send)"
                    : "Upload a PDF on the left to ask a question..."
                }
                className={`max-h-36 min-h-[40px] flex-1 resize-none bg-transparent px-2 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-60 ${
                  inputIsArabic ? "text-right" : "text-left"
                }`}
              />
              <button
                type="submit"
                disabled={!pdfFile || !question.trim() || isLoading}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
              >
                {isLoading ? (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-500 border-t-emerald-300" />
                ) : (
                  <>
                    <span>Send</span>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2.2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-4 w-4"
                      aria-hidden="true"
                    >
                      <line x1="22" y1="2" x2="11" y2="13" />
                      <polygon points="22 2 15 22 11 13 2 9 22 2" />
                    </svg>
                  </>
                )}
              </button>
            </div>
          </form>
        </main>
      </div>
    </div>
  );
}
