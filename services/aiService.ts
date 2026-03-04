
import { GoogleGenAI, Type } from "@google/genai";
import { Raga, Style, Mood, Composition } from "../types";

const compositionSchema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    melody: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          midi: { type: Type.NUMBER },
          start: { type: Type.NUMBER },
          duration: { type: Type.NUMBER },
          velocity: { type: Type.NUMBER }
        },
        required: ["midi", "start", "duration", "velocity"]
      }
    },
    bass: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          midi: { type: Type.NUMBER },
          start: { type: Type.NUMBER },
          duration: { type: Type.NUMBER },
          velocity: { type: Type.NUMBER }
        }
      }
    },
    drums: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          midiNote: { type: Type.NUMBER },
          start: { type: Type.NUMBER },
          duration: { type: Type.NUMBER },
          velocity: { type: Type.NUMBER }
        }
      }
    },
    vocalTimeline: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          time: { type: Type.NUMBER },
          midi: { type: Type.NUMBER },
          phoneme: { type: Type.STRING },
          emotion: { type: Type.STRING },
          duration: { type: Type.NUMBER }
        },
        required: ["time", "midi", "phoneme", "duration"]
      }
    },
    lyrics: { type: Type.STRING },
    lyricsTranslation: { type: Type.STRING }
  },
  required: ["title", "melody", "vocalTimeline", "lyrics", "lyricsTranslation"]
};

async function withRetry<T>(fn: () => Promise<T>, retries = 3, delay = 3000, onRetry?: (attempt: number) => void): Promise<T> {
  try {
    return await fn();
  } catch (error: any) {
    const errStr = String(error.message || error).toLowerCase();
    const isBusy = errStr.includes("503") || 
                   errStr.includes("unavailable") || 
                   errStr.includes("high demand") ||
                   errStr.includes("overloaded") ||
                   errStr.includes("deadline_exceeded") ||
                   errStr.includes("429") ||
                   errStr.includes("unexpected token") ||
                   errStr.includes("json");

    if (retries > 0 && isBusy) {
      const attempt = 4 - retries;
      if (onRetry) onRetry(attempt);
      console.warn(`Transient error, retrying in ${delay}ms... (Attempt ${attempt}/3)`);
      await new Promise(resolve => setTimeout(resolve, delay));
      return withRetry(fn, retries - 1, delay * 2, onRetry);
    }
    throw error;
  }
}

export type AIProvider = 'gemini' | 'openrouter';

export async function generateComposition(
  raga: Raga,
  style: Style,
  mood: Mood,
  bpm: number,
  lyricsSeed: string,
  provider: AIProvider = 'gemini',
  model: string = 'gemini-3.1-pro-preview',
  onRetry?: (attempt: number) => void
): Promise<Composition> {
  return withRetry(async () => {
    const prompt = `
      Role: Master AI Music Composer & Raga Theoretician.
      Task: Generate a 1-MINUTE LONG song composition. 
      
      COMPOSITION SCALE:
      - Duration: Exactly 60.0 seconds (1:00 minute).
      - Structure: Short form including Intro (5s), Main Theme (25s), Variation (20s), and Outro (10s).
      - Event Density: The vocalTimeline MUST contain a continuous sequence (at least 60-80 events) to cover the full 60-second span.
      - BPM: ${bpm}
      
      MUSICAL RULES:
      1. Scalic Integrity: Every note in melody, bass, and vocalTimeline MUST strictly be from the ${raga} scale.
      2. Stylistic Fusion: Blend traditional Indian classical elements with ${style} aesthetics.
      3. Lyrics: Poetic transliterated Hindi/Urdu.
      4. Translation: English translation for the narrative.
      
      Parameters:
      - Raga: ${raga}
      - Mood: ${mood}
      - Context: ${lyricsSeed}
      
      JSON REQUIREMENTS:
      - Return a complete JSON object matching the schema.
      - Ensure 'time' and 'start' values increment logically up to 60.0 seconds.
      - DO NOT include any text outside the JSON block.
      
      SCHEMA:
      {
        "title": "string",
        "melody": [{"midi": number, "start": number, "duration": number, "velocity": number}],
        "bass": [{"midi": number, "start": number, "duration": number, "velocity": number}],
        "drums": [{"midiNote": number, "start": number, "duration": number, "velocity": number}],
        "vocalTimeline": [{"time": number, "midi": number, "phoneme": string, "emotion": string, "duration": number}],
        "lyrics": "string",
        "lyricsTranslation": "string"
      }
    `;

    let text = "";

    if (provider === 'gemini') {
      const apiKey = (process.env.API_KEY || process.env.GEMINI_API_KEY) as string;
      const ai = new GoogleGenAI({ apiKey });
      const response = await ai.models.generateContent({
        model: model,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: compositionSchema
        }
      });
      text = response.text || "";
    } else {
      const apiKey = process.env.OPENROUTER_API_KEY;
      if (!apiKey) throw new Error("OpenRouter API Key not found in environment.");
      
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": window.location.origin,
          "X-Title": "RagaMidi Studio"
        },
        body: JSON.stringify({
          model: model,
          messages: [{ role: "user", content: prompt }],
          response_format: { type: "json_object" }
        })
      });

      if (!response.ok) {
        const err = await response.json();
        throw new Error(`OpenRouter Error: ${err.error?.message || response.statusText}`);
      }

      const result = await response.json();
      text = result.choices[0].message.content;
    }

    // Clean markdown if present
    if (text.includes("```json")) {
      text = text.split("```json")[1].split("```")[0];
    } else if (text.includes("```")) {
      text = text.split("```")[1].split("```")[0];
    }
    
    const data = JSON.parse(text.trim());
    
    return {
      ...data,
      id: crypto.randomUUID(),
      raga,
      style,
      mood,
      bpm,
      timestamp: Date.now()
    };
  }, 3, 3000, onRetry);
}

export async function generateLyrics(raga: Raga, style: Style, mood: Mood, provider: AIProvider = 'gemini'): Promise<string> {
  return withRetry(async () => {
    const prompt = `Generate a short poetic lyric for a Raag ${raga} composition. Style: ${style}, Mood: ${mood}. Output only the lyrics.`;
    
    if (provider === 'gemini') {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: prompt
      });
      return response.text.trim();
    } else {
      const apiKey = process.env.OPENROUTER_API_KEY;
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: "anthropic/claude-3.5-sonnet",
          messages: [{ role: "user", content: prompt }]
        })
      });
      const result = await response.json();
      return result.choices[0].message.content.trim();
    }
  });
}
