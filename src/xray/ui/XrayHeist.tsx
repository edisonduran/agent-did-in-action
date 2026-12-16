import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SCENES } from '../engine/story';
import type { View } from '../engine/types';
import { createWorld, resetWorld, type World } from '../engine/world';
import { en } from '../i18n/en';
import { es } from '../i18n/es';
import type { Dict, Lang } from '../i18n/types';
import { CodePanel } from './CodePanel';
import { Html } from './Html';
import { plateA } from './PlateA';
import { plateB } from './PlateB';
import { Stage, type StageHandle } from './Stage';
import './xray.css';

const DICTS: Record<Lang, Dict> = { es, en };
const LANG_KEY = 'agent-did-in-action.xray.lang';

function initialLang(): Lang {
  const fromUrl = new URL(window.location.href).searchParams.get('lang');
  if (fromUrl === 'es' || fromUrl === 'en') return fromUrl;
  try {
    const stored = window.localStorage.getItem(LANG_KEY);
    if (stored === 'es' || stored === 'en') return stored;
  } catch {
    /* storage unavailable: fall through to the default */
  }
  return 'en';
}

/** `#a2-wire-3` is scene `a2-wire`, third step. Scene ids contain hyphens, so match them whole. */
function positionFromHash(): { s: number; p: number } {
  const hash = window.location.hash.slice(1);
  for (let s = 0; s < SCENES.length; s++) {
    const id = SCENES[s].id;
    if (hash === id) return { s, p: 0 };
    if (hash.startsWith(`${id}-`)) {
      const p = Number(hash.slice(id.length + 1)) - 1;
      if (Number.isInteger(p) && SCENES[s].steps[p]) return { s, p };
    }
  }
  return { s: 0, p: 0 };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The world and what the current scene has computed so far: stepping back never signs again. */
interface Runner {
  world: World | null;
  scene: number;
  views: View[];
}

export function XrayHeist({ onBack }: { onBack: () => void }) {
  const [lang, setLang] = useState<Lang>(initialLang);
  const [xray, setXray] = useState(true);
  // The left side shows the stage or, with `?code=1` / the C key, the code the step ran.
  const [code, setCode] = useState(() => new URL(window.location.href).searchParams.get('code') === '1');
  const [cur, setCur] = useState<{ s: number; p: number }>(() => positionFromHash());
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // How far the current step has played. Tied to its view, so a new step never shows the last one's verdict.
  const [play, setPlay] = useState<{ view: View | null; revealed: number; done: boolean }>({ view: null, revealed: 0, done: false });
  const revealed = play.view === view ? play.revealed : 0;
  const done = play.view === view && play.done;

  const t = DICTS[lang];
  const runner = useRef<Runner>({ world: null, scene: -1, views: [] });
  const queue = useRef<Promise<void>>(Promise.resolve());
  const target = useRef(cur);
  const sequence = useRef(0);
  const stage = useRef<StageHandle>(null);
  const plateARef = useRef<HTMLDivElement>(null);
  const plateBRef = useRef<HTMLDivElement>(null);
  const scenesRef = useRef<HTMLElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);

  const toggleCode = useCallback(() => {
    setCode((on) => {
      const url = new URL(window.location.href);
      if (on) url.searchParams.delete('code');
      else url.searchParams.set('code', '1');
      window.history.replaceState({}, '', url.toString());
      return !on;
    });
  }, []);

  const go = useCallback((s: number, p: number) => {
    if (!SCENES[s]?.steps[p]) return;
    target.current = { s, p };
    setBusy(true);
    queue.current = queue.current.then(async () => {
      const r = runner.current;
      try {
        if (!r.world) r.world = await createWorld();
        if (r.scene !== s) {
          await resetWorld(r.world);
          r.scene = s;
          r.views = [];
        }
        while (r.views.length <= p) r.views.push(await SCENES[s].steps[r.views.length].run(r.world));
        setError(null);
        setCur({ s, p });
        setView(r.views[p]);
        window.history.replaceState({}, '', `${window.location.pathname}${window.location.search}#${SCENES[s].id}${p > 0 ? `-${p + 1}` : ''}`);
      } catch (e) {
        r.scene = -1; // the scene's state is unknown: start it over next time
        setError(e instanceof Error ? e.message : String(e));
      }
      if (target.current.s === s && target.current.p === p) setBusy(false);
    });
  }, []);

  const next = useCallback(() => {
    const { s, p } = target.current;
    if (p < SCENES[s].steps.length - 1) go(s, p + 1);
    else if (s < SCENES.length - 1) go(s + 1, 0);
  }, [go]);
  const prev = useCallback(() => {
    const { s, p } = target.current;
    if (p > 0) go(s, p - 1);
    else if (s > 0) go(s - 1, SCENES[s - 1].steps.length - 1);
  }, [go]);

  // First paint: build the world and show the step named in the URL.
  useEffect(() => {
    const start = positionFromHash();
    go(start.s, start.p);
    // A presenter can also jump by editing the URL: #a6-stolen-key-3
    const onHash = () => {
      const at = positionFromHash();
      if (at.s !== target.current.s || at.p !== target.current.p) go(at.s, at.p);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [go]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        next();
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        prev();
      } else if (event.key === 'x' || event.key === 'X') {
        setXray((on) => !on);
      } else if (event.key === 'c' || event.key === 'C') {
        toggleCode();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev, toggleCode]);

  useEffect(() => {
    document.title = `${t.ui.title} - Agent-DID`;
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = 'en';
    };
  }, [lang, t]);

  // One step plays in order: the envelope travels, the checks light up one by one, then the verdict.
  useEffect(() => {
    if (!view) return;
    const id = ++sequence.current;
    const cancelled = () => id !== sequence.current;
    setPlay({ view, revealed: 0, done: false });
    plateARef.current?.scrollTo(0, 0);
    plateBRef.current?.scrollTo(0, 0);
    codeRef.current?.scrollTo(0, 0);
    void (async () => {
      await stage.current?.move(view.move, view.packet ?? 'ok', cancelled);
      if (cancelled()) return;
      if (view.b.kind === 'checks' && !reducedMotion()) {
        const stages = view.b.verdict.stages;
        for (let i = 0; i < stages.length; i++) {
          if (stages[i].status !== 'skip') await sleep(220);
          if (cancelled()) return;
          setPlay({ view, revealed: i + 1, done: false });
        }
      }
      setPlay({ view, revealed: 0, done: true });
    })();
    return () => {
      sequence.current += 1;
    };
  }, [view]);

  useEffect(() => {
    if (!done) return;
    plateBRef.current?.querySelector('.verdict')?.scrollIntoView({ block: 'nearest' });
    plateBRef.current?.querySelector('.chk.fail')?.scrollIntoView({ block: 'nearest' });
    codeRef.current?.querySelector('.ret')?.scrollIntoView({ block: 'nearest' });
  }, [done, code]);

  useEffect(() => {
    plateARef.current?.querySelector('.fresh, .bodybox .chg')?.scrollIntoView({ block: 'nearest' });
    scenesRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [view]);

  const switchLang = useCallback(() => {
    setLang((current) => {
      const other: Lang = current === 'es' ? 'en' : 'es';
      try {
        window.localStorage.setItem(LANG_KEY, other);
      } catch {
        /* the choice just does not persist */
      }
      const url = new URL(window.location.href);
      url.searchParams.set('lang', other);
      window.history.replaceState({}, '', url.toString());
      return other;
    });
  }, []);

  const scene = SCENES[cur.s];
  const text = t.scenes[scene.id];
  const a = useMemo(() => (view ? plateA(view.a, t) : null), [view, t]);
  const injected = view?.a.kind === 'toolcall' && view.a.injected === true;
  const b = useMemo(() => (view ? plateB(view.b, t, { revealed, done, injected }) : null), [view, t, revealed, done, injected]);
  const atStart = cur.s === 0 && cur.p === 0;
  const atEnd = cur.s === SCENES.length - 1 && cur.p === scene.steps.length - 1;
  // Each kind of step gives the room to the plate that carries it.
  const shape = !view
    ? ''
    : view.a.kind === 'summary'
      ? 'final'
      : view.a.kind === 'wire'
        ? 'wide-a'
        : view.a.kind === 'build' || view.b.kind === 'checks' || view.b.kind === 'json'
          ? 'wide-b'
          : '';
  let plain = 0;

  return (
    <div className={`xr${xray ? ' xray-on' : ''}`} data-testid="xray-heist" data-scene={scene.id} data-step={cur.p + 1} data-busy={busy || !done}>
      <header className="top">
        <div className="brand">
          <small>{busy ? t.ui.working : t.ui.sdkBadge}</small>
          <h1>{t.ui.title}</h1>
        </div>
        <nav className="scenes" aria-label={t.ui.scenes} ref={scenesRef}>
          {SCENES.map((sc, i) => {
            const label = sc.attack ? `A${sc.attack}` : i === 0 ? '0' : i === SCENES.length - 1 ? 'F' : String(++plain);
            return (
              <button key={sc.id} type="button" className={sc.attack ? 'atk' : ''} aria-current={i === cur.s ? 'true' : 'false'} title={t.scenes[sc.id].nav} onClick={() => go(i, 0)}>
                <i>{label}</i>
                <span>{t.scenes[sc.id].nav}</span>
              </button>
            );
          })}
        </nav>
        <div className="tools">
          <button className="pill" type="button" onClick={switchLang} data-testid="xray-lang" aria-label="Language / Idioma">
            {t.ui.otherLang}
          </button>
          <button className="switch" type="button" aria-pressed={xray} onClick={() => setXray((on) => !on)} data-testid="xray-toggle">
            {t.ui.xray}
          </button>
          <button className="switch" type="button" aria-pressed={code} onClick={toggleCode} data-testid="xray-code">
            {t.code.toggle}
          </button>
          <button className="pill" type="button" onClick={onBack}>
            {t.ui.gallery}
          </button>
        </div>
      </header>

      <main className={shape}>
        <section className="stage-wrap">
          <div className="scene-head">
            <span className={`kicker${scene.attack ? ' atk' : ''}`}>{text.kicker}</span>
            <h2>{text.title}</h2>
            {view && view.bankClockAheadMin > 0 && <span className="clock">{t.ui.bankClock(view.bankClockAheadMin)}</span>}
          </div>
          {code ? (
            <article className="plate codepanel" data-testid="xray-code-panel">
              <header>
                <b>{'</>'}</b>
                <h3>{t.code.title}</h3>
                <Html as="span" className="legend" html={t.code.note} />
              </header>
              <div className="plate-body" ref={codeRef}>
                {view && <CodePanel refs={view.code} t={t} />}
              </div>
            </article>
          ) : (
            <Stage ref={stage} view={view} t={t} done={done} />
          )}
        </section>
        <section className="plates">
          <article className="plate">
            <header>
              <b>{t.ui.plateA}</b>
              <h3>{a?.title ?? t.a.none}</h3>
            </header>
            <div className="plate-body" ref={plateARef}>
              {a?.body ?? <p className="muted">{t.ui.preparing}</p>}
            </div>
          </article>
          <article className="plate">
            <header>
              <b>{t.ui.plateB}</b>
              <h3>{b?.title ?? t.b.none}</h3>
            </header>
            <div className="plate-body" ref={plateBRef}>
              {b?.body}
            </div>
          </article>
        </section>
      </main>

      <footer className="narr">
        <button className="nav" type="button" onClick={prev} disabled={atStart} data-testid="xray-prev">
          {t.ui.prev}
        </button>
        <div className="txt">
          <div className="step-meta">
            <span>{t.ui.step(cur.p + 1, scene.steps.length)}</span>
            <span className="dots">
              {scene.steps.map((_, i) => (
                <i key={i} className={i <= cur.p ? 'on' : ''} />
              ))}
            </span>
          </div>
          {error ? <p className="err">{t.ui.failed(error)}</p> : <Html as="p" html={view ? text.steps[cur.p] : t.ui.preparing} />}
        </div>
        <button className="nav primary" type="button" onClick={next} disabled={atEnd} data-testid="xray-next">
          {t.ui.next}
        </button>
      </footer>
    </div>
  );
}

export default XrayHeist;
