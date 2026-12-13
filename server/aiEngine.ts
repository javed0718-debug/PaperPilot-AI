import { ThinkingLevel, Type } from '@google/genai';
import {
  AI_CONFIG,
  callWithModelFallback,
  formatGeminiError,
  getAiClient,
  supportsThinkingLevel,
} from './aiConfig';
import { detectSubjectProfile, QUESTION_TYPE_META } from '../src/data/subjects';
import type {
  DifficultyLevel,
  DistributionMode,
  DistributionSlot,
  ExamQuestion,
  ExamSection,
  GenerationMode,
  QuestionType,
} from '../src/types';

export { formatGeminiError };

export interface PlanDistributionInput {
  subject: string;
  academicLevel: string;
  totalMarks: number;
  durationMinutes: number;
  difficulty: DifficultyLevel;
  selectedTypes: QuestionType[];
  generationMode: GenerationMode;
  topics: string[];
  sourceSummary?: string;
  forceRefresh?: boolean;
}

const DISTRIBUTION_CACHE_TTL_MS = 90_000;
const MAX_DISTRIBUTION_CACHE_ENTRIES = 100;
const distributionPlanCache = new Map<string, { slots: DistributionSlot[]; expiresAt: number }>();
const inFlightDistributionPlans = new Map<string, Promise<DistributionSlot[]>>();

function buildDistributionCacheKey(input: PlanDistributionInput): string {
  return JSON.stringify({
    subject: input.subject.trim().toLowerCase(),
    academicLevel: input.academicLevel,
    totalMarks: input.totalMarks,
    durationMinutes: input.durationMinutes,
    difficulty: input.difficulty,
    selectedTypes: [...input.selectedTypes].sort(),
    generationMode: input.generationMode,
    topics: input.topics.map((t) => t.trim().toLowerCase()).filter(Boolean),
    sourceSummary: (input.sourceSummary || '').trim().slice(0, 600),
  });
}

function cloneDistributionSlots(slots: DistributionSlot[]): DistributionSlot[] {
  return slots.map((s) => ({ ...s }));
}

function parseAiJsonResponse<T>(rawText: string | undefined, contextLabel: string): T {
  const cleaned = (rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    throw new Error(`AI returned an empty response while ${contextLabel}. Please try again.`);
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    throw new Error(`AI returned malformed structured output while ${contextLabel}. Please try again.`);
  }
}

function rebalanceSlotsToTotal(slots: DistributionSlot[], targetTotal: number): DistributionSlot[] {
  if (slots.length === 0) return slots;

  // Normalize positive integer counts & marks
  const clean = slots.map((s) => {
    const count = Math.max(1, Math.round(s.count));
    const marksPerQuestion = Math.max(1, Math.round(s.marksPerQuestion));
    return {
      ...s,
      count,
      marksPerQuestion,
      sectionTotalMarks: count * marksPerQuestion,
    };
  });

  let currentTotal = clean.reduce((sum, s) => sum + s.sectionTotalMarks, 0);
  if (currentTotal === targetTotal) return clean;

  // Deterministic adjustment loop to guarantee exact totalMarks match
  let guard = 0;
  while (currentTotal !== targetTotal && guard < 200) {
    guard++;
    const diff = targetTotal - currentTotal;

    if (diff > 0) {
      // Prefer adjusting short/mcq counts first for small diffs, or long/numerical for larger diffs
      const candidate =
        clean.find((s) => s.marksPerQuestion <= diff && (s.type === 'mcq' || s.type === 'true_false' || s.type === 'fill_blank' || s.type === 'short')) ||
        clean.find((s) => s.marksPerQuestion <= diff) ||
        clean[clean.length - 1];

      if (diff % candidate.marksPerQuestion === 0) {
        const addCount = Math.max(1, Math.floor(diff / candidate.marksPerQuestion));
        candidate.count += addCount;
      } else if (diff < candidate.marksPerQuestion) {
        // Increase marksPerQuestion on last slot if count is 1, or adjust an item with count === 1
        const singleSlot = clean.find((s) => s.count === 1);
        if (singleSlot) {
          singleSlot.marksPerQuestion += diff;
        } else {
          // Add 1 mark to each question of the smallest-count slot if possible, or adjust marks
          const minCountSlot = [...clean].sort((a, b) => a.count - b.count)[0];
          if (diff % minCountSlot.count === 0) {
            minCountSlot.marksPerQuestion += diff / minCountSlot.count;
          } else {
            minCountSlot.count += 1;
          }
        }
      } else {
        candidate.count += 1;
      }
    } else {
      const excess = -diff;
      const reducible =
        clean.find((s) => s.count > 1 && s.marksPerQuestion <= excess) ||
        [...clean].sort((a, b) => b.sectionTotalMarks - a.sectionTotalMarks)[0];

      if (reducible.count > 1 && reducible.marksPerQuestion <= excess) {
        reducible.count -= 1;
      } else if (reducible.marksPerQuestion > 1) {
        reducible.marksPerQuestion = Math.max(1, reducible.marksPerQuestion - 1);
      } else if (reducible.count > 1) {
        reducible.count -= 1;
      } else {
        break;
      }
    }

    clean.forEach((s) => {
      s.sectionTotalMarks = s.count * s.marksPerQuestion;
    });
    currentTotal = clean.reduce((sum, s) => sum + s.sectionTotalMarks, 0);
  }

  return clean;
}

