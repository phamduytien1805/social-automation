"use client";

import Link from "next/link";
import { useRef } from "react";
import { useTranslations } from "next-intl";
import { Copy, Eye, MoreHorizontal, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { duplicatePostAction } from "./actions";

/** Row actions for the posts list. Duplicate submits a form rendered outside the menu portal, so it survives the menu closing. */
export function RowMenu({ postId, editable, label }: { postId: string; editable: boolean; label: string }) {
  const t = useTranslations("post");
  const form = useRef<HTMLFormElement>(null);
  return (
    <div className="flex items-center justify-end gap-1.5">
      <Button asChild variant="outline" size="sm"><Link href={`/dashboard/posts/${postId}`}>{t("menuView")}<span className="sr-only">: {label}</span></Link></Button>
      <form ref={form} action={duplicatePostAction} className="hidden">
        <input type="hidden" name="post_id" value={postId} />
      </form>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="icon-sm" aria-label={t("moreActions", { label })}><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem asChild><Link href={`/dashboard/posts/${postId}`}><Eye /> {t("menuView")}</Link></DropdownMenuItem>
          {editable && <DropdownMenuItem asChild><Link href={`/dashboard/posts/${postId}/edit`}><Pencil /> {t("menuEdit")}</Link></DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => form.current?.requestSubmit()}><Copy /> {t("menuDuplicate")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
