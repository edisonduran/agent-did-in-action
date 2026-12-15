import type { ReactNode } from 'react';
import { SDK_API, codePath, excerpt } from '../code';
import type { CodeRef, Returned } from '../engine/types';
import { mid } from '../fmt';
import type { Dict } from '../i18n/types';

const KEYWORDS = new Set([
  'as', 'async', 'await', 'const', 'delete', 'export', 'from', 'function', 'if', 'import', 'interface', 'let', 'new',
  'return', 'throw', 'type',
]);
// Comment, string, or word: enough for the TypeScript in src/xray/code, which keeps each of them on one line.
const TOKEN = /(\/\/.*$|\/\*.*?\*\/)|(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|([A-Za-z_$][\w$]*)/g;

function paint(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of line.matchAll(TOKEN)) {
    const [text, comment, string, word] = m;
    const cls = comment ? 'c' : string ? 's' : SDK_API.has(word) ? 'sdk' : KEYWORDS.has(word) ? 'k' : '';
    if (!cls) continue;
    if (m.index > at) out.push(line.slice(at, m.index));
    out.push(<span key={m.index} className={cls}>{text}</span>);
    at = m.index + text.length;
  }
  if (at < line.length) out.push(line.slice(at));
  return out;
}

/** A value the SDK returned, short enough to read from the back of a room. */
function show(value: unknown, nested = false): string {
  if (typeof value === 'string') return `'${mid(value, 22, 26)}'`;
  if (value === null || typeof value !== 'object') return String(value);
  if (Array.isArray(value)) {
    return value.every((v) => typeof v === 'string') && value.length <= 2 ? `[${value.map((v) => show(v, true)).join(', ')}]` : `[ …${value.length} ]`;
  }
  if (nested) return '{ … }';
  const rows = Object.entries(value).map(([key, v]) => `  ${key}: ${show(v, true)},`);
  return `{\n${rows.join('\n')}\n}`;
}

function outcome(returned: Returned, t: Dict): { ok: boolean; label: string; text: string } {
  if ('thrown' in returned) {
    const { name, reason } = returned.thrown;
    return { ok: false, label: t.code.threw, text: reason ? `${name} { reason: '${reason}' }` : name };
  }
  const { value } = returned;
  const refused = value === false || (typeof value === 'object' && value !== null && (value as { ok?: unknown }).ok === false);
  return { ok: !refused, label: t.code.returned, text: show(value) };
}

/** The code the current step ran, printed from the files in `src/xray/code`. */
export function CodePanel({ refs, t }: { refs: CodeRef[]; t: Dict }) {
  if (refs.length === 0) {
    return (
      <div className="plain" data-testid="xray-code-none">
        <strong>{t.code.none}</strong>
        {t.code.noneHint}
      </div>
    );
  }
  return (
    <>
      {refs.map((ref, i) => {
        const result = ref.returned ? outcome(ref.returned, t) : null;
        return (
          <section className="src" key={`${ref.file}-${ref.regions.join('-')}-${i}`} data-file={ref.file}>
            <header>
              <code>{codePath(ref.file)}</code>
              <span>{t.code.files[ref.file]}</span>
            </header>
            {ref.regions.map((region) => {
              const part = excerpt(ref.file, region);
              return (
                <pre key={region} data-region={region}>
                  {part.lines.map((line, n) => (
                    <span className="ln" key={n}>
                      <i>{part.start + n}</i>
                      {paint(line)}
                      {'\n'}
                    </span>
                  ))}
                </pre>
              );
            })}
            {result && (
              <pre className={`ret ${result.ok ? 'ok' : 'bad'}`} data-testid="xray-returned">
                <b>{result.label}</b> {result.text}
              </pre>
            )}
          </section>
        );
      })}
    </>
  );
}