export async function planPaperDistribution(input: PlanDistributionInput): Promise<DistributionSlot[]> {
  const cacheKey = buildDistributionCacheKey(input);
  const now = Date.now();

  if (!input.forceRefresh) {
    const cached = distributionPlanCache.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return cloneDistributionSlots(cached.slots);
    }
    const existingFlight = inFlightDistributionPlans.get(cacheKey);
    if (existingFlight) {
      return cloneDistributionSlots(await existingFlight);
    }
  }

  const runPromise = (async (): Promise<DistributionSlot[]> => {
    const ai = getAiClient();
    const profile = detectSubjectProfile(input.subject);

    const typeDescriptions = input.selectedTypes
      .map((t) => `- "${t}" (${QUESTION_TYPE_META[t].label})`)
      .join('\n');

    const trimmedSummary = input.sourceSummary?.trim().slice(0, 1200);
    const prompt = `Design an optimal academic examination mark distribution for:
Subject: ${input.subject} (Domain: ${profile.category})
Academic Level: ${input.academicLevel}
Total Marks: ${input.totalMarks}
Duration: ${input.durationMinutes} minutes
Difficulty: ${input.difficulty}
Generation Mode: ${input.generationMode === 'source' ? 'Based on uploaded study material' : 'AI Subject Knowledge'}
Topics: ${input.topics.length > 0 ? input.topics.join(', ') : 'Comprehensive syllabus coverage'}
${trimmedSummary ? `Source Summary: ${trimmedSummary}` : ''}

Selected Question Types (YOU MUST USE ONLY THESE TYPES, EXACTLY ONE SLOT PER TYPE):
${typeDescriptions}

CRITICAL ARITHMETIC REQUIREMENT:
For every slot, sectionTotalMarks = count * marksPerQuestion.
The sum of sectionTotalMarks across ALL slots MUST equal EXACTLY ${input.totalMarks}.
Keep question counts realistic for a ${input.durationMinutes}-minute exam at the ${input.academicLevel} level.`;

    const response = await callWithModelFallback({
      primaryModel: AI_CONFIG.model,
      fallbackModel: AI_CONFIG.fallbackModel,
      invoke: (modelName, attemptSignal, isFallback) =>
        ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            abortSignal: attemptSignal,
            ...(!isFallback && supportsThinkingLevel(modelName)
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                slots: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      type: { type: Type.STRING },
                      sectionTitle: { type: Type.STRING },
                      count: { type: Type.INTEGER },
                      marksPerQuestion: { type: Type.INTEGER },
                      rationale: { type: Type.STRING },
                    },
                    required: ['type', 'sectionTitle', 'count', 'marksPerQuestion', 'rationale'],
                  },
                },
              },
              required: ['slots'],
            },
          },
        }),
      retryOptions: {
        maxRetries: Math.min(AI_CONFIG.maxAiRetries, 2),
        timeoutMs: Math.min(AI_CONFIG.requestTimeoutMs, 35_000),
      },
    });

    type RawPlanSlot = {
      type: string;
      sectionTitle: string;
      count: number;
      marksPerQuestion: number;
      rationale?: string;
    };
    const parsed = parseAiJsonResponse<{ slots?: RawPlanSlot[] }>(
      response.text,
      'planning mark distribution'
    );
    const rawSlots = Array.isArray(parsed.slots) ? parsed.slots : [];

    const slotMap = new Map<QuestionType, DistributionSlot>();
    for (const s of rawSlots) {
      const t = s.type as QuestionType;
      if (input.selectedTypes.includes(t) && !slotMap.has(t)) {
        const count = Math.max(1, Math.round(Number(s.count) || 1));
        const marks = Math.max(1, Math.round(Number(s.marksPerQuestion) || QUESTION_TYPE_META[t].defaultMarks));
        slotMap.set(t, {
          type: t,
          label: QUESTION_TYPE_META[t].shortLabel,
          sectionTitle: s.sectionTitle || QUESTION_TYPE_META[t].sectionTitle,
          count,
          marksPerQuestion: marks,
          sectionTotalMarks: count * marks,
          rationale: s.rationale || '',
        });
      }
    }

    // Ensure every requested type is present
    const sectionLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
    const orderedSlots: DistributionSlot[] = input.selectedTypes.map((t, idx) => {
      const existing = slotMap.get(t);
      if (existing) return existing;
      const defaultMarks = QUESTION_TYPE_META[t].defaultMarks;
      return {
        type: t,
        label: QUESTION_TYPE_META[t].shortLabel,
        sectionTitle: `SECTION ${sectionLetters[idx] || idx + 1} — ${QUESTION_TYPE_META[t].shortLabel.toUpperCase()}`,
        count: Math.max(1, Math.floor(input.totalMarks / (input.selectedTypes.length * defaultMarks))),
        marksPerQuestion: defaultMarks,
        sectionTotalMarks: defaultMarks,
        rationale: 'Balanced section allocation',
      };
    });

    // Normalize section prefixes A, B, C...
    orderedSlots.forEach((slot, idx) => {
      const cleanBody = slot.sectionTitle.replace(/^SECTION\s+[A-Z0-9]+\s*[—:-]\s*/i, '').trim();
      slot.sectionTitle = `SECTION ${sectionLetters[idx] || idx + 1} — ${cleanBody || QUESTION_TYPE_META[slot.type].shortLabel.toUpperCase()}`;
    });

    const balanced = rebalanceSlotsToTotal(orderedSlots, input.totalMarks);
    if (distributionPlanCache.size >= MAX_DISTRIBUTION_CACHE_ENTRIES) {
      const oldestKey = distributionPlanCache.keys().next().value;
      if (oldestKey) distributionPlanCache.delete(oldestKey);
    }
    distributionPlanCache.set(cacheKey, {
      slots: cloneDistributionSlots(balanced),
      expiresAt: Date.now() + DISTRIBUTION_CACHE_TTL_MS,
    });
    return balanced;
  })();

  if (!input.forceRefresh) {
    inFlightDistributionPlans.set(cacheKey, runPromise);
  }
  try {
    return cloneDistributionSlots(await runPromise);
  } finally {
    if (inFlightDistributionPlans.get(cacheKey) === runPromise) {
      inFlightDistributionPlans.delete(cacheKey);
    }
  }
}

