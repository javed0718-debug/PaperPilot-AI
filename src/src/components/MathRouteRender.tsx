import React, { useMemo } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

interface MathCodeRendererProps {
  text: string;
  className?: string;
}

type Segment =
  | { kind: 'text'; value: string }
  | { kind: 'inline-math'; value: string }
  | { kind: 'block-math'; value: string };

const KATEX_CACHE_LIMIT = 500;
const katexHtmlCache = new Map<string, string>();

function renderKatexCached(formula: string, displayMode: boolean): string {
  const cacheKey = `${displayMode ? 'B' : 'I'}:${formula}`;
  const cached = katexHtmlCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  const html = katex.renderToString(formula, {
    displayMode,
    throwOnError: false,
    strict: false,
  });
  if (katexHtmlCache.size >= KATEX_CACHE_LIMIT) {
    const oldestKey = katexHtmlCache.keys().next().value;
    if (oldestKey) katexHtmlCache.delete(oldestKey);
  }
  katexHtmlCache.set(cacheKey, html);
  return html;
}

function tokenizeMath(input: string): Segment[] {
  if (!input) return [];
  if (!input.includes('$')) {
    return [{ kind: 'text', value: input }];
  }
  const segments: Segment[] = [];
  // Match $$...$$ first, then $...$ (non-greedy)
  const regex = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', value: input.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      segments.push({ kind: 'block-math', value: match[1].trim() });
    } else if (match[2] !== undefined) {
      segments.push({ kind: 'inline-math', value: match[2].trim() });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ kind: 'text', value: input.slice(lastIndex) });
  }
  return segments;
}

export const MathText = React.memo(function MathText({
  text,
  className = '',
}: MathCodeRendererProps) {
  const segments = useMemo(() => tokenizeMath(text), [text]);

  return (
    <span className={className}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'text') {
          return (
            <React.Fragment key={idx}>
              {seg.value.split('\n').map((line, lIdx, arr) => (
                <React.Fragment key={lIdx}>
                  {line}
                  {lIdx < arr.length - 1 && <br />}
                </React.Fragment>
              ))}
            </React.Fragment>
          );
        }

        const html = renderKatexCached(seg.value, seg.kind === 'block-math');

        if (seg.kind === 'block-math') {
          return (
            <span
              key={idx}
              className="block my-2 overflow-x-auto py-1"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }

        return (
          <span
            key={idx}
            className="inline-block align-baseline mx-0.5"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </span>
  );
});

export const CodeBlock = React.memo(function CodeBlock({
  code,
  language,
}: {
  code: string;
  language?: string;
}) {
  return (
    <div className="my-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden print-avoid-break">
      {language && (
        <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-800/80 text-xs font-mono-code text-slate-600 dark:text-slate-300">
          {language}
        </div>
      )}
      <pre className="p-3.5 overflow-x-auto text-xs sm:text-sm leading-relaxed font-mono-code text-slate-900 dark:text-slate-100">
        <code>{code}</code>
      </pre>
    </div>
  );
});
