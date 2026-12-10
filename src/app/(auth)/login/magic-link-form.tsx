"use client";

import { useActionState } from "react";
import { signInWithMagicLink, type LoginState } from "./actions";

export function MagicLinkForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(signInWithMagicLink, {});
  return (
    <form action={action} className="space-y-3">
      <label className="block text-sm font-medium" htmlFor="email">Email</label>
      <input id="email" name="email" type="email" required autoComplete="email"
        className="w-full rounded border border-gray-300 px-3 py-2 text-sm text-black" />
      <button type="submit" disabled={pending}
        className="w-full rounded bg-black px-3 py-2 text-sm text-white disabled:opacity-50">
        {pending ? "Sending..." : "Email me a sign-in link"}
      </button>
      {state.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
      {state.message && <p role="status" className="text-sm text-green-700">{state.message}</p>}
    </form>
  );
}