export interface GeneratePaperInput {
  title: string;
  institutionName: string;
  subject: string;
  courseCode: string;
  classOrSemester: string;
  examType: string;
  examDate: string;
  academicLevel: string;
  difficulty: DifficultyLevel;
  language: string;
  durationMinutes: number;
  totalMarks: number;
  generationMode: GenerationMode;
  distributionMode: DistributionMode;
  slots: DistributionSlot[];
  topics: string[];
  includeAnswerKey: boolean;
  includeDetailedSolutions: boolean;
  sourceTexts?: Array<{ title: string; content: string }>;
}

function selectBalancedSourceContext(sourceTexts: Array<{ title: string; content: string }>, maxTotalChars = 75000): string {
  if (!sourceTexts || sourceTexts.length === 0) return '';
  const perDocBudget = Math.floor(maxTotalChars / sourceTexts.length);

  return sourceTexts
    .map((doc) => {
      const text = doc.content.trim();
      if (text.length <= perDocBudget) {
        return `=== SOURCE DOCUMENT: ${doc.title} ===\n${text}`;
      }
      // Sample evenly from start, middle, and end so no chapters/pages are silently dropped
      const third = Math.floor(perDocBudget / 3);
      const midStart = Math.floor(text.length / 2 - third / 2);
      const endStart = Math.max(0, text.length - third);
      return (
        `=== SOURCE DOCUMENT: ${doc.title} (Balanced Multi-Section Excerpts) ===\n` +
        `[Beginning Excerpt]\n${text.slice(0, third)}\n\n` +
        `[Middle Excerpt]\n${text.slice(midStart, midStart + third)}\n\n` +
        `[Later Excerpt]\n${text.slice(endStart)}`
      );
    })
    .join('\n\n');
}

