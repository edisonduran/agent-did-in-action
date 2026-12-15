import type { ReactNode } from 'react';
import type { Anatomy, OpId, PlateB as PlateBData, Verdict } from '../engine/types';
import { fragment } from '../engine/world';
import { chunk, isoSeconds, mid } from '../fmt';
import type { Dict } from '../i18n/types';
import { Html } from './Html';

function Op({ op, an, t, injected }: { op: OpId; an?: Anatomy; t: Dict; injected: boolean }) {
  const o = t.b.op;
  if (op === 'decide' || !an) {
    return injected ? (
      <p className="why">{o.injectedWhy}</p>
    ) : (
      <>
        <p className="why">{t.b.ops.decide.why}</p>
        <ul className="ticks">
          {o.checks.map((check) => (
            <li key={check}>{check}</li>
          ))}
        </ul>
        <p className="flow-out">{o.decision}</p>
        <p className="note">{t.a.toolSimulated}</p>
      </>
    );
  }
  const why = <p className="why">{t.b.ops[op].why}</p>;
  switch (op) {
    case 'request':
      return (
        <>
          {why}
          <div className="kv two">
            <span className="k">{o.method}</span>
            <span className="v">{an.method}</span>
            <span className="k">{o.url}</span>
            <span className="v">{an.url}</span>
            <span className="k">{o.bodyIs}</span>
            <span className="v">{t.a.bodyBytes(an.bodyBytes)} · UTF-8</span>
          </div>
        </>
      );
    case 'url':
      return (
        <>
          {why}
          <div className="kv two">
            {[
              ['"@method"', an.method],
              ['"@authority"', an.authority],
              ['"@path"', an.path],
              ['"@query"', an.query],
            ].map(([name, value]) => (
              <FragmentRow key={name} name={name} value={value} />
            ))}
          </div>
          {an.urlProblem === undefined ? <p className="flow-out ok">{o.sdkAccepts}</p> : <p className="flow-out bad">{an.urlProblem}</p>}
        </>
      );
    case 'digest':
      return (
        <>
          {why}
          <ol className="flow">
            <li>
              <span className="lbl">{o.bytesIn(an.bodyBytes)}</span>
            </li>
            <li>
              <span className="lbl">{o.hex}</span>
              <code className="blk">{chunk(an.digestHex, 32).join('\n')}</code>
            </li>
            <li>
              <span className="lbl">{o.base64}</span>
              <code className="blk">{an.digestBase64}</code>
            </li>
            <li>
              <span className="lbl">{o.header}</span>
              <code className="blk hot">Content-Digest: {an.headers['Content-Digest']}</code>
            </li>
          </ol>
          {an.digestMatches && <p className="flow-out ok">{o.sameAsSdk}</p>}
        </>
      );
    case 'date':
      return (
        <>
          {why}
          <code className="blk hot">Date: {an.headers['Date']}</code>
        </>
      );
    case 'did':
      return (
        <>
          {why}
          <div className="kv two">
            <span className="k">{o.didMethod}</span>
            <span className="v">did:webvh</span>
            <span className="k">{o.didScid}</span>
            <span className="v">{an.didParts.scid}</span>
            <span className="k">{o.didHost}</span>
            <span className="v">{an.didParts.host}</span>
            <span className="k">{o.didPath}</span>
            <span className="v">{an.didParts.path}</span>
            <span className="k">{o.label}</span>
            <span className="v">{an.label}</span>
          </div>
          <code className="blk hot">Agent-DID: {an.headers['Agent-DID']}</code>
        </>
      );
    case 'components':
      return (
        <>
          {why}
          <ol className="comps">
            {an.components.map((name, i) => (
              <li key={name}>
                <b>{name}</b>
                <span className="muted">{o.componentNotes[i] ?? ''}</span>
                <span className="v">{mid(an.baseLines[i]?.value ?? '', 30, 12)}</span>
              </li>
            ))}
          </ol>
        </>
      );
    case 'params':
      return (
        <>
          {why}
          <div className="kv two">
            <span className="k">created</span>
            <span className="v">
              {an.params.created} · {isoSeconds(an.params.created)}
            </span>
            <span className="k">expires</span>
            <span className="v">
              {an.params.expires} · {o.lifetime(an.params.expires - an.params.created)}
            </span>
            <span className="k">nonce</span>
            <span className="v">
              {an.params.nonce} · {o.nonce}
            </span>
            <span className="k">keyid</span>
            <span className="v">
              …#{fragment(an.params.keyid)} · {o.keyid}
            </span>
            <span className="k">alg</span>
            <span className="v">{an.params.alg}</span>
            <span className="k">tag</span>
            <span className="v">
              {an.params.tag} · {o.tag}
            </span>
          </div>
          <code className="blk hot">Signature-Input: {an.headers['Signature-Input']}</code>
        </>
      );
    case 'base':
      return (
        <>
          {why}
          <pre className="base">
            {an.baseLines.map((line, i) => (
              <span key={line.name} className="bl">
                <i>{String(i + 1)}</i>
                <b>{line.name}</b>: {line.value}
                {'\n'}
              </span>
            ))}
          </pre>
          <p className="flow-out">{o.baseBytes(an.baseBytes)}</p>
        </>
      );
    case 'sign':
      return (
        <>
          {why}
          <ol className="flow">
            <li>
              <span className="lbl">
                {t.b.ops.base.title.replace(/^\d+ · /, '')} · {o.baseBytes(an.baseBytes)}
              </span>
            </li>
            <li>
              <span className="lbl">
                {o.privateKey} · <span className="muted">{o.privateKeyNote}</span>
              </span>
            </li>
            <li>
              <span className="lbl">Ed25519 → {o.signatureBytes}</span>
              <code className="blk">{chunk(an.signatureHex, 32).join('\n')}</code>
            </li>
            <li>
              <span className="lbl">{o.header}</span>
              <code className="blk hot">Signature: {an.headers['Signature']}</code>
            </li>
          </ol>
          <p className={`flow-out ${an.crossCheck === 'ok' ? 'ok' : an.crossCheck === 'failed' ? 'bad' : ''}`}>{o.crossCheck[an.crossCheck]}</p>
        </>
      );
    case 'wire':
      return (
        <>
          {why}
          <div className="cover">
            <div>
              <h4 className="ok">{o.covered}</h4>
              <ul>
                {o.coveredItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="warn">{o.notCovered}</h4>
              <ul>
                {o.notCoveredItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        </>
      );
  }
}

function FragmentRow({ name, value }: { name: string; value: string }) {
  return (
    <>
      <span className="k">{name}</span>
      <span className="v">{value}</span>
    </>
  );
}

function Checks({ verdict, t, revealed, done }: { verdict: Verdict; t: Dict; revealed: number; done: boolean }) {
  const text = verdict.checker === 'bank' ? (verdict.ok ? t.verdict.bankOk : t.verdict.bankNo) : verdict.ok ? t.verdict.agentOk : t.verdict.agentNo;
  return (
    <>
      <p className="plain plain-only">{t.verdict.onlySees}</p>
      <ol className="checks xr-only">
        {verdict.stages.map((stage, i) => {
          const name = verdict.checker === 'agent' ? t.invoiceStages[stage.id as 'resolve' | 'key' | 'signature'] : t.stages[stage.id];
          const shown = i < revealed || done;
          return (
            <li key={stage.id} className={`chk ${shown ? stage.status : 'pending'}`} data-stage={stage.id} data-status={shown ? stage.status : 'pending'}>
              <span className="dot" />
              <div>
                <b>{name.name}</b>
                <span className="q">{name.q}</span>
                <div className="d">{shown ? t.evidence(stage, verdict.checker) : ''}</div>
              </div>
              <span className="rc">{shown && stage.reason ? stage.reason : ''}</span>
            </li>
          );
        })}
      </ol>
      {done && (
        <>
          <div className={`verdict ${verdict.ok ? 'ok' : 'bad'}`} data-testid="xray-verdict" data-ok={verdict.ok} data-reason={verdict.reason ?? ''}>
            {text}
            <small>
              {verdict.reason ? `${t.verdict.reason}: ${verdict.reason} · ` : ''}
              {t.verdict.by(verdict.sdkCall)}
            </small>
          </div>
          <p className="foot xr-only">{t.verdict.footnote}</p>
        </>
      )}
    </>
  );
}

/** Plate B: the operation being performed, or the inside of whoever verifies. */
export function plateB(b: PlateBData, t: Dict, o: { revealed: number; done: boolean; injected: boolean }): { title: string; body: ReactNode } {
  switch (b.kind) {
    case 'none':
      return { title: t.b.none, body: <p className="muted">{t.b.noneHint}</p> };
    case 'legend':
      return {
        title: t.b.legend,
        body: (
          <>
            <ul className="limits">
              {t.b.legendRows.map((row) => (
                <Html key={row} as="li" html={row} />
              ))}
            </ul>
            <Html as="p" className="note" html={t.b.legendKeys} />
          </>
        ),
      };
    case 'limits':
      return {
        title: t.b.limits,
        body: (
          <ul className="limits">
            {t.b.limitRows.map((row) => (
              <Html key={row} as="li" html={row} />
            ))}
          </ul>
        ),
      };
    case 'op':
      return {
        title: o.injected ? t.b.op.injectedTitle : t.b.ops[b.op].title,
        body: <Op op={b.op} an={b.an} t={t} injected={o.injected} />,
      };
    case 'json':
      return { title: t.b.json[b.title], body: <pre className="json">{JSON.stringify(b.json, null, 2)}</pre> };
    case 'files':
      return {
        title: t.b.files,
        body: (
          <>
            <ul className="files">
              {b.files.map((file) => (
                <li key={file.url}>
                  <code>{file.url}</code>
                  <span className="muted">{t.b.bytes(file.bytes)}</span>
                </li>
              ))}
            </ul>
            <p className="note">{t.b.filesNote}</p>
          </>
        ),
      };
    case 'fetch':
      return {
        title: t.b.fetch,
        body: (
          <>
            <ul className="files">
              {b.urls.map((url) => (
                <li key={url}>
                  <code>GET {url}</code>
                </li>
              ))}
            </ul>
            <p className="note">{t.b.fetchNote}</p>
          </>
        ),
      };
    case 'checks':
      return {
        title: b.verdict.checker === 'bank' ? t.verdict.bankChecks : t.verdict.agentChecks,
        body: <Checks verdict={b.verdict} t={t} revealed={o.revealed} done={o.done} />,
      };
  }
}
