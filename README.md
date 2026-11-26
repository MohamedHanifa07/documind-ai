# DocuMind AI — Bilingual UAE Document Assistant

**DocuMind AI** is a bilingual (**English & Arabic**) AI Document Chat web application built with **Next.js App Router**, **Tailwind CSS**, **Google Gemini (`gemini-2.5-flash`)**, and **`pdf-parse`**. Upload any English, Arabic, or mixed-language PDF (such as UAE employment contracts, Ejari tenancy agreements, corporate policies, or reports) and ask natural-language questions to receive strictly grounded answers with page citations.

---

## Features

- **Bilingual English & Arabic Q&A**: Automatically detects the language of your question and responds in the same language — even across mixed English/Arabic PDFs.
- **Automatic RTL Support**: Detects Arabic text in both the chat composer and message bubbles, switching layout direction (`dir="rtl"`) and alignment seamlessly.
- **Strict Grounding & Page Citations**: Preserves page boundaries during PDF extraction and instructs Gemini to answer strictly from document content with explicit `[Page N]` / `[صفحة N]` citations.
- **One-Click Demo ("Load Sample UAE Contract")**: Instantly loads a built-in 3-page bilingual UAE Employment & Dubai Ejari Tenancy Contract PDF so reviewers and visitors can test English and Arabic Q&A immediately without preparing a file.
- **Drag-and-Drop PDF Upload**: Upload PDFs up to 20 MB with file name, size, and page count metadata.
- **Quick Sample Prompt Chips**: One-click starter prompts in both English and Arabic.
- **Multi-Turn Conversation Context**: Maintains conversation history across follow-up questions, with a one-click **Clear Chat** button.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Framework | [Next.js 16](https://nextjs.org/) (App Router, Turbopack) |
| UI & Styling | [React 19](https://react.dev/), [Tailwind CSS 4](https://tailwindcss.com/) |
| Language | [TypeScript 5](https://www.typescriptlang.org/) |
| AI Model & SDK | [`@google/genai`](https://www.npmjs.com/package/@google/genai) (`gemini-2.5-flash`) |
| PDF Parsing | [`pdf-parse`](https://www.npmjs.com/package/pdf-parse) v2 (`PDFParse` + `serverExternalPackages`) |

---

## Project Structure

```text
.
├── public/
│   └── sample-uae-contract.pdf     # Built-in 3-page bilingual UAE sample PDF
├── src/
│   └── app/
│       ├── api/
│       │   └── chat/
│       │       └── route.ts        # Multipart PDF parsing & Gemini 2.5 Flash API route
│       ├── globals.css             # Dark-slate & emerald theme styles
│       ├── layout.tsx              # Root layout & metadata
│       └── page.tsx                # Main DocuMind AI interactive UI
├── next.config.ts                  # Includes serverExternalPackages: ["pdf-parse"]
└── package.json
```

---

## Getting Started

### Prerequisites

- **Node.js 22+** (required by `@google/genai` v3)
- A **Google Gemini API Key** from [Google AI Studio](https://aistudio.google.com/apikey)

### 1. Clone & Install

```bash
git clone <your-repo-url>
cd <your-repo-folder>
npm install
```

### 2. Configure Environment Variables

Create a `.env.local` file in the project root (already ignored by `.gitignore`):

```env
GEMINI_API_KEY=your_gemini_api_key_here
```

### 3. Run the Development Server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser. Click **"Load Sample UAE Contract"** in the left sidebar or upload your own PDF to start chatting in English or Arabic.

---

## API Reference

### `POST /api/chat`

Accepts `multipart/form-data`:

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `File` (`.pdf`) | Yes | PDF document to analyze (max 20 MB) |
| `question` | `string` | Yes | User question in English or Arabic |
| `history` | `string` (JSON) | No | Optional array of prior `{ role, content }` turns |

**Response (`200 OK`):**

```json
{
  "answer": "The annual rent is AED 115,000 payable in 4 post-dated cheques [Page 3].",
  "pageCount": 3,
  "fileName": "UAE-Employment-Tenancy-Contract-Sample.pdf",
  "detectedLanguage": "en"
}
```

---

## Scripts

```bash
npm run dev      # Start Next.js development server on localhost:3000
npm run build    # Create production build
npm run start    # Start production server
npm run lint     # Run ESLint
```
