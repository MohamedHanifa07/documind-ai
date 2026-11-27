"use client";

import {
  useState,
  useRef,
  useEffect,
  useSyncExternalStore,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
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

type ThemeMode = "dark" | "light";
type VoiceLang = "en-US" | "ar-AE";
type VoiceGender = "female" | "male";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionInstance extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onend: ((this: SpeechRecognitionInstance, ev: Event) => void) | null;
  onerror:
    | ((
        this: SpeechRecognitionInstance,
        ev: SpeechRecognitionErrorEventLike
      ) => void)
    | null;
  onresult:
    | ((
        this: SpeechRecognitionInstance,
        ev: SpeechRecognitionEventLike
      ) => void)
    | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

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
    label: "لخص أهم النقاط في هذا المستند",
    lang: "ar",
  },
  {
    label: "ما هي الالتزامات والتواريخ والمبالغ الرئيسية؟",
    lang: "ar",
  },
  {
    label: "استعرض الغرامات والرسوم أو بنود إنهاء العقد مع أرقام الصفحات",
    lang: "ar",
  },
];

const CITATION_REGEX =
  /(\[(?:Pages?\s*\d+(?:\s*[-–,]\s*\d+)*|صفحة\s*[\d٠-٩]+(?:\s*[-–,]\s*[\d٠-٩]+)*)\])/gi;

const BOLD_REGEX = /(\*\*[^*\n]+?\*\*)/g;

function isArabicText(text: string): boolean {
  const arabicMatches = text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g);
  return Boolean(arabicMatches && arabicMatches.length > 0);
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function nextMessageId(prefix: "user" | "assistant"): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function getCurrentTimeLabel(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function renderCitationsInText(
  text: string,
  isDark: boolean,
  keyPrefix: string
): ReactNode {
  const parts = text.split(CITATION_REGEX);

  return parts.map((part, index) => {
    const isCitation =
      part.startsWith("[") &&
      part.endsWith("]") &&
      /^(?:\[(?:Pages?\s*\d+(?:\s*[-–,]\s*\d+)*|صفحة\s*[\d٠-٩]+(?:\s*[-–,]\s*[\d٠-٩]+)*)\])$/i.test(
        part
      );

    if (isCitation) {
      return (
        <span
          key={`${keyPrefix}-cite-${index}`}
          className={`mx-0.5 inline-flex items-center rounded-md border px-1.5 py-0.5 align-baseline text-[11px] font-semibold tracking-wide ${
            isDark
              ? "border-[#3E3520] bg-[#241E12] text-[#E5C77B] shadow-[0_0_8px_rgba(212,175,55,0.12)]"
              : "border-[#D6C38E] bg-[#F7EED7] text-[#8A6614]"
          }`}
        >
          {part}
        </span>
      );
    }

    return <span key={`${keyPrefix}-txt-${index}`}>{part}</span>;
  });
}

function renderAssistantContent(content: string, isDark: boolean): ReactNode {
  const boldSegments = content.split(BOLD_REGEX);

  return boldSegments.map((segment, index) => {
    if (
      segment.startsWith("**") &&
      segment.endsWith("**") &&
      segment.length > 4
    ) {
      const innerText = segment.slice(2, -2);
      return (
        <strong
          key={`bold-${index}`}
          className={`font-semibold ${
            isDark ? "text-[#FFFDF8]" : "text-[#0F0F12]"
          }`}
        >
          {renderCitationsInText(innerText, isDark, `b${index}`)}
        </strong>
      );
    }

    return (
      <span key={`seg-${index}`}>
        {renderCitationsInText(segment, isDark, `s${index}`)}
      </span>
    );
  });
}

const subscribeNoop = () => () => {};

function getSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.speechSynthesis !== "undefined" &&
    typeof window.SpeechSynthesisUtterance !== "undefined"
  );
}

function getServerSpeechSynthesisSupported(): boolean {
  return false;
}

const ENGLISH_SPEECH_PRONUNCIATIONS: Array<[RegExp, string]> = [
  [/\bAl\s+Mansoori\b/gi, "Al Man-soori"],
  [/\bTariq\b/gi, "Taariq"],
  [/\bAl\s+Noor\b/gi, "Al-Noor"],
  [/\bEmaar\b/gi, "Eh-maar"],
  [/\bEjari\b/gi, "Eh-jaari"],
  [/\bEmirates\b/gi, "Emir-ates"],
  [/\bMOHRE\b/g, "Moh-ray"],
  [/\bDEWA\b/g, "Dee-wa"],
  [/\bRERA\b/g, "Ree-ra"],
  [/\bAED\b/g, "A E D"],
  [/\bLLC\b/g, "L L C"],
  [/\bUAE\b/g, "U A E"],
  [/\bWPS\b/g, "W P S"],
  [/\bDHA\b/g, "D H A"],
  [/\bRDC\b/g, "R D C"],
];

