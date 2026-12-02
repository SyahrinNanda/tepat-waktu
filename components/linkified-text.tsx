import { Fragment } from "react";

// http(s) addresses and bare "www." addresses. Trailing punctuation stays outside the link.
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const TRAILING = /[.,;:!?)\]}'"]+$/;

/**
 * Plain text with every web address turned into a link that opens in a new tab. Only http and https
 * links are produced, so text such as "javascript:..." never becomes clickable. Line breaks are kept.
 */
export function LinkifiedText({ text, className }: { text: string; className?: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = match[0];
    const trailing = raw.match(TRAILING)?.[0] ?? "";
    const label = trailing ? raw.slice(0, -trailing.length) : raw;
    const start = match.index ?? 0;
    if (start > last) parts.push(text.slice(last, start));
    const href = /^https?:\/\//i.test(label) ? label : `https://${label}`;
    parts.push(<a key={start} href={href} target="_blank" rel="noopener noreferrer nofollow" className="linkified-link">{label}</a>);
    if (trailing) parts.push(trailing);
    last = start + raw.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <span className={className} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{parts.map((part, index) => <Fragment key={index}>{part}</Fragment>)}</span>;
}
