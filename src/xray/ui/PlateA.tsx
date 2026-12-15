import type { ReactNode } from 'react';
import type { BuildPart, LogView, PlateA as PlateAData, SignedRequest } from '../engine/types';
import { fragment } from '../engine/world';
import { mid, money } from '../fmt';
import type { Dict } from '../i18n/types';
import { Html } from './Html';

const BUILD_ORDER: BuildPart[] = ['request', 'digest', 'date', 'did', 'input', 'signature'];
const HEADER_PART: Array<[name: string, part: BuildPart]> = [
  ['Agent-DID', 'did'],
  ['Date', 'date'],
  ['Content-Digest', 'digest'],
  ['Signature-Input', 'input'],
  ['Signature', 'signature'],
];

function parseObject(text: string): Record<string, string> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, string>) : null;
  } catch {
    return null;
  }
}

function JsonLines({ value, changed, original, t }: { value: Record<string, string>; changed?: string[]; original?: Record<string, string>; t: Dict }) {
  const altered = new Set(changed ?? []);
  return (
    <>
      {Object.entries(value).map(([key, v]) => (
        <div key={key} className={`jl${altered.has(key) ? ' chg' : ''}`}>
          "{key}": {altered.has(key) && original?.[key] !== undefined && <del>"{original[key]}" </del>}"{String(v)}"
          {altered.has(key) && <span className="tag chg"> {t.a.altered}</span>}
        </div>
      ))}
    </>
  );
}

function Twin({ mine, real, t }: { mine: string; real: string; t: Dict }) {
  const host = (did: string) => did.split(':').slice(3).join(':');
  return (
    <p className="note xr-only">
      {t.a.twin} {t.a.twinReal}: <code>{host(real)}</code> · {t.a.twinFake}: <code>{host(mine)}</code>
    </p>
  );
}

function Log({ log, t }: { log: LogView; t: Dict }) {
  return (
    <>
      <p className="didline">
        <span>DID</span> {log.did}
      </p>
      {log.keySwap && (
        <p className="note chg xr-only">
          {t.a.keySwap}: <del>{mid(log.keySwap.from, 10, 8)}</del> → <b>{mid(log.keySwap.to, 10, 8)}</b>
        </p>
      )}
      <ol className="spine">
        {log.entries.map((entry, i) => {
          const state = !log.verified ? '' : entry.ok === true ? 'ok' : entry.ok === false ? 'bad' : 'unk';
          const previous = log.entries[i - 1];
          const emergency = entry.keys.some((k) => k.state === 'revoked') && !previous?.keys.some((k) => k.state === 'revoked');
          return (
            <li key={entry.versionId} className={`vert ${state}`}>
              <div className="v-n">{entry.n}</div>
              <div>
                <div className="v-t">{t.a.entry(entry.n, entry.n === 1 ? 'create' : emergency ? 'emergency' : 'update')}</div>
                <div className="v-l xr-only">
                  versionId <b>{mid(entry.versionId, 12, 8)}</b> · {t.a.chained} · {entry.versionTime}
                </div>
                <div className="v-l">
                  {log.verified && entry.ok === false ? `${t.a.claims}: ` : ''}
                  {t.a.signedBy} <b>{t.roles[entry.signer]}</b>
                  {entry.witnessed === null ? '' : entry.witnessed ? ` · ${t.a.witnessYes}` : ''}
                  {entry.witnessed === false && <b> · {t.a.witnessNo}</b>}
                </div>
                {entry.keys.map((key) => (
                  <div key={key.id} className={`v-l xr-only${key.state === 'revoked' || key.role.startsWith('attacker') ? ' chg' : ''}`}>
                    {key.id} · {mid(key.publicKey, 10, 6)} · <b>{t.a.keyStates[key.state]}</b> · {t.roles[key.role]}
                  </div>
                ))}
                {log.verified && entry.ok === false && (
                  <div className="v-w">
                    {t.a.stopsHere} {entry.sdkMessage && <span className="v-l">{t.a.sdkMessage}: {entry.sdkMessage}</span>}
                  </div>
                )}
                {log.verified && entry.ok === null && <div className="v-w muted">{t.a.notEvaluated}</div>}
              </div>
            </li>
          );
        })}
      </ol>
      {log.twinOf && <Twin mine={log.did} real={log.twinOf} t={t} />}
    </>
  );
}

