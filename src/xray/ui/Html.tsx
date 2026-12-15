import { createElement } from 'react';

/**
 * Renders one of the demo's own texts, which may carry <b>, <i> and <code>. Only strings from
 * `src/xray/i18n` reach this component; values computed at run time are rendered as plain text elsewhere.
 */
export function Html({ html, as = 'span', className }: { html: string; as?: 'span' | 'p' | 'li'; className?: string }) {
  return createElement(as, { className, dangerouslySetInnerHTML: { __html: html } });
}
