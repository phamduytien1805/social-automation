/**
 * How a new user gets access while the Meta app is in Development mode: the owner adds them as a Tester (Facebook +
 * Instagram) and a Threads Tester; they accept both invites, then connect their accounts. Shared by the public /access
 * page and the Accounts page. Server component (reads the optional owner contact address).
 */
export function AccessSteps() {
  const contact = process.env.PRIVACY_CONTACT_EMAIL;
  const owner = contact ? <a className="underline underline-offset-2" href={`mailto:${contact}`}>the app owner ({contact})</a> : "the app owner";
  return (
    <div className="space-y-5 text-sm leading-relaxed">
      <p className="text-muted-foreground">
        This app is not public on Meta yet, so Facebook, Instagram and Threads only let invited testers connect. Anyone can sign in and write posts; you only need an invitation to connect your accounts.
      </p>
      <ol className="space-y-4">
        <Step n={1} title="Ask for an invitation">
          Send {owner} your Facebook profile link (or name) and your Threads username.
        </Step>
        <Step n={2} title="Accept the Facebook invitation">
          Open <a className="underline underline-offset-2" href="https://developers.facebook.com/requests" target="_blank" rel="noreferrer">developers.facebook.com/requests</a> and accept. If asked, register as a Meta developer first; it is free and takes a minute. This also covers Instagram.
        </Step>
        <Step n={3} title="Accept the Threads invitation">
          On <a className="underline underline-offset-2" href="https://www.threads.net" target="_blank" rel="noreferrer">threads.net</a> in a browser, open Settings → Account → Website permissions → Invites, and accept.
        </Step>
        <Step n={4} title="Connect your accounts">
          In <span className="font-medium">Accounts</span>, use Connect Facebook Pages and Connect Threads. Instagram must be a Professional (Business or Creator) account linked to your Facebook Page. If you connected before accepting an invitation, use Reconnect.
        </Step>
      </ol>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[2rem_1fr] gap-x-2">
      <span className="font-mono text-xs leading-6 text-muted-foreground tabular-nums">{String(n).padStart(2, "0")}</span>
      <div className="space-y-0.5">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">{children}</p>
      </div>
    </li>
  );
}
