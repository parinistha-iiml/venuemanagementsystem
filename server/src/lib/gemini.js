// Thin fetch wrapper around Gemini's generateContent REST endpoint --
// deliberately no @google/generative-ai SDK dependency, since a plain fetch
// call is all this needs (Node 22 has global fetch) and it keeps this
// project's dependency footprint the same as it was.
//
// Model: gemini-2.5-flash-lite -- free tier, no billing required, 1,000
// requests/day. Swap GEMINI_MODEL if you outgrow it.

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/**
 * @param {object} params
 * @param {string} params.systemInstruction
 * @param {Array<{role: string, parts: object[]}>} params.contents
 * @param {object[]} [params.tools] - Gemini functionDeclarations, wrapped
 * @returns {Promise<object>} the first candidate's `content` object
 */
export async function generateContent({ systemInstruction, contents, tools }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not set -- get a free key at https://aistudio.google.com/apikey"
    );
  }

  const res = await fetch(
    `${GEMINI_API_BASE}/${GEMINI_MODEL}:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents,
        ...(tools ? { tools } : {}),
      }),
    }
  );

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Gemini API error ${res.status}: ${errBody.slice(0, 500)}`);
  }

  const data = await res.json();
  const candidate = data.candidates?.[0];
  if (!candidate) {
    throw new Error("Gemini API returned no candidates (likely blocked by safety filters)");
  }
  return candidate.content;
}