function signatureInputSummary(req: SignedRequest): string {
  const input = req.headers['Signature-Input'] ?? '';
  const param = (name: string) => {
    const found = new RegExp(`;${name}=(?:"([^"]*)"|(\\d+))`).exec(input);
    return found ? found[1] ?? found[2] : '';
  };
  return `created=${param('created')} · expires=+${Number(param('expires')) - Number(param('created'))} s · nonce=${mid(param('nonce'), 6, 4)} · keyid=…#${fragment(param('keyid'))}`;
}

function Http({ a, t }: { a: Extract<PlateAData, { kind: 'http' }>; t: Dict }) {
  const { req } = a;
  const body = parseObject(req.body);
  const alteredHeaders = new Set(a.changedHeaders ?? []);
  const url = new URL(req.url);
  const row = (name: string, value: string, tag: string, signed = true): ReactNode => {
    const altered = alteredHeaders.has(name);
    return (
      <>
        <span className={`k${altered ? ' chg' : ''}`}>{name}</span>
        <span className={`v${altered ? ' chg' : ''}`}>{value}</span>
        <span className={`tag${altered ? ' chg' : signed ? ' sig' : ''}`}>{altered ? t.a.altered : tag}</span>
      </>
    );
  };
  const did = /="([^"]*)"/.exec(req.headers['Agent-DID'] ?? '')?.[1] ?? '';
  return (
    <>
      <div className="plain plain-only">
        <strong>
          {body?.amount && body.beneficiary
            ? t.a.httpPlain(money(body.amount, body.currency ?? '', t.lang), body.beneficiary)
            : t.a.httpPlainOther(req.method, url.pathname)}
        </strong>
        {t.a.plainHint}
      </div>
      <div className="xr-only">
        <div className="reqline">
          <b>{req.method}</b> {req.url}
        </div>
        <div className="kv">
          {row('Agent-DID', mid(req.headers['Agent-DID'] ?? '', 30, 30), t.a.signed)}
          {req.headers['Agent-DID-Capability'] && row('Agent-DID-Capability', mid(req.headers['Agent-DID-Capability'], 26, 10), t.a.signed)}
          {row('Date', req.headers['Date'] ?? '', t.a.signed)}
          {row('Content-Digest', mid(req.headers['Content-Digest'] ?? '', 24, 8), t.a.signed)}
          {row('Signature-Input', signatureInputSummary(req), t.a.params, false)}
          {row('Signature', mid(req.headers['Signature'] ?? '', 18, 8), 'Ed25519')}
        </div>
        <div className="bodybox">
          <div className="lbl">
            {t.a.body} <span className="tag">{t.a.boundByDigest}</span>
          </div>
          {body ? (
            <div className="cols">
              <JsonLines value={body} changed={a.changedBody} original={a.original} t={t} />
            </div>
          ) : (
            <div className="jl muted">{req.body === '' ? '∅' : req.body}</div>
          )}
        </div>
        {a.note && <p className="note">{t.a.notes[a.note]}</p>}
        {a.twinOf && <Twin mine={did} real={a.twinOf} t={t} />}
      </div>
    </>
  );
}

