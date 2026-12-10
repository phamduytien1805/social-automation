"use client";

import { useActionState } from "react";
import { updateProfile, type ProfileState } from "./actions";

export function ProfileForm({ email, fullName }: { email: string; fullName: string }) {
  const [state, action, pending] = useActionState<ProfileState, FormData>(updateProfile, {});
  return (
    <form action={action} className="max-w-sm space-y-3">
      <div>
        <label className="block text-sm font-medium">Email</label>
        <input value={email} disabled className="w-full rounded border border-gray-200 px-3 py-2 text-sm text-gray-500" readOnly />
      </div>
      <div>
        <label htmlFor="full_name" className="block text-sm font-medium">Full name</label>
        <input id="full_name" name="full_name" defaultValue={fullName} maxLength={120}
          className="w-full rounded border border-gray-300 px-3 py-2 text-sm text-black" />
      </div>
      <button type="submit" disabled={pending} className="rounded bg-black px-3 py-2 text-sm text-white disabled:opacity-50">
        {pending ? "Saving..." : "Save"}
      </button>
      {state.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
      {state.message && <p role="status" className="text-sm text-green-700">{state.message}</p>}
    </form>
  );
}
