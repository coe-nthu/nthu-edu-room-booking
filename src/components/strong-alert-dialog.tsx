"use client";

import { useEffect, useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ROOM_ALERT_MIN_SECONDS } from "@/lib/rooms";

type StrongAlertDialogProps = {
  open: boolean;
  title: string;
  children: ReactNode;
  /** Primary button; disabled until `minSeconds` have passed. */
  confirmLabel?: string;
  onConfirm: () => void;
  /** Optional second button (also locked for `minSeconds`). */
  secondary?: { label: string; onClick: () => void };
  minSeconds?: number;
};

/**
 * A centred warning that dims the page and cannot be dismissed for the first
 * `minSeconds` seconds (no outside click; Escape and the buttons are locked),
 * so nobody can say they never saw it.
 */
export function StrongAlertDialog({
  open,
  title,
  children,
  confirmLabel = "我已了解",
  onConfirm,
  secondary,
  minSeconds = ROOM_ALERT_MIN_SECONDS,
}: StrongAlertDialogProps) {
  const [remaining, setRemaining] = useState(minSeconds);

  useEffect(() => {
    if (!open) return;
    setRemaining(minSeconds);
    const started = Date.now();
    const timer = window.setInterval(() => {
      const left = Math.max(0, minSeconds - Math.floor((Date.now() - started) / 1000));
      setRemaining(left);
      if (left === 0) window.clearInterval(timer);
    }, 200);
    return () => window.clearInterval(timer);
  }, [open, minSeconds]);

  const locked = remaining > 0;

  return (
    <AlertDialog open={open}>
      <AlertDialogContent
        data-testid="strong-alert"
        className="border-4 border-red-500 sm:max-w-lg"
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          if (!locked) onConfirm();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-xl text-red-600 dark:text-red-400">
            <TriangleAlert className="h-6 w-6 shrink-0" aria-hidden />
            {title}
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="text-base text-foreground">{children}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {secondary && (
            <Button variant="outline" disabled={locked} onClick={secondary.onClick}>
              {secondary.label}
            </Button>
          )}
          <Button
            data-testid="strong-alert-confirm"
            disabled={locked}
            onClick={onConfirm}
            className="min-w-32"
          >
            {locked ? `${confirmLabel}（${remaining}）` : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