function Build({ a, t }: { a: Extract<PlateAData, { kind: 'build' }>; t: Dict }) {
  const reached = BUILD_ORDER.indexOf(a.upTo);
  const { an } = a;
  return (
    <>
      <div className={`reqline${a.fresh === 'request' ? ' fresh' : ''}`}>
        <b>{an.method}</b> {an.url}
      </div>
      <div className="build">
        {HEADER_PART.map(([name, part]) => {
          const present = BUILD_ORDER.indexOf(part) <= reached;
          return (
            <div key={name} className={`hrow${present ? '' : ' pending'}${a.fresh === part ? ' fresh' : present ? ' brief' : ''}`}>
              <span className="k">{name}</span>
              <span className="v">{present ? an.headers[name] : `· ${t.a.pending} ·`}</span>
            </div>
          );
        })}
      </div>
      <div className={`bodybox${a.fresh === 'request' ? ' fresh' : ' brief'}`}>
        <div className="lbl">
          {t.a.body} <span className="tag">{t.a.bodyBytes(an.bodyBytes)}</span>
        </div>
        <div className="jl raw">{an.body}</div>
      </div>
    </>
  );
}

function ToolCall({ a, t }: { a: Extract<PlateAData, { kind: 'toolcall' }>; t: Dict }) {
  return (
    <>
      {a.injected && (
        <div className="bodybox bad">
          <div className="lbl">{t.a.injectedLead}</div>
          <div className="jl chg">{t.a.injectedDoc}</div>
        </div>
      )}
      <div className="bodybox">
        <div className="lbl">{a.injected ? t.a.injectedCall : t.a.toolLead}</div>
        <div className="jl">
          <b>{a.call.name}</b>({'{'}
        </div>
        {Object.entries(a.call.args).map(([key, value]) => (
          <div key={key} className={`jl indent${a.injected ? ' chg' : ''}`}>
            "{key}": "{value}",
          </div>
        ))}
        <div className="jl">{'}'})</div>
      </div>
      <p className="note">{t.a.toolSimulated}</p>
    </>
  );
}

