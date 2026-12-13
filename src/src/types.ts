export type QuestionType =
  | 'mcq'
  | 'short'
  | 'long'
  | 'numerical'
  | 'practical'
  | 'programming'
  | 'true_false'
  | 'fill_blank'
  | 'case_based';

export type DifficultyLevel = 'Easy' | 'Medium' | 'Hard' | 'Mixed';

export type AcademicLevel =
  | 'Middle School'
  | 'High School'
  | 'Undergraduate'
  | 'Postgraduate'
  | 'Professional Certification';

export type GenerationMode = 'source' | 'knowledge';
export type DistributionMode = 'automatic' | 'custom';

export interface ExamQuestion {
  id: string;
  number: number;
  type: QuestionType;
  questionText: string;
  marks: number;
  topic: string;
  difficulty: 'Easy' | 'Medium' | 'Hard';
  options?: string[];
  codeSnippet?: string;
  codeLanguage?: string;
  correctAnswer: string;
  solutionSteps?: string;
  solutionCode?: string;
}

export interface ExamSection {
  id: string;
  title: string;
  type: QuestionType;
  instructions: string;
  totalMarks: number;
  questions: ExamQuestion[];
}

export interface DistributionSlot {
  type: QuestionType;
  label: string;
  sectionTitle: string;
  count: number;
  marksPerQuestion: number;
  sectionTotalMarks: number;
  rationale?: string;
}

export interface ExamPaper {
  id: string;
  ownerId: string;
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
  sourceDocumentIds: string[];
  sourceDocumentTitles: string[];
  topics: string[];
  instructions: string[];
  includeAnswerKey: boolean;
  includeDetailedSolutions: boolean;
  sections: ExamSection[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DocumentChunk {
  id?: string;
  ownerId: string;
  chunkIndex: number;
  pageRange: string;
  content: string;
  createdAt?: unknown;
}

export interface StudyDocument {
  id: string;
  ownerId: string;
  title: string;
  fileName: string;
  fileType: 'pdf' | 'doc' | 'docx' | 'ppt' | 'pptx' | 'txt';
  fileSizeBytes: number;
  subject: string;
  detectedTopics: string[];
  pageCount: number;
  wordCount: number;
  extractionMethod: 'text' | 'ocr' | 'hybrid';
  status: 'ready' | 'error';
  summary: string;
  extractedText: string;
  chunksCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  institutionName?: string;
  role: 'educator' | 'student' | 'admin';
  theme: 'light' | 'dark' | 'system';
  defaultLanguage: string;
  defaultDurationMinutes: number;
  defaultDifficulty: DifficultyLevel;
  defaultExportFormat: 'pdf' | 'docx';
  papersGeneratedCount: number;
  documentsUploadedCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ActivityLog {
  id: string;
  ownerId: string;
  action:
    | 'document_uploaded'
    | 'paper_generated'
    | 'paper_edited'
    | 'paper_duplicated'
    | 'paper_exported'
    | 'document_deleted'
    | 'paper_deleted';
  targetTitle: string;
  subject: string;
  createdAt?: unknown;
}

export interface AppSetting {
  defaultModel: string;
  maxUploadSizeMb: number;
  supportedSubjects: string[];
  maintenanceMode: boolean;
  updatedAt?: unknown;
}