function formatTextForSpeech(text: string): string {
  let cleaned = text
    .replace(CITATION_REGEX, " ")
    .replace(/【[^】]+】/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*\n]+?)\*\*/g, "$1")
    .replace(/\*([^*\n]+?)\*/g, "$1")
    .replace(/__([^_\n]+?)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/[*#`]/g, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Apply phonetic pronunciation hints only for English speech so Arabic voices read native Arabic cleanly
  if (cleaned && !isArabicText(cleaned)) {
    for (const [pattern, replacement] of ENGLISH_SPEECH_PRONUNCIATIONS) {
      cleaned = cleaned.replace(pattern, replacement);
    }
  }

  return cleaned;
}

const ENGLISH_FEMALE_PRIORITY: RegExp[] = [
  // Primary clear natural female voices
  /google\s+us\s+english/i,
  /microsoft\s+aria/i,
  /microsoft\s+jenny/i,
  /\bsamantha\b/i,
  // Additional Apple Siri-family & Neural female voices
  /\bava\b/i,
  /\bnicky\b/i,
  /\ballison\b/i,
  /\bkaren\b/i,
  /\bmoira\b/i,
  /\btessa\b/i,
  /google\s+uk\s+english\s+female/i,
  /\bnatural\b/i,
  /\benhanced\b/i,
];

const ARABIC_FEMALE_PRIORITY: RegExp[] = [
  // Tier 1: Apple Arabic voices
  /\blaila\b/i,
  /\bmariam\b/i,
  // Tier 2: Natural / Neural Arabic voices
  /microsoft\s+salma/i,
  /microsoft\s+zariyah/i,
  /\bhoda\b/i,
  /\bamina\b/i,
  /\bnatural\b/i,
  /\benhanced\b/i,
];

const ENGLISH_MALE_PRIORITY: RegExp[] = [
  /\bdaniel\b/i,
  /\balex\b/i,
  /microsoft\s+guy/i,
  /microsoft\s+andrew/i,
  /microsoft\s+ryan/i,
  /google\s+uk\s+english\s+male/i,
  /\bdavid\b/i,
  /\bmark\b/i,
  /\bnatural\b/i,
  /\benhanced\b/i,
];

const ARABIC_MALE_PRIORITY: RegExp[] = [
  /\bmaged\b/i,
  /\btariq\b/i,
  /microsoft\s+hamed/i,
  /microsoft\s+hamdan/i,
  /microsoft\s+shakir/i,
  /\bnaayf\b/i,
  /\bnatural\b/i,
  /\benhanced\b/i,
];

const FEMALE_VOICE_PATTERNS = [
  /google\s+us\s+english/i,
  /\b(samantha|ava|nicky|allison|karen|moira|tessa|aria|jenny|zira|victoria|sara|sonia|libby|emma|hazel|susan|kate|catherine|natasha|michelle)\b/i,
  /\b(laila|mariam|salma|zariyah|hoda|amina|fatima|rana|amira|noura|layla)\b/i,
  /google uk english female/i,
  /\bfemale\b/i,
];

const MALE_VOICE_PATTERNS = [
  /\b(david|mark|guy|daniel|ryan|andrew|brian|christopher|eric|alex|arthur|george|james|richard|steffan|tony|aaron)\b/i,
  /\b(hamed|tariq|maged|hamdan|naayf|shakir|bassel|omar|jamal|fahed)\b/i,
  /google uk english male/i,
  /\bmale\b/i,
];

function matchesVoiceGender(name: string, gender: VoiceGender): boolean {
  const patterns =
    gender === "female" ? FEMALE_VOICE_PATTERNS : MALE_VOICE_PATTERNS;
  return patterns.some((pattern) => pattern.test(name));
}

function selectSpeechVoice(
  voices: SpeechSynthesisVoice[],
  isArabic: boolean,
  gender: VoiceGender
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;

  const langPrefix = isArabic ? "ar" : "en";
  const preferredLocales = isArabic ? ["ar-ae", "ar-sa"] : ["en-us", "en-gb"];
  const oppositeGender: VoiceGender = gender === "female" ? "male" : "female";

  const langVoices = voices.filter((v) =>
    v.lang.toLowerCase().startsWith(langPrefix)
  );
  if (langVoices.length === 0) return null;

  const priorityList = isArabic
    ? gender === "female"
      ? ARABIC_FEMALE_PRIORITY
      : ARABIC_MALE_PRIORITY
    : gender === "female"
      ? ENGLISH_FEMALE_PRIORITY
      : ENGLISH_MALE_PRIORITY;

  const scoreVoice = (voice: SpeechSynthesisVoice): number => {
    const name = voice.name;
    const lang = voice.lang.toLowerCase();
    const isOpposite = matchesVoiceGender(name, oppositeGender);

    // Check explicit ordered priority list first (ignoring opposite-gender matches on generic Natural/Enhanced tags)
    for (let idx = 0; idx < priorityList.length; idx++) {
      if (priorityList[idx].test(name)) {
        const isGenericQualityPattern = idx >= priorityList.length - 2;
        if (isGenericQualityPattern && isOpposite) {
          continue;
        }
        // Higher base score for earlier entries in exact priority order
        let score = 1000 - idx * 40;
        // Prefer Enhanced / Premium / Natural variant of the same voice name
        if (/enhanced|premium|natural|online|neural/i.test(name)) {
          score += 12;
        }
        if (preferredLocales[0] && lang === preferredLocales[0]) {
          score += 6;
        } else if (preferredLocales[1] && lang === preferredLocales[1]) {
          score += 3;
        }
        return score;
      }
    }

    // Tier 3: Any other voice matching the requested gender
    let fallbackScore = 0;
    if (matchesVoiceGender(name, gender)) {
      fallbackScore += 200;
    } else if (isOpposite) {
      fallbackScore -= 100;
    }

    if (preferredLocales[0] && lang === preferredLocales[0]) {
      fallbackScore += 25;
    } else if (preferredLocales[1] && lang === preferredLocales[1]) {
      fallbackScore += 18;
    }

    if (/natural|online|neural|premium|enhanced/i.test(name)) {
      fallbackScore += 10;
    }

    return fallbackScore;
  };

  const sorted = [...langVoices].sort((a, b) => scoreVoice(b) - scoreVoice(a));
  return sorted[0] ?? null;
}

export default function Home() {
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [isOpenEnglish, setIsOpenEnglish] = useState(true);
  const [isOpenArabic, setIsOpenArabic] = useState(false);
  const [isGlossy, setIsGlossy] = useState(true);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [voiceLang, setVoiceLang] = useState<VoiceLang>("en-US");
  const [isRecording, setIsRecording] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [autoVoice, setAutoVoice] = useState(true);
  const [voiceGender, setVoiceGender] = useState<VoiceGender>("female");
  const [activeModelLabel, setActiveModelLabel] = useState("Gemini 2.5 Flash");
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(
    null
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const baseQuestionRef = useRef<string>("");
  const autoVoiceRef = useRef(true);
  const voiceGenderRef = useRef<VoiceGender>("female");
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);

  const ttsSupported = useSyncExternalStore(
    subscribeNoop,
    getSpeechSynthesisSupported,
    getServerSpeechSynthesisSupported
  );
  const isDark = theme === "dark";

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  useEffect(() => {
    if (!ttsSupported) return;

    const loadVoices = () => {
      voicesRef.current = window.speechSynthesis.getVoices();
    };

    loadVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", loadVoices);

    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", loadVoices);
      window.speechSynthesis.cancel();
    };
  }, [ttsSupported]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.abort();
        recognitionRef.current = null;
      }
    };
  }, []);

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
    stopSpeaking();
    setPdfFile(null);
    setPageCount(null);
    setMessages([]);
    setError(null);
  }

  async function handleLoadSampleContract() {
    if (isLoadingSample || isLoading) return;
    stopSpeaking();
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

  function stopSpeaking() {
    if (ttsSupported) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMessageId(null);
  }

  function speakMessage(messageId: string, rawContent: string) {
    if (!ttsSupported) return;

    const cleanText = formatTextForSpeech(rawContent);
    if (!cleanText) return;

    window.speechSynthesis.cancel();

    const arabic = isArabicText(cleanText);
    const availableVoices =
      voicesRef.current.length > 0
        ? voicesRef.current
        : window.speechSynthesis.getVoices();
    const chosenVoice = selectSpeechVoice(
      availableVoices,
      arabic,
      voiceGenderRef.current
    );

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = chosenVoice?.lang || (arabic ? "ar-AE" : "en-US");
    if (chosenVoice) {
      utterance.voice = chosenVoice;
    }
    utterance.rate = 0.94;
    utterance.pitch = 1.03;

    utterance.onstart = () => {
      setSpeakingMessageId(messageId);
    };
    utterance.onend = () => {
      setSpeakingMessageId((current) =>
        current === messageId ? null : current
      );
    };
    utterance.onerror = () => {
      setSpeakingMessageId((current) =>
        current === messageId ? null : current
      );
    };

    setSpeakingMessageId(messageId);
    window.speechSynthesis.speak(utterance);
  }

  function handleToggleSpeakMessage(messageId: string, rawContent: string) {
    if (!ttsSupported) return;
    if (speakingMessageId === messageId) {
      stopSpeaking();
      return;
    }
    speakMessage(messageId, rawContent);
  }

  function handleToggleAutoVoice() {
    setAutoVoice((prev) => {
      const next = !prev;
      autoVoiceRef.current = next;
      if (!next) {
        stopSpeaking();
      }
      return next;
    });
  }

  function handleToggleVoiceGender() {
    stopSpeaking();
    setVoiceGender((prev) => {
      const next: VoiceGender = prev === "female" ? "male" : "female";
      voiceGenderRef.current = next;
      return next;
    });
  }

  function stopVoiceRecording() {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        recognitionRef.current.abort();
      }
      recognitionRef.current = null;
    }
    setIsRecording(false);
  }

  function handleToggleVoiceLang() {
    if (isRecording) {
      stopVoiceRecording();
    }
    setVoiceNotice(null);
    setVoiceLang((prev) => (prev === "en-US" ? "ar-AE" : "en-US"));
  }

  function handleToggleVoiceRecording() {
    if (isLoading) return;

    if (isRecording) {
      stopVoiceRecording();
      textareaRef.current?.focus();
      return;
    }

    stopSpeaking();
    setVoiceNotice(null);

    const speechWindow = window as SpeechWindow;
    const SpeechRecognitionCtor =
      speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;

    if (!SpeechRecognitionCtor) {
      setVoiceNotice(
        "Voice input is not supported in this browser. Please use Chrome, Edge, or Safari."
      );
      return;
    }

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = voiceLang;
      recognition.continuous = true;
      recognition.interimResults = true;

      baseQuestionRef.current = question.trim();

      recognition.onstart = () => {
        setIsRecording(true);
        setVoiceNotice(null);
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        let finalTranscript = "";
        let interimTranscript = "";

        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const segment = result?.[0]?.transcript ?? "";
          if (result.isFinal) {
            finalTranscript += segment;
          } else {
            interimTranscript += segment;
          }
        }

        const spoken = `${finalTranscript}${interimTranscript}`.trim();
        const combined = [baseQuestionRef.current, spoken]
          .filter(Boolean)
          .join(" ");
        setQuestion(combined);
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error === "aborted") {
          setIsRecording(false);
          return;
        }

        if (
          event.error === "not-allowed" ||
          event.error === "service-not-allowed"
        ) {
          setVoiceNotice(
            "Microphone permission was denied. Enable microphone access in your browser settings to use voice input."
          );
        } else if (event.error === "audio-capture") {
          setVoiceNotice(
            "No microphone was detected. Please connect a microphone and try again."
          );
        } else if (event.error === "no-speech") {
          setVoiceNotice(
            voiceLang === "ar-AE"
              ? "لم يتم التقاط صوت. اضغط على الميكروفون وتحدث بوضوح."
              : "No speech detected. Tap the microphone and speak clearly."
          );
        } else if (event.error === "network") {
          setVoiceNotice(
            "Voice recognition requires an active internet connection."
          );
        } else {
          setVoiceNotice(
            "Voice input could not start. Please try again or type your question."
          );
        }
        setIsRecording(false);
        recognitionRef.current = null;
      };

      recognition.onend = () => {
        setIsRecording(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setVoiceNotice(
        "Unable to access the microphone. Check browser permissions or use HTTPS/localhost."
      );
      setIsRecording(false);
      recognitionRef.current = null;
    }
  }

  function handleClearChat() {
    stopSpeaking();
    setMessages([]);
    setError(null);
  }

  async function sendQuestion(promptText: string) {
    if (isRecording) {
      stopVoiceRecording();
    }
    const trimmed = promptText.trim();
    if (!trimmed || isLoading) return;

    if (!pdfFile) {
      setError("Please upload a PDF document first before asking a question.");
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
        modelLabel?: string;
        modelUsed?: string;
        error?: string;
      };

      if (!response.ok || !data.answer) {
        throw new Error(data.error || "Failed to generate a response.");
      }

      if (typeof data.pageCount === "number" && data.pageCount > 0) {
        setPageCount(data.pageCount);
      }

      if (data.modelLabel) {
        setActiveModelLabel(data.modelLabel);
      } else if (data.modelUsed) {
        setActiveModelLabel(data.modelUsed);
      }

      const assistantMessage: ChatMessage = {
        id: nextMessageId("assistant"),
        role: "assistant",
        content: data.answer,
        timestamp: getCurrentTimeLabel(),
      };

      setMessages((prev) => [...prev, assistantMessage]);

      if (autoVoiceRef.current && ttsSupported) {
        speakMessage(assistantMessage.id, assistantMessage.content);
      }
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

  // Bubble & input bar glossy glass vs flat solid matte classes
  const userBubbleSurface = isGlossy
    ? isDark
      ? "backdrop-blur-xl bg-[#D4AF37]/[0.14] glossy-user-dark text-[#FDFBF7]"
      : "backdrop-blur-xl bg-[#D4AF37]/[0.16] glossy-user-light text-[#18181B]"
    : isDark
      ? "border border-[#C5A862]/45 bg-[#231D12] text-[#FDFBF7]"
      : "border border-[#D4AF37]/50 bg-[#F5ECD4] text-[#18181B]";

  const aiBubbleSurface = isGlossy
    ? isDark
      ? "backdrop-blur-xl bg-white/[0.07] glossy-ai-dark text-[#FDFBF7]"
      : "backdrop-blur-xl bg-white/75 glossy-ai-light text-[#18181B]"
    : isDark
      ? "border border-[#2D2A22] bg-[#1C1C1E] text-[#FDFBF7]"
      : "border border-[#E5DEC9] bg-[#FFFFFF] text-[#18181B]";

  const inputBarSurface = isGlossy
    ? isDark
      ? "backdrop-blur-xl bg-white/[0.06] glossy-input-dark border border-white/15 focus-within:border-[#D4AF37]/85 focus-within:ring-1 focus-within:ring-[#D4AF37]/40"
      : "backdrop-blur-xl bg-white/80 glossy-input-light border border-[#D8CCA8] focus-within:border-[#B48A28] focus-within:ring-1 focus-within:ring-[#B48A28]/35"
    : isDark
      ? "border border-[#2D2A22] bg-[#1A1A1A] focus-within:border-[#D4AF37]/80 focus-within:ring-1 focus-within:ring-[#D4AF37]/35"
      : "border border-[#E5DEC9] bg-[#FFFFFF] focus-within:border-[#B48A28] focus-within:ring-1 focus-within:ring-[#B48A28]/30";

  return (
    <div
      data-theme={theme}
      className={`flex min-h-screen flex-col overflow-x-hidden transition-colors duration-200 ${
        isDark
          ? "bg-[#0E0E0E] text-[#FDFBF7]"
          : "bg-[#FAF8F5] text-[#18181B]"
      }`}
    >
      {/* Solid Matte Executive Header */}
      <header
        className={`sticky top-0 z-20 transition-colors duration-200 ${
          isDark ? "bg-[#0E0E0E]" : "bg-[#FAF8F5]"
        }`}
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2.5 px-4 py-3 sm:gap-4 sm:px-6 sm:py-3.5">
          {/* Brand */}
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border sm:h-10 sm:w-10 ${
                isDark
                  ? "border-[#E5C77B]/40 bg-gradient-to-br from-[#E5C77B] via-[#D4AF37] to-[#9E7F34] text-[#0E0E0E] shadow-[0_0_20px_rgba(212,175,55,0.28)]"
                  : "border-[#B48A28]/40 bg-gradient-to-br from-[#E2C26B] via-[#D4AF37] to-[#A67D1E] text-[#FFFFFF] shadow-[0_4px_14px_rgba(180,138,40,0.26)]"
              }`}
            >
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
            <div className="min-w-0">
              <h1
                className={`truncate text-sm font-semibold tracking-tight sm:text-lg ${
                  isDark ? "text-[#FDFBF7]" : "text-[#18181B]"
                }`}
              >
                DocuMind AI{" "}
                <span
                  className={
                    isDark
                      ? "font-light text-[#C5A862]/60"
                      : "font-light text-[#B48A28]/60"
                  }
                >
                  —
                </span>{" "}
                <span
                  className={
                    isDark
                      ? "bg-gradient-to-r from-[#E8CFA0] via-[#D4AF37] to-[#C5A862] bg-clip-text text-transparent"
                      : "text-[#B48A28]"
                  }
                >
                  Bilingual UAE Document Assistant
                </span>
              </h1>
              <p
                className={`truncate text-[11px] sm:text-xs ${
                  isDark ? "text-[#A89A72]" : "text-[#57534E]"
                }`}
              >
                English &amp; العربية • Grounded Executive PDF Intelligence with
                Page Citations
              </p>
            </div>
          </div>

          {/* Right Controls: Auto-Voice + Glossy + Theme + Gemini Badge */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Optional Auto-Voice TTS Toggle (hidden if SpeechSynthesis unsupported) */}
            {ttsSupported && (
              <button
                type="button"
                aria-pressed={autoVoice}
                onClick={handleToggleAutoVoice}
                title="Automatically read DocuMind AI replies aloud in English or Arabic"
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wide transition-all sm:px-3 sm:text-xs ${
                  autoVoice
                    ? isDark
                      ? "border-[#D4AF37]/60 bg-[#231D11] text-[#E8CFA0] hover:border-[#D4AF37]"
                      : "border-[#B48A28]/55 bg-[#F8F0DC] text-[#8E6914] hover:border-[#B48A28]"
                    : isDark
                      ? "border-[#2D2A22] bg-[#141414] text-[#A89A72] hover:border-[#C5A862]/50 hover:text-[#FDFBF7]"
                      : "border-[#E5DEC9] bg-[#FFFFFF] text-[#57534E] hover:border-[#B48A28]/50 hover:text-[#18181B]"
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
                  className={`h-3.5 w-3.5 shrink-0 ${
                    autoVoice
                      ? isDark
                        ? "text-[#D4AF37]"
                        : "text-[#B48A28]"
                      : "opacity-70"
                  }`}
                  aria-hidden="true"
                >
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  {autoVoice ? (
                    <>
                      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                    </>
                  ) : (
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  )}
                </svg>
                <span>Auto-Voice: {autoVoice ? "ON" : "OFF"}</span>
              </button>
            )}

            {/* Voice Gender Preference Pill (Female / Male) */}
            {ttsSupported && (
              <button
                type="button"
                aria-label={
                  voiceGender === "female"
                    ? "Switch TTS voice to Male"
                    : "Switch TTS voice to Female"
                }
                onClick={handleToggleVoiceGender}
                title={`Voice gender: ${voiceGender === "female" ? "Female" : "Male"} — click to switch`}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wide transition-all sm:px-3 sm:text-xs ${
                  isDark
                    ? "border-[#C5A862]/45 bg-[#1C1912] text-[#E8CFA0] hover:border-[#D4AF37]"
                    : "border-[#D6C38E] bg-[#FAF4E4] text-[#8E6914] hover:border-[#B48A28]"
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
                  className={`h-3.5 w-3.5 shrink-0 ${
                    isDark ? "text-[#D4AF37]" : "text-[#B48A28]"
                  }`}
                  aria-hidden="true"
                >
                  <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
                <span>
                  Voice: {voiceGender === "female" ? "Female" : "Male"}
                </span>
              </button>
            )}

            {/* Control 1: Glossy Chat & Input Toggle */}
            <button
              type="button"
              aria-pressed={isGlossy}
              onClick={() => setIsGlossy((prev) => !prev)}
              title="Toggle glossy glass finish on chat bubbles and input bar"
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wide transition-all sm:px-3 sm:text-xs ${
                isGlossy
                  ? isDark
                    ? "border-[#D4AF37]/60 bg-[#231D11] text-[#E8CFA0] hover:border-[#D4AF37]"
                    : "border-[#B48A28]/55 bg-[#F8F0DC] text-[#8E6914] hover:border-[#B48A28]"
                  : isDark
                    ? "border-[#2D2A22] bg-[#141414] text-[#A89A72] hover:border-[#C5A862]/50 hover:text-[#FDFBF7]"
                    : "border-[#E5DEC9] bg-[#FFFFFF] text-[#57534E] hover:border-[#B48A28]/50 hover:text-[#18181B]"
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
                className={`h-3.5 w-3.5 shrink-0 ${
                  isGlossy
                    ? isDark
                      ? "text-[#D4AF37]"
                      : "text-[#B48A28]"
                    : "opacity-70"
                }`}
                aria-hidden="true"
              >
                <path d="M12 3l1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7L12 3z" />
                <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" />
              </svg>
              <span>Glossy: {isGlossy ? "ON" : "OFF"}</span>
            </button>

            {/* Control 2: Dark / Light Theme Toggle */}
            <button
              type="button"
              aria-label={
                isDark ? "Switch to Light Mode" : "Switch to Dark Mode"
              }
              aria-pressed={!isDark}
              onClick={() =>
                setTheme((prev) => (prev === "dark" ? "light" : "dark"))
              }
              title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wide transition-all sm:px-3 sm:text-xs ${
                isDark
                  ? "border-[#2D2A22] bg-[#141414] text-[#E8CFA0] hover:border-[#C5A862]/65 hover:bg-[#1E1A11]"
                  : "border-[#E5DEC9] bg-[#FFFFFF] text-[#18181B] hover:border-[#B48A28]/60 hover:bg-[#FAF4E6]"
              }`}
            >
              {isDark ? (
                <>
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3.5 w-3.5 shrink-0 text-[#D4AF37]"
                    aria-hidden="true"
                  >
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                  <span>Dark</span>
                </>
              ) : (
                <>
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="h-3.5 w-3.5 shrink-0 text-[#B48A28]"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2" />
                    <path d="M12 20v2" />
                    <path d="m4.93 4.93 1.41 1.41" />
                    <path d="m17.66 17.66 1.41 1.41" />
                    <path d="M2 12h2" />
                    <path d="M20 12h2" />
                    <path d="m6.34 17.66-1.41 1.41" />
                    <path d="m19.07 4.93-1.41 1.41" />
                  </svg>
                  <span>Light</span>
                </>
              )}
            </button>

            {/* Glowing Gold Gemini 2.5 Flash Badge */}
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wide sm:gap-2 sm:px-3.5 sm:text-xs ${
                isDark
                  ? "gold-glow-badge border-[#D4AF37]/60 bg-gradient-to-r from-[#231D11] via-[#1B170E] to-[#231D11] text-[#E8CFA0]"
                  : "gold-glow-badge-light border-[#B48A28]/55 bg-gradient-to-r from-[#F9F2E1] via-[#FFFFFF] to-[#F9F2E1] text-[#8E6914]"
              }`}
            >
              <span className="relative flex h-2 w-2 shrink-0">
                <span
                  className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-70 ${
                    isDark ? "bg-[#D4AF37]" : "bg-[#B48A28]"
                  }`}
                />
                <span
                  className={`relative inline-flex h-2 w-2 rounded-full ${
                    isDark ? "bg-[#D4AF37]" : "bg-[#B48A28]"
                  }`}
                />
              </span>
              <span>{activeModelLabel}</span>
            </span>
          </div>
        </div>
        <div
          className={`h-px w-full opacity-80 ${
            isDark ? "gold-hairline" : "gold-hairline-light"
          }`}
        />
      </header>

      {/* Main Executive Workspace */}
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-5 p-4 sm:p-6 lg:flex-row">
        {/* Left Sidebar: Solid Matte Panels */}
        <aside className="flex w-full shrink-0 flex-col gap-5 lg:w-80 xl:w-96">
          {/* Document Upload Panel (Solid Matte) */}
          <section
            className={`rounded-2xl border p-4 transition-colors duration-200 ${
              isDark
                ? "border-[#2D2A22] bg-[#141414] shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
                : "border-[#E5DEC9] bg-[#FFFFFF] shadow-[0_10px_28px_rgba(120,96,42,0.06)]"
            }`}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2
                className={`text-sm font-semibold tracking-wide ${
                  isDark ? "text-[#FDFBF7]" : "text-[#18181B]"
                }`}
              >
                Document Upload
              </h2>
              <span
                className={`text-xs font-medium ${
                  isDark ? "text-[#A89A72]" : "text-[#57534E]"
                }`}
                dir="rtl"
              >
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
              className={`group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-6 text-center transition-all ${
                isDragging
                  ? isDark
                    ? "border-[#D4AF37] bg-[#221D11] shadow-[0_0_24px_rgba(212,175,55,0.16)]"
                    : "border-[#B48A28] bg-[#FAF2DE] shadow-[0_0_20px_rgba(180,138,40,0.14)]"
                  : isDark
                    ? "border-[#3B3527] bg-[#1A1A1A] hover:border-[#C5A862]/75 hover:bg-[#1E1C17]"
                    : "border-[#D8CEB3] bg-[#FAF8F5] hover:border-[#B48A28] hover:bg-[#F5EFE0]"
              }`}
            >
              <div
                className={`mb-2.5 flex h-11 w-11 items-center justify-center rounded-full border transition-all ${
                  isDragging
                    ? isDark
                      ? "border-[#D4AF37]/60 bg-[#2E2615] text-[#E8CFA0]"
                      : "border-[#B48A28]/50 bg-[#F3E6C3] text-[#8E6914]"
                    : isDark
                      ? "border-[#2D2A22] bg-[#222222] text-[#C5A862] group-hover:border-[#C5A862]/50 group-hover:bg-[#2A2417] group-hover:text-[#D4AF37]"
                      : "border-[#E5DEC9] bg-[#FFFFFF] text-[#B48A28] group-hover:border-[#B48A28]/50 group-hover:bg-[#F7EED7]"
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
                  className="h-5 w-5"
                  aria-hidden="true"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
              </div>
              <p
                className={`text-sm font-medium ${
                  isDark ? "text-[#FDFBF7]" : "text-[#18181B]"
                }`}
              >
                Drag &amp; drop a PDF here
              </p>
              <p
                className={`mt-1 text-xs ${
                  isDark ? "text-[#A89A72]" : "text-[#57534E]"
                }`}
              >
                or{" "}
                <span
                  className={`font-medium underline underline-offset-2 ${
                    isDark
                      ? "text-[#D4AF37] decoration-[#D4AF37]/60"
                      : "text-[#B48A28] decoration-[#B48A28]/60"
                  }`}
                >
                  browse
                </span>{" "}
                from your device (max 20 MB)
              </p>
              <p
                className={`mt-1.5 text-xs ${
                  isDark ? "text-[#A89A72]/75" : "text-[#57534E]/80"
                }`}
                dir="rtl"
              >
                اسحب ملف PDF وأفلته هنا أو انقر للاختيار
              </p>
            </div>

            {/* One-Click Demo Sample Contract Card */}
            <div className="mt-3.5">
              <div
                className={`mb-2.5 flex items-center gap-2 text-[11px] ${
                  isDark ? "text-[#A89A72]/75" : "text-[#57534E]/80"
                }`}
              >
                <span
                  className={`h-px flex-1 ${
                    isDark ? "bg-[#2D2A22]" : "bg-[#E5DEC9]"
                  }`}
                />
                <span>or try a built-in demo</span>
                <span
                  className={`h-px flex-1 ${
                    isDark ? "bg-[#2D2A22]" : "bg-[#E5DEC9]"
                  }`}
                />
              </div>
              <button
                type="button"
                onClick={handleLoadSampleContract}
                disabled={isLoadingSample || isLoading}
                className={`group flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                  isDark
                    ? "border-[#C5A862]/45 bg-gradient-to-r from-[#241E12] via-[#1E1A11] to-[#241E12] hover:border-[#D4AF37] hover:shadow-[0_0_20px_rgba(212,175,55,0.16)]"
                    : "border-[#D6C38E] bg-gradient-to-r from-[#FAF3E1] via-[#FDFBF5] to-[#FAF3E1] hover:border-[#B48A28] hover:shadow-[0_4px_14px_rgba(180,138,40,0.14)]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-transform group-hover:scale-105 ${
                      isDark
                        ? "border-[#D4AF37]/40 bg-[#2C2414] text-[#D4AF37]"
                        : "border-[#D6C38E] bg-[#F5E8C4] text-[#B48A28]"
                    }`}
                  >
                    {isLoadingSample ? (
                      <span
                        className={`h-3.5 w-3.5 animate-spin rounded-full border-2 ${
                          isDark
                            ? "border-[#D4AF37]/30 border-t-[#D4AF37]"
                            : "border-[#B48A28]/30 border-t-[#B48A28]"
                        }`}
                      />
                    ) : (
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        className="h-4 w-4"
                        aria-hidden="true"
                      >
                        <path d="M12 2.5l2.7 5.56 6.13.85-4.46 4.29 1.09 6.08L12 16.36l-5.46 2.92 1.09-6.08-4.46-4.29 6.13-.85L12 2.5z" />
                      </svg>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span
                      className={`block truncate text-xs font-semibold ${
                        isDark ? "text-[#FDFBF7]" : "text-[#18181B]"
                      }`}
                    >
                      {isLoadingSample
                        ? "Loading Sample Contract..."
                        : "Try Sample UAE Contract"}
                    </span>
                    <span
                      className={`block truncate text-[11px] ${
                        isDark ? "text-[#C5A862]" : "text-[#9A741B]"
                      }`}
                      dir="rtl"
                    >
                      عقد عمل وإيجار نموذجي
                    </span>
                  </span>
                </span>
                <span
                  className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold tracking-wider ${
                    isDark
                      ? "border-[#C5A862]/40 bg-[#141414] text-[#D4AF37]"
                      : "border-[#D6C38E] bg-[#FFFFFF] text-[#B48A28]"
                  }`}
                >
                  EN / AR
                </span>
              </button>
            </div>

            {/* Uploaded File Info Card */}
            {pdfFile && (
              <div
                className={`mt-4 rounded-xl border p-3 ${
                  isDark
                    ? "border-[#C5A862]/40 bg-[#1D1C18]"
                    : "border-[#D6C38E] bg-[#FAF6EC]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <div
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                        isDark
                          ? "border-[#D4AF37]/30 bg-[#2A2416] text-[#D4AF37]"
                          : "border-[#D6C38E] bg-[#F4E6C1] text-[#B48A28]"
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
                        className="h-4 w-4"
                        aria-hidden="true"
                      >
                        <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
                        <polyline points="14 2 14 8 20 8" />
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <p
                        className={`truncate text-sm font-medium ${
                          isDark ? "text-[#FDFBF7]" : "text-[#18181B]"
                        }`}
                        title={pdfFile.name}
                      >
                        {pdfFile.name}
                      </p>
                      <div
                        className={`mt-1 flex flex-wrap items-center gap-2 text-xs ${
                          isDark ? "text-[#A89A72]" : "text-[#57534E]"
                        }`}
                      >
                        <span>{formatFileSize(pdfFile.size)}</span>
                        {pageCount !== null && (
                          <>
                            <span
                              className={
                                isDark
                                  ? "text-[#C5A862]/50"
                                  : "text-[#B48A28]/50"
                              }
                            >
                              •
                            </span>
                            <span
                              className={
                                isDark ? "text-[#C5A862]" : "text-[#9A741B]"
                              }
                            >
                              {pageCount} {pageCount === 1 ? "page" : "pages"}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleRemoveFile}
                    className={`cursor-pointer rounded-lg p-1 transition-colors ${
                      isDark
                        ? "text-[#A89A72] hover:bg-[#2D2A22] hover:text-rose-300"
                        : "text-[#57534E] hover:bg-[#EFE6D2] hover:text-rose-600"
                    }`}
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

          {/* Quick Sample Prompt Accordion (Solid Matte) */}
          <section
            className={`rounded-2xl border p-3.5 transition-colors duration-200 ${
              isDark
                ? "border-[#2D2A22] bg-[#141414] shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
                : "border-[#E5DEC9] bg-[#FFFFFF] shadow-[0_10px_28px_rgba(120,96,42,0.06)]"
            }`}
          >
            <div className="mb-2.5 flex items-center justify-between px-0.5">
              <h2
                className={`text-sm font-semibold tracking-wide ${
                  isDark ? "text-[#FDFBF7]" : "text-[#18181B]"
                }`}
              >
                Quick Prompts
              </h2>
              <span
                className={`text-xs font-medium ${
                  isDark ? "text-[#A89A72]" : "text-[#57534E]"
                }`}
                dir="rtl"
              >
                أسئلة سريعة
              </span>
            </div>

            <div
              className={`divide-y overflow-hidden rounded-xl border ${
                isDark
                  ? "divide-[#2D2A22] border-[#2D2A22] bg-[#141414]"
                  : "divide-[#E5DEC9] border-[#E5DEC9] bg-[#FAF8F5]"
              }`}
            >
              {/* ENGLISH Accordion */}
              <div>
                <button
                  type="button"
                  aria-expanded={isOpenEnglish}
                  onClick={() => setIsOpenEnglish((prev) => !prev)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                    isDark
                      ? "bg-[#1C1C1E] hover:bg-[#221F17]"
                      : "bg-[#FAF8F5] hover:bg-[#F3ECE0]"
                  }`}
                >
                  <span
                    className={`text-[11px] font-semibold tracking-widest uppercase ${
                      isDark ? "text-[#C5A862]" : "text-[#B48A28]"
                    }`}
                  >
                    ENGLISH
                  </span>
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                      isDark ? "text-[#C5A862]" : "text-[#B48A28]"
                    } ${isOpenEnglish ? "rotate-180" : "rotate-0"}`}
                    aria-hidden="true"
                  >
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>

                {isOpenEnglish && (
                  <div
                    className={`flex flex-col gap-1.5 border-t p-2 ${
                      isDark
                        ? "border-[#2D2A22] bg-[#141414]"
                        : "border-[#E5DEC9] bg-[#FAF8F5]"
                    }`}
                  >
                    {SAMPLE_QUESTIONS.filter((q) => q.lang === "en").map(
                      (chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          disabled={isLoading}
                          onClick={() => handleSampleClick(chip)}
                          className={`cursor-pointer rounded-lg border px-2.5 py-2 text-left text-xs leading-snug transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                            isDark
                              ? "border-[#2D2A22] bg-[#1C1C1E] text-[#FDFBF7]/90 hover:border-[#C5A862]/65 hover:bg-[#242016] hover:text-[#FDFBF7]"
                              : "border-[#E5DEC9] bg-[#FFFFFF] text-[#18181B] hover:border-[#B48A28]/60 hover:bg-[#FAF4E4]"
                          }`}
                        >
                          {chip.label}
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>

              {/* ARABIC Accordion */}
              <div>
                <button
                  type="button"
                  aria-expanded={isOpenArabic}
                  onClick={() => setIsOpenArabic((prev) => !prev)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                    isDark
                      ? "bg-[#1C1C1E] hover:bg-[#221F17]"
                      : "bg-[#FAF8F5] hover:bg-[#F3ECE0]"
                  }`}
                >
                  <span
                    className={`text-[11px] font-semibold tracking-wider ${
                      isDark ? "text-[#C5A862]" : "text-[#B48A28]"
                    }`}
                  >
                    ARABIC (العربية)
                  </span>
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
                      isDark ? "text-[#C5A862]" : "text-[#B48A28]"
                    } ${isOpenArabic ? "rotate-180" : "rotate-0"}`}
                    aria-hidden="true"
                  >
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>

                {isOpenArabic && (
                  <div
                    className={`flex flex-col gap-1.5 border-t p-2 ${
                      isDark
                        ? "border-[#2D2A22] bg-[#141414]"
                        : "border-[#E5DEC9] bg-[#FAF8F5]"
                    }`}
                  >
                    {SAMPLE_QUESTIONS.filter((q) => q.lang === "ar").map(
                      (chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          dir="rtl"
                          disabled={isLoading}
                          onClick={() => handleSampleClick(chip)}
                          className={`cursor-pointer rounded-lg border px-2.5 py-2 text-right text-xs leading-snug transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                            isDark
                              ? "border-[#2D2A22] bg-[#1C1C1E] text-[#FDFBF7]/90 hover:border-[#C5A862]/65 hover:bg-[#242016] hover:text-[#FDFBF7]"
                              : "border-[#E5DEC9] bg-[#FFFFFF] text-[#18181B] hover:border-[#B48A28]/60 hover:bg-[#FAF4E4]"
                          }`}
                        >
                          {chip.label}
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>
        </aside>

        {/* Right Main Executive Chat Panel (Solid Matte Container) */}
        <main
          className={`flex min-h-[540px] flex-1 flex-col overflow-hidden rounded-2xl border transition-colors duration-200 lg:h-[calc(100vh-7.5rem)] ${
            isDark
              ? "border-[#2D2A22] bg-[#141414] shadow-[0_12px_36px_rgba(0,0,0,0.45)]"
              : "border-[#E5DEC9] bg-[#FFFFFF] shadow-[0_10px_28px_rgba(120,96,42,0.06)]"
          }`}
        >
          {/* Chat Toolbar (Solid Matte) */}
          <div
            className={`flex items-center justify-between border-b px-4 py-3 sm:px-5 ${
              isDark
                ? "border-[#2D2A22] bg-[#141414]"
                : "border-[#E5DEC9] bg-[#FFFFFF]"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  pdfFile
                    ? isDark
                      ? "bg-[#D4AF37] shadow-[0_0_10px_rgba(212,175,55,0.75)]"
                      : "bg-[#B48A28] shadow-[0_0_8px_rgba(180,138,40,0.45)]"
                    : isDark
                      ? "bg-[#4A4436]"
                      : "bg-[#D6CFC0]"
                }`}
              />
              <span
                className={`truncate text-sm font-medium ${
                  isDark ? "text-[#FDFBF7]" : "text-[#18181B]"
                }`}
              >
                {pdfFile ? (
                  <>
                    <span
                      className={isDark ? "text-[#A89A72]" : "text-[#57534E]"}
                    >
                      Active Document:
                    </span>{" "}
                    {pdfFile.name}
                  </>
                ) : (
                  <span
                    className={isDark ? "text-[#A89A72]" : "text-[#57534E]"}
                  >
                    No PDF loaded
                  </span>
                )}
              </span>
            </div>

            <button
              type="button"
              onClick={handleClearChat}
              disabled={messages.length === 0 || isLoading}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                isDark
                  ? "border-[#2D2A22] bg-[#1C1C1E] text-[#A89A72] hover:border-[#C5A862]/60 hover:bg-[#2A251B] hover:text-[#FDFBF7]"
                  : "border-[#E5DEC9] bg-[#FAF8F5] text-[#57534E] hover:border-[#B48A28]/60 hover:bg-[#F5EFE0] hover:text-[#18181B]"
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

          {/* Scrollable Messages Area (Solid Matte Canvas) */}
          <div
            className={`flex-1 overflow-y-auto px-4 py-5 sm:px-6 ${
              isDark ? "bg-[#141414]" : "bg-[#F5F1E8]"
            }`}
          >
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center py-10 text-center">
                <div
                  className={`mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border ${
                    isDark
                      ? "border-[#C5A862]/40 bg-gradient-to-br from-[#262013] to-[#17140D] text-[#D4AF37] shadow-[0_0_24px_rgba(212,175,55,0.14)]"
                      : "border-[#D6C38E] bg-gradient-to-br from-[#FAF2DD] to-[#FFFFFF] text-[#B48A28] shadow-[0_6px_20px_rgba(180,138,40,0.12)]"
                  }`}
                >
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
                <h3
                  className={`text-lg font-semibold ${
                    isDark ? "text-[#FDFBF7]" : "text-[#18181B]"
                  }`}
                >
                  {pdfFile
                    ? "Document ready — ask anything"
                    : "Upload a PDF to begin"}
                </h3>
                <p
                  className={`mt-2 max-w-md text-sm leading-relaxed ${
                    isDark ? "text-[#A89A72]" : "text-[#57534E]"
                  }`}
                >
                  {pdfFile
                    ? "Ask questions in English or Arabic. DocuMind AI answers strictly from your uploaded PDF with gold page citations."
                    : "Drop an English, Arabic, or bilingual UAE contract, policy, or report on the left — or click Try Sample UAE Contract to explore immediately."}
                </p>
                <p
                  className={`mt-3 max-w-md text-sm leading-relaxed ${
                    isDark ? "text-[#C5A862]" : "text-[#9A741B]"
                  }`}
                  dir="rtl"
                >
                  {pdfFile
                    ? "اطرح سؤالك باللغة العربية أو الإنجليزية وسأجيبك بدقة من المستند مع ذكر أرقام الصفحات."
                    : "ارفع مستند PDF باللغة العربية أو الإنجليزية أو جرّب العقد الإماراتي النموذجي لبدء المحادثة فوراً."}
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
                        className={`max-w-[86%] rounded-2xl px-4 py-3.5 transition-all duration-200 sm:max-w-[78%] ${
                          isUser
                            ? `rounded-br-md ${userBubbleSurface}`
                            : `rounded-bl-md ${aiBubbleSurface}`
                        }`}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-4 text-[11px]">
                          <span
                            className={`font-semibold tracking-wide ${
                              isUser
                                ? isDark
                                  ? "text-[#E5C77B]"
                                  : "text-[#8E6914]"
                                : isDark
                                  ? "text-[#D4AF37]"
                                  : "text-[#B48A28]"
                            }`}
                          >
                            {isUser ? "You" : "DocuMind AI"}
                          </span>
                          <div className="flex items-center gap-2">
                            {!isUser && ttsSupported && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleSpeakMessage(msg.id, msg.content)
                                }
                                aria-pressed={speakingMessageId === msg.id}
                                aria-label={
                                  speakingMessageId === msg.id
                                    ? "Stop speaking"
                                    : "Listen to response"
                                }
                                title={
                                  speakingMessageId === msg.id
                                    ? "Stop speaking"
                                    : "Listen to response"
                                }
                                className={`inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border transition-all ${
                                  speakingMessageId === msg.id
                                    ? isDark
                                      ? "border-[#D4AF37]/80 bg-[#D4AF37]/20 text-[#F3D784] shadow-[0_0_10px_rgba(212,175,55,0.3)]"
                                      : "border-[#B48A28] bg-[#F5E8C4] text-[#8A6614]"
                                    : isDark
                                      ? "border-[#2D2A22] bg-[#1A1A1A]/80 text-[#A89A72] hover:border-[#C5A862]/60 hover:text-[#E8CFA0]"
                                      : "border-[#E5DEC9] bg-[#FAF8F5] text-[#57534E] hover:border-[#B48A28]/60 hover:text-[#8A6614]"
                                }`}
                              >
                                {speakingMessageId === msg.id ? (
                                  <svg
                                    xmlns="http://www.w3.org/2000/svg"
                                    viewBox="0 0 24 24"
                                    fill="currentColor"
                                    className="h-3 w-3 animate-pulse"
                                    aria-hidden="true"
                                  >
                                    <rect
                                      x="6"
                                      y="6"
                                      width="12"
                                      height="12"
                                      rx="2"
                                    />
                                  </svg>
                                ) : (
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
                                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                                  </svg>
                                )}
                              </button>
                            )}
                            <span
                              className={
                                isDark
                                  ? "text-[#A89A72]/80"
                                  : "text-[#57534E]/80"
                              }
                            >
                              {msg.timestamp}
                            </span>
                          </div>
                        </div>

                        <div
                          dir={rtl ? "rtl" : "ltr"}
                          className={`whitespace-pre-wrap text-sm leading-relaxed ${
                            rtl ? "text-right" : "text-left"
                          }`}
                        >
                          {isUser
                            ? msg.content
                            : renderAssistantContent(msg.content, isDark)}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Executive Loading Indicator */}
                {isLoading && (
                  <div className="flex items-start">
                    <div
                      className={`rounded-2xl rounded-bl-md px-4 py-3.5 transition-all duration-200 ${aiBubbleSurface}`}
                    >
                      <div
                        className={`mb-1.5 text-[11px] font-semibold tracking-wide ${
                          isDark ? "text-[#D4AF37]" : "text-[#B48A28]"
                        }`}
                      >
                        DocuMind AI
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-2 w-2 animate-bounce rounded-full [animation-delay:-0.3s] ${
                              isDark ? "bg-[#D4AF37]" : "bg-[#B48A28]"
                            }`}
                          />
                          <span
                            className={`h-2 w-2 animate-bounce rounded-full [animation-delay:-0.15s] ${
                              isDark ? "bg-[#C5A862]" : "bg-[#D4AF37]"
                            }`}
                          />
                          <span
                            className={`h-2 w-2 animate-bounce rounded-full ${
                              isDark ? "bg-[#E5C77B]" : "bg-[#C5A862]"
                            }`}
                          />
                        </div>
                        <span
                          className={`text-xs ${
                            isDark ? "text-[#A89A72]" : "text-[#57534E]"
                          }`}
                        >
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
            <div
              className={`mx-4 my-2 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs sm:mx-6 ${
                isDark
                  ? "border-rose-500/35 bg-rose-950/60 text-rose-200"
                  : "border-rose-300 bg-rose-50 text-rose-800"
              }`}
            >
              <span dir={isArabicText(error) ? "rtl" : "ltr"}>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className={`shrink-0 cursor-pointer font-semibold ${
                  isDark
                    ? "text-rose-300 hover:text-white"
                    : "text-rose-700 hover:text-rose-950"
                }`}
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Chat Input Tray (Solid Matte Outer Wrapper + Glossy/Matte Inner Input Bar) */}
          <form
            onSubmit={handleSubmit}
            className={`border-t p-3 sm:p-4 ${
              isDark
                ? "border-[#2D2A22] bg-[#141414]"
                : "border-[#E5DEC9] bg-[#FAF8F5]"
            }`}
          >
            {/* Live Voice Recording Indicator */}
            {isRecording && (
              <div
                className={`mb-2.5 flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                  isDark
                    ? "border-[#D4AF37]/50 bg-[#221B10] text-[#FDFBF7]"
                    : "border-[#D4AF37]/60 bg-[#FAF2DD] text-[#18181B]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="relative flex h-2.5 w-2.5 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-500 opacity-80" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-gradient-to-br from-rose-500 to-[#D4AF37]" />
                  </span>
                  <span
                    className="truncate font-medium"
                    dir={voiceLang === "ar-AE" ? "rtl" : "ltr"}
                  >
                    {voiceLang === "ar-AE"
                      ? "جارٍ الاستماع (العربية — ar-AE)... تحدّث الآن ثم اضغط إرسال"
                      : "Listening (English — en-US)... Speak now, then review or press Send"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={stopVoiceRecording}
                  className={`shrink-0 cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    isDark
                      ? "border-rose-400/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
                      : "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                  }`}
                >
                  Stop
                </button>
              </div>
            )}

            {/* Inline Voice Permission / Browser Notice */}
            {voiceNotice && !isRecording && (
              <div
                className={`mb-2.5 flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs ${
                  isDark
                    ? "border-[#C5A862]/40 bg-[#1D1911] text-[#E5C77B]"
                    : "border-[#D6C38E] bg-[#FAF4E3] text-[#8A6614]"
                }`}
              >
                <span dir={isArabicText(voiceNotice) ? "rtl" : "ltr"}>
                  {voiceNotice}
                </span>
                <button
                  type="button"
                  onClick={() => setVoiceNotice(null)}
                  className="shrink-0 cursor-pointer px-1 font-semibold opacity-80 hover:opacity-100"
                  aria-label="Dismiss voice notice"
                >
                  ×
                </button>
              </div>
            )}

            <div
              className={`flex items-end gap-1.5 rounded-xl p-2 transition-all duration-200 sm:gap-2 ${inputBarSurface} ${
                isRecording
                  ? isDark
                    ? "!border-[#D4AF37] ring-1 ring-rose-500/45"
                    : "!border-[#B48A28] ring-1 ring-rose-400/50"
                  : ""
              }`}
            >
              <textarea
                ref={textareaRef}
                rows={1}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleKeyDown}
                dir={
                  inputIsArabic || (isRecording && voiceLang === "ar-AE")
                    ? "rtl"
                    : "ltr"
                }
                disabled={isLoading}
                placeholder={
                  isRecording
                    ? voiceLang === "ar-AE"
                      ? "تحدّث الآن باللغة العربية..."
                      : "Listening... speak your question..."
                    : pdfFile
                      ? "Ask a question in English or العربية... (Enter to send)"
                      : "Upload a PDF or load the sample contract to ask a question..."
                }
                className={`max-h-36 min-h-[40px] flex-1 resize-none bg-transparent px-2 py-2 text-sm focus:outline-none disabled:opacity-60 sm:px-2.5 ${
                  isDark
                    ? "text-[#FDFBF7] placeholder:text-[#A89A72]/65"
                    : "text-[#18181B] placeholder:text-[#57534E]/70"
                } ${
                  inputIsArabic || (isRecording && voiceLang === "ar-AE")
                    ? "text-right"
                    : "text-left"
                }`}
              />

              {/* Compact Voice Language Pill (EN / AR) */}
              <button
                type="button"
                onClick={handleToggleVoiceLang}
                disabled={isLoading}
                title={
                  voiceLang === "en-US"
                    ? "Voice language: English (en-US) — click to switch to Arabic (ar-AE)"
                    : "Voice language: Arabic UAE (ar-AE) — click to switch to English (en-US)"
                }
                aria-label={
                  voiceLang === "en-US"
                    ? "Switch voice input language to Arabic"
                    : "Switch voice input language to English"
                }
                className={`inline-flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border px-2.5 text-[11px] font-bold tracking-wider transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                  isDark
                    ? "border-[#2D2A22] bg-[#1C1C1E] text-[#D4AF37] hover:border-[#C5A862]/70 hover:bg-[#242016]"
                    : "border-[#E5DEC9] bg-[#FAF8F5] text-[#9A741B] hover:border-[#B48A28] hover:bg-[#F5EBD0]"
                }`}
              >
                {voiceLang === "en-US" ? "EN" : "AR"}
              </button>

              {/* Microphone Voice-to-Text Button */}
              <button
                type="button"
                onClick={handleToggleVoiceRecording}
                disabled={isLoading}
                aria-pressed={isRecording}
                aria-label={
                  isRecording ? "Stop voice recording" : "Start voice input"
                }
                title={
                  isRecording
                    ? "Stop recording"
                    : `Voice input (${voiceLang === "en-US" ? "English" : "Arabic UAE"})`
                }
                className={`relative inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                  isRecording
                    ? "border-rose-400/80 bg-gradient-to-br from-rose-600 to-[#D4AF37] text-white shadow-[0_0_18px_rgba(244,63,94,0.45)]"
                    : isDark
                      ? "border-[#2D2A22] bg-[#1C1C1E] text-[#C5A862] hover:border-[#D4AF37]/70 hover:bg-[#242016] hover:text-[#E8CFA0]"
                      : "border-[#E5DEC9] bg-[#FAF8F5] text-[#B48A28] hover:border-[#B48A28] hover:bg-[#F5EBD0] hover:text-[#8A6614]"
                }`}
              >
                {isRecording && (
                  <span className="pointer-events-none absolute -top-1 -right-1 flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-85" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500 ring-1 ring-amber-200" />
                  </span>
                )}
                {isRecording ? (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    className="h-4 w-4"
                    aria-hidden="true"
                  >
                    <rect x="6" y="6" width="12" height="12" rx="2.5" />
                  </svg>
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
                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                    <line x1="12" y1="19" x2="12" y2="22" />
                  </svg>
                )}
              </button>

              <button
                type="submit"
                disabled={!pdfFile || !question.trim() || isLoading}
                className={`inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold transition-all disabled:cursor-not-allowed disabled:bg-none disabled:shadow-none sm:px-4 ${
                  isDark
                    ? "bg-gradient-to-r from-[#D4AF37] to-[#C5A862] text-[#0E0E0E] shadow-[0_0_16px_rgba(212,175,55,0.22)] hover:from-[#E5C77B] hover:to-[#D4AF37] disabled:bg-[#222222] disabled:text-[#6B624B]"
                    : "bg-gradient-to-r from-[#B48A28] to-[#D4AF37] text-[#FFFFFF] shadow-[0_4px_14px_rgba(180,138,40,0.25)] hover:from-[#9F781F] hover:to-[#C59B27] disabled:bg-[#E7E1D1] disabled:text-[#9A9385]"
                }`}
              >
                {isLoading ? (
                  <span
                    className={`h-4 w-4 animate-spin rounded-full border-2 ${
                      isDark
                        ? "border-[#0E0E0E]/30 border-t-[#0E0E0E]"
                        : "border-white/40 border-t-white"
                    }`}
                  />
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
