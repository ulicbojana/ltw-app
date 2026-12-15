/**
 * Sends sign-in links (brief 10.2). The email provider is not chosen yet (plan 8: needs a DPA
 * and SPF/DKIM/DMARC). Until then the console mailer prints the link in the API terminal.
 *
 * The console mailer is for local development only: main.ts refuses to start with it when
 * NODE_ENV=production. It writes to stdout directly, never to the request log.
 */
export interface Mailer {
  sendSignInLink(to: string, url: string): Promise<void>;
}

export function consoleMailer(write: (line: string) => void = (line) => process.stdout.write(`${line}\n`)): Mailer {
  return {
    async sendSignInLink(to, url) {
      write('');
      write('──────── LTW dev mailer (no email sent) ────────');
      write(`Sign-in link for ${to}:`);
      write(url);
      write('────────────────────────────────────────────────');
      write('');
    },
  };
}

/** Collects links instead of sending them (tests). */
export function memoryMailer(): Mailer & { sent: { to: string; url: string }[] } {
  const sent: { to: string; url: string }[] = [];
  return {
    sent,
    async sendSignInLink(to, url) {
      sent.push({ to, url });
    },
  };
}
