import { Fragment } from "react";
import { linkifyText } from "@/lib/linkify";
import { cn } from "@/lib/utils";

type LinkifyProps = {
  text: string;
  className?: string;
  linkClassName?: string;
};

/** Plain text with http(s) URLs turned into links (opens in a new tab). */
export function Linkify({ text, className, linkClassName }: LinkifyProps) {
  return (
    <span className={cn("whitespace-pre-wrap break-words", className)}>
      {linkifyText(text).map((part, index) =>
        part.type === "link" ? (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className={cn(
              "break-all font-medium text-primary underline underline-offset-2 hover:opacity-80",
              linkClassName,
            )}
          >
            {part.value}
          </a>
        ) : (
          <Fragment key={index}>{part.value}</Fragment>
        ),
      )}
    </span>
  );
}