export async function generateFullPaper(input: GeneratePaperInput): Promise<{
  instructions: string[];
  sections: ExamSection[];
  totalMarks: number;
}> {
  // Strict mark validation before calling AI
  const calculatedTotal = input.slots.reduce(
    (sum, s) => sum + s.count * s.marksPerQuestion,
    0
  );
  if (Math.abs(calculatedTotal - input.totalMarks) > 0.001) {
    throw new Error(
      `Marks distribution mismatch: section totals sum to ${calculatedTotal}, but requested Total Marks is ${input.totalMarks}.`
    );
  }

  const ai = getAiClient();
  const profile = detectSubjectProfile(input.subject);

  const mathGuidance = profile.isMathHeavy || profile.isScienceNumeric
    ? `\nMATHEMATICS & QUANTITATIVE FORMATTING RULES:
- Format EVERY mathematical expression, fraction, integral, derivative, matrix, exponent, root, and equation in clean LaTeX delimited by $...$ (inline) or $$...$$ (display block).
- Examples: $\\frac{dy}{dx} = 3x^2 - 4x + 1$, $\\int_0^{\\pi} \\sin(x)\\,dx$, $\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$, $\\sqrt{b^2 - 4ac}$.
- NEVER output broken LaTeX, unclosed $, or fabricated numerical answers. Double-check every arithmetic calculation in solutionSteps.`
    : '';

  const programmingGuidance = profile.isProgrammingHeavy
    ? `\nPROGRAMMING & CODE FORMATTING RULES:
- Include diverse programming question styles where appropriate: trace code output, find and fix the bug, write a complete function/program, analyze time/space complexity ($O(n \\log n)$), or compare paradigms.
- Put ALL code listings inside the dedicated "codeSnippet" field (with "codeLanguage" set, e.g., "python", "cpp", "java", "c", "javascript", "sql") instead of squeezing raw unformatted code into prose.
- Keep code indentation and syntax 100% valid and clean. Put solution code in "solutionCode" when answer key is enabled.`
    : '';

  const sourceContext =
    input.generationMode === 'source'
      ? selectBalancedSourceContext(input.sourceTexts || [])
      : '';

  if (input.generationMode === 'source' && !sourceContext.trim()) {
    throw new Error('Source-based generation requires at least one uploaded study document with extracted text.');
  }

  const modeDirective =
    input.generationMode === 'source'
      ? `MODE: SOURCE-BASED GENERATION
You MUST derive ALL questions strictly from the provided SOURCE DOCUMENTS below.
Cover topics evenly across the document excerpts. Do NOT invent unrelated topics outside the uploaded study material.`
      : `MODE: AI KNOWLEDGE-BASED GENERATION
Generate original, academically rigorous examination questions from authoritative curriculum knowledge for "${input.subject}" (${input.academicLevel}).
${input.topics.length > 0 ? `Prioritize these specified chapters/topics: ${input.topics.join(', ')}.` : 'Ensure balanced coverage across core curriculum topics.'}
Do NOT claim or imply questions came from an uploaded file.`;

  const slotBlueprint = input.slots
    .map(
      (s, i) =>
        `Section ${i + 1}: "${s.sectionTitle}" | Type: "${s.type}" | Exact Question Count: ${s.count} | Exact Marks Per Question: ${s.marksPerQuestion} | Section Total: ${s.sectionTotalMarks} marks`
    )
    .join('\n');

  const answerKeyDirective = input.includeAnswerKey
    ? `ANSWER KEY REQUIREMENT:
Provide accurate "correctAnswer" for EVERY question.
${input.includeDetailedSolutions ? 'Also provide step-by-step derivations, marking rubrics, or verified mathematical/programming workings in "solutionSteps" (and "solutionCode" for code problems).' : 'Provide concise model answers in "correctAnswer".'}`
    : `ANSWER KEY NOT REQUESTED: Still populate "correctAnswer" briefly only if helpful for internal verification, or leave "solutionSteps" empty.`;

  const systemInstruction =
    `You are an elite university examination board architect and subject-matter professor. ` +
    `Create a formal, print-ready examination paper in ${input.language} for ${input.subject} at the ${input.academicLevel} level (Difficulty: ${input.difficulty}). ` +
    `Every question must be clear, unambiguous, non-repetitive, academically authentic, and matched to its allocated marks.` +
    mathGuidance +
    programmingGuidance;

  const prompt = `${modeDirective}

EXAMINATION METADATA:
- Title: ${input.title}
- Subject: ${input.subject}
- Class / Semester: ${input.classOrSemester || input.academicLevel}
- Exam Type: ${input.examType}
- Language: ${input.language} (Write ALL instructions, questions, options, and answers in ${input.language})
- Duration: ${input.durationMinutes} minutes
- Total Marks: ${input.totalMarks}

EXACT SECTION BLUEPRINT (FOLLOW EXACT QUESTION COUNTS AND MARKS):
${slotBlueprint}

${answerKeyDirective}

QUALITY CHECKLIST:
1. Each MCQ must have exactly 4 plausible, distinct options (labeled "A) ...", "B) ...", "C) ...", "D) ..."), with exactly ONE unambiguously correct answer.
2. Each True/False question must have options ["True", "False"].
3. Avoid duplicate or near-duplicate questions across sections.
4. Set "marks" on each question to match its section's marksPerQuestion exactly.

${sourceContext ? `\nSOURCE MATERIAL:\n${sourceContext}` : ''}`;

  const response = await callWithModelFallback({
    primaryModel: AI_CONFIG.model,
    fallbackModel: AI_CONFIG.fallbackModel,
    invoke: (modelName, attemptSignal, isFallback) =>
      ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          abortSignal: attemptSignal,
          systemInstruction,
          ...(!isFallback && supportsThinkingLevel(modelName)
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              instructions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              sections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    type: { type: Type.STRING },
                    instructions: { type: Type.STRING },
                    questions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          questionText: { type: Type.STRING },
                          marks: { type: Type.NUMBER },
                          topic: { type: Type.STRING },
                          difficulty: { type: Type.STRING },
                          options: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING },
                          },
                          codeSnippet: { type: Type.STRING },
                          codeLanguage: { type: Type.STRING },
                          correctAnswer: { type: Type.STRING },
                          solutionSteps: { type: Type.STRING },
                          solutionCode: { type: Type.STRING },
                        },
                        required: ['questionText', 'marks', 'topic', 'difficulty', 'correctAnswer'],
                      },
                    },
                  },
                  required: ['title', 'type', 'instructions', 'questions'],
                },
              },
            },
            required: ['instructions', 'sections'],
          },
        },
      }),
    retryOptions: {
      maxRetries: AI_CONFIG.maxAiRetries,
      timeoutMs: Math.max(AI_CONFIG.requestTimeoutMs, 90_000),
    },
  });

  const parsed = parseAiJsonResponse<{
    instructions?: string[];
    sections?: Array<{
      title: string;
      type: string;
      instructions: string;
      questions: Array<{
        questionText: string;
        marks: number;
        topic: string;
        difficulty: string;
        options?: string[];
        codeSnippet?: string;
        codeLanguage?: string;
        correctAnswer: string;
        solutionSteps?: string;
        solutionCode?: string;
      }>;
    }>;
  }>(response.text, 'generating the examination paper');

  if (!Array.isArray(parsed.sections) || parsed.sections.length === 0) {
    throw new Error('AI failed to generate structured examination sections. Please try again.');
  }

  // Normalize sections to match exact requested slots & sequential question numbering
  let globalQNumber = 1;
  const normalizedSections: ExamSection[] = input.slots.map((slot, sIdx) => {
    const aiSection =
      parsed.sections?.[sIdx] ||
      parsed.sections?.find((sec) => sec.type === slot.type);

    const rawQuestions = aiSection?.questions || [];
    const exactQuestions: ExamQuestion[] = [];

    for (let qIdx = 0; qIdx < slot.count; qIdx++) {
      const rq = rawQuestions[qIdx];
      const diffVal = rq?.difficulty === 'Easy' || rq?.difficulty === 'Medium' || rq?.difficulty === 'Hard'
        ? rq.difficulty
        : input.difficulty === 'Mixed'
          ? 'Medium'
          : input.difficulty;

      exactQuestions.push({
        id: `q-${sIdx + 1}-${qIdx + 1}-${Date.now().toString(36)}`,
        number: globalQNumber++,
        type: slot.type,
        questionText: rq?.questionText?.trim() || `Answer the following ${slot.label} question on ${input.subject}.`,
        marks: slot.marksPerQuestion,
        topic: rq?.topic || input.topics[0] || input.subject,
        difficulty: diffVal,
        options:
          slot.type === 'mcq'
            ? (rq?.options && rq.options.length >= 2 ? rq.options.slice(0, 5) : ['A) Option 1', 'B) Option 2', 'C) Option 3', 'D) Option 4'])
            : slot.type === 'true_false'
              ? ['True', 'False']
              : undefined,
        codeSnippet: rq?.codeSnippet?.trim() || undefined,
        codeLanguage: rq?.codeLanguage?.trim() || undefined,
        correctAnswer: rq?.correctAnswer?.trim() || 'Model answer provided by instructor.',
        solutionSteps: input.includeDetailedSolutions ? (rq?.solutionSteps?.trim() || undefined) : undefined,
        solutionCode: input.includeDetailedSolutions ? (rq?.solutionCode?.trim() || undefined) : undefined,
      });
    }

    const sectionTotal = exactQuestions.reduce((sum, q) => sum + q.marks, 0);
    return {
      id: `sec-${sIdx + 1}`,
      title: slot.sectionTitle,
      type: slot.type,
      instructions: aiSection?.instructions || `Attempt all questions in this section. (${sectionTotal} Marks)`,
      totalMarks: sectionTotal,
      questions: exactQuestions,
    };
  });

  const finalTotalMarks = normalizedSections.reduce((sum, sec) => sum + sec.totalMarks, 0);

  return {
    instructions:
      Array.isArray(parsed.instructions) && parsed.instructions.length > 0
        ? parsed.instructions.slice(0, 12)
        : [
            `All questions are compulsory unless stated otherwise.`,
            `Time allowed is ${input.durationMinutes} minutes. Maximum marks: ${finalTotalMarks}.`,
            `Write clearly and show complete working steps for numerical or analytical problems.`,
          ],
    sections: normalizedSections,
    totalMarks: finalTotalMarks,
  };
}

