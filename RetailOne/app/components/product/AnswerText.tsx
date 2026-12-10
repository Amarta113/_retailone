import type { ReactNode } from "react";
import type { VoiceLanguageChoice } from "@/lib/api";

type Block = {
  kind: "paragraph" | "unordered" | "ordered";
  lines: string[];
};

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let separated = true;

  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (!line.trim()) {
      separated = true;
      continue;
    }

    const bullet = /^\s{0,3}[-*]\s+(.+)$/.exec(line);
    const number = /^\s{0,3}\d+[.)]\s+(.+)$/.exec(line);
    const kind: Block["kind"] = bullet ? "unordered" : number ? "ordered" : "paragraph";
    const content = bullet?.[1] ?? number?.[1] ?? line;
    const previous = blocks.at(-1);
    if (!separated && previous?.kind === kind) previous.lines.push(content);
    else blocks.push({ kind, lines: [content] });
    separated = false;
  }
  return blocks;
}

function isolateLatin(text: string, urdu: boolean, key: string): ReactNode[] {
  if (!urdu) return [text];

  const nodes: ReactNode[] = [];
  let cursor = 0;
  // Isolate names, Latin words and prices so brackets and numbers keep their order in Urdu.
  const latinRun = /\(?[A-Za-z0-9₨][A-Za-z0-9₨ \t.,:'’&/%+\-()]*[A-Za-z0-9₨)]\)?|\(?[A-Za-z0-9₨]\)?/g;
  for (const match of text.matchAll(latinRun)) {
    const start = match.index;
    if (start > cursor) nodes.push(text.slice(cursor, start));
    nodes.push(<bdi key={key + "-" + start} dir="ltr">{match[0]}</bdi>);
    cursor = start + match[0].length;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function renderInline(text: string, urdu: boolean, key: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  const bold = /\*\*([^*]+)\*\*/g;
  for (const match of text.matchAll(bold)) {
    const start = match.index;
    if (start > cursor) nodes.push(...isolateLatin(text.slice(cursor, start), urdu, key + "-text-" + cursor));
    nodes.push(
      <strong key={key + "-bold-" + start} className="font-semibold">
        {isolateLatin(match[1], urdu, key + "-bold-text-" + start)}
      </strong>,
    );
    cursor = start + match[0].length;
  }
  if (cursor < text.length) nodes.push(...isolateLatin(text.slice(cursor), urdu, key + "-text-" + cursor));
  return nodes;
}

export default function AnswerText({
  text,
  languageChoice,
}: {
  text: string;
  languageChoice: VoiceLanguageChoice;
}) {
  const urdu = languageChoice === "urdu";
  return (
    <div
      dir={urdu ? "rtl" : "ltr"}
      lang={urdu ? "ur" : languageChoice === "roman-urdu" ? "ur-Latn" : "en"}
      className={"space-y-3 text-start text-sm [overflow-wrap:anywhere] " + (urdu ? "chat-answer-urdu" : "leading-relaxed")}
    >
      {parseBlocks(text).map((block, blockIndex) => {
        if (block.kind === "paragraph") {
          return (
            <p key={blockIndex}>
              {block.lines.map((line, lineIndex) => (
                <span key={lineIndex}>
                  {lineIndex > 0 && <br />}
                  {renderInline(line, urdu, blockIndex + "-" + lineIndex)}
                </span>
              ))}
            </p>
          );
        }
        const items = block.lines.map((line, lineIndex) => (
          <li key={lineIndex}>{renderInline(line, urdu, blockIndex + "-" + lineIndex)}</li>
        ));
        return block.kind === "unordered"
          ? <ul key={blockIndex} className="list-outside list-disc space-y-1 ps-6">{items}</ul>
          : <ol key={blockIndex} className="list-outside list-decimal space-y-1 ps-6">{items}</ol>;
      })}
    </div>
  );
}
