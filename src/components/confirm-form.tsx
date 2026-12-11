"use client";

import { useId } from "react";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";

/** A form whose submit button first asks for confirmation (server action + hidden inputs as children). */
export function ConfirmForm({
  action,
  title,
  description,
  triggerLabel,
  confirmLabel,
  variant = "outline",
  children,
}: {
  action: (formData: FormData) => void | Promise<void>;
  title: string;
  description: React.ReactNode;
  triggerLabel: string;
  confirmLabel: string;
  variant?: "default" | "outline" | "destructive";
  children?: React.ReactNode;
}) {
  const id = useId();
  return (
    <form id={id} action={action}>
      {children}
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button type="button" size="sm" variant={variant}>{triggerLabel}</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction type="submit" form={id} variant={variant === "destructive" ? "destructive" : "default"}>{confirmLabel}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
