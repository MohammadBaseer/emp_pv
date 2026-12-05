import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { sendConfirmation } from "@/lib/auth";

/** A reminder until the address is confirmed. Shown only where the server can send email. */
export function ConfirmEmail() {
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    Promise.all([api<{ email: string; emailVerified?: boolean }>("/me"), api<{ email: boolean }>("/auth-config")])
      .then(([me, config]) => setEmail(config.email && me.emailVerified === false ? me.email : ""), () => {});
  }, []);
  if (!email) return null;
  return (
    <p className="small muted row" data-testid="confirm-email" style={{ flexWrap: "wrap" }}>
      {note || <>Your email address is not confirmed yet. <button className="link-btn" onClick={async () => setNote((await sendConfirmation(email)) ? `A confirmation link was sent to ${email}.` : "The email could not be sent. Try again later.")}>Send confirmation link</button></>}
    </p>
  );
}