export interface RegenerateQuestionInput {
  subject: string;
  academicLevel: string;
  difficulty: DifficultyLevel;
  language: string;
  questionType: QuestionType;
  marks: number;
  currentQuestionText: string;
  existingQuestionTexts: string[];
  customInstruction?: string;
  includeDetailedSolutions: boolean;
  sourceExcerpt?: string;
}

export async function regenerateSingleQuestion(input: RegenerateQuestionInput): Promise<Omit<ExamQuestion, 'id' | 'number'>> {
  const ai = getAiClient();
  const profile = detectSubjectProfile(input.subject);

  const prompt = `Regenerate ONE fresh, non-duplicate examination question to replace an existing question.
Subject: ${input.subject}
Academic Level: ${input.academicLevel}
Difficulty: ${input.difficulty}
Language: ${input.language}
Question Type: ${input.questionType} (${QUESTION_TYPE_META[input.questionType].label})
Exact Marks: ${input.marks}
${input.customInstruction ? `User Instruction: ${input.customInstruction}` : ''}

Question being replaced:
"${input.currentQuestionText}"

Do NOT duplicate any of these existing questions in the paper:
${input.existingQuestionTexts.slice(0, 20).map((t, i) => `${i + 1}. ${t.slice(0, 140)}`).join('\n')}

${profile.isMathHeavy ? 'Use clean LaTeX ($...$ / $$...$$) for mathematical formulas.' : ''}
${profile.isProgrammingHeavy ? 'Use codeSnippet and codeLanguage if code is needed.' : ''}
${input.sourceExcerpt ? `Base the question on this source material excerpt:\n${input.sourceExcerpt.slice(0, 18000)}` : ''}`;

  const response = await callWithModelFallback({
    primaryModel: AI_CONFIG.model,
    fallbackModel: AI_CONFIG.fallbackModel,
    invoke: (modelName, attemptSignal, isFallback) =>
      ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          abortSignal: attemptSignal,
          ...(!isFallback && supportsThinkingLevel(modelName)
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questionText: { type: Type.STRING },
              topic: { type: Type.STRING },
              difficulty: { type: Type.STRING },
              options: { type: Type.ARRAY, items: { type: Type.STRING } },
              codeSnippet: { type: Type.STRING },
              codeLanguage: { type: Type.STRING },
              correctAnswer: { type: Type.STRING },
              solutionSteps: { type: Type.STRING },
              solutionCode: { type: Type.STRING },
            },
            required: ['questionText', 'topic', 'difficulty', 'correctAnswer'],
          },
        },
      }),
    retryOptions: {
      maxRetries: Math.min(AI_CONFIG.maxAiRetries, 2),
      timeoutMs: Math.min(AI_CONFIG.requestTimeoutMs, 40_000),
    },
  });

  const rq = parseAiJsonResponse<{
    questionText?: string;
    topic?: string;
    difficulty?: string;
    options?: string[];
    codeSnippet?: string;
    codeLanguage?: string;
    correctAnswer?: string;
    solutionSteps?: string;
    solutionCode?: string;
  }>(response.text, 'regenerating question');

  const diffVal =
    rq.difficulty === 'Easy' || rq.difficulty === 'Medium' || rq.difficulty === 'Hard'
      ? rq.difficulty
      : input.difficulty === 'Mixed'
        ? 'Medium'
        : input.difficulty;

  return {
    type: input.questionType,
    questionText: rq.questionText?.trim() || 'Regenerated question.',
    marks: input.marks,
    topic: rq.topic || input.subject,
    difficulty: diffVal,
    options:
      input.questionType === 'mcq'
        ? (rq.options && rq.options.length >= 2 ? rq.options.slice(0, 5) : ['A) Option 1', 'B) Option 2', 'C) Option 3', 'D) Option 4'])
        : input.questionType === 'true_false'
          ? ['True', 'False']
          : undefined,
    codeSnippet: rq.codeSnippet?.trim() || undefined,
    codeLanguage: rq.codeLanguage?.trim() || undefined,
    correctAnswer: rq.correctAnswer?.trim() || '',
    solutionSteps: input.includeDetailedSolutions ? (rq.solutionSteps?.trim() || undefined) : undefined,
    solutionCode: input.includeDetailedSolutions ? (rq.solutionCode?.trim() || undefined) : undefined,
  };
}