/** Plate A: the inside of whatever travels or gets published at this step. */
export function plateA(a: PlateAData, t: Dict): { title: string; body: ReactNode } {
  switch (a.kind) {
    case 'cast':
      return {
        title: t.a.cast,
        body: (
          <>
            <dl className="cast">
              {t.a.castRows.map((row) => (
                <div key={row.who} className={row.evil ? 'evil' : ''}>
                  <dt>{row.who}</dt>
                  <dd>{row.what}</dd>
                </div>
              ))}
            </dl>
            <p className="note">{t.ui.fictional}</p>
          </>
        ),
      };
    case 'keys':
      return {
        title: t.a.keys,
        body: (
          <dl className="cast wide">
            {a.keys.map((key) => (
              <div key={key.role} className={key.note === 'stolen' ? 'evil' : ''}>
                <dt>{t.roles[key.role]}</dt>
                <dd>
                  {t.a.keyNotes[key.note]}
                  <br />
                  <span className="v-l xr-only">
                    {t.a.publicHalf}: {mid(key.publicKey, 16, 10)}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        ),
      };
    case 'policy':
      return {
        title: t.a.policy,
        body: (
          <>
            <div className="bodybox">
              <div className="lbl">{t.a.policyLead}</div>
              <div className="jl">allowedControllers: [</div>
              <div className="jl indent">"{a.controllerDid}"</div>
              <div className="jl">]</div>
            </div>
            <Html as="p" className="note" html={t.a.policyNote} />
          </>
        ),
      };
    case 'log':
      return { title: t.a.logTitles[a.title], body: <Log log={a} t={t} /> };
    case 'invoice': {
      const content = parseObject(a.invoice.payload) ?? {};
      return {
        title: t.a.invoice,
        body: (
          <>
            <div className="plain plain-only">
              <strong>{t.a.invoicePlain(content.invoice ?? '', money(content.amount ?? '', content.currency ?? '', t.lang), content.issuer ?? '')}</strong>
              {t.verdict.onlySees}
            </div>
            <div className="xr-only">
              <div className="kv">
                <span className="k">{t.a.issuer}</span>
                <span className="v">{mid(a.invoice.did, 28, 28)}</span>
                <span className="tag">DID</span>
                <span className="k">{t.a.key}</span>
                <span className="v">{fragment(a.invoice.keyId)}</span>
                <span className="tag">keyid</span>
                <span className="k">{t.a.signature}</span>
                <span className="v">{mid(a.invoice.signature, 20, 10)}</span>
                <span className="tag sig">Ed25519</span>
              </div>
              <div className="bodybox">
                <div className="lbl">{t.a.signedContent}</div>
                <JsonLines value={content} changed={a.changed} original={a.original} t={t} />
              </div>
            </div>
          </>
        ),
      };
    }
    case 'toolcall':
      return { title: t.a.toolcall, body: <ToolCall a={a} t={t} /> };
    case 'build':
      return { title: t.a.build, body: <Build a={a} t={t} /> };
    case 'wire':
      return {
        title: t.a.wire,
        body: (
          <>
            <pre className="wire">{a.an.wire}</pre>
            <p className="note">{t.a.wireNote(new TextEncoder().encode(a.an.wire).length)}</p>
          </>
        ),
      };
    case 'http':
      return { title: t.a.http, body: <Http a={a} t={t} /> };
    case 'capability':
      return {
        title: t.a.capability,
        body: (
          <>
            <div className="kv two">
              <span className="k">{t.a.capRows.target}</span>
              <span className="v">{a.cap.invocationTarget}</span>
              <span className="k">{t.a.capRows.actions}</span>
              <span className="v">{(a.cap.allowedAction ?? []).join(', ')}</span>
              <span className="k">{t.a.capRows.expires}</span>
              <span className="v">{a.cap.expires}</span>
              <span className="k">{t.a.capRows.delegate}</span>
              <span className="v">{mid(a.cap.controller, 28, 24)}</span>
              <span className="k">{t.a.capRows.signedBy}</span>
              <span className="v">
                {t.a.capRows.owner}
                <br />
                {mid(a.cap.proof.verificationMethod, 28, 24)}
              </span>
            </div>
            <p className="note">{t.a.capNote}</p>
          </>
        ),
      };
    case 'summary': {
      const attacks = a.scores.filter((s) => s.attack > 0);
      const fraud = attacks.filter((s) => s.ok).length;
      const stageName = (s: (typeof attacks)[number]) =>
        s.stage ? (s.checker === 'agent' ? t.invoiceStages[s.stage as 'resolve' | 'key' | 'signature'].name : t.stages[s.stage].name) : '';
      return {
        title: t.a.summary,
        body: (
          <>
            <div className="tally">
              <div>
                <strong>{new Set(attacks.map((s) => s.attack)).size}</strong>
                {t.a.tally.attacks}
              </div>
              <div>
                <strong>{attacks.length}</strong>
                {t.a.tally.attempts}
              </div>
              <div className={fraud === 0 ? 'z' : 'bad'}>
                <strong>{fraud}</strong>
                {t.a.tally.fraud}
              </div>
              <div>
                <strong>{a.scores.filter((s) => s.attack === 0 && s.ok && s.checker === 'bank').length}</strong>
                {t.a.tally.legit}
              </div>
            </div>
            <table className="score">
              <thead>
                <tr>
                  <th>{t.a.table.n}</th>
                  <th>{t.a.table.attempt}</th>
                  <th>{t.a.table.stoppedBy}</th>
                  <th>{t.a.table.reason}</th>
                </tr>
              </thead>
              <tbody>
                {attacks.map((s) => (
                  <tr key={s.id} className={s.ok ? 'okrow' : ''}>
                    <td>A{s.attack}</td>
                    <td>{t.a.attempts[s.id] ?? s.id}</td>
                    <td>{s.ok ? t.a.accepted : t.a.stoppedBy(s.checker, stageName(s))}</td>
                    <td>
                      <span className="rc">{s.reason ?? ''}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Html as="p" className="note" html={t.a.summaryNote} />
          </>
        ),
      };
    }
  }
}
